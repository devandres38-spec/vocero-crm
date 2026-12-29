import sharp from "sharp";
import { and, eq, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import { UNCATEGORIZED_FILTER, buildCatalogUrl } from "@/lib/catalog";
import {
  formatCatalogItemShareText,
  formatCatalogPdfCaption,
  normalizeCategoryIdList,
} from "@/lib/catalog-share";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { formatMoneyCents } from "@/lib/money";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRegionProfile } from "@/lib/region";
import { leerMedia } from "@/lib/storage/medios";
import { getBranding } from "@/server/branding";
import { MENSAJE_SUPERADO, pideCallarSiSuperado } from "@/server/bot/respuesta";
import { shouldReleaseClaimOnError } from "@/server/brains/idempotency";
import {
  CATALOG_PDF_RATE_LIMIT,
  generateCatalogPdf,
} from "@/server/catalog/pdf";
import {
  getCatalogItem,
  isOrganizationCatalogPublished,
  listVisibleCategoriesInOrder,
} from "@/server/catalog/store";
import { capabilitiesFor } from "@/server/channels/capabilities";
import { despachoDe, despachoSuperado } from "@/server/dispatch/outbox";
import {
  IaPausadaEnEnvio,
  SendError,
  sendMediaMessage,
} from "@/server/inbox/send";
import { guardarMediaDePrueba } from "@/server/lab/sandbox";
import { MEDIA_LIMITS, MediaValidationError } from "@/server/whatsapp/media";

/** Lease atómico en curso antes de permitir relevo por fallo ambiguo. */
export const CATALOG_SHARE_CLAIM_LEASE_MS = 60_000;

/** Ventana de deduplicación reciente por conversación (salvo `reenviar: true`). */
export const CATALOG_SHARE_RECENT_WINDOW_MS = 30 * 60 * 1000;

/** Máximo de envíos de catálogo distintos permitidos en un mismo despacho. */
export const MAX_BRAIN_CATALOG_SHARES_PER_DISPATCH = 2;

const MAX_WEBP_CONVERT_DIM = 1600;
const WEBP_JPEG_QUALITIES = [85, 72, 60] as const;

export type BrainCatalogShareRequest =
  | {
      organizationId: string;
      slug: string;
      dispatchId: string;
      conversationId: string;
      kind: "item";
      itemId: string;
      reenviar?: boolean;
      dropIfSuperseded?: boolean;
    }
  | {
      organizationId: string;
      slug: string;
      dispatchId: string;
      conversationId: string;
      kind: "pdf";
      categoryIds?: readonly string[];
      reenviar?: boolean;
      dropIfSuperseded?: boolean;
    };

export type BrainCatalogShareResult =
  | {
      status: 200 | 201;
      body: {
        ok: true;
        messageId: string;
        status: "sent";
        deduplicated?: boolean;
        kind: "item" | "pdf";
        label: string;
        url?: string;
        filename?: string;
        itemCount?: number;
      };
    }
  | {
      status: 404 | 409 | 422 | 429 | 502;
      body: {
        error: { code: string; message: string };
        item?: {
          id: string;
          name: string;
          priceFormatted: string | null;
          url: string;
        };
      };
    };

type ShareReservation =
  | { status: "claimed"; claimId: string; claimedAt: Date }
  | { status: "already_sent"; messageId: string }
  | { status: "in_progress" }
  | { status: "dispatch_cap" }
  | { status: "already_sent_recent" };

export function buildCatalogShareTargetKey(
  input:
    | { kind: "item"; itemId: string }
    | { kind: "pdf"; categoryIds?: readonly string[] }
): string {
  if (input.kind === "item") {
    return input.itemId.trim();
  }
  const normalized = normalizeCategoryIdList(input.categoryIds).sort();
  return normalized.length > 0 ? normalized.join(",") : "all";
}

async function normalizeImageForChannel(
  bytes: Buffer,
  mimeType: string
): Promise<{ data: Buffer; mimeType: string }> {
  const cleanMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleanMime !== "image/webp") {
    return { data: bytes, mimeType: cleanMime || mimeType };
  }
  const maxBytes = MEDIA_LIMITS.image.maxBytes;
  let lastBuf: Buffer | null = null;
  try {
    for (const quality of WEBP_JPEG_QUALITIES) {
      const jpeg = await sharp(bytes)
        .rotate()
        .resize({
          width: MAX_WEBP_CONVERT_DIM,
          height: MAX_WEBP_CONVERT_DIM,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality, mozjpeg: false })
        .toBuffer();
      lastBuf = jpeg;
      if (jpeg.byteLength <= maxBytes) {
        return { data: jpeg, mimeType: "image/jpeg" };
      }
    }
  } catch {
    throw new MediaValidationError(
      "unsupported_type",
      "No se pudo procesar la imagen WebP de portada"
    );
  }
  if (!lastBuf || lastBuf.byteLength > maxBytes) {
    throw new MediaValidationError(
      "too_large",
      "La imagen de portada supera el límite permitido por el canal tras convertirla"
    );
  }
  return { data: lastBuf, mimeType: "image/jpeg" };
}

/**
 * Canonicaliza `categoryIds` para PDF contra las categorías visibles reales
 * de la organización (+ `uncategorized` si existen ítems visibles sin categoría),
 * evitando bypass de deduplicación con IDs inexistentes o ajenos.
 */
async function canonicalizePdfCategoryIds(
  organizationId: string,
  rawIds: readonly string[] | undefined
): Promise<{ ok: true; categoryIds: string[] } | { ok: false }> {
  const requested = normalizeCategoryIdList(rawIds);
  if (requested.length === 0) return { ok: true, categoryIds: [] };

  const db = getDb();
  const [visibleCategories, [uncatRow]] = await Promise.all([
    listVisibleCategoriesInOrder(organizationId),
    db
      .select({ id: schema.catalogItem.id })
      .from(schema.catalogItem)
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          eq(schema.catalogItem.visible, true),
          isNull(schema.catalogItem.categoryId)
        )
      )
      .limit(1),
  ]);

  const validSet = new Set(visibleCategories.map((c) => c.id));
  if (uncatRow) validSet.add(UNCATEGORIZED_FILTER);

  const canonical = requested.filter((id) => validSet.has(id));
  if (canonical.length === 0) return { ok: false };
  return { ok: true, categoryIds: canonical };
}

/**
 * Reserva atómica en transacción corta con `FOR UPDATE` sobre el despacho
 * padre: evita inanición mutua en el tope por despacho, previene doble envío
 * ante concurrencia/reintentos y conserva trazabilidad de ownership por
 * `(claimId, claimedAt)`.
 */
async function reserveCatalogShare(params: {
  organizationId: string;
  conversationId: string;
  dispatchId: string;
  shareKind: "item" | "pdf";
  targetKey: string;
  reenviar: boolean;
  now?: Date;
}): Promise<ShareReservation> {
  const db = getDb();
  const now = params.now ?? new Date();
  const staleCutoff = new Date(now.getTime() - CATALOG_SHARE_CLAIM_LEASE_MS);
  const recentCutoff = new Date(now.getTime() - CATALOG_SHARE_RECENT_WINDOW_MS);

  return db.transaction(async (tx) => {
    // Bloqueo breve por despacho para serializar tope + claim sin inanición mutua
    await tx.execute(
      sql`SELECT id FROM "dispatch" WHERE "organization_id" = ${params.organizationId} AND "id" = ${params.dispatchId} FOR UPDATE`
    );

    const whereKey = scoped(
      schema.brainCatalogShare.organizationId,
      params.organizationId,
      eq(schema.brainCatalogShare.dispatchId, params.dispatchId),
      eq(schema.brainCatalogShare.shareKind, params.shareKind),
      eq(schema.brainCatalogShare.targetKey, params.targetKey)
    );

    const [existing] = await tx
      .select({
        id: schema.brainCatalogShare.id,
        status: schema.brainCatalogShare.status,
        messageId: schema.brainCatalogShare.messageId,
        claimedAt: schema.brainCatalogShare.claimedAt,
      })
      .from(schema.brainCatalogShare)
      .where(whereKey)
      .limit(1);

    if (existing) {
      if (existing.status === "sent") {
        return {
          status: "already_sent",
          messageId: existing.messageId ?? "",
        };
      }
      if (existing.claimedAt >= staleCutoff) {
        return { status: "in_progress" };
      }
      // Lease vencido: retomamos atómicamente con un nuevo timestamp `now`
      const [taken] = await tx
        .update(schema.brainCatalogShare)
        .set({ claimedAt: now, updatedAt: now })
        .where(
          and(
            scoped(
              schema.brainCatalogShare.organizationId,
              params.organizationId,
              eq(schema.brainCatalogShare.id, existing.id)
            ),
            eq(schema.brainCatalogShare.status, "claimed"),
            lt(schema.brainCatalogShare.claimedAt, staleCutoff)
          )
        )
        .returning({
          id: schema.brainCatalogShare.id,
          claimedAt: schema.brainCatalogShare.claimedAt,
        });
      if (!taken) return { status: "in_progress" };
      return { status: "claimed", claimId: taken.id, claimedAt: taken.claimedAt };
    }

    // Límite por despacho (bajo lock del despacho: sin inanición mutua)
    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.brainCatalogShare)
      .where(
        and(
          scoped(
            schema.brainCatalogShare.organizationId,
            params.organizationId,
            eq(schema.brainCatalogShare.dispatchId, params.dispatchId)
          ),
          or(
            eq(schema.brainCatalogShare.status, "sent"),
            and(
              eq(schema.brainCatalogShare.status, "claimed"),
              gte(schema.brainCatalogShare.claimedAt, staleCutoff)
            )
          )
        )
      );
    if (Number(countRow?.count ?? 0) >= MAX_BRAIN_CATALOG_SHARES_PER_DISPATCH) {
      return { status: "dispatch_cap" };
    }

    // Deduplicación reciente (30 min en la misma conversación, salvo reenviar=true)
    if (!params.reenviar) {
      const [recent] = await tx
        .select({ id: schema.brainCatalogShare.id })
        .from(schema.brainCatalogShare)
        .where(
          scoped(
            schema.brainCatalogShare.organizationId,
            params.organizationId,
            eq(schema.brainCatalogShare.conversationId, params.conversationId),
            eq(schema.brainCatalogShare.shareKind, params.shareKind),
            eq(schema.brainCatalogShare.targetKey, params.targetKey),
            eq(schema.brainCatalogShare.status, "sent"),
            ne(schema.brainCatalogShare.dispatchId, params.dispatchId),
            gte(schema.brainCatalogShare.createdAt, recentCutoff)
          )
        )
        .limit(1);
      if (recent) return { status: "already_sent_recent" };
    }

    const [inserted] = await tx
      .insert(schema.brainCatalogShare)
      .values({
        id: newId("brainCatalogShare"),
        organizationId: params.organizationId,
        conversationId: params.conversationId,
        dispatchId: params.dispatchId,
        shareKind: params.shareKind,
        targetKey: params.targetKey,
        status: "claimed",
        messageId: null,
        claimedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning({
        id: schema.brainCatalogShare.id,
        claimedAt: schema.brainCatalogShare.claimedAt,
      });

    return {
      status: "claimed",
      claimId: inserted!.id,
      claimedAt: inserted!.claimedAt,
    };
  });
}

async function completeCatalogShare(
  organizationId: string,
  claimId: string,
  messageId: string
): Promise<void> {
  await getDb()
    .update(schema.brainCatalogShare)
    .set({
      status: "sent",
      messageId,
      updatedAt: new Date(),
    })
    .where(
      scoped(
        schema.brainCatalogShare.organizationId,
        organizationId,
        eq(schema.brainCatalogShare.id, claimId)
      )
    );
}

/**
 * Libera el lease SOLO si sigue perteneciendo a este intento (`claimedAt`),
 * evitando que un worker lento borre el lease de otro que tomó relevo tras expirar.
 */
async function releaseCatalogShareClaim(
  organizationId: string,
  claimId: string,
  claimedAt: Date
): Promise<void> {
  await getDb()
    .delete(schema.brainCatalogShare)
    .where(
      and(
        scoped(
          schema.brainCatalogShare.organizationId,
          organizationId,
          eq(schema.brainCatalogShare.id, claimId)
        ),
        eq(schema.brainCatalogShare.status, "claimed"),
        eq(schema.brainCatalogShare.claimedAt, claimedAt)
      )
    );
}

function errResult(
  status: 404 | 409 | 422 | 429 | 502,
  code: string,
  message: string,
  item?: {
    id: string;
    name: string;
    priceFormatted: string | null;
    url: string;
  }
): BrainCatalogShareResult {
  return {
    status,
    body: item ? { error: { code, message }, item } : { error: { code, message } },
  };
}

/**
 * Ejecuta un envío atómico de catálogo (ficha con imagen o PDF editorial) desde
 * Nea Agent usando reserva previa en `brain_catalog_share` para prevenir
 * duplicados ante concurrencia, reintentos y fallos parciales.
 */
export async function executeBrainCatalogShare(
  input: BrainCatalogShareRequest
): Promise<BrainCatalogShareResult> {
  const db = getDb();

  // 1. Conversación y aislamiento de tenant
  const [conv] = await db
    .select({
      channel: schema.conversation.channel,
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        input.organizationId,
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  if (!conv) {
    return errResult(404, "not_found", "Conversación no encontrada");
  }

  // 2. Despacho válido y pertenencia a conversación
  const despacho = await despachoDe(input.organizationId, input.dispatchId);
  if (!despacho) {
    return errResult(404, "dispatch_desconocido", "Despacho no encontrado");
  }
  if (despacho.conversationId !== input.conversationId) {
    return errResult(
      422,
      "conversacion_no_corresponde",
      "El despacho no pertenece a esa conversación"
    );
  }

  // 3. Despacho superado
  if (
    pideCallarSiSuperado({
      conversationId: input.conversationId,
      dispatchId: input.dispatchId,
      dropIfSuperseded: input.dropIfSuperseded,
      text: "",
    }) &&
    (await despachoSuperado(despacho))
  ) {
    return errResult(409, "dispatch_superado", MENSAJE_SUPERADO);
  }

  // 4. IA activa
  if (!conv.aiEnabled || conv.handoffAt) {
    return errResult(
      409,
      "ai_paused",
      "La IA está en pausa en esta conversación"
    );
  }

  // 5. Catálogo publicado
  if (!(await isOrganizationCatalogPublished(input.organizationId))) {
    return errResult(
      409,
      "catalog_unpublished",
      "El catálogo de esta organización no está publicado"
    );
  }

  // 6. Capacidad del canal por tipo de adjunto (imágenes vs documentos)
  const caps = capabilitiesFor(conv.channel);
  if (input.kind === "item" && !caps.outboundImages) {
    return errResult(
      422,
      "canal_sin_imagenes",
      `${caps.label} no admite el envío de imágenes desde el agente`
    );
  }
  if (input.kind === "pdf" && !caps.outboundDocuments) {
    return errResult(
      422,
      "canal_sin_documentos",
      `${caps.label} no admite el envío de documentos PDF desde el agente`
    );
  }

  // 6.5 Canonicalización de categoryIds para PDF antes de calcular targetKey
  let canonicalPdfCategoryIds: string[] = [];
  if (input.kind === "pdf") {
    const canon = await canonicalizePdfCategoryIds(
      input.organizationId,
      input.categoryIds
    );
    if (!canon.ok) {
      return errResult(
        422,
        "empty_catalog",
        "No hay elementos visibles en el catálogo para generar el PDF con la selección indicada"
      );
    }
    canonicalPdfCategoryIds = canon.categoryIds;
  }

  // 7-9. Reserva atómica + tope por despacho + dedup reciente (bajo lock del despacho)
  const targetKey =
    input.kind === "item"
      ? buildCatalogShareTargetKey({ kind: "item", itemId: input.itemId })
      : buildCatalogShareTargetKey({
          kind: "pdf",
          categoryIds: canonicalPdfCategoryIds,
        });

  const reservation = await reserveCatalogShare({
    organizationId: input.organizationId,
    conversationId: input.conversationId,
    dispatchId: input.dispatchId,
    shareKind: input.kind,
    targetKey,
    reenviar: input.reenviar === true,
  });

  if (reservation.status === "already_sent") {
    return {
      status: 200,
      body: {
        ok: true,
        messageId: reservation.messageId,
        status: "sent",
        deduplicated: true,
        kind: input.kind,
        label: input.kind === "item" ? "Ficha de catálogo" : "Catálogo PDF",
      },
    };
  }
  if (reservation.status === "in_progress") {
    return errResult(
      409,
      "share_in_progress",
      "Ya hay un envío en curso para este recurso del catálogo en el despacho actual"
    );
  }
  if (reservation.status === "dispatch_cap") {
    return errResult(
      409,
      "limite_por_despacho",
      "Ya se alcanzó el máximo de envíos de catálogo permitidos en este turno"
    );
  }
  if (reservation.status === "already_sent_recent") {
    return errResult(
      409,
      "ya_enviado",
      "Este recurso del catálogo ya fue enviado recientemente en esta conversación"
    );
  }

  const { claimId, claimedAt } = reservation;

  // 10. Preparación determinista del contenido (cualquier rechazo libera el lease)
  let mediaKind: "image" | "document";
  let file: { data: Buffer; mimeType: string; fileName?: string };
  let caption: string;
  let label: string;
  let itemUrl: string | undefined;
  let filename: string | undefined;
  let itemCount: number | undefined;

  try {
    const branding = await getBranding(input.organizationId);

    if (input.kind === "item") {
      const item = await getCatalogItem(input.organizationId, input.itemId);
      if (!item || !item.visible) {
        await releaseCatalogShareClaim(input.organizationId, claimId, claimedAt);
        return errResult(
          404,
          "item_not_found",
          "Elemento del catálogo no encontrado o no disponible"
        );
      }

      const region = getRegionProfile(branding.country, branding.locale);
      const currency = item.currency ?? branding.currency;
      const priceFormatted = formatMoneyCents(
        item.priceCents,
        currency,
        region.intlLocale
      );
      const baseUrl = getEnv().APP_BASE_URL;
      const canonicalUrl = buildCatalogUrl(baseUrl, input.slug, item.id);

      const cover = item.images[0];
      const rawBytes = cover
        ? await leerMedia(input.organizationId, cover.id).catch(() => null)
        : null;
      if (!cover || !rawBytes || rawBytes.byteLength === 0) {
        await releaseCatalogShareClaim(input.organizationId, claimId, claimedAt);
        return errResult(
          422,
          "item_without_image",
          "Este elemento del catálogo no tiene imagen de portada",
          {
            id: item.id,
            name: item.name,
            priceFormatted,
            url: canonicalUrl,
          }
        );
      }

      const normalized = await normalizeImageForChannel(
        rawBytes,
        cover.mimeType
      );
      mediaKind = "image";
      file = {
        data: normalized.data,
        mimeType: normalized.mimeType,
      };
      caption = formatCatalogItemShareText({
        item: {
          id: item.id,
          name: item.name,
          description: item.description,
          priceFormatted,
        },
        slug: input.slug,
        baseUrl,
        published: true,
        channel: conv.channel,
        forCaption: true,
        locale: branding.locale,
      });
      label = item.name;
      itemUrl = canonicalUrl;
    } else {
      const rl = checkRateLimit(
        `catalog-pdf:${input.organizationId}`,
        CATALOG_PDF_RATE_LIMIT
      );
      if (!rl.allowed) {
        await releaseCatalogShareClaim(input.organizationId, claimId, claimedAt);
        return errResult(
          429,
          "rate_limited",
          "Demasiadas generaciones de PDF seguidas. Espera unos segundos e inténtalo de nuevo."
        );
      }

      const generated = await generateCatalogPdf(input.organizationId, {
        categoryIds:
          canonicalPdfCategoryIds.length > 0
            ? canonicalPdfCategoryIds
            : undefined,
      });
      if (!generated) {
        await releaseCatalogShareClaim(input.organizationId, claimId, claimedAt);
        return errResult(
          422,
          "empty_catalog",
          "No hay elementos visibles en el catálogo para generar el PDF con la selección indicada"
        );
      }

      mediaKind = "document";
      file = {
        data: generated.buffer,
        mimeType: "application/pdf",
        fileName: generated.filename,
      };
      caption = formatCatalogPdfCaption({
        title: generated.title,
        categoryNames: generated.selectedCategoryNames,
        locale: branding.locale,
      });
      label =
        generated.selectedCategoryNames.length > 0
          ? `Catálogo PDF (${generated.selectedCategoryNames.join(", ")})`
          : "Catálogo PDF";
      filename = generated.filename;
      itemCount = generated.itemCount;
    }
  } catch (err) {
    // Error determinista ANTES de tocar el proveedor externo -> liberamos la reserva
    await releaseCatalogShareClaim(input.organizationId, claimId, claimedAt);
    if (err instanceof MediaValidationError) {
      return errResult(422, "invalid_media", err.message);
    }
    throw err;
  }

  // 11. Envío (sandbox isTest o canal real) y cierre atómico de la reserva
  if (conv.isTest) {
    let saved: { messageId: string };
    try {
      saved = await guardarMediaDePrueba({
        organizationId: input.organizationId,
        conversationId: input.conversationId,
        kind: mediaKind,
        file,
        caption,
      });
    } catch (err) {
      await releaseCatalogShareClaim(input.organizationId, claimId, claimedAt);
      throw err;
    }
    await completeCatalogShare(input.organizationId, claimId, saved.messageId);
    return {
      status: 201,
      body: {
        ok: true,
        messageId: saved.messageId,
        status: "sent",
        kind: input.kind,
        label,
        ...(itemUrl ? { url: itemUrl } : {}),
        ...(filename ? { filename } : {}),
        ...(itemCount !== undefined ? { itemCount } : {}),
      },
    };
  }

  try {
    const sent = await sendMediaMessage({
      conversationId: input.conversationId,
      organizationId: input.organizationId,
      file,
      caption,
      aiGenerated: true,
    });
    await completeCatalogShare(input.organizationId, claimId, sent.messageId);
    return {
      status: 201,
      body: {
        ok: true,
        messageId: sent.messageId,
        status: "sent",
        kind: input.kind,
        label,
        ...(itemUrl ? { url: itemUrl } : {}),
        ...(filename ? { filename } : {}),
        ...(itemCount !== undefined ? { itemCount } : {}),
      },
    };
  } catch (err) {
    if (shouldReleaseClaimOnError(err) || err instanceof MediaValidationError) {
      await releaseCatalogShareClaim(input.organizationId, claimId, claimedAt);
    }
    if (err instanceof IaPausadaEnEnvio) {
      return errResult(
        409,
        "ai_paused",
        "La IA está en pausa en esta conversación"
      );
    }
    if (err instanceof MediaValidationError) {
      return errResult(422, "invalid_media", err.message);
    }
    if (err instanceof SendError) {
      if (err.code === "window_closed") {
        return errResult(422, "fuera_de_ventana", err.message);
      }
      if (err.code === "sandbox_violation") {
        return errResult(409, "sandbox_violation", err.message);
      }
      if (err.code === "message_limit") {
        return errResult(409, "message_limit", err.message);
      }
      return errResult(502, "envio_fallido", err.message);
    }
    throw err;
  }
}
