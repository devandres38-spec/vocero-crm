import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUOTE_SETTINGS,
  MAX_ITEM_QUANTITY,
  MAX_QUOTE_ITEMS,
  MAX_QUOTE_MONEY_CENTS,
  MAX_UNIT_PRICE_CENTS,
  QuoteDomainError,
  buildQuotePdfFilename,
  buildQuotePublicUrl,
  calculateQuoteTotals,
  extractQuoteSettings,
  formatQuoteNumber,
  formatQuotePdfCaption,
  formatQuoteShareText,
  quoteSettingsMetadata,
  resolveQuoteStatus,
  validateQuoteCurrencyConsistency,
} from "@/lib/quotes";

describe("quotes domain — cálculos monetarios exactos en BigInt", () => {
  it("calcula totales exactos en COP por encima del límite de int4 ($ 48.000.000 COP)", () => {
    const result = calculateQuoteTotals(
      [
        { quantity: 10, unitPriceCents: 480_000_000 }, // 10 x $4.800.000 = $48.000.000
        { quantity: 2, unitPriceCents: 125_000_000 }, // 2 x $1.250.000 = $2.500.000
      ],
      50_000_000 // descuento global $500.000
    );

    expect(result.items).toEqual([
      { lineTotalCents: 4_800_000_000 },
      { lineTotalCents: 250_000_000 },
    ]);
    expect(result.subtotalCents).toBe(5_050_000_000);
    expect(result.discountCents).toBe(50_000_000);
    expect(result.totalCents).toBe(5_000_000_000);
    expect(Number.isSafeInteger(result.totalCents)).toBe(true);
  });

  it("permite descuento global igual a 0 y hasta el subtotal exacto", () => {
    const full = calculateQuoteTotals([{ quantity: 1, unitPriceCents: 15_000_00 }], 15_000_00);
    expect(full.subtotalCents).toBe(15_000_00);
    expect(full.discountCents).toBe(15_000_00);
    expect(full.totalCents).toBe(0);
  });

  it("rechaza descuento superior al subtotal o negativo", () => {
    expect(() =>
      calculateQuoteTotals([{ quantity: 1, unitPriceCents: 10_000_00 }], 10_000_01)
    ).toThrow(QuoteDomainError);
    expect(() =>
      calculateQuoteTotals([{ quantity: 1, unitPriceCents: 10_000_00 }], -1)
    ).toThrow(QuoteDomainError);
  });

  it("rechaza listas vacías, exceso de conceptos, cantidades o precios fuera de límites seguros", () => {
    expect(() => calculateQuoteTotals([], 0)).toThrow(QuoteDomainError);

    const tooMany = Array.from({ length: MAX_QUOTE_ITEMS + 1 }, () => ({
      quantity: 1,
      unitPriceCents: 100,
    }));
    expect(() => calculateQuoteTotals(tooMany, 0)).toThrow(QuoteDomainError);

    expect(() =>
      calculateQuoteTotals([{ quantity: 0, unitPriceCents: 100 }], 0)
    ).toThrow(QuoteDomainError);
    expect(() =>
      calculateQuoteTotals([{ quantity: 1.5, unitPriceCents: 100 }], 0)
    ).toThrow(QuoteDomainError);
    expect(() =>
      calculateQuoteTotals([{ quantity: MAX_ITEM_QUANTITY + 1, unitPriceCents: 100 }], 0)
    ).toThrow(QuoteDomainError);
    expect(() =>
      calculateQuoteTotals([{ quantity: 1, unitPriceCents: -100 }], 0)
    ).toThrow(QuoteDomainError);
    expect(() =>
      calculateQuoteTotals([{ quantity: 1, unitPriceCents: MAX_UNIT_PRICE_CENTS + 1 }], 0)
    ).toThrow(QuoteDomainError);

    // Desbordamiento controlado del subtotal sobre MAX_QUOTE_MONEY_CENTS
    expect(() =>
      calculateQuoteTotals(
        [{ quantity: 10_000, unitPriceCents: MAX_UNIT_PRICE_CENTS }],
        0
      )
    ).toThrow(QuoteDomainError);
    expect(MAX_QUOTE_MONEY_CENTS).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });

  it("verifica consistencia estricta de moneda entre cotización e ítems de catálogo", () => {
    expect(() =>
      validateQuoteCurrencyConsistency("COP", ["COP", null, "cop"])
    ).not.toThrow();

    expect(() =>
      validateQuoteCurrencyConsistency("COP", ["COP", "USD"])
    ).toThrow(QuoteDomainError);

    expect(() =>
      validateQuoteCurrencyConsistency("INVALID", [])
    ).toThrow(QuoteDomainError);
  });
});

describe("quotes domain — ciclo de vida, numeración y configuración", () => {
  it("deriva expired únicamente para issued y sent vencidas, preservando draft/accepted/rejected/cancelled", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    const past = new Date("2026-12-27T23:59:59Z");
    const future = new Date("2026-12-29T00:00:00Z");

    expect(resolveQuoteStatus("draft", past, now)).toBe("draft");
    expect(resolveQuoteStatus("issued", past, now)).toBe("expired");
    expect(resolveQuoteStatus("sent", past, now)).toBe("expired");
    expect(resolveQuoteStatus("issued", future, now)).toBe("issued");
    expect(resolveQuoteStatus("sent", future, now)).toBe("sent");
    expect(resolveQuoteStatus("accepted", past, now)).toBe("accepted");
    expect(resolveQuoteStatus("rejected", past, now)).toBe("rejected");
    expect(resolveQuoteStatus("cancelled", past, now)).toBe("cancelled");
  });

  it("formatea numeración comercial y de laboratorio de forma disjunta", () => {
    expect(formatQuoteNumber("COT", 1, false)).toBe("COT-0001");
    expect(formatQuoteNumber("cot", 42, false)).toBe("COT-0042");
    expect(formatQuoteNumber("COT", 12345, false)).toBe("COT-12345");
    expect(formatQuoteNumber("COT", 1, true)).toBe("TEST-0001");
    expect(formatQuoteNumber("PRO", 9, true)).toBe("TEST-0009");
  });

  it("extrae y persiste quoteSettings en organization.metadata reservando el prefijo TEST", () => {
    const defaults = extractQuoteSettings(null);
    expect(defaults).toEqual(DEFAULT_QUOTE_SETTINGS);

    const saved = quoteSettingsMetadata(
      JSON.stringify({ branding: { name: "Lumière" } }),
      {
        prefix: "lum",
        defaultValidityDays: 20,
        defaultNotes: "Precios en COP.",
        defaultTerms: "Válido 20 días.",
        aiQuotesEnabled: false,
      }
    );
    const parsed = JSON.parse(saved) as Record<string, unknown>;
    expect(parsed.branding).toEqual({ name: "Lumière" });
    expect(extractQuoteSettings(saved)).toEqual({
      prefix: "LUM",
      defaultValidityDays: 20,
      defaultNotes: "Precios en COP.",
      defaultTerms: "Válido 20 días.",
      aiQuotesEnabled: false,
    });

    // Prefijo reservado "TEST" cae de vuelta al default "COT"
    expect(
      extractQuoteSettings(
        JSON.stringify({ quoteSettings: { prefix: "TEST", defaultValidityDays: 0 } })
      )
    ).toMatchObject({
      prefix: "COT",
      defaultValidityDays: 1,
    });
  });

  it("construye enlaces, textos de canal y nombres de archivo PDF seguros", () => {
    expect(buildQuotePublicUrl("https://dev.aliantiscrm.com/", "a".repeat(48))).toBe(
      `https://dev.aliantiscrm.com/cotizacion/${"a".repeat(48)}`
    );

    expect(buildQuotePdfFilename("COT-0007", "María José")).toBe(
      "cotizacion-cot-0007-maria-jose.pdf"
    );

    const waText = formatQuoteShareText({
      number: "COT-0007",
      title: "Plan facial trimestral",
      totalFormatted: "$ 840.000",
      validUntilFormatted: "12 ene 2027",
      publicUrl: "https://dev.aliantiscrm.com/cotizacion/abc",
      channel: "whatsapp",
    });
    expect(waText).toContain("*Cotización COT-0007*");
    expect(waText).toContain("$ 840.000");
    expect(waText).toContain("https://dev.aliantiscrm.com/cotizacion/abc");

    const igText = formatQuoteShareText({
      number: "COT-0007",
      title: "Plan facial",
      totalFormatted: "$ 840.000",
      validUntilFormatted: null,
      publicUrl: "https://dev.aliantiscrm.com/cotizacion/abc",
      channel: "instagram",
    });
    expect(igText).not.toContain("*Cotización");
    expect(igText).toContain("Cotización COT-0007");

    const caption = formatQuotePdfCaption({
      number: "COT-0007",
      title: "Plan facial",
      totalFormatted: "$ 840.000",
      validUntilFormatted: "12 ene 2027",
      publicUrl: "https://dev.aliantiscrm.com/cotizacion/abc",
    });
    expect(caption.length).toBeLessThanOrEqual(1024);
    expect(caption).toContain("COT-0007");
  });
});
