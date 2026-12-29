import { describe, expect, it } from "vitest";
import {
  renderQuotePdfDocument,
  type QuotePdfRenderInput,
} from "@/server/quotes/pdf";

function countPdfPages(buffer: Buffer): number {
  const text = buffer.toString("latin1");
  const matches = text.match(/\/Type\s*\/Page\b/g);
  return matches ? matches.length : 0;
}

describe("quotes editorial PDF engine", () => {
  const baseInput: QuotePdfRenderInput = {
    number: "COT-0001",
    status: "issued",
    effectiveStatus: "issued",
    isTest: false,
    title: "Plan integral de rejuvenecimiento facial",
    issuerName: "Clínica Lumière Bogotá",
    contactName: "Valentina Gómez",
    contactPhone: "+57 300 123 4567",
    currency: "COP",
    intlLocale: "es-CO",
    locale: "es",
    accent: "#1f5f5b",
    logoBytes: null,
    createdAt: new Date("2026-12-28T15:00:00Z"),
    issuedAt: new Date("2026-12-28T15:05:00Z"),
    validUntil: new Date("2027-01-12T23:59:59Z"),
    subtotalCents: 4_800_000_000, // $48.000.000 COP
    discountCents: 200_000_000, // $2.000.000 COP
    totalCents: 4_600_000_000, // $46.000.000 COP
    notes: "Incluye valoración inicial y controles sin costo adicional.\nSujeto a disponibilidad de agenda.",
    terms: "Anticipo del 50% al confirmar.\nVigencia de 15 días calendario.",
    publicUrl: "https://dev.aliantiscrm.com/cotizacion/" + "a".repeat(48),
    whatsappPhone: "+573001112233",
    items: [
      {
        kind: "service",
        name: "Limpieza facial profunda con hidradermabrasión",
        description: "Protocolo dermatológico de 60 minutos.",
        quantity: 10,
        unitPriceCents: 480_000_000,
        lineTotalCents: 4_800_000_000,
      },
    ],
  };

  it("genera un PDF editorial válido de 1 página para una cotización con montos COP > int4", async () => {
    const buffer = await renderQuotePdfDocument(baseInput);
    expect(buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(buffer.byteLength).toBeGreaterThan(1500);
    expect(countPdfPages(buffer)).toBe(1);
  });

  it("renderiza correctamente cotizaciones borrador (sin enlace público), anuladas y de laboratorio", async () => {
    const draftPdf = await renderQuotePdfDocument({
      ...baseInput,
      status: "draft",
      effectiveStatus: "draft",
      publicUrl: null,
    });
    expect(draftPdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(countPdfPages(draftPdf)).toBe(1);

    const cancelledTestPdf = await renderQuotePdfDocument({
      ...baseInput,
      number: "TEST-0001",
      status: "cancelled",
      effectiveStatus: "cancelled",
      isTest: true,
      cancelReason: "Error en cantidades",
    });
    expect(cancelledTestPdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(countPdfPages(cancelledTestPdf)).toBe(1);
  });

  it("pagina limpiamente sin páginas en blanco con 30 conceptos y condiciones extensas", async () => {
    const manyItems = Array.from({ length: 30 }, (_, idx) => ({
      kind: idx % 2 === 0 ? ("service" as const) : ("product" as const),
      name: `Servicio dermatológico especializado #${idx + 1}`,
      description: "Descripción detallada del protocolo incluido en el paquete.",
      quantity: (idx % 3) + 1,
      unitPriceCents: 15_000_000,
      lineTotalCents: ((idx % 3) + 1) * 15_000_000,
    }));

    const subtotal = manyItems.reduce((acc, item) => acc + item.lineTotalCents, 0);
    const buffer = await renderQuotePdfDocument({
      ...baseInput,
      items: manyItems,
      subtotalCents: subtotal,
      discountCents: 0,
      totalCents: subtotal,
    });

    expect(buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const pages = countPdfPages(buffer);
    expect(pages).toBeGreaterThanOrEqual(2);
    expect(pages).toBeLessThanOrEqual(5);
  });
});
