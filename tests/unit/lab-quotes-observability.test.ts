import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { buildJudgePrompt } from "@/server/ai/prompts";
import { formatLabMessageText, huellaDelTurno } from "@/server/lab/runner";
import { limpiarCotizacionesDePrueba, loQuePaso } from "@/server/lab/simular";

function loadLocalEnvIfPresent(): void {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadLocalEnvIfPresent();
const HAS_DB = Boolean(process.env.DATABASE_URL);

describe("Lab observability for PDFs & quotes (Phase 2 Task 2.4 — pure helpers)", () => {
  it("formatLabMessageText incluye adjuntos PDF/imagen con nombre de archivo y caption", () => {
    expect(
      formatLabMessageText({
        type: "text",
        text: "Hola, aquí está tu cotización",
        fileName: null,
        caption: null,
      })
    ).toBe("Hola, aquí está tu cotización");

    expect(
      formatLabMessageText({
        type: "document",
        text: null,
        fileName: "Cotizacion-TEST-0001.pdf",
        caption: "Cotización TEST-0001",
      })
    ).toBe("[Documento: Cotizacion-TEST-0001.pdf] Cotización TEST-0001");

    expect(
      formatLabMessageText({
        type: "document",
        text: "Adjunto oficial",
        fileName: "Catalogo.pdf",
        caption: null,
      })
    ).toBe("[Documento: Catalogo.pdf] Adjunto oficial");

    expect(
      formatLabMessageText({
        type: "text",
        text: null,
        fileName: null,
        caption: null,
      })
    ).toBeNull();
  });

  it("buildJudgePrompt acepta catalogText opcional sin romper llamadas existentes", () => {
    const sinCatalogo = buildJudgePrompt({
      persona: "comprador",
      transcript: [{ role: "cliente", text: "hola" }],
      kbText: "Horario: 9 a 6",
      behaviorText: "Amable",
    });
    expect(sinCatalogo.user).not.toContain("CATÁLOGO OFICIAL");

    const conCatalogo = buildJudgePrompt({
      persona: "comprador",
      transcript: [
        { role: "cliente", text: "cotízame 2 limpiezas" },
        { role: "agente", text: "[Documento: Cotizacion-TEST-0001.pdf] Cotización TEST-0001" },
      ],
      kbText: "Horario: 9 a 6",
      behaviorText: "Amable",
      catalogText: "- Limpieza facial profunda: $ 180.000",
    });
    expect(conCatalogo.user).toContain("CATÁLOGO OFICIAL");
    expect(conCatalogo.user).toContain("Limpieza facial profunda");
    expect(conCatalogo.system).toContain("CATÁLOGO OFICIAL");
  });
});

describe.skipIf(!HAS_DB)("Lab observability for PDFs & quotes (Phase 2 Task 2.4 — PostgreSQL)", () => {
  let db!: ReturnType<typeof getDb>;
  const orgId = `org_${newId("contact").slice(3)}`;
  const contactId = newId("contact");
  const convId = newId("conversation");

  beforeAll(async () => {
    db = getDb();
    await db.insert(schema.organization).values({
      id: orgId,
      name: "Lab Quotes Test Org",
      slug: `lab-qt-${orgId.slice(-8)}`,
    });
    await db.insert(schema.contact).values({
      id: contactId,
      organizationId: orgId,
      phone: `57300${Math.floor(Math.random() * 1e7).toString().padStart(7, "0")}`,
      waIdentity: `wa_${orgId}`,
      name: "Cliente Lab",
      archivedAt: new Date(),
    });
    await db.insert(schema.conversation).values({
      id: convId,
      organizationId: orgId,
      contactId,
      isTest: true,
      aiEnabled: true,
    });
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, orgId));
  });

  it("huellaDelTurno cambia al crear, enviar y anular una cotización y loQuePaso reporta PDF + acción quote", async () => {
    const desde = new Date(Date.now() - 5000);
    const h0 = await huellaDelTurno(orgId, convId, desde);

    const quoteId = newId("quote");
    await db.insert(schema.quote).values({
      id: quoteId,
      organizationId: orgId,
      contactId,
      conversationId: convId,
      number: "TEST-0001",
      sequenceNumber: 1,
      publicToken: "b".repeat(48),
      status: "issued",
      currency: "COP",
      subtotalCents: 18_000_000,
      discountCents: 0,
      totalCents: 18_000_000,
      contactNameSnapshot: "Cliente Lab",
      issuerNameSnapshot: "Lab Quotes Test Org",
      origin: "ai",
      isTest: true,
    });

    const h1 = await huellaDelTurno(orgId, convId, desde);
    expect(h1).not.toBe(h0);

    // Simular envío de PDF (mediaAsset + message document + actualización a sent)
    const assetId = newId("mediaAsset");
    await db.insert(schema.mediaAsset).values({
      id: assetId,
      organizationId: orgId,
      kind: "document",
      mimeType: "application/pdf",
      fileName: "Cotizacion-TEST-0001.pdf",
      caption: "Cotización TEST-0001 · $ 180.000",
      fetchStatus: "available",
    });
    await db.insert(schema.message).values({
      id: newId("message"),
      organizationId: orgId,
      conversationId: convId,
      direction: "out",
      type: "document",
      text: "Cotización TEST-0001 · $ 180.000",
      status: "sent",
      aiGenerated: true,
      origin: "ai",
      mediaAssetId: assetId,
    });
    await db
      .update(schema.quote)
      .set({ status: "sent", sentAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.quote.id, quoteId));

    const h2 = await huellaDelTurno(orgId, convId, desde);
    expect(h2).not.toBe(h1);

    const paso = await loQuePaso(orgId, convId, contactId, desde);
    expect(paso.replies.some((r) => r.includes("Cotizacion-TEST-0001.pdf"))).toBe(true);
    expect(paso.actions).toContainEqual({
      type: "quote",
      id: quoteId,
      number: "TEST-0001",
      status: "sent",
      totalCents: 18_000_000,
      currency: "COP",
    });

    // Limpieza en finally: elimina filas `quote` con `isTest = true` de esa conversación
    await limpiarCotizacionesDePrueba(orgId, convId);
    const remaining = await db
      .select({ id: schema.quote.id })
      .from(schema.quote)
      .where(eq(schema.quote.id, quoteId));
    expect(remaining).toHaveLength(0);
  });
});
