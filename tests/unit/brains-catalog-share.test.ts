import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { resetRateLimit } from "@/lib/rate-limit";
import { credencialDerivada } from "@/server/brains/auth";
import {
  addCatalogImage,
  createCatalogCategory,
  createCatalogItem,
  deleteCatalogItem,
  updateCatalogAppearance,
} from "@/server/catalog/store";
import { SendError } from "@/server/inbox/send";

const { sendMediaMock } = vi.hoisted(() => ({
  sendMediaMock: vi.fn(),
}));

vi.mock("@/server/inbox/send", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/inbox/send")>();
  return {
    ...actual,
    sendMediaMessage: (...args: unknown[]) => sendMediaMock(...args),
  };
});

import { POST as brainCatalogSharePost } from "@/app/api/brains/catalog/share/route";

function loadLocalEnvIfPresent(): void {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed
      .slice(eqIdx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

loadLocalEnvIfPresent();

const HAS_DB = Boolean(process.env.DATABASE_URL);
const TEST_BOT_SECRET =
  process.env.BOT_API_KEY && process.env.BOT_API_KEY.length >= 16
    ? process.env.BOT_API_KEY
    : "test-brain-secret-for-catalog-share-123456";

describe.skipIf(!HAS_DB)("POST /api/brains/catalog/share", () => {
  const orgAId = newId("organization");
  const orgBId = newId("organization");
  const slugA = `bcs-org-a-${Date.now()}`;
  const slugB = `bcs-org-b-${Date.now()}`;

  let originalBotKey: string | undefined;
  let pngBytes: Buffer;
  let webpBytes: Buffer;

  let catConsultasId = "";
  let catProductosId = "";
  let itemPngId = "";
  let itemWebpId = "";
  let itemNoImgId = "";
  let itemHiddenId = "";
  let itemOrgBId = "";

  let contactAId = "";
  let convWaId = "";
  let convIgId = "";
  let convTestId = "";
  let convPausedId = "";

  beforeAll(async () => {
    originalBotKey = process.env.BOT_API_KEY;
    process.env.BOT_API_KEY = TEST_BOT_SECRET;

    pngBytes = await sharp({
      create: {
        width: 32,
        height: 24,
        channels: 3,
        background: { r: 220, g: 180, b: 140 },
      },
    })
      .png()
      .toBuffer();

    webpBytes = await sharp({
      create: {
        width: 32,
        height: 24,
        channels: 3,
        background: { r: 100, g: 160, b: 200 },
      },
    })
      .webp()
      .toBuffer();

    const db = getDb();
    const now = new Date();
    await db.insert(schema.organization).values([
      {
        id: orgAId,
        name: "Clínica Bogotá",
        slug: slugA,
        metadata: JSON.stringify({
          branding: { name: "Clínica Bogotá", country: "CO", currency: "COP" },
        }),
        createdAt: now,
      },
      {
        id: orgBId,
        name: "Tienda Medellín",
        slug: slugB,
        metadata: JSON.stringify({
          branding: { name: "Tienda Medellín", country: "CO", currency: "COP" },
        }),
        createdAt: now,
      },
    ]);

    const c1 = await createCatalogCategory(orgAId, "Consultas");
    const c2 = await createCatalogCategory(orgAId, "Productos");
    catConsultasId = c1.id;
    catProductosId = c2.id;

    const iPng = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Valoración dermatológica",
      description: "Evaluación completa de 45 minutos",
      categoryId: c1.id,
      priceCents: 150_000_00,
      visible: true,
    });
    await addCatalogImage(orgAId, iPng.id, {
      bytes: pngBytes,
      mimeType: "image/png",
      alt: "Valoración",
    });
    itemPngId = iPng.id;

    const iWebp = await createCatalogItem(orgAId, {
      kind: "product",
      name: "Sérum vitamina C",
      description: "Frasco 30 ml antioxidante",
      categoryId: c2.id,
      priceCents: 95_000_00,
      visible: true,
    });
    await addCatalogImage(orgAId, iWebp.id, {
      bytes: webpBytes,
      mimeType: "image/webp",
      alt: "Sérum",
    });
    itemWebpId = iWebp.id;

    const iNoImg = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Control telefónico",
      description: "Seguimiento breve",
      categoryId: c1.id,
      priceCents: 40_000_00,
      visible: true,
    });
    itemNoImgId = iNoImg.id;

    const iHidden = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Tarifa interna",
      categoryId: c1.id,
      priceCents: 10_000_00,
      visible: false,
    });
    itemHiddenId = iHidden.id;

    const iOrgB = await createCatalogItem(orgBId, {
      kind: "product",
      name: "Producto ajeno",
      priceCents: 50_000_00,
      visible: true,
    });
    await addCatalogImage(orgBId, iOrgB.id, {
      bytes: pngBytes,
      mimeType: "image/png",
    });
    itemOrgBId = iOrgB.id;

    contactAId = newId("contact");
    const contactIgId = newId("contact");
    const contactPausedId = newId("contact");
    await db.insert(schema.contact).values([
      {
        id: contactAId,
        organizationId: orgAId,
        waIdentity: "573001112233",
        phone: "+57 300 111 2233",
        name: "Camila",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: contactIgId,
        organizationId: orgAId,
        waIdentity: "ig:camila_ig",
        name: "Camila IG",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: contactPausedId,
        organizationId: orgAId,
        waIdentity: "573004445566",
        phone: "+57 300 444 5566",
        name: "Andrés",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    convWaId = newId("conversation");
    convIgId = newId("conversation");
    convTestId = newId("conversation");
    convPausedId = newId("conversation");

    await db.insert(schema.conversation).values([
      {
        id: convWaId,
        organizationId: orgAId,
        contactId: contactAId,
        channel: "whatsapp",
        aiEnabled: true,
        isTest: false,
        lastInboundAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: convIgId,
        organizationId: orgAId,
        contactId: contactIgId,
        channel: "instagram",
        aiEnabled: true,
        isTest: false,
        lastInboundAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: convTestId,
        organizationId: orgAId,
        contactId: contactAId,
        channel: "whatsapp",
        aiEnabled: true,
        isTest: true,
        lastInboundAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: convPausedId,
        organizationId: orgAId,
        contactId: contactPausedId,
        channel: "whatsapp",
        aiEnabled: false,
        isTest: false,
        lastInboundAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  });

  afterAll(async () => {
    if (originalBotKey === undefined) delete process.env.BOT_API_KEY;
    else process.env.BOT_API_KEY = originalBotKey;

    await Promise.allSettled([
      itemPngId ? deleteCatalogItem(orgAId, itemPngId) : Promise.resolve(),
      itemWebpId ? deleteCatalogItem(orgAId, itemWebpId) : Promise.resolve(),
      itemOrgBId ? deleteCatalogItem(orgBId, itemOrgBId) : Promise.resolve(),
    ]);

    const db = getDb();
    await db.delete(schema.organization).where(eq(schema.organization.id, orgAId));
    await db.delete(schema.organization).where(eq(schema.organization.id, orgBId));
  });

  beforeEach(async () => {
    resetRateLimit();
    sendMediaMock.mockReset();
    sendMediaMock.mockImplementation(
      async (input: { organizationId: string; conversationId: string }) => {
        const messageId = newId("message");
        await getDb().insert(schema.message).values({
          id: messageId,
          organizationId: input.organizationId,
          conversationId: input.conversationId,
          direction: "out",
          type: "image",
          status: "pending",
          aiGenerated: true,
          origin: "ai",
        });
        return { messageId };
      }
    );
    await getDb()
      .delete(schema.brainCatalogShare)
      .where(eq(schema.brainCatalogShare.organizationId, orgAId));
    await getDb()
      .delete(schema.dispatch)
      .where(eq(schema.dispatch.organizationId, orgAId));
    await updateCatalogAppearance(orgAId, { published: true });
  });

  async function createDispatch(
    conversationId: string,
    createdAt = new Date(),
    status: "en_vuelo" | "entregado" = "en_vuelo"
  ) {
    if (status === "en_vuelo") {
      await getDb()
        .update(schema.dispatch)
        .set({ status: "entregado" })
        .where(
          and(
            eq(schema.dispatch.organizationId, orgAId),
            eq(schema.dispatch.conversationId, conversationId)
          )
        );
    }
    const id = newId("dispatch");
    await getDb().insert(schema.dispatch).values({
      id,
      organizationId: orgAId,
      conversationId,
      status,
      firstMessageAt: createdAt,
      lastMessageAt: createdAt,
      messageIds: [],
      createdAt,
      updatedAt: createdAt,
    });
    return id;
  }

  function makeReq(
    body: Record<string, unknown>,
    orgId = orgAId,
    orgHeader = slugA
  ) {
    return new Request("http://localhost/api/brains/catalog/share", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${credencialDerivada(TEST_BOT_SECRET, orgId)}`,
        "x-vocero-organization": orgHeader,
      },
      body: JSON.stringify(body),
    });
  }

  it("envía ficha con PNG y normaliza WebP a JPEG manteniendo origin=ai y sin tocar dispatch.replyMessageId", async () => {
    const dispatchId = await createDispatch(convWaId);

    const resPng = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resPng.status).toBe(201);
    const bodyPng = await resPng.json();
    expect(bodyPng.ok).toBe(true);
    expect(bodyPng.kind).toBe("item");
    expect(bodyPng.messageId).toBeTruthy();
    expect(bodyPng.url).toContain(`/catalogo/${slugA}/${itemPngId}`);
    expect(sendMediaMock).toHaveBeenCalledTimes(1);
    const callPng = sendMediaMock.mock.calls[0]?.[0];
    expect(callPng.aiGenerated).toBe(true);
    expect(callPng.file.mimeType).toBe("image/png");
    expect(callPng.caption).toContain("Valoración dermatológica");
    expect(callPng.caption).toContain("150.000");

    // WebP se convierte a JPEG para WhatsApp
    const resWebp = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "item",
        itemId: itemWebpId,
      })
    );
    expect(resWebp.status).toBe(201);
    const callWebp = sendMediaMock.mock.calls[1]?.[0];
    expect(callWebp.file.mimeType).toBe("image/jpeg");
    expect(callWebp.aiGenerated).toBe(true);

    // dispatch.replyMessageId permanece intacto para el mensaje textual posterior
    const [dsp] = await getDb()
      .select({ replyMessageId: schema.dispatch.replyMessageId })
      .from(schema.dispatch)
      .where(eq(schema.dispatch.id, dispatchId));
    expect(dsp?.replyMessageId).toBeNull();

    // IA sigue activa
    const [conv] = await getDb()
      .select({ aiEnabled: schema.conversation.aiEnabled })
      .from(schema.conversation)
      .where(eq(schema.conversation.id, convWaId));
    expect(conv?.aiEnabled).toBe(true);
  });

  it("retorna 422 item_without_image con datos y enlace web sin dejar reserva colgada", async () => {
    const dispatchId = await createDispatch(convWaId);
    const res = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "item",
        itemId: itemNoImgId,
      })
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("item_without_image");
    expect(body.item.url).toContain(`/catalogo/${slugA}/${itemNoImgId}`);
    expect(body.item.name).toBe("Control telefónico");
    expect(body.item.priceFormatted).toContain("40.000");
    expect(sendMediaMock).not.toHaveBeenCalled();

    const rows = await getDb()
      .select()
      .from(schema.brainCatalogShare)
      .where(eq(schema.brainCatalogShare.dispatchId, dispatchId));
    expect(rows).toHaveLength(0);
  });

  it("genera y envía PDF completo y PDF filtrado por múltiples categorías", async () => {
    const dispatchId = await createDispatch(convWaId);

    const resFull = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "pdf",
      })
    );
    expect(resFull.status).toBe(201);
    const bodyFull = await resFull.json();
    expect(bodyFull.ok).toBe(true);
    expect(bodyFull.kind).toBe("pdf");
    expect(bodyFull.itemCount).toBe(3);
    expect(bodyFull.filename).toMatch(/\.pdf$/);

    const callFull = sendMediaMock.mock.calls[0]?.[0];
    expect(callFull.file.mimeType).toBe("application/pdf");
    expect(callFull.file.data.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    expect(callFull.aiGenerated).toBe(true);

    const resFiltered = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "pdf",
        categoryIds: [catProductosId],
      })
    );
    expect(resFiltered.status).toBe(201);
    const bodyFiltered = await resFiltered.json();
    expect(bodyFiltered.itemCount).toBe(1);
    expect(bodyFiltered.filename).toContain("productos");

    // Categoría ajena / inexistente -> 422 empty_catalog y libera la reserva
    const dEmpty = await createDispatch(convWaId);
    const resEmpty = await brainCatalogSharePost(
      makeReq({
        dispatchId: dEmpty,
        conversationId: convWaId,
        kind: "pdf",
        categoryIds: ["ccat_ajena_otro_tenant"],
      })
    );
    expect(resEmpty.status).toBe(422);
    expect((await resEmpty.json()).error.code).toBe("empty_catalog");

    // Canonicalización de targetKey: pasar [catProductosId, "inexistente"] deduplica contra [catProductosId]
    const resBypassAttempt = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "pdf",
        categoryIds: [catProductosId, "ccat_inexistente"],
      })
    );
    expect(resBypassAttempt.status).toBe(200);
    expect((await resBypassAttempt.json()).deduplicated).toBe(true);
  });

  it("evita inanición mutua en concurrencia bajo tope de despacho y tolera messageId NULL en filas sent", async () => {
    const dispatchId = await createDispatch(convWaId);
    // 3 solicitudes distintas simultáneas -> exactamente 2 pasan (201) y 1 recibe 409 limite_por_despacho
    const [r1, r2, r3] = await Promise.all([
      brainCatalogSharePost(
        makeReq({
          dispatchId,
          conversationId: convWaId,
          kind: "item",
          itemId: itemPngId,
        })
      ),
      brainCatalogSharePost(
        makeReq({
          dispatchId,
          conversationId: convWaId,
          kind: "item",
          itemId: itemWebpId,
        })
      ),
      brainCatalogSharePost(
        makeReq({
          dispatchId,
          conversationId: convWaId,
          kind: "pdf",
        })
      ),
    ]);
    const statuses = [r1.status, r2.status, r3.status].sort();
    expect(statuses).toEqual([201, 201, 409]);

    // Si messageId queda en NULL (por ON DELETE SET NULL), status='sent' sigue devolviendo 200 deduplicated
    await getDb()
      .update(schema.brainCatalogShare)
      .set({ messageId: null })
      .where(
        and(
          eq(schema.brainCatalogShare.dispatchId, dispatchId),
          eq(schema.brainCatalogShare.status, "sent")
        )
      );
    const firstSentKind =
      r1.status === 201
        ? { kind: "item" as const, itemId: itemPngId }
        : { kind: "item" as const, itemId: itemWebpId };
    const resAfterNull = await brainCatalogSharePost(
      makeReq({ dispatchId, conversationId: convWaId, ...firstSentKind })
    );
    expect(resAfterNull.status).toBe(200);
    expect((await resAfterNull.json()).deduplicated).toBe(true);
  });

  it("idempotencia atómica: concurrencia ejecuta exactamente 1 envío, reintento devuelve 200 deduplicated y lease vencido se retoma", async () => {
    const dispatchId = await createDispatch(convWaId);

    let releaseFirst!: () => void;
    const firstInFlight = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let startedFirst!: () => void;
    const firstStarted = new Promise<void>((r) => {
      startedFirst = r;
    });

    sendMediaMock.mockImplementationOnce(
      async (input: { organizationId: string; conversationId: string }) => {
        startedFirst();
        await firstInFlight;
        const messageId = newId("message");
        await getDb().insert(schema.message).values({
          id: messageId,
          organizationId: input.organizationId,
          conversationId: input.conversationId,
          direction: "out",
          type: "image",
          status: "pending",
          aiGenerated: true,
          origin: "ai",
        });
        return { messageId };
      }
    );

    const p1 = brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    await firstStarted;

    // Segunda llamada concurrente mientras la primera está en vuelo -> 409 share_in_progress
    const resConcurrent = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resConcurrent.status).toBe(409);
    expect((await resConcurrent.json()).error.code).toBe("share_in_progress");

    releaseFirst();
    const resFirst = await p1;
    expect(resFirst.status).toBe(201);
    const bodyFirst = await resFirst.json();
    expect(sendMediaMock).toHaveBeenCalledTimes(1);

    // Reintento tras completado -> 200 deduplicated sin volver a enviar
    const resRetry = await brainCatalogSharePost(
      makeReq({
        dispatchId,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resRetry.status).toBe(200);
    const bodyRetry = await resRetry.json();
    expect(bodyRetry.deduplicated).toBe(true);
    expect(bodyRetry.messageId).toBe(bodyFirst.messageId);
    expect(sendMediaMock).toHaveBeenCalledTimes(1);

    // Lease vencido (> 60 s) es retomado atómicamente
    const dispatchStale = await createDispatch(convWaId);
    const staleAt = new Date(Date.now() - 90_000);
    await getDb().insert(schema.brainCatalogShare).values({
      id: newId("brainCatalogShare"),
      organizationId: orgAId,
      conversationId: convWaId,
      dispatchId: dispatchStale,
      shareKind: "item",
      targetKey: itemWebpId,
      status: "claimed",
      claimedAt: staleAt,
      createdAt: staleAt,
      updatedAt: staleAt,
    });

    const resTakeover = await brainCatalogSharePost(
      makeReq({
        dispatchId: dispatchStale,
        conversationId: convWaId,
        kind: "item",
        itemId: itemWebpId,
      })
    );
    expect(resTakeover.status).toBe(201);
    expect(sendMediaMock).toHaveBeenCalledTimes(2);
  });

  it("libera reserva en fallo pre-envío determinista y conserva lease en fallo ambiguo de proveedor", async () => {
    const dispatchPre = await createDispatch(convWaId);
    sendMediaMock.mockRejectedValueOnce(
      new SendError("window_closed", "Ventana cerrada")
    );
    const resPre = await brainCatalogSharePost(
      makeReq({
        dispatchId: dispatchPre,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resPre.status).toBe(422);
    expect((await resPre.json()).error.code).toBe("fuera_de_ventana");

    // La reserva fue liberada -> reintento puede ejecutarse de inmediato
    const resAfterPre = await brainCatalogSharePost(
      makeReq({
        dispatchId: dispatchPre,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resAfterPre.status).toBe(201);

    // Fallo ambiguo de red/proveedor conserva lease para impedir duplicados
    const dispatchAmb = await createDispatch(convWaId);
    sendMediaMock.mockRejectedValueOnce(
      new SendError("meta_unavailable", "Meta no disponible")
    );
    const resAmb = await brainCatalogSharePost(
      makeReq({
        dispatchId: dispatchAmb,
        conversationId: convWaId,
        kind: "item",
        itemId: itemWebpId,
      })
    );
    expect(resAmb.status).toBe(502);
    expect((await resAmb.json()).error.code).toBe("envio_fallido");

    const resAmbRetry = await brainCatalogSharePost(
      makeReq({
        dispatchId: dispatchAmb,
        conversationId: convWaId,
        kind: "item",
        itemId: itemWebpId,
      })
    );
    expect(resAmbRetry.status).toBe(409);
    expect((await resAmbRetry.json()).error.code).toBe("share_in_progress");
  });

  it("aplica ya_enviado (30 min) con override reenviar=true y tope de 2 envíos por despacho", async () => {
    const d1 = await createDispatch(convWaId);
    const r1 = await brainCatalogSharePost(
      makeReq({
        dispatchId: d1,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(r1.status).toBe(201);

    const r2 = await brainCatalogSharePost(
      makeReq({
        dispatchId: d1,
        conversationId: convWaId,
        kind: "item",
        itemId: itemWebpId,
      })
    );
    expect(r2.status).toBe(201);

    // 3er envío distinto en el mismo despacho -> 409 limite_por_despacho
    const r3 = await brainCatalogSharePost(
      makeReq({
        dispatchId: d1,
        conversationId: convWaId,
        kind: "pdf",
      })
    );
    expect(r3.status).toBe(409);
    expect((await r3.json()).error.code).toBe("limite_por_despacho");

    // Nuevo despacho pidiendo el mismo ítem reciente sin reenviar -> 409 ya_enviado
    const d2 = await createDispatch(convWaId);
    const rDup = await brainCatalogSharePost(
      makeReq({
        dispatchId: d2,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(rDup.status).toBe(409);
    expect((await rDup.json()).error.code).toBe("ya_enviado");

    // Con reenviar: true -> procede
    const rForce = await brainCatalogSharePost(
      makeReq({
        dispatchId: d2,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
        reenviar: true,
      })
    );
    expect(rForce.status).toBe(201);
  });

  it("respeta capacidades por tipo de adjunto (imágenes vs documentos), aislamiento multi-tenant, visibilidad, publicación, pausa, superado y sandbox isTest", async () => {
    // Instagram: rechaza imagen con canal_sin_imagenes y PDF con canal_sin_documentos
    const dIg = await createDispatch(convIgId);
    const resIgImg = await brainCatalogSharePost(
      makeReq({
        dispatchId: dIg,
        conversationId: convIgId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resIgImg.status).toBe(422);
    expect((await resIgImg.json()).error.code).toBe("canal_sin_imagenes");

    const resIgPdf = await brainCatalogSharePost(
      makeReq({
        dispatchId: dIg,
        conversationId: convIgId,
        kind: "pdf",
      })
    );
    expect(resIgPdf.status).toBe(422);
    expect((await resIgPdf.json()).error.code).toBe("canal_sin_documentos");

    // Aislamiento: token cruzado -> 401; ítem de Org B -> 404; ítem oculto -> 404
    const dWa = await createDispatch(convWaId);
    const resCrossAuth = await brainCatalogSharePost(
      makeReq(
        {
          dispatchId: dWa,
          conversationId: convWaId,
          kind: "item",
          itemId: itemPngId,
        },
        orgAId,
        slugB
      )
    );
    expect(resCrossAuth.status).toBe(401);

    const resForeignItem = await brainCatalogSharePost(
      makeReq({
        dispatchId: dWa,
        conversationId: convWaId,
        kind: "item",
        itemId: itemOrgBId,
      })
    );
    expect(resForeignItem.status).toBe(404);
    expect((await resForeignItem.json()).error.code).toBe("item_not_found");

    const resHidden = await brainCatalogSharePost(
      makeReq({
        dispatchId: dWa,
        conversationId: convWaId,
        kind: "item",
        itemId: itemHiddenId,
      })
    );
    expect(resHidden.status).toBe(404);
    expect((await resHidden.json()).error.code).toBe("item_not_found");

    // IA pausada -> 409 ai_paused
    const dPaused = await createDispatch(convPausedId);
    const resPaused = await brainCatalogSharePost(
      makeReq({
        dispatchId: dPaused,
        conversationId: convPausedId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resPaused.status).toBe(409);
    expect((await resPaused.json()).error.code).toBe("ai_paused");

    // Catálogo despublicado -> 409 catalog_unpublished
    await updateCatalogAppearance(orgAId, { published: false });
    const resUnpub = await brainCatalogSharePost(
      makeReq({
        dispatchId: dWa,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
      })
    );
    expect(resUnpub.status).toBe(409);
    expect((await resUnpub.json()).error.code).toBe("catalog_unpublished");
    await updateCatalogAppearance(orgAId, { published: true });

    // Despacho superado -> 409 dispatch_superado
    const dOld = await createDispatch(convWaId, new Date(Date.now() - 5000));
    await createDispatch(convWaId, new Date());
    const resSuperseded = await brainCatalogSharePost(
      makeReq({
        dispatchId: dOld,
        conversationId: convWaId,
        kind: "item",
        itemId: itemPngId,
        dropIfSuperseded: true,
      })
    );
    expect(resSuperseded.status).toBe(409);
    expect((await resSuperseded.json()).error.code).toBe("dispatch_superado");

    // Sandbox isTest: guarda media en BD sin llamar a sendMediaMessage / Graph API
    const dTest = await createDispatch(convTestId);
    const resTest = await brainCatalogSharePost(
      makeReq({
        dispatchId: dTest,
        conversationId: convTestId,
        kind: "pdf",
        categoryIds: [catConsultasId],
      })
    );
    expect(resTest.status).toBe(201);
    const bodyTest = await resTest.json();
    expect(bodyTest.ok).toBe(true);
    expect(sendMediaMock).not.toHaveBeenCalled();

    const [savedMsg] = await getDb()
      .select({
        type: schema.message.type,
        origin: schema.message.origin,
        aiGenerated: schema.message.aiGenerated,
        mediaAssetId: schema.message.mediaAssetId,
      })
      .from(schema.message)
      .where(
        and(
          eq(schema.message.id, bodyTest.messageId),
          eq(schema.message.organizationId, orgAId)
        )
      );
    expect(savedMsg?.type).toBe("document");
    expect(savedMsg?.origin).toBe("ai");
    expect(savedMsg?.aiGenerated).toBe(true);
    expect(savedMsg?.mediaAssetId).toBeTruthy();
  });
});
