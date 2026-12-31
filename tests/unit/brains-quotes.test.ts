import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import {
  createQuoteForBrain,
  getQuotesSummaryForBrain,
  listQuotesForBrain,
  markIssuedQuotesDeliveredInText,
  shareQuotePdfForBrain,
} from "@/server/quotes/brain-quotes";
import {
  createQuote,
  getQuoteById,
  respondToPublicQuote,
  updateQuoteSettings,
} from "@/server/quotes/store";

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

describe.skipIf(!HAS_DB)("brains quotes service (Phase 2 — PostgreSQL)", () => {
  let db!: ReturnType<typeof getDb>;
  const orgAId = newId("organization");
  const orgBId = newId("organization");
  const contactAId = newId("contact");
  const contactAIgId = newId("contact");
  const contactBId = newId("contact");
  const convLiveWaId = newId("conversation");
  const convLiveIgId = newId("conversation");
  const convTest1Id = newId("conversation");
  const convTest2Id = newId("conversation");
  const convBId = newId("conversation");

  const itemFacialId = newId("catalogItem");
  const itemSerumId = newId("catalogItem");
  const itemNoPriceId = newId("catalogItem");
  const itemHiddenId = newId("catalogItem");
  const itemUsdId = newId("catalogItem");
  const itemOrgBId = newId("catalogItem");

  async function makeDispatch(organizationId: string, conversationId: string) {
    const id = newId("dispatch");
    const msgId = newId("message");
    const now = new Date();
    await db
      .update(schema.dispatch)
      .set({ status: "entregado" })
      .where(eq(schema.dispatch.conversationId, conversationId));
    await db.insert(schema.message).values({
      id: msgId,
      organizationId,
      conversationId,
      direction: "in",
      type: "text",
      text: "Quiero cotizar",
      status: "delivered",
    });
    await db.insert(schema.dispatch).values({
      id,
      organizationId,
      conversationId,
      status: "en_vuelo",
      notBefore: now,
      firstMessageAt: now,
      lastMessageAt: now,
      messageIds: [msgId],
    });
    return id;
  }

  beforeAll(async () => {
    db = getDb();
    const now = new Date();
    await db.insert(schema.organization).values([
      {
        id: orgAId,
        name: "Clínica Brains CO",
        slug: `test-bquotes-a-${orgAId.slice(-8)}`,
        createdAt: now,
        metadata: JSON.stringify({
          branding: { name: "Clínica Brains CO", currency: "COP", country: "CO" },
          catalogAppearance: { published: true },
        }),
      },
      {
        id: orgBId,
        name: "Tenant B Privado",
        slug: `test-bquotes-b-${orgBId.slice(-8)}`,
        createdAt: now,
        metadata: JSON.stringify({
          branding: { name: "Tenant B Privado", currency: "COP", country: "CO" },
          catalogAppearance: { published: true },
        }),
      },
    ]);

    await db.insert(schema.contact).values([
      {
        id: contactAId,
        organizationId: orgAId,
        waIdentity: "573001112233",
        name: "Camila Torres",
        phone: "+573001112233",
      },
      {
        id: contactAIgId,
        organizationId: orgAId,
        channel: "instagram",
        waIdentity: "ig:camila_torres",
        name: "Camila IG",
        phone: null,
      },
      {
        id: contactBId,
        organizationId: orgBId,
        waIdentity: "573009998877",
        name: "Andrés Ajeno",
        phone: "+573009998877",
      },
    ]);

    await db.insert(schema.conversation).values([
      {
        id: convLiveWaId,
        organizationId: orgAId,
        contactId: contactAId,
        channel: "whatsapp",
        aiEnabled: true,
        isTest: false,
      },
      {
        id: convLiveIgId,
        organizationId: orgAId,
        contactId: contactAIgId,
        channel: "instagram",
        aiEnabled: true,
        isTest: false,
      },
      {
        id: convTest1Id,
        organizationId: orgAId,
        contactId: contactAId,
        channel: "whatsapp",
        aiEnabled: true,
        isTest: true,
      },
      {
        id: convTest2Id,
        organizationId: orgAId,
        contactId: contactAId,
        channel: "whatsapp",
        aiEnabled: true,
        isTest: true,
      },
      {
        id: convBId,
        organizationId: orgBId,
        contactId: contactBId,
        channel: "whatsapp",
        aiEnabled: true,
        isTest: false,
      },
    ]);

    await db.insert(schema.catalogItem).values([
      {
        id: itemFacialId,
        organizationId: orgAId,
        kind: "service",
        name: "Limpieza facial profunda",
        description: "Protocolo de 60 minutos",
        priceCents: 18_000_000, // $180.000 COP
        currency: "COP",
        visible: true,
      },
      {
        id: itemSerumId,
        organizationId: orgAId,
        kind: "product",
        name: "Sérum vitamina C",
        description: "30 ml",
        priceCents: 12_000_000, // $120.000 COP
        currency: "COP",
        visible: true,
      },
      {
        id: itemNoPriceId,
        organizationId: orgAId,
        kind: "service",
        name: "Bono regalo personalizado",
        description: "Valor a definir",
        priceCents: null,
        currency: "COP",
        visible: true,
      },
      {
        id: itemHiddenId,
        organizationId: orgAId,
        kind: "product",
        name: "Kit interno de cabina",
        description: "Uso interno",
        priceCents: 5_000_000,
        currency: "COP",
        visible: false,
      },
      {
        id: itemUsdId,
        organizationId: orgAId,
        kind: "product",
        name: "Producto USD",
        description: "En dólares",
        priceCents: 5000,
        currency: "USD",
        visible: true,
      },
      {
        id: itemOrgBId,
        organizationId: orgBId,
        kind: "service",
        name: "Servicio Org B",
        description: "Privado",
        priceCents: 10_000_000,
        currency: "COP",
        visible: true,
      },
    ]);
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, orgAId));
    await db.delete(schema.organization).where(eq(schema.organization.id, orgBId));
  });

  it("expone context.quotes según publicación, aiQuotesEnabled y capacidades de canal, y permite buscar cotizaciones antiguas fuera de las últimas 5", async () => {
    // Creamos 7 cotizaciones live emitidas (más 1 draft que nunca debe exponerse a Nea)
    for (let i = 0; i < 7; i++) {
      await createQuote(orgAId, {
        contactId: contactAId,
        conversationId: convLiveWaId,
        title: `Histórica #${i + 1}`,
        issueNow: true,
        items: [{ catalogItemId: itemFacialId, quantity: 1 }],
      });
    }
    await createQuote(orgAId, {
      contactId: contactAId,
      conversationId: convLiveWaId,
      title: "Borrador interno",
      issueNow: false,
      items: [{ catalogItemId: itemFacialId, quantity: 1 }],
    });

    const waSummary = await getQuotesSummaryForBrain(orgAId, convLiveWaId);
    expect(waSummary).not.toBeNull();
    expect(waSummary?.supportsDocuments).toBe(true);
    expect(waSummary?.recent).toHaveLength(5);
    expect(waSummary?.totalCount).toBe(7);
    expect(waSummary?.recent.some((q) => q.status === "draft")).toBe(false);

    const igSummary = await getQuotesSummaryForBrain(orgAId, convLiveIgId);
    expect(igSummary?.supportsDocuments).toBe(false);

    // Consulta bajo demanda de la cotización más antigua (COT-0001), fuera de las últimas 5
    const oldSearch = await listQuotesForBrain(orgAId, convLiveWaId, {
      q: "COT-0001",
    });
    expect(oldSearch).not.toBeNull();
    expect(oldSearch!).toHaveLength(1);
    expect(oldSearch![0]?.number).toBe("COT-0001");
    expect(oldSearch![0]?.title).toBe("Histórica #1");

    // Desactivar aiQuotesEnabled apaga context.quotes y listQuotesForBrain por completo
    await updateQuoteSettings(orgAId, { aiQuotesEnabled: false });
    expect(await getQuotesSummaryForBrain(orgAId, convLiveWaId)).toBeNull();
    expect(
      await listQuotesForBrain(orgAId, convLiveWaId, { q: "COT-0001" })
    ).toBeNull();
    await updateQuoteSettings(orgAId, { aiQuotesEnabled: true });
  });

  it("crea cotizaciones estrictas desde catálogo oficial con idempotencia concurrente y rechaza ocultos, sin precio, ajenos y moneda distinta", async () => {
    const dsp = await makeDispatch(orgAId, convTest1Id);

    // Ítem sin precio → 422 item_without_price
    const noPrice = await createQuoteForBrain(orgAId, {
      dispatchId: dsp,
      conversationId: convTest1Id,
      items: [{ itemId: itemNoPriceId, quantity: 1 }],
    });
    expect(noPrice.status).toBe(422);
    expect("error" in noPrice.body && noPrice.body.error.code).toBe(
      "item_without_price"
    );

    // Ítem oculto → 404 item_not_found
    const hidden = await createQuoteForBrain(orgAId, {
      dispatchId: dsp,
      conversationId: convTest1Id,
      items: [{ itemId: itemHiddenId, quantity: 1 }],
    });
    expect(hidden.status).toBe(404);

    // Ítem de otro tenant → 404 item_not_found
    const foreign = await createQuoteForBrain(orgAId, {
      dispatchId: dsp,
      conversationId: convTest1Id,
      items: [{ itemId: itemOrgBId, quantity: 1 }],
    });
    expect(foreign.status).toBe(404);

    // Moneda distinta → 422 currency_mismatch
    const usd = await createQuoteForBrain(orgAId, {
      dispatchId: dsp,
      conversationId: convTest1Id,
      items: [{ itemId: itemUsdId, quantity: 1 }],
    });
    expect(usd.status).toBe(422);
    expect("error" in usd.body && usd.body.error.code).toBe("currency_mismatch");

    // Concurrencia: 3 llamadas idénticas en paralelo crean UNA sola cotización TEST-0001
    const results = await Promise.all([
      createQuoteForBrain(orgAId, {
        dispatchId: dsp,
        conversationId: convTest1Id,
        items: [
          { itemId: itemFacialId, quantity: 2 },
          { itemId: itemSerumId, quantity: 1 },
        ],
        title: "Paquete de prueba",
      }),
      createQuoteForBrain(orgAId, {
        dispatchId: dsp,
        conversationId: convTest1Id,
        items: [
          { itemId: itemSerumId, quantity: 1 },
          { itemId: itemFacialId, quantity: 2 },
        ],
        title: "Paquete de prueba",
      }),
      createQuoteForBrain(orgAId, {
        dispatchId: dsp,
        conversationId: convTest1Id,
        items: [
          { itemId: itemFacialId, quantity: 2 },
          { itemId: itemSerumId, quantity: 1 },
        ],
      }),
    ]);

    const createdOnes = results.filter((r) => r.status === 201);
    const dedupOnes = results.filter(
      (r) => r.status === 200 && "deduplicated" in r.body && r.body.deduplicated
    );
    expect(createdOnes).toHaveLength(1);
    expect(createdOnes.length + dedupOnes.length).toBe(3);

    const createdQuote =
      createdOnes[0]!.status === 201 ? createdOnes[0]!.body.quote : null;
    expect(createdQuote?.number).toBe("TEST-0001");
    expect(createdQuote?.status).toBe("issued");
    expect(createdQuote?.totalCents).toBe(48_000_000); // 2x180k + 1x120k

    // Aislamiento entre conversaciones isTest del mismo contacto
    const summaryTest2 = await getQuotesSummaryForBrain(orgAId, convTest2Id);
    expect(summaryTest2?.recent).toHaveLength(0);
    expect(await listQuotesForBrain(orgAId, convTest2Id)).toHaveLength(0);
  });

  it("ejecuta reemplazos seguros: conserva vigente la cotización anterior hasta confirmar entrega de la nueva y respeta aceptación previa", async () => {
    const dsp1 = await makeDispatch(orgAId, convTest2Id);
    const r1 = await createQuoteForBrain(orgAId, {
      dispatchId: dsp1,
      conversationId: convTest2Id,
      items: [{ itemId: itemFacialId, quantity: 1 }],
    });
    expect(r1.status).toBe(201);
    const q1 = r1.status === 201 ? r1.body.quote : null;
    expect(q1).not.toBeNull();

    // Confirmar entrega de q1 por PDF en sandbox
    const s1 = await shareQuotePdfForBrain(orgAId, {
      dispatchId: dsp1,
      conversationId: convTest2Id,
      quoteId: q1!.id,
    });
    expect(s1.status).toBe(201);

    // Nuevo turno: cliente pide cambiar cantidad a 3 → crea q2 vinculada a q1 SIN anular q1 todavía
    const dsp2 = await makeDispatch(orgAId, convTest2Id);
    const r2 = await createQuoteForBrain(orgAId, {
      dispatchId: dsp2,
      conversationId: convTest2Id,
      items: [{ itemId: itemFacialId, quantity: 3 }],
      replaceQuoteId: q1!.id,
    });
    expect(r2.status).toBe(201);
    const q2 = r2.status === 201 ? r2.body.quote : null;
    expect(q2?.status).toBe("issued");

    // Mientras q2 NO se ha entregado, q1 sigue vigente (sent) y aceptable
    const q1BeforeDelivery = await getQuoteById(orgAId, q1!.id);
    expect(q1BeforeDelivery?.status).toBe("sent");

    // Al confirmar entrega de q2 vía PDF, q2 pasa a sent y q1 se anula atómicamente
    const s2 = await shareQuotePdfForBrain(orgAId, {
      dispatchId: dsp2,
      conversationId: convTest2Id,
      quoteId: q2!.id,
    });
    expect(s2.status).toBe(201);

    const q1After = await getQuoteById(orgAId, q1!.id);
    const q2After = await getQuoteById(orgAId, q2!.id);
    expect(q2After?.status).toBe("sent");
    expect(q1After?.status).toBe("cancelled");
    expect(q1After?.cancelReason).toContain(q2!.number);

    // También funciona por enlace web entregado en texto (Instagram)
    const dspIg = await makeDispatch(orgAId, convLiveIgId);
    const rIg1 = await createQuoteForBrain(orgAId, {
      dispatchId: dspIg,
      conversationId: convLiveIgId,
      items: [{ itemId: itemSerumId, quantity: 1 }],
    });
    const qIg1 = rIg1.status === 201 ? rIg1.body.quote : null;
    expect(qIg1?.status).toBe("issued");

    // En Instagram no permite PDF (422)
    const pdfIg = await shareQuotePdfForBrain(orgAId, {
      dispatchId: dspIg,
      conversationId: convLiveIgId,
      quoteId: qIg1!.id,
    });
    expect(pdfIg.status).toBe(422);
    expect("error" in pdfIg.body && pdfIg.body.error.code).toBe(
      "canal_sin_documentos"
    );

    // Al entregar texto con el enlace web en /api/brains/messages, promueve a sent
    const promoted = await markIssuedQuotesDeliveredInText(
      orgAId,
      convLiveIgId,
      `Aquí tienes tu cotización ${qIg1!.number}: ${qIg1!.publicUrl}`
    );
    expect(promoted).toBe(1);
    expect((await getQuoteById(orgAId, qIg1!.id))?.status).toBe("sent");

    // Si el cliente acepta qIg1, intentar reemplazarla devuelve 409 quote_already_responded
    await respondToPublicQuote(qIg1!.publicToken!, "accept", "Acepto");
    const dspIg2 = await makeDispatch(orgAId, convLiveIgId);
    const rReplaceAccepted = await createQuoteForBrain(orgAId, {
      dispatchId: dspIg2,
      conversationId: convLiveIgId,
      items: [{ itemId: itemSerumId, quantity: 2 }],
      replaceQuoteId: qIg1!.id,
    });
    expect(rReplaceAccepted.status).toBe(409);
    expect("error" in rReplaceAccepted.body && rReplaceAccepted.body.error.code).toBe(
      "quote_already_responded"
    );
  });

  it("blinda idempotencia robusta ante fallos ambiguos y expiración de lease temporal (fail-closed contra duplicados)", async () => {
    const dsp1 = await makeDispatch(orgAId, convTest1Id);
    const created = await createQuoteForBrain(orgAId, {
      dispatchId: dsp1,
      conversationId: convTest1Id,
      items: [{ itemId: itemSerumId, quantity: 4 }],
    });
    const quote = created.status === 201 ? created.body.quote : null;
    expect(quote).not.toBeNull();

    // Simulamos una reserva `claimed` expirada (> 90 s) de un worker que murió durante el envío
    const staleDate = new Date(Date.now() - 120_000);
    await db.insert(schema.brainQuoteOp).values({
      id: newId("brainQuoteOp"),
      organizationId: orgAId,
      conversationId: convTest1Id,
      dispatchId: dsp1,
      opKind: "pdf",
      targetKey: quote!.id,
      status: "claimed",
      quoteId: quote!.id,
      claimedAt: staleDate,
      createdAt: staleDate,
      updatedAt: staleDate,
    });

    // Un reintento automático sobre ese dispatchId NO reenvía a ciegas: degrada a ambiguous (409 delivery_uncertain)
    const retrySame = await shareQuotePdfForBrain(orgAId, {
      dispatchId: dsp1,
      conversationId: convTest1Id,
      quoteId: quote!.id,
    });
    expect(retrySame.status).toBe(409);
    expect("error" in retrySame.body && retrySame.body.error.code).toBe(
      "delivery_uncertain"
    );

    const [opRow] = await db
      .select()
      .from(schema.brainQuoteOp)
      .where(
        and(
          eq(schema.brainQuoteOp.organizationId, orgAId),
          eq(schema.brainQuoteOp.dispatchId, dsp1),
          eq(schema.brainQuoteOp.opKind, "pdf"),
          eq(schema.brainQuoteOp.targetKey, quote!.id)
        )
      )
      .limit(1);
    expect(opRow?.status).toBe("ambiguous");

    // Otro dispatchId sin reenviar:true dentro de 30 min también respeta el estado incierto
    const dsp2 = await makeDispatch(orgAId, convTest1Id);
    const retryOther = await shareQuotePdfForBrain(orgAId, {
      dispatchId: dsp2,
      conversationId: convTest1Id,
      quoteId: quote!.id,
    });
    expect(retryOther.status).toBe(409);
    expect("error" in retryOther.body && retryOther.body.error.code).toBe(
      "delivery_uncertain"
    );

    // Solo con reenviar: true en un nuevo turno se permite enviar el PDF
    const explicitResend = await shareQuotePdfForBrain(orgAId, {
      dispatchId: dsp2,
      conversationId: convTest1Id,
      quoteId: quote!.id,
      reenviar: true,
    });
    expect(explicitResend.status).toBe(201);

    // Un tercer dispatchId sin reenviar: true dentro de 30 min devuelve 409 ya_enviado
    const dsp3 = await makeDispatch(orgAId, convTest1Id);
    const dedupRecent = await shareQuotePdfForBrain(orgAId, {
      dispatchId: dsp3,
      conversationId: convTest1Id,
      quoteId: quote!.id,
    });
    expect(dedupRecent.status).toBe(409);
    expect("error" in dedupRecent.body && dedupRecent.body.error.code).toBe(
      "ya_enviado"
    );
  });
});
