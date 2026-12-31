import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";

const mockSession = vi.hoisted(() => ({
  userId: "usr_qapi",
  organizationId: "",
  role: "owner",
}));
vi.mock("@/lib/auth/session", () => ({
  UnauthorizedError: class extends Error {},
  requireSession: async () => mockSession,
}));

import { GET as publicPdfGet } from "@/app/api/public/quotes/[token]/pdf/route";
import { POST as publicRespondPost } from "@/app/api/public/quotes/[token]/respond/route";
import { POST as sendQuotePost } from "@/app/api/quotes/[id]/send/route";
import { eventosDeConversacion } from "@/server/inbox/eventos";
import {
  cancelQuote,
  createQuote,
  getQuoteById,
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

describe.skipIf(!HAS_DB)("public quotes API security & lifecycle", () => {
  let db!: ReturnType<typeof getDb>;
  const orgId = newId("organization");
  const contactId = newId("contact");
  const convId = newId("conversation");

  beforeAll(async () => {
    db = getDb();
    mockSession.organizationId = orgId;
    const now = new Date();
    await db.insert(schema.organization).values({
      id: orgId,
      name: "Estudio API Pruebas",
      slug: `test-qapi-${orgId.slice(-8)}`,
      createdAt: now,
      metadata: JSON.stringify({
        branding: { name: "Estudio API Pruebas", currency: "COP", country: "CO" },
      }),
    });
    await db.insert(schema.contact).values({
      id: contactId,
      organizationId: orgId,
      waIdentity: "573004445566",
      name: "Sofía Ramírez",
      phone: "+573004445566",
    });
    await db.insert(schema.conversation).values({
      id: convId,
      organizationId: orgId,
      contactId,
      channel: "whatsapp",
      isTest: false,
    });
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, orgId));
  });

  it("rechaza tokens malformados y borradores con 404 y headers privados", async () => {
    const badRes = await publicPdfGet(
      new Request("http://localhost/api/public/quotes/not-a-valid-token/pdf", {
        headers: { "x-forwarded-for": "198.51.100.11" },
      }),
      { params: Promise.resolve({ token: "not-a-valid-token" }) }
    );
    expect(badRes.status).toBe(404);
    expect(badRes.headers.get("cache-control")).toContain("no-store");
    expect(badRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(badRes.headers.get("referrer-policy")).toBe("no-referrer");

    const draft = await createQuote(orgId, {
      contactId,
      items: [{ kind: "custom", name: "Borrador", quantity: 1, unitPriceCents: 100_000 }],
    });
    expect(draft.publicToken).toBeNull();
  });

  it("sirve PDF editorial y procesa aceptación pública con nota interna en conversación", async () => {
    const issued = await createQuote(orgId, {
      contactId,
      conversationId: convId,
      issueNow: true,
      items: [{ kind: "custom", name: "Diseño web", quantity: 1, unitPriceCents: 180_000_000 }],
    });

    const pdfRes = await publicPdfGet(
      new Request(`http://localhost/api/public/quotes/${issued.publicToken}/pdf`, {
        headers: { "x-forwarded-for": "198.51.100.12" },
      }),
      { params: Promise.resolve({ token: issued.publicToken! }) }
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(pdfRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const acceptRes = await publicRespondPost(
      new Request(`http://localhost/api/public/quotes/${issued.publicToken}/respond`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.12",
        },
        body: JSON.stringify({ action: "accept", note: "Aprobado, iniciemos el lunes." }),
      }),
      { params: Promise.resolve({ token: issued.publicToken! }) }
    );
    expect(acceptRes.status).toBe(200);
    const body = (await acceptRes.json()) as { ok: boolean; status: string };
    expect(body.ok).toBe(true);
    expect(body.status).toBe("accepted");

    // Reintentar responder devuelve 409
    const secondRes = await publicRespondPost(
      new Request(`http://localhost/api/public/quotes/${issued.publicToken}/respond`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.12",
        },
        body: JSON.stringify({ action: "reject" }),
      }),
      { params: Promise.resolve({ token: issued.publicToken! }) }
    );
    expect(secondRes.status).toBe(409);

    // Verifica que NO crea nota interna (evita "Alguien del equipo") y SÍ crea evento del hilo
    const notes = await db
      .select()
      .from(schema.conversationNote)
      .where(eq(schema.conversationNote.conversationId, convId));
    expect(notes).toHaveLength(0);

    const eventos = await eventosDeConversacion(orgId, convId);
    expect(
      eventos?.some(
        (e) =>
          e.tipo === "cotizacion_aceptada" &&
          e.texto.includes(issued.number) &&
          e.texto.includes("aceptó") &&
          e.texto.includes("Aprobado, iniciemos el lunes.")
      )
    ).toBe(true);

    const saved = await getQuoteById(orgId, issued.id);
    expect(saved?.status).toBe("accepted");
  });

  it("bloquea aceptación pública de una cotización anulada con 409 quote_cancelled", async () => {
    const issued = await createQuote(orgId, {
      contactId,
      issueNow: true,
      items: [{ kind: "custom", name: "Servicio", quantity: 1, unitPriceCents: 50_000_00 }],
    });
    await cancelQuote(orgId, issued.id, "Actualización de tarifa");

    const res = await publicRespondPost(
      new Request(`http://localhost/api/public/quotes/${issued.publicToken}/respond`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.13",
        },
        body: JSON.stringify({ action: "accept" }),
      }),
      { params: Promise.resolve({ token: issued.publicToken! }) }
    );
    expect(res.status).toBe(409);
    const payload = (await res.json()) as { error: { code: string } };
    expect(payload.error.code).toBe("quote_cancelled");
  });

  it("POST /api/quotes/[id]/send bloquea borrador vencido y sandbox antes de emitir, y ante fallo de canal deja en issued sin marcar sent", async () => {
    const expiredDraft = await createQuote(orgId, {
      contactId,
      validUntil: new Date(Date.now() - 60_000),
      items: [{ kind: "custom", name: "Vencido", quantity: 1, unitPriceCents: 100_000 }],
    });

    const expRes = await sendQuotePost(
      new Request(`http://localhost/api/quotes/${expiredDraft.id}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: convId, delivery: "link" }),
      }),
      { params: Promise.resolve({ id: expiredDraft.id }) }
    );
    expect(expRes.status).toBe(409);
    const expAfter = await getQuoteById(orgId, expiredDraft.id);
    // Jamás se emitió ni obtuvo publicToken
    expect(expAfter?.status).toBe("draft");
    expect(expAfter?.publicToken).toBeNull();

    // Conversación de prueba bloqueada ANTES de emitir
    const testConvId = newId("conversation");
    await db.insert(schema.conversation).values({
      id: testConvId,
      organizationId: orgId,
      contactId,
      channel: "whatsapp",
      isTest: true,
    });
    const testDraft = await createQuote(orgId, {
      contactId,
      conversationId: testConvId,
      items: [{ kind: "custom", name: "Sandbox", quantity: 1, unitPriceCents: 100_000 }],
    });
    const sandboxRes = await sendQuotePost(
      new Request(`http://localhost/api/quotes/${testDraft.id}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: testConvId, delivery: "link" }),
      }),
      { params: Promise.resolve({ id: testDraft.id }) }
    );
    expect(sandboxRes.status).toBe(403);
    const testAfter = await getQuoteById(orgId, testDraft.id);
    expect(testAfter?.status).toBe("draft");
    expect(testAfter?.publicToken).toBeNull();

    // Org sin WhatsApp conectado: emite primero (issued) pero al fallar entrega NO marca sent
    const liveDraft = await createQuote(orgId, {
      contactId,
      conversationId: convId,
      items: [{ kind: "custom", name: "Servicio", quantity: 1, unitPriceCents: 200_000 }],
    });
    const failRes = await sendQuotePost(
      new Request(`http://localhost/api/quotes/${liveDraft.id}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: convId, delivery: "link" }),
      }),
      { params: Promise.resolve({ id: liveDraft.id }) }
    );
    expect(failRes.status).toBe(409); // not_connected
    const afterFail = await getQuoteById(orgId, liveDraft.id);
    expect(afterFail?.status).toBe("issued");
    expect(afterFail?.sentAt).toBeNull();
    expect(afterFail?.publicToken).toMatch(/^[0-9a-f]{48}$/);
  });
});
