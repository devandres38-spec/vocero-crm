import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { normalizeBranding, type Branding } from "@/lib/branding";
import { parseMetadata } from "@/lib/branding-metadata";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { formatMoneyCents } from "@/lib/money";
import {
  MAX_QUOTE_NOTES_LEN,
  MAX_QUOTE_TITLE_LEN,
  QuoteDomainError,
  buildQuotePublicUrl,
  calculateQuoteTotals,
  extractQuoteSettings,
  formatQuoteNumber,
  formatQuotePdfCaption,
  resolveQuoteStatus,
  validateQuoteCurrencyConsistency,
  type QuoteCounterScope,
  type QuoteEffectiveStatus,
  type QuoteStoredStatus,
} from "@/lib/quotes";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRegionProfile } from "@/lib/region";
import { MENSAJE_SUPERADO, pideCallarSiSuperado } from "@/server/bot/respuesta";
import { shouldReleaseClaimOnError } from "@/server/brains/idempotency";
import { isOrganizationCatalogPublished } from "@/server/catalog/store";
import { capabilitiesFor } from "@/server/channels/capabilities";
import { despachoDe, despachoSuperado } from "@/server/dispatch/outbox";
import { publish } from "@/server/events/bus";
import {
  IaPausadaEnEnvio,
  SendError,
  sendMediaMessage,
} from "@/server/inbox/send";
import { guardarMediaDePrueba } from "@/server/lab/sandbox";
import { QUOTE_PDF_RATE_LIMIT, generateQuotePdf } from "@/server/quotes/pdf";
import {
  QuoteStoreError,
  getQuoteById,
  markQuoteSent,
} from "@/server/quotes/store";
import { MediaValidationError } from "@/server/whatsapp/media";

/** Lease en curso para envíos externos (superior al timeout HTTP de 30 s). */
export const QUOTE_OP_CLAIM_LEASE_MS = 90_000;

/** Ventana de deduplicación reciente por conversación (salvo `reenviar: true`). */
export const QUOTE_OP_RECENT_WINDOW_MS = 30 * 60 * 1000;

/** Topes estrictos por despacho para evitar spam en un mismo turno. */
export const MAX_BRAIN_QUOTE_CREATES_PER_DISPATCH = 2;
export const MAX_BRAIN_QUOTE_PDFS_PER_DISPATCH = 2;

const QUOTE_URL_TOKEN_RE = /\/cotizacion\/([0-9a-f]{48})\b/g;

export type BrainQuoteLineSummary = {
  itemId: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  lineTotalFormatted: string;
};

export type BrainQuoteSummary = {
  id: string;
  number: string;
  status: QuoteStoredStatus;
  effectiveStatus: QuoteEffectiveStatus;
  title: string | null;
  currency: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  totalFormatted: string;
  validUntil: string | null;
  publicToken: string | null;
  publicUrl: string | null;
  replacesQuoteId: string | null;
  respondedAt: string | null;
  clientResponseNote: string | null;
  cancelReason: string | null;
  items: BrainQuoteLineSummary[];
};

export type BrainQuotesContext = {
  currency: string;
  defaultValidityDays: number;
  supportsDocuments: boolean;
  totalCount: number;
  recent: BrainQuoteSummary[];
};

export type BrainCreateQuoteInput = {
  dispatchId: string;
  conversationId: string;
  items: Array<{ itemId: string; quantity: number }>;
  title?: string | null;
  notes?: string | null;
  replaceQuoteId?: string | null;
  dropIfSuperseded?: boolean;
};

export type BrainCreateQuoteResult =
  | {
      status: 200 | 201;
      body: {
        ok: true;
        deduplicated?: boolean;
        quote: BrainQuoteSummary;
        pendingReplaceQuoteNumber?: string | null;
      };
    }
  | {
      status: 404 | 409 | 422;
      body: {
        error: { code: string; message: string };
        itemId?: string;
        itemName?: string;
      };
    };

export type BrainShareQuoteInput = {
  dispatchId: string;
  conversationId: string;
  quoteId: string;
  reenviar?: boolean;
  dropIfSuperseded?: boolean;
};

export type BrainShareQuoteResult =
  | {
      status: 200 | 201;
      body: {
        ok: true;
        deduplicated?: boolean;
        messageId: string;
        quoteId: string;
        number: string;
        publicUrl: string | null;
        status: QuoteEffectiveStatus;
      };
    }
  | {
      status: 404 | 409 | 422 | 429 | 502;
      body: {
        error: { code: string; message: string };
      };
    };

function cleanText(raw: string | null | undefined, maxLen: number): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function formatDateShort(date: Date | null, intlLocale: string): string | null {
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function buildCreateTargetKey(
  items: ReadonlyArray<{ itemId: string; quantity: number }>,
  replaceQuoteId?: string | null
): string {
  const aggregated = new Map<string, number>();
  for (const item of items) {
    const id = item.itemId.trim();
    aggregated.set(id, (aggregated.get(id) ?? 0) + item.quantity);
  }
  const canonical = [...aggregated.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, qty]) => `${id}:${qty}`)
    .join(",");
  const raw = `${canonical}|${replaceQuoteId?.trim() ?? ""}`;
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

function defaultValidUntilDate(days: number, now = new Date()): Date {
  const d = new Date(now.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCHours(23, 59, 59, 0);
  return d;
}

async function loadTenantQuoteConfig(organizationId: string) {
  const db = getDb();
  const [org] = await db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      metadata: schema.organization.metadata,
    })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);

  if (!org) return null;
  const meta = parseMetadata(org.metadata);
  const branding = normalizeBranding(
    (meta.branding as Partial<Branding> | undefined) ?? null
  );
  const region = getRegionProfile(branding.country);
  const settings = extractQuoteSettings(org.metadata);

  return {
    org,
    branding,
    region,
    settings,
    currency: branding.currency,
    issuerName: branding.name?.trim() || org.name,
  };
}

function serializeBrainQuote(
  row: typeof schema.quote.$inferSelect,
  items: Array<typeof schema.quoteItem.$inferSelect>,
  intlLocale: string,
  now = new Date()
): BrainQuoteSummary {
  const effectiveStatus = resolveQuoteStatus(row.status, row.validUntil, now);
  const publicUrl =
    row.status !== "draft" && row.publicToken
      ? buildQuotePublicUrl(getEnv().APP_BASE_URL, row.publicToken)
      : null;

  return {
    id: row.id,
    number: row.number,
    status: row.status,
    effectiveStatus,
    title: row.title,
    currency: row.currency,
    subtotalCents: row.subtotalCents,
    discountCents: row.discountCents,
    totalCents: row.totalCents,
    totalFormatted:
      formatMoneyCents(row.totalCents, row.currency, intlLocale) ??
      `${row.totalCents / 100} ${row.currency}`,
    validUntil: row.validUntil ? row.validUntil.toISOString().slice(0, 10) : null,
    publicToken: row.status !== "draft" ? row.publicToken : null,
    publicUrl,
    replacesQuoteId: row.replacesQuoteId ?? null,
    respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
    clientResponseNote: row.clientResponseNote,
    cancelReason: row.cancelReason,
    items: items.map((it) => ({
      itemId: it.catalogItemId,
      name: it.name,
      quantity: it.quantity,
      unitPriceCents: it.unitPriceCents,
      lineTotalCents: it.lineTotalCents,
      lineTotalFormatted:
        formatMoneyCents(it.lineTotalCents, row.currency, intlLocale) ??
        `${it.lineTotalCents / 100} ${row.currency}`,
    })),
  };
}

async function fetchBrainQuotesForConversation(
  organizationId: string,
  conv: { id: string; contactId: string; isTest: boolean },
  intlLocale: string,
  opts?: {
    q?: string;
    status?: QuoteEffectiveStatus | "all";
    limit?: number;
    offset?: number;
  }
): Promise<{ quotes: BrainQuoteSummary[]; totalCount: number }> {
  const db = getDb();
  const limit = Math.min(20, Math.max(1, opts?.limit ?? 10));
  const offset = Math.min(200, Math.max(0, opts?.offset ?? 0));

  // Aislamiento estricto: en isTest filtramos SOLO por conversationId para evitar
  // contaminación entre corridas del Laboratorio que reutilizan el contacto sintético.
  const scopeFilter = conv.isTest
    ? and(
        eq(schema.quote.isTest, true),
        eq(schema.quote.conversationId, conv.id),
        ne(schema.quote.status, "draft")
      )
    : and(
        eq(schema.quote.isTest, false),
        eq(schema.quote.contactId, conv.contactId),
        ne(schema.quote.status, "draft")
      );

  const rows = await db
    .select()
    .from(schema.quote)
    .where(scoped(schema.quote.organizationId, organizationId, scopeFilter))
    .orderBy(desc(schema.quote.createdAt))
    .limit(250);

  if (rows.length === 0) {
    return { quotes: [], totalCount: 0 };
  }

  const ids = rows.map((r) => r.id);
  const itemRows = await db
    .select()
    .from(schema.quoteItem)
    .where(
      scoped(
        schema.quoteItem.organizationId,
        organizationId,
        inArray(schema.quoteItem.quoteId, ids)
      )
    )
    .orderBy(asc(schema.quoteItem.position), asc(schema.quoteItem.createdAt));

  const itemsByQuote = new Map<string, Array<typeof schema.quoteItem.$inferSelect>>();
  for (const it of itemRows) {
    const arr = itemsByQuote.get(it.quoteId) ?? [];
    arr.push(it);
    itemsByQuote.set(it.quoteId, arr);
  }

  const now = new Date();
  const allDtos = rows.map((r) =>
    serializeBrainQuote(r, itemsByQuote.get(r.id) ?? [], intlLocale, now)
  );

  const qNorm = opts?.q ? normalizeSearch(opts.q) : "";
  const statusFilter =
    opts?.status && opts.status !== "all" ? opts.status : null;

  const filtered = allDtos.filter((q) => {
    if (statusFilter && q.effectiveStatus !== statusFilter) return false;
    if (!qNorm) return true;
    const haystack = normalizeSearch(
      [
        q.number,
        q.title ?? "",
        ...q.items.map((it) => it.name),
      ].join(" ")
    );
    return haystack.includes(qNorm);
  });

  return {
    quotes: filtered.slice(offset, offset + limit),
    totalCount: filtered.length,
  };
}

/**
 * Resumen compacto para `GET /api/brains/context`.
 * Devuelve `null` si el catálogo no está publicado, no hay ítems visibles con
 * precio o `quoteSettings.aiQuotesEnabled === false` (cero impacto en otros tenants).
 */
export async function getQuotesSummaryForBrain(
  organizationId: string,
  conversationId: string
): Promise<BrainQuotesContext | null> {
  const db = getDb();
  const [published, config, [conv], [pricedRow]] = await Promise.all([
    isOrganizationCatalogPublished(organizationId),
    loadTenantQuoteConfig(organizationId),
    db
      .select({
        id: schema.conversation.id,
        contactId: schema.conversation.contactId,
        channel: schema.conversation.channel,
        isTest: schema.conversation.isTest,
      })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.id, conversationId)
        )
      )
      .limit(1),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.catalogItem)
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          eq(schema.catalogItem.visible, true),
          isNotNull(schema.catalogItem.priceCents)
        )
      ),
  ]);

  if (!published || !config || !conv) return null;
  if (!config.settings.aiQuotesEnabled) return null;
  if ((pricedRow?.count ?? 0) === 0) return null;

  const caps = capabilitiesFor(conv.channel);
  const { quotes, totalCount } = await fetchBrainQuotesForConversation(
    organizationId,
    conv,
    config.region.intlLocale,
    { limit: 5, offset: 0 }
  );

  return {
    currency: config.currency,
    defaultValidityDays: config.settings.defaultValidityDays,
    supportsDocuments: caps.outboundDocuments,
    totalCount,
    recent: quotes,
  };
}

/**
 * Consulta bajo demanda para `GET /api/brains/quotes` (permite buscar
 * cotizaciones antiguas fuera de las últimas 5 sin inflar el contexto).
 */
export async function listQuotesForBrain(
  organizationId: string,
  conversationId: string,
  opts?: {
    q?: string;
    status?: QuoteEffectiveStatus | "all";
    limit?: number;
    offset?: number;
  }
): Promise<BrainQuoteSummary[] | null> {
  const published = await isOrganizationCatalogPublished(organizationId);
  if (!published) return null;

  const db = getDb();
  const [config, [conv]] = await Promise.all([
    loadTenantQuoteConfig(organizationId),
    db
      .select({
        id: schema.conversation.id,
        contactId: schema.conversation.contactId,
        isTest: schema.conversation.isTest,
      })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.id, conversationId)
        )
      )
      .limit(1),
  ]);

  if (!config || !config.settings.aiQuotesEnabled || !conv) return null;
  const { quotes } = await fetchBrainQuotesForConversation(
    organizationId,
    conv,
    config.region.intlLocale,
    opts
  );
  return quotes;
}

/**
 * Crea y emite atómicamente una cotización oficial (`issued`) desde el catálogo
 * publicado de la organización.
 *
 * - Prohibidos precios, descuentos o conceptos manuales desde el agente.
 * - Si viene `replaceQuoteId`, valida ownership y estado vigente (`issued`/`sent`)
 *   y vincula `replacesQuoteId` SIN anular aún la anterior (se anulará
 *   atómicamente al confirmarse la entrega de la nueva versión).
 * - Idempotencia atómica en `brain_quote_op` dentro de la misma transacción
 *   que inserta `quote` y `quote_item`.
 */
export async function createQuoteForBrain(
  organizationId: string,
  input: BrainCreateQuoteInput
): Promise<BrainCreateQuoteResult> {
  const db = getDb();
  const [conv] = await db
    .select({
      id: schema.conversation.id,
      contactId: schema.conversation.contactId,
      channel: schema.conversation.channel,
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  if (!conv) {
    return {
      status: 404,
      body: { error: { code: "not_found", message: "Conversación no encontrada." } },
    };
  }

  const despacho = await despachoDe(organizationId, input.dispatchId);
  if (!despacho) {
    return {
      status: 404,
      body: {
        error: { code: "dispatch_desconocido", message: "Despacho no encontrado." },
      },
    };
  }
  if (despacho.conversationId !== input.conversationId) {
    return {
      status: 422,
      body: {
        error: {
          code: "conversacion_no_corresponde",
          message: "El despacho no pertenece a esa conversación.",
        },
      },
    };
  }
  if (
    pideCallarSiSuperado({
      conversationId: input.conversationId,
      dispatchId: input.dispatchId,
      dropIfSuperseded: input.dropIfSuperseded,
      text: "",
    }) &&
    (await despachoSuperado(despacho))
  ) {
    return {
      status: 409,
      body: { error: { code: "dispatch_superado", message: MENSAJE_SUPERADO } },
    };
  }
  if (!conv.aiEnabled || conv.handoffAt) {
    return {
      status: 409,
      body: {
        error: {
          code: "ai_paused",
          message: "La IA está en pausa en esta conversación.",
        },
      },
    };
  }

  const [published, config, [contact]] = await Promise.all([
    isOrganizationCatalogPublished(organizationId),
    loadTenantQuoteConfig(organizationId),
    db
      .select({
        id: schema.contact.id,
        name: schema.contact.name,
        phone: schema.contact.phone,
      })
      .from(schema.contact)
      .where(
        scoped(
          schema.contact.organizationId,
          organizationId,
          eq(schema.contact.id, conv.contactId)
        )
      )
      .limit(1),
  ]);

  if (!published || !config || !config.settings.aiQuotesEnabled) {
    return {
      status: 409,
      body: {
        error: {
          code: "quotes_disabled",
          message: "Las cotizaciones asistidas por IA no están habilitadas.",
        },
      },
    };
  }
  if (!contact) {
    return {
      status: 404,
      body: { error: { code: "not_found", message: "Contacto no encontrado." } },
    };
  }

  // Validación estricta de ítems oficiales del catálogo (visible = true, priceCents !== null)
  const uniqueIds = [...new Set(input.items.map((i) => i.itemId.trim()))];
  const catalogRows = await db
    .select()
    .from(schema.catalogItem)
    .where(
      scoped(
        schema.catalogItem.organizationId,
        organizationId,
        inArray(schema.catalogItem.id, uniqueIds),
        eq(schema.catalogItem.visible, true)
      )
    );
  const catalogMap = new Map(catalogRows.map((r) => [r.id, r]));

  const resolvedLines: Array<{
    catalogItemId: string;
    kind: "product" | "service";
    name: string;
    description: string | null;
    quantity: number;
    unitPriceCents: number;
  }> = [];
  const itemCurrencies: Array<string | null> = [];

  for (const reqItem of input.items) {
    const cat = catalogMap.get(reqItem.itemId.trim());
    if (!cat) {
      return {
        status: 404,
        body: {
          error: {
            code: "item_not_found",
            message: "Uno de los elementos solicitados no está disponible en el catálogo.",
          },
          itemId: reqItem.itemId,
        },
      };
    }
    if (cat.priceCents === null) {
      return {
        status: 422,
        body: {
          error: {
            code: "item_without_price",
            message: `El elemento «${cat.name}» no tiene precio fijo definido; requiere revisión de un asesor.`,
          },
          itemId: cat.id,
          itemName: cat.name,
        },
      };
    }
    itemCurrencies.push(cat.currency ?? null);
    resolvedLines.push({
      catalogItemId: cat.id,
      kind: cat.kind,
      name: cat.name,
      description: cat.description,
      quantity: reqItem.quantity,
      unitPriceCents: cat.priceCents,
    });
  }

  let totals: ReturnType<typeof calculateQuoteTotals>;
  try {
    validateQuoteCurrencyConsistency(config.currency, itemCurrencies);
    totals = calculateQuoteTotals(resolvedLines, 0);
  } catch (err) {
    if (err instanceof QuoteDomainError) {
      return {
        status: 422,
        body: { error: { code: err.code, message: err.message } },
      };
    }
    throw err;
  }

  const requestedReplaceId = input.replaceQuoteId?.trim() || null;
  const now = new Date();
  const validUntil = defaultValidUntilDate(config.settings.defaultValidityDays, now);
  const title = cleanText(input.title, MAX_QUOTE_TITLE_LEN);
  const notes =
    input.notes !== undefined
      ? cleanText(input.notes, MAX_QUOTE_NOTES_LEN)
      : config.settings.defaultNotes;
  const scope: QuoteCounterScope = conv.isTest ? "test" : "live";

  // Transacción única atómica: lock conversation + dispatch → validar replaceQuoteId FOR UPDATE → idempotencia → quote + quote_item + brain_quote_op('done')
  const txOutcome = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT id FROM "conversation" WHERE "organization_id" = ${organizationId} AND "id" = ${conv.id} FOR UPDATE`
    );
    await tx.execute(
      sql`SELECT id FROM "dispatch" WHERE "organization_id" = ${organizationId} AND "id" = ${input.dispatchId} FOR UPDATE`
    );

    let pendingReplaceQuoteId: string | null = null;
    let pendingReplaceQuoteNumber: string | null = null;
    if (requestedReplaceId) {
      await tx.execute(
        sql`SELECT id FROM "quote" WHERE "organization_id" = ${organizationId} AND "id" = ${requestedReplaceId} FOR UPDATE`
      );
      const [oldQuote] = await tx
        .select()
        .from(schema.quote)
        .where(
          scoped(
            schema.quote.organizationId,
            organizationId,
            eq(schema.quote.id, requestedReplaceId)
          )
        )
        .limit(1);

      if (
        !oldQuote ||
        oldQuote.contactId !== conv.contactId ||
        oldQuote.isTest !== conv.isTest ||
        (conv.isTest && oldQuote.conversationId !== conv.id) ||
        oldQuote.status === "draft"
      ) {
        return { kind: "replace_not_found" as const };
      }

      const effOldStatus = resolveQuoteStatus(
        oldQuote.status,
        oldQuote.validUntil,
        now
      );
      if (effOldStatus === "accepted" || effOldStatus === "rejected") {
        return {
          kind: "replace_responded" as const,
          number: oldQuote.number,
          status: effOldStatus,
        };
      }
      if (effOldStatus === "cancelled") {
        return {
          kind: "replace_cancelled" as const,
          number: oldQuote.number,
        };
      }
      if (effOldStatus === "issued" || effOldStatus === "sent") {
        pendingReplaceQuoteId = oldQuote.id;
        pendingReplaceQuoteNumber = oldQuote.number;
      }
    }

    const targetKey = buildCreateTargetKey(input.items, pendingReplaceQuoteId);

    const [existingOp] = await tx
      .select()
      .from(schema.brainQuoteOp)
      .where(
        scoped(
          schema.brainQuoteOp.organizationId,
          organizationId,
          eq(schema.brainQuoteOp.dispatchId, input.dispatchId),
          eq(schema.brainQuoteOp.opKind, "create"),
          eq(schema.brainQuoteOp.targetKey, targetKey)
        )
      )
      .limit(1);

    if (existingOp?.status === "done" && existingOp.quoteId) {
      return {
        kind: "dedup" as const,
        quoteId: existingOp.quoteId,
        pendingReplaceQuoteNumber,
      };
    }

    const dispatchCountRows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.brainQuoteOp)
      .where(
        scoped(
          schema.brainQuoteOp.organizationId,
          organizationId,
          eq(schema.brainQuoteOp.dispatchId, input.dispatchId),
          eq(schema.brainQuoteOp.opKind, "create")
        )
      );
    if ((dispatchCountRows[0]?.count ?? 0) >= MAX_BRAIN_QUOTE_CREATES_PER_DISPATCH) {
      return { kind: "cap" as const };
    }

    // Deduplicación reciente (30 min) para misma combinación exacta en la conversación
    const recentCutoff = new Date(now.getTime() - QUOTE_OP_RECENT_WINDOW_MS);
    const [recentOp] = await tx
      .select()
      .from(schema.brainQuoteOp)
      .where(
        scoped(
          schema.brainQuoteOp.organizationId,
          organizationId,
          eq(schema.brainQuoteOp.conversationId, conv.id),
          eq(schema.brainQuoteOp.opKind, "create"),
          eq(schema.brainQuoteOp.targetKey, targetKey),
          eq(schema.brainQuoteOp.status, "done"),
          gte(schema.brainQuoteOp.createdAt, recentCutoff)
        )
      )
      .orderBy(desc(schema.brainQuoteOp.createdAt))
      .limit(1);

    if (recentOp?.quoteId) {
      const [recentQuote] = await tx
        .select({
          id: schema.quote.id,
          status: schema.quote.status,
          validUntil: schema.quote.validUntil,
        })
        .from(schema.quote)
        .where(
          scoped(
            schema.quote.organizationId,
            organizationId,
            eq(schema.quote.id, recentOp.quoteId)
          )
        )
        .limit(1);
      if (
        recentQuote &&
        (recentQuote.status === "issued" || recentQuote.status === "sent") &&
        resolveQuoteStatus(recentQuote.status, recentQuote.validUntil, now) !==
          "expired"
      ) {
        return {
          kind: "dedup" as const,
          quoteId: recentQuote.id,
          pendingReplaceQuoteNumber,
        };
      }
    }

    const counterRows = await tx.execute<{ last_number: number }>(sql`
      INSERT INTO quote_counter (organization_id, scope, last_number, updated_at)
      VALUES (${organizationId}, ${scope}, 1, now())
      ON CONFLICT (organization_id, scope)
      DO UPDATE SET last_number = quote_counter.last_number + 1, updated_at = now()
      RETURNING last_number
    `);
    const sequenceNumber = Number(counterRows[0]?.last_number ?? 1);
    const number = formatQuoteNumber(
      config.settings.prefix,
      sequenceNumber,
      conv.isTest
    );

    const quoteId = newId("quote");
    const publicToken = randomBytes(24).toString("hex");

    const [created] = await tx
      .insert(schema.quote)
      .values({
        id: quoteId,
        organizationId,
        contactId: contact.id,
        conversationId: conv.id,
        replacesQuoteId: pendingReplaceQuoteId,
        isTest: conv.isTest,
        number,
        sequenceNumber,
        publicToken,
        status: "issued",
        origin: "ai",
        createdByUserId: null,
        currency: config.currency,
        title,
        subtotalCents: totals.subtotalCents,
        discountCents: 0,
        totalCents: totals.totalCents,
        validUntil,
        notes,
        terms: config.settings.defaultTerms,
        contactNameSnapshot: contact.name?.trim() || contact.phone || "Cliente",
        contactPhoneSnapshot: contact.phone,
        issuerNameSnapshot: config.issuerName,
        issuedAt: now,
        sentAt: null,
        viewedAt: null,
        respondedAt: null,
        clientResponseNote: null,
        cancelledAt: null,
        cancelReason: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!created) {
      throw new Error("No se pudo insertar la cotización.");
    }

    const insertedItems = await tx
      .insert(schema.quoteItem)
      .values(
        resolvedLines.map((line, idx) => ({
          id: newId("quoteItem"),
          organizationId,
          quoteId: created.id,
          catalogItemId: line.catalogItemId,
          kind: line.kind,
          name: line.name,
          description: line.description,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          lineTotalCents: totals.items[idx]!.lineTotalCents,
          position: idx,
          createdAt: now,
        }))
      )
      .returning();

    await tx
      .insert(schema.brainQuoteOp)
      .values({
        id: newId("brainQuoteOp"),
        organizationId,
        conversationId: conv.id,
        dispatchId: input.dispatchId,
        opKind: "create",
        targetKey,
        status: "done",
        quoteId: created.id,
        messageId: null,
        claimedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.brainQuoteOp.organizationId,
          schema.brainQuoteOp.dispatchId,
          schema.brainQuoteOp.opKind,
          schema.brainQuoteOp.targetKey,
        ],
        set: {
          status: "done",
          quoteId: created.id,
          updatedAt: now,
        },
      });

    return {
      kind: "created" as const,
      created,
      insertedItems,
      pendingReplaceQuoteNumber,
    };
  });

  if (txOutcome.kind === "replace_not_found") {
    return {
      status: 404,
      body: {
        error: {
          code: "quote_not_found",
          message: "La cotización indicada para reemplazar no existe para este cliente.",
        },
      },
    };
  }
  if (txOutcome.kind === "replace_responded") {
    return {
      status: 409,
      body: {
        error: {
          code: "quote_already_responded",
          message: `La cotización ${txOutcome.number} ya fue ${txOutcome.status === "accepted" ? "aceptada" : "rechazada"} y no puede reemplazarse.`,
        },
      },
    };
  }
  if (txOutcome.kind === "replace_cancelled") {
    return {
      status: 409,
      body: {
        error: {
          code: "quote_cancelled",
          message: `La cotización ${txOutcome.number} ya está anulada y no puede reemplazarse.`,
        },
      },
    };
  }

  const pendingReplaceQuoteNumber =
    txOutcome.kind === "created" || txOutcome.kind === "dedup"
      ? txOutcome.pendingReplaceQuoteNumber
      : null;

  if (txOutcome.kind === "cap") {
    return {
      status: 409,
      body: {
        error: {
          code: "too_many_quotes",
          message: "Ya se alcanzó el máximo de cotizaciones permitidas en este turno.",
        },
      },
    };
  }

  if (txOutcome.kind === "dedup") {
    const [qRow] = await db
      .select()
      .from(schema.quote)
      .where(
        scoped(
          schema.quote.organizationId,
          organizationId,
          eq(schema.quote.id, txOutcome.quoteId)
        )
      )
      .limit(1);
    const qItems = await db
      .select()
      .from(schema.quoteItem)
      .where(
        scoped(
          schema.quoteItem.organizationId,
          organizationId,
          eq(schema.quoteItem.quoteId, txOutcome.quoteId)
        )
      )
      .orderBy(asc(schema.quoteItem.position));

    if (!qRow) {
      return {
        status: 404,
        body: { error: { code: "quote_not_found", message: "Cotización no encontrada." } },
      };
    }

    return {
      status: 200,
      body: {
        ok: true,
        deduplicated: true,
        quote: serializeBrainQuote(qRow, qItems, config.region.intlLocale, now),
        pendingReplaceQuoteNumber,
      },
    };
  }

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: txOutcome.created.id,
      contactId: txOutcome.created.contactId,
      conversationId: txOutcome.created.conversationId,
    },
  });

  return {
    status: 201,
    body: {
      ok: true,
      quote: serializeBrainQuote(
        txOutcome.created,
        txOutcome.insertedItems,
        config.region.intlLocale,
        now
      ),
      pendingReplaceQuoteNumber,
    },
  };
}

type PdfReservation =
  | { status: "claimed"; claimId: string; claimedAt: Date }
  | { status: "already_sent"; messageId: string }
  | { status: "in_progress" }
  | { status: "delivery_uncertain" }
  | { status: "dispatch_cap" }
  | { status: "already_sent_recent" };

async function reserveQuotePdfOp(input: {
  organizationId: string;
  conversationId: string;
  dispatchId: string;
  quoteId: string;
  reenviar: boolean;
}): Promise<PdfReservation> {
  const db = getDb();
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - QUOTE_OP_CLAIM_LEASE_MS);
  const recentCutoff = new Date(now.getTime() - QUOTE_OP_RECENT_WINDOW_MS);

  return db.transaction(async (tx) => {
    // Bloqueo en orden estable conversation → dispatch para serializar concurrencia
    // entre despachos distintos o reintentos simultáneos del mismo despacho.
    await tx.execute(
      sql`SELECT id FROM "conversation" WHERE "organization_id" = ${input.organizationId} AND "id" = ${input.conversationId} FOR UPDATE`
    );
    await tx.execute(
      sql`SELECT id FROM "dispatch" WHERE "organization_id" = ${input.organizationId} AND "id" = ${input.dispatchId} FOR UPDATE`
    );

    // 1. Revisar si ya existe operación para este mismo dispatchId + quoteId
    const [existing] = await tx
      .select()
      .from(schema.brainQuoteOp)
      .where(
        scoped(
          schema.brainQuoteOp.organizationId,
          input.organizationId,
          eq(schema.brainQuoteOp.dispatchId, input.dispatchId),
          eq(schema.brainQuoteOp.opKind, "pdf"),
          eq(schema.brainQuoteOp.targetKey, input.quoteId)
        )
      )
      .limit(1);

    if (existing) {
      if (existing.status === "done") {
        return { status: "already_sent", messageId: existing.messageId ?? "" };
      }
      if (existing.status === "ambiguous") {
        return { status: "delivery_uncertain" };
      }
      // `claimed` vigente → en curso
      if (existing.claimedAt.getTime() >= staleCutoff.getTime()) {
        return { status: "in_progress" };
      }
      // Fail-closed contra duplicados: un lease `claimed` expirado en envío externo
      // NO se reenvía a ciegas; degrada a `ambiguous` exigiendo confirmación explícita.
      await tx
        .update(schema.brainQuoteOp)
        .set({ status: "ambiguous", updatedAt: now })
        .where(
          scoped(
            schema.brainQuoteOp.organizationId,
            input.organizationId,
            eq(schema.brainQuoteOp.id, existing.id)
          )
        );
      return { status: "delivery_uncertain" };
    }

    // 2. Revisar historial reciente (30 min) en la misma conversación para este quoteId
    const recentOps = await tx
      .select()
      .from(schema.brainQuoteOp)
      .where(
        scoped(
          schema.brainQuoteOp.organizationId,
          input.organizationId,
          eq(schema.brainQuoteOp.conversationId, input.conversationId),
          eq(schema.brainQuoteOp.opKind, "pdf"),
          eq(schema.brainQuoteOp.targetKey, input.quoteId),
          gte(schema.brainQuoteOp.createdAt, recentCutoff)
        )
      )
      .orderBy(desc(schema.brainQuoteOp.createdAt))
      .limit(5);

    for (const op of recentOps) {
      if (op.status === "claimed") {
        if (op.claimedAt.getTime() >= staleCutoff.getTime()) {
          return { status: "in_progress" };
        }
        // Degradar lease expirado de otro despacho a ambiguous
        await tx
          .update(schema.brainQuoteOp)
          .set({ status: "ambiguous", updatedAt: now })
          .where(
            scoped(
              schema.brainQuoteOp.organizationId,
              input.organizationId,
              eq(schema.brainQuoteOp.id, op.id)
            )
          );
        if (!input.reenviar) {
          return { status: "delivery_uncertain" };
        }
      } else if (op.status === "ambiguous" && !input.reenviar) {
        return { status: "delivery_uncertain" };
      } else if (op.status === "done" && !input.reenviar) {
        return { status: "already_sent_recent" };
      }
    }

    // 3. Tope por despacho
    const [capRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.brainQuoteOp)
      .where(
        scoped(
          schema.brainQuoteOp.organizationId,
          input.organizationId,
          eq(schema.brainQuoteOp.dispatchId, input.dispatchId),
          eq(schema.brainQuoteOp.opKind, "pdf")
        )
      );
    if ((capRow?.count ?? 0) >= MAX_BRAIN_QUOTE_PDFS_PER_DISPATCH) {
      return { status: "dispatch_cap" };
    }

    // 4. Reservar atómicamente
    const claimId = newId("brainQuoteOp");
    await tx.insert(schema.brainQuoteOp).values({
      id: claimId,
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      dispatchId: input.dispatchId,
      opKind: "pdf",
      targetKey: input.quoteId,
      status: "claimed",
      quoteId: input.quoteId,
      messageId: null,
      claimedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    return { status: "claimed", claimId, claimedAt: now };
  });
}

async function releasePdfClaim(
  organizationId: string,
  claimId: string,
  claimedAt: Date
): Promise<void> {
  await getDb()
    .delete(schema.brainQuoteOp)
    .where(
      scoped(
        schema.brainQuoteOp.organizationId,
        organizationId,
        eq(schema.brainQuoteOp.id, claimId),
        eq(schema.brainQuoteOp.status, "claimed"),
        eq(schema.brainQuoteOp.claimedAt, claimedAt)
      )
    );
}

async function markPdfClaimAmbiguous(
  organizationId: string,
  claimId: string,
  claimedAt: Date
): Promise<void> {
  await getDb()
    .update(schema.brainQuoteOp)
    .set({ status: "ambiguous", updatedAt: new Date() })
    .where(
      scoped(
        schema.brainQuoteOp.organizationId,
        organizationId,
        eq(schema.brainQuoteOp.id, claimId),
        eq(schema.brainQuoteOp.status, "claimed"),
        eq(schema.brainQuoteOp.claimedAt, claimedAt)
      )
    );
}

async function completePdfClaim(
  organizationId: string,
  claimId: string,
  messageId: string
): Promise<void> {
  await getDb()
    .update(schema.brainQuoteOp)
    .set({ status: "done", messageId, updatedAt: new Date() })
    .where(
      scoped(
        schema.brainQuoteOp.organizationId,
        organizationId,
        eq(schema.brainQuoteOp.id, claimId)
      )
    );
}

/**
 * Genera y envía el PDF editorial de una cotización ya emitida por Nea.
 *
 * - Solo promueve la cotización a `sent` (y anula atómicamente `replacesQuoteId`)
 *   después de confirmarse la entrega del PDF.
 * - Nunca pausa la IA (`aiGenerated: true` / `guardarMediaDePrueba`).
 * - Idempotencia fail-closed: fallos ambiguos y leases expirados marcan `ambiguous`
 *   y devuelven `409 delivery_uncertain` para impedir duplicados.
 */
export async function shareQuotePdfForBrain(
  organizationId: string,
  input: BrainShareQuoteInput
): Promise<BrainShareQuoteResult> {
  const db = getDb();
  const [conv] = await db
    .select({
      id: schema.conversation.id,
      contactId: schema.conversation.contactId,
      channel: schema.conversation.channel,
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  if (!conv) {
    return {
      status: 404,
      body: { error: { code: "not_found", message: "Conversación no encontrada." } },
    };
  }

  const despacho = await despachoDe(organizationId, input.dispatchId);
  if (!despacho) {
    return {
      status: 404,
      body: {
        error: { code: "dispatch_desconocido", message: "Despacho no encontrado." },
      },
    };
  }
  if (despacho.conversationId !== input.conversationId) {
    return {
      status: 422,
      body: {
        error: {
          code: "conversacion_no_corresponde",
          message: "El despacho no pertenece a esa conversación.",
        },
      },
    };
  }
  if (
    pideCallarSiSuperado({
      conversationId: input.conversationId,
      dispatchId: input.dispatchId,
      dropIfSuperseded: input.dropIfSuperseded,
      text: "",
    }) &&
    (await despachoSuperado(despacho))
  ) {
    return {
      status: 409,
      body: { error: { code: "dispatch_superado", message: MENSAJE_SUPERADO } },
    };
  }
  if (!conv.aiEnabled || conv.handoffAt) {
    return {
      status: 409,
      body: {
        error: {
          code: "ai_paused",
          message: "La IA está en pausa en esta conversación.",
        },
      },
    };
  }

  const [published, config] = await Promise.all([
    isOrganizationCatalogPublished(organizationId),
    loadTenantQuoteConfig(organizationId),
  ]);
  if (!published || !config || !config.settings.aiQuotesEnabled) {
    return {
      status: 409,
      body: {
        error: {
          code: "quotes_disabled",
          message: "Las cotizaciones asistidas por IA no están habilitadas.",
        },
      },
    };
  }

  const caps = capabilitiesFor(conv.channel);
  if (!caps.outboundDocuments) {
    return {
      status: 422,
      body: {
        error: {
          code: "canal_sin_documentos",
          message:
            "Este canal no permite enviar documentos PDF; comparte el enlace web privado de la cotización.",
        },
      },
    };
  }

  const quote = await getQuoteById(organizationId, input.quoteId);
  if (
    !quote ||
    quote.status === "draft" ||
    quote.contactId !== conv.contactId ||
    quote.isTest !== conv.isTest ||
    (conv.isTest && quote.conversationId !== conv.id)
  ) {
    return {
      status: 404,
      body: { error: { code: "quote_not_found", message: "Cotización no encontrada." } },
    };
  }
  if (quote.effectiveStatus === "cancelled") {
    return {
      status: 409,
      body: {
        error: {
          code: "quote_cancelled",
          message: "La cotización está anulada y no puede enviarse.",
        },
      },
    };
  }
  if (quote.effectiveStatus === "expired") {
    return {
      status: 409,
      body: {
        error: {
          code: "quote_expired",
          message: "La cotización está vencida; genera una nueva vigente.",
        },
      },
    };
  }
  if (
    quote.effectiveStatus === "accepted" ||
    quote.effectiveStatus === "rejected"
  ) {
    return {
      status: 409,
      body: {
        error: {
          code: "quote_already_responded",
          message: "La cotización ya recibió una respuesta final del cliente.",
        },
      },
    };
  }

  const reservation = await reserveQuotePdfOp({
    organizationId,
    conversationId: conv.id,
    dispatchId: input.dispatchId,
    quoteId: quote.id,
    reenviar: Boolean(input.reenviar),
  });

  if (reservation.status === "already_sent") {
    return {
      status: 200,
      body: {
        ok: true,
        deduplicated: true,
        messageId: reservation.messageId,
        quoteId: quote.id,
        number: quote.number,
        publicUrl: quote.publicUrl,
        status: "sent",
      },
    };
  }
  if (reservation.status === "in_progress") {
    return {
      status: 409,
      body: {
        error: {
          code: "share_in_progress",
          message: "El envío de esta cotización ya está en curso.",
        },
      },
    };
  }
  if (reservation.status === "delivery_uncertain") {
    return {
      status: 409,
      body: {
        error: {
          code: "delivery_uncertain",
          message:
            "El intento anterior terminó con resultado incierto; no reenviamos automáticamente para evitar duplicados. Solo reenvía con reenviar=true si el cliente confirma que no recibió el PDF.",
        },
      },
    };
  }
  if (reservation.status === "already_sent_recent") {
    return {
      status: 409,
      body: {
        error: {
          code: "ya_enviado",
          message:
            "Esta cotización en PDF ya se envió hace poco en esta conversación.",
        },
      },
    };
  }
  if (reservation.status === "dispatch_cap") {
    return {
      status: 409,
      body: {
        error: {
          code: "too_many_shares",
          message: "Se alcanzó el máximo de PDFs de cotización en este turno.",
        },
      },
    };
  }

  // Preparación determinista del PDF antes de tocar el transporte externo
  const rl = checkRateLimit(
    `quote-pdf:${organizationId}`,
    QUOTE_PDF_RATE_LIMIT
  );
  if (!rl.allowed) {
    await releasePdfClaim(
      organizationId,
      reservation.claimId,
      reservation.claimedAt
    );
    return {
      status: 429,
      body: {
        error: {
          code: "rate_limited",
          message: "Demasiadas generaciones de PDF seguidas.",
        },
      },
    };
  }

  let generated: Awaited<ReturnType<typeof generateQuotePdf>>;
  try {
    generated = await generateQuotePdf(organizationId, quote.id);
  } catch (err) {
    await releasePdfClaim(
      organizationId,
      reservation.claimId,
      reservation.claimedAt
    );
    throw err;
  }

  if (!generated || !quote.publicUrl) {
    await releasePdfClaim(
      organizationId,
      reservation.claimId,
      reservation.claimedAt
    );
    return {
      status: 404,
      body: { error: { code: "quote_not_found", message: "Cotización no encontrada." } },
    };
  }

  const totalFormatted =
    formatMoneyCents(quote.totalCents, quote.currency, config.region.intlLocale) ??
    `${quote.totalCents / 100} ${quote.currency}`;
  const validUntilFormatted = formatDateShort(
    quote.validUntil,
    config.region.intlLocale
  );
  const caption = formatQuotePdfCaption({
    number: quote.number,
    title: quote.title,
    totalFormatted,
    validUntilFormatted,
    publicUrl: quote.publicUrl,
  });

  // Sandbox isTest: guarda en BD/medios sin tocar Graph API
  if (conv.isTest) {
    let savedMessageId: string;
    try {
      const saved = await guardarMediaDePrueba({
        organizationId,
        conversationId: conv.id,
        kind: "document",
        file: {
          data: generated.buffer,
          mimeType: "application/pdf",
          fileName: generated.filename,
        },
        caption,
      });
      savedMessageId = saved.messageId;
    } catch (err) {
      await releasePdfClaim(
        organizationId,
        reservation.claimId,
        reservation.claimedAt
      );
      throw err;
    }

    await completePdfClaim(
      organizationId,
      reservation.claimId,
      savedMessageId
    ).catch((err) =>
      console.error("[brains-quotes] completePdfClaim (test) falló tras entrega:", err)
    );
    let finalStatus: QuoteEffectiveStatus = "sent";
    try {
      await markQuoteSent(organizationId, quote.id, { conversationId: conv.id });
    } catch (err) {
      console.warn("[brains-quotes] markQuoteSent (test) omitido tras entrega:", err);
      finalStatus = quote.effectiveStatus;
    }
    return {
      status: 201,
      body: {
        ok: true,
        messageId: savedMessageId,
        quoteId: quote.id,
        number: quote.number,
        publicUrl: quote.publicUrl,
        status: finalStatus,
      },
    };
  }

  // Canal real (WhatsApp): envío con aiGenerated=true (sin pausar IA)
  let sentMessageId: string;
  try {
    const sent = await sendMediaMessage({
      conversationId: conv.id,
      organizationId,
      file: {
        data: generated.buffer,
        mimeType: "application/pdf",
        fileName: generated.filename,
      },
      caption,
      aiGenerated: true,
    });
    sentMessageId = sent.messageId;
  } catch (err) {
    if (shouldReleaseClaimOnError(err) || err instanceof MediaValidationError) {
      await releasePdfClaim(
        organizationId,
        reservation.claimId,
        reservation.claimedAt
      );
    } else {
      // Fallo ambiguo de red o proveedor: marcar `ambiguous` (fail-closed contra duplicados)
      await markPdfClaimAmbiguous(
        organizationId,
        reservation.claimId,
        reservation.claimedAt
      );
    }

    if (err instanceof IaPausadaEnEnvio) {
      return {
        status: 409,
        body: {
          error: {
            code: "ai_paused",
            message: "La IA está en pausa en esta conversación.",
          },
        },
      };
    }
    if (err instanceof MediaValidationError) {
      return {
        status: 422,
        body: { error: { code: err.code, message: err.message } },
      };
    }
    if (err instanceof SendError) {
      if (err.code === "window_closed") {
        return {
          status: 422,
          body: { error: { code: "fuera_de_ventana", message: err.message } },
        };
      }
      if (
        err.code === "sandbox_violation" ||
        err.code === "message_limit" ||
        err.code === "not_connected" ||
        err.code === "reconnect_required"
      ) {
        return {
          status: 409,
          body: { error: { code: err.code, message: err.message } },
        };
      }
      return {
        status: 502,
        body: { error: { code: err.code, message: err.message } },
      };
    }
    if (err instanceof QuoteStoreError) {
      return {
        status: err.status === 404 ? 404 : err.status === 422 ? 422 : 409,
        body: { error: { code: err.code, message: err.message } },
      };
    }
    throw err;
  }

  await completePdfClaim(
    organizationId,
    reservation.claimId,
    sentMessageId
  ).catch((err) =>
    console.error("[brains-quotes] completePdfClaim falló tras entrega confirmada:", err)
  );
  let finalStatus: QuoteEffectiveStatus = "sent";
  try {
    await markQuoteSent(organizationId, quote.id, { conversationId: conv.id });
  } catch (err) {
    console.warn("[brains-quotes] markQuoteSent omitido tras entrega confirmada:", err);
    finalStatus = quote.effectiveStatus;
  }
  return {
    status: 201,
    body: {
      ok: true,
      messageId: sentMessageId,
      quoteId: quote.id,
      number: quote.number,
      publicUrl: quote.publicUrl,
      status: finalStatus,
    },
  };
}

/**
 * Tras confirmar la entrega de un mensaje de texto (`POST /api/brains/messages`),
 * detecta enlaces privados `/cotizacion/<token>` incluidos en el texto y promueve
 * a `sent` (disparando también cualquier reemplazo seguro pendiente) las
 * cotizaciones `issued` de esa conversación (o del contacto en live).
 * Best-effort: nunca falla ni revierte una entrega ya confirmada.
 */
export async function markIssuedQuotesDeliveredInText(
  organizationId: string,
  conversationId: string,
  text: string
): Promise<number> {
  const tokens = [
    ...new Set(
      [...text.matchAll(QUOTE_URL_TOKEN_RE)]
        .map((m) => m[1])
        .filter((t): t is string => Boolean(t))
    ),
  ];
  if (tokens.length === 0) return 0;

  try {
    const db = getDb();
    const [conv] = await db
      .select({
        contactId: schema.conversation.contactId,
        isTest: schema.conversation.isTest,
      })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.id, conversationId)
        )
      )
      .limit(1);
    if (!conv) return 0;

    const scopeCond = conv.isTest
      ? and(
          eq(schema.quote.conversationId, conversationId),
          eq(schema.quote.isTest, true)
        )
      : and(
          eq(schema.quote.contactId, conv.contactId),
          eq(schema.quote.isTest, false)
        );

    const rows = await db
      .select({ id: schema.quote.id })
      .from(schema.quote)
      .where(
        scoped(
          schema.quote.organizationId,
          organizationId,
          scopeCond,
          eq(schema.quote.status, "issued"),
          inArray(schema.quote.publicToken, tokens)
        )
      );

    let promoted = 0;
    for (const row of rows) {
      try {
        await markQuoteSent(organizationId, row.id, { conversationId });
        promoted += 1;
      } catch {
        // Si expiró o cambió de estado en paralelo, omitir sin romper la entrega del mensaje.
      }
    }
    return promoted;
  } catch (err) {
    console.error("[brains-quotes] markIssuedQuotesDeliveredInText best-effort error:", err);
    return 0;
  }
}
