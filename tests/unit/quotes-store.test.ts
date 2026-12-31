import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import {
  QuoteStoreError,
  cancelQuote,
  createQuote,
  deleteDraftQuote,
  duplicateQuote,
  getPublicQuoteByToken,
  getQuoteById,
  getQuoteSettings,
  issueQuote,
  listQuotes,
  markQuoteSent,
  respondToPublicQuote,
  updateDraftQuote,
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

describe.skipIf(!HAS_DB)("quotes transactional store (PostgreSQL)", () => {
  let db!: ReturnType<typeof getDb>;
  const orgAId = newId("organization");
  const orgBId = newId("organization");
  const contactAId = newId("contact");
  const contactBId = newId("contact");
  const liveConvAId = newId("conversation");
  const testConvAId = newId("conversation");
  const catItemAId = newId("catalogItem");
  const catItemUsdId = newId("catalogItem");

  beforeAll(async () => {
    db = getDb();
    const now = new Date();
    await db.insert(schema.organization).values([
      {
        id: orgAId,
        name: "Clínica Pruebas CO",
        slug: `test-quotes-a-${orgAId.slice(-8)}`,
        createdAt: now,
        metadata: JSON.stringify({
          branding: { name: "Clínica Pruebas CO", currency: "COP", country: "CO" },
        }),
      },
      {
        id: orgBId,
        name: "Tenant B Aislado",
        slug: `test-quotes-b-${orgBId.slice(-8)}`,
        createdAt: now,
        metadata: JSON.stringify({
          branding: { name: "Tenant B Aislado", currency: "COP", country: "CO" },
        }),
      },
    ]);

    await db.insert(schema.contact).values([
      {
        id: contactAId,
        organizationId: orgAId,
        waIdentity: "573001112233",
        name: "Valentina Gómez",
        phone: "+573001112233",
      },
      {
        id: contactBId,
        organizationId: orgBId,
        waIdentity: "573009998877",
        name: "Carlos Ajeno",
        phone: "+573009998877",
      },
    ]);

    await db.insert(schema.conversation).values([
      {
        id: liveConvAId,
        organizationId: orgAId,
        contactId: contactAId,
        channel: "whatsapp",
        isTest: false,
      },
      {
        id: testConvAId,
        organizationId: orgAId,
        contactId: contactAId,
        channel: "whatsapp",
        isTest: true,
      },
    ]);

    await db.insert(schema.catalogItem).values([
      {
        id: catItemAId,
        organizationId: orgAId,
        kind: "service",
        name: "Limpieza facial profunda",
        description: "Protocolo completo de 60 minutos",
        priceCents: 18_000_000, // $180.000 COP
        currency: "COP",
        visible: true,
      },
      {
        id: catItemUsdId,
        organizationId: orgAId,
        kind: "product",
        name: "Serum importado USD",
        description: "Solo USD",
        priceCents: 9500,
        currency: "USD",
        visible: true,
      },
    ]);
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, orgAId));
    await db.delete(schema.organization).where(eq(schema.organization.id, orgBId));
  });

  it("genera 5 consecutivos concurrentes sin huecos ni colisiones y soporta montos bigint > int4", async () => {
    const created = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        createQuote(orgAId, {
          contactId: contactAId,
          title: `Cotización concurrente ${idx + 1}`,
          discountCents: 50_000_000, // $500.000 COP
          items: [
            {
              kind: "custom",
              name: "Paquete corporativo anual",
              quantity: 10,
              unitPriceCents: 480_000_000, // 10 x $4.800.000 = $48.000.000 COP (> int4)
            },
          ],
        })
      )
    );

    const numbers = created.map((q) => q.number).sort();
    expect(numbers).toEqual([
      "COT-0001",
      "COT-0002",
      "COT-0003",
      "COT-0004",
      "COT-0005",
    ]);
    const first = created[0]!;
    expect(first.subtotalCents).toBe(4_800_000_000);
    expect(first.discountCents).toBe(50_000_000);
    expect(first.totalCents).toBe(4_750_000_000);
    expect(first.currency).toBe("COP");
    expect(first.status).toBe("draft");
    expect(first.publicToken).toBeNull();
  });

  it("aísla cotizaciones del Laboratorio (isTest) de los consecutivos y listados comerciales reales", async () => {
    const testQuote1 = await createQuote(orgAId, {
      contactId: contactAId,
      conversationId: testConvAId,
      items: [{ kind: "custom", name: "Prueba lab 1", quantity: 1, unitPriceCents: 100_000 }],
    });
    const testQuote2 = await createQuote(orgAId, {
      contactId: contactAId,
      conversationId: testConvAId,
      items: [{ kind: "custom", name: "Prueba lab 2", quantity: 1, unitPriceCents: 100_000 }],
    });

    expect(testQuote1.isTest).toBe(true);
    expect(testQuote1.number).toBe("TEST-0001");
    expect(testQuote2.number).toBe("TEST-0002");

    // El siguiente comercial sigue en COT-0006 sin saltos
    const nextLive = await createQuote(orgAId, {
      contactId: contactAId,
      conversationId: liveConvAId,
      items: [{ kind: "custom", name: "Venta real", quantity: 1, unitPriceCents: 200_000 }],
    });
    expect(nextLive.isTest).toBe(false);
    expect(nextLive.number).toBe("COT-0006");

    // El listado comercial por defecto excluye completamente las del Laboratorio
    const commercialList = await listQuotes(orgAId);
    expect(commercialList.quotes.some((q) => q.isTest)).toBe(false);
    expect(commercialList.quotes.some((q) => q.number.startsWith("TEST-"))).toBe(false);
  });

  it("bloquea mezcla de monedas y preserva snapshot inmutable aunque se edite o elimine el catálogo", async () => {
    await expect(
      createQuote(orgAId, {
        contactId: contactAId,
        items: [{ catalogItemId: catItemUsdId, quantity: 1 }],
      })
    ).rejects.toMatchObject({ status: 422, code: "currency_mismatch" });

    const draft = await createQuote(orgAId, {
      contactId: contactAId,
      conversationId: liveConvAId,
      items: [{ catalogItemId: catItemAId, quantity: 2 }],
    });
    expect(draft.subtotalCents).toBe(36_000_000);
    expect(draft.publicToken).toBeNull();

    // Editar en borrador sí está permitido
    const edited = await updateDraftQuote(orgAId, draft.id, {
      title: "Plan facial editado",
      discountCents: 2_000_000,
      items: [{ catalogItemId: catItemAId, quantity: 2 }],
    });
    expect(edited.totalCents).toBe(34_000_000);

    // Emitir congela snapshot y crea publicToken
    const issued = await issueQuote(orgAId, draft.id);
    expect(issued.status).toBe("issued");
    expect(issued.issuedAt).not.toBeNull();
    expect(issued.sentAt).toBeNull();
    expect(issued.publicToken).toMatch(/^[0-9a-f]{48}$/);

    // Ya no se puede editar ni eliminar
    await expect(
      updateDraftQuote(orgAId, draft.id, {
        title: "Intento de alterar emitida",
        items: [{ kind: "custom", name: "Otro", quantity: 1, unitPriceCents: 100 }],
      })
    ).rejects.toMatchObject({ status: 409, code: "quote_immutable" });

    await expect(deleteDraftQuote(orgAId, draft.id)).rejects.toMatchObject({
      status: 409,
      code: "quote_immutable",
    });

    // Cambiar precio y eliminar producto del catálogo no altera la cotización emitida
    await db
      .update(schema.catalogItem)
      .set({ name: "Nombre cambiado", priceCents: 99_999_900 })
      .where(eq(schema.catalogItem.id, catItemAId));
    await db.delete(schema.catalogItem).where(eq(schema.catalogItem.id, catItemAId));

    const reloaded = await getQuoteById(orgAId, draft.id);
    expect(reloaded?.totalCents).toBe(34_000_000);
    expect(reloaded?.items[0]?.name).toBe("Limpieza facial profunda");
    expect(reloaded?.items[0]?.unitPriceCents).toBe(18_000_000);
    expect(reloaded?.items[0]?.catalogItemId).toBeNull();

    // Duplicar crea un borrador nuevo sin token público
    const copy = await duplicateQuote(orgAId, draft.id);
    expect(copy.status).toBe("draft");
    expect(copy.publicToken).toBeNull();
    expect(copy.totalCents).toBe(34_000_000);
    expect(copy.number).not.toBe(draft.number);

    // El borrador duplicado sí se puede eliminar
    await deleteDraftQuote(orgAId, copy.id);
    expect(await getQuoteById(orgAId, copy.id)).toBeNull();
  });

  it("diferencia emisión vs envío, gestiona concurrencia de aceptación pública y permite anulación bloqueando aceptación", async () => {
    const q1 = await createQuote(orgAId, {
      contactId: contactAId,
      conversationId: liveConvAId,
      issueNow: true,
      items: [{ kind: "custom", name: "Sesión láser", quantity: 1, unitPriceCents: 25_000_000 }],
    });
    expect(q1.status).toBe("issued");
    expect(q1.sentAt).toBeNull();
    expect(q1.publicToken).toBeTruthy();

    // Marcar envío confirmado
    const sent = await markQuoteSent(orgAId, q1.id);
    expect(sent.status).toBe("sent");
    expect(sent.sentAt).not.toBeNull();

    // Primera vista pública registra viewedAt
    const pub = await getPublicQuoteByToken(sent.publicToken!);
    expect(pub).not.toBeNull();
    expect(pub?.effectiveStatus).toBe("sent");
    expect(pub?.viewedAt).not.toBeNull();

    // Dos respuestas concurrentes: solo una gana
    const [r1, r2] = await Promise.allSettled([
      respondToPublicQuote(sent.publicToken!, "accept", "Confirmo para el lunes"),
      respondToPublicQuote(sent.publicToken!, "reject", "No gracias"),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
      code: "quote_already_responded",
    });

    // No se puede anular una cotización ya aceptada/rechazada
    await expect(cancelQuote(orgAId, q1.id, "Tarde")).rejects.toMatchObject({
      status: 409,
      code: "quote_already_responded",
    });

    // Anular una emitida bloquea definitivamente la aceptación posterior
    const qCancel = await createQuote(orgAId, {
      contactId: contactAId,
      issueNow: true,
      items: [{ kind: "custom", name: "Consulta", quantity: 1, unitPriceCents: 10_000_000 }],
    });
    const cancelled = await cancelQuote(orgAId, qCancel.id, "Error en cantidad");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelReason).toBe("Error en cantidad");

    await expect(
      respondToPublicQuote(qCancel.publicToken!, "accept")
    ).rejects.toMatchObject({ status: 409, code: "quote_cancelled" });

    // Vencimiento bloquea aceptación posterior
    const qExpired = await createQuote(orgAId, {
      contactId: contactAId,
      issueNow: true,
      validUntil: new Date(Date.now() - 60_000),
      items: [{ kind: "custom", name: "Promo vencida", quantity: 1, unitPriceCents: 5_000_000 }],
    });
    const pubExpired = await getPublicQuoteByToken(qExpired.publicToken!);
    expect(pubExpired?.effectiveStatus).toBe("expired");
    await expect(
      respondToPublicQuote(qExpired.publicToken!, "accept")
    ).rejects.toMatchObject({ status: 409, code: "quote_expired" });
  });

  it("impide fuga multi-tenant, acceso público a org suspendida y guarda settings bajo FOR UPDATE", async () => {
    const qB = await createQuote(orgBId, {
      contactId: contactBId,
      issueNow: true,
      items: [{ kind: "custom", name: "Privado B", quantity: 1, unitPriceCents: 1_000_000 }],
    });

    // Org A no ve ni modifica cotizaciones de Org B
    expect(await getQuoteById(orgAId, qB.id)).toBeNull();
    await expect(cancelQuote(orgAId, qB.id)).rejects.toBeInstanceOf(QuoteStoreError);

    // Org B suspendida bloquea enlace público
    await db
      .update(schema.organization)
      .set({ suspendedAt: new Date() })
      .where(eq(schema.organization.id, orgBId));
    expect(await getPublicQuoteByToken(qB.publicToken!)).toBeNull();
    await expect(
      respondToPublicQuote(qB.publicToken!, "accept")
    ).rejects.toMatchObject({ status: 404, code: "quote_not_found" });

    // Reactivar Org B
    await db
      .update(schema.organization)
      .set({ suspendedAt: null })
      .where(eq(schema.organization.id, orgBId));
    expect(await getPublicQuoteByToken(qB.publicToken!)).not.toBeNull();

    // Cambiar de contacto en un borrador desvincula automáticamente la conversación anterior
    const contactA2Id = newId("contact");
    await db.insert(schema.contact).values({
      id: contactA2Id,
      organizationId: orgAId,
      waIdentity: "573001119999",
      name: "Nuevo Contacto A2",
      phone: "+573001119999",
    });
    const draftReassign = await createQuote(orgAId, {
      contactId: contactAId,
      conversationId: liveConvAId,
      items: [{ kind: "custom", name: "Reasignable", quantity: 1, unitPriceCents: 100_000 }],
    });
    expect(draftReassign.conversationId).toBe(liveConvAId);
    const reassigned = await updateDraftQuote(orgAId, draftReassign.id, {
      contactId: contactA2Id,
      items: [{ kind: "custom", name: "Reasignable", quantity: 1, unitPriceCents: 100_000 }],
    });
    expect(reassigned.contactId).toBe(contactA2Id);
    expect(reassigned.conversationId).toBeNull();
    await deleteDraftQuote(orgAId, reassigned.id);

    // Settings
    const updated = await updateQuoteSettings(orgAId, {
      prefix: "LUM",
      defaultValidityDays: 20,
      defaultTerms: "Pago 50% al confirmar.",
    });
    expect(updated.prefix).toBe("LUM");
    const loaded = await getQuoteSettings(orgAId);
    expect(loaded.settings.defaultValidityDays).toBe(20);
    expect(loaded.currency).toBe("COP");
  });
});
