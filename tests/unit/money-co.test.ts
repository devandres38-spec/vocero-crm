import { describe, expect, it } from "vitest";
import { formatMoneyCents, parseMoneyToCents } from "@/lib/money";

describe("formato y parseo de pesos colombianos (COP / es-CO)", () => {
  it("formatea COP entero sin decimales en es-CO usando separador de miles con punto", () => {
    const out = formatMoneyCents(150_000_00, "COP", "es-CO");
    expect(out).not.toBeNull();
    expect(out!).toMatch(/^\$\s?150\.000$/);
    expect(out!).not.toContain(",00");
  });

  it("muestra decimales en COP solo cuando existen centavos reales", () => {
    const out = formatMoneyCents(150_000_50, "COP", "es-CO");
    expect(out).not.toBeNull();
    expect(out!).toMatch(/150\.000,5/);
  });

  it("parsea montos colombianos con punto de miles y coma decimal", () => {
    expect(parseMoneyToCents("150.000")).toBe(15_000_000);
    expect(parseMoneyToCents("1.500.000")).toBe(150_000_000);
    expect(parseMoneyToCents("150.000,50")).toBe(15_000_050);
  });

  it("mantiene intacto MXN con 2 decimales por defecto", () => {
    expect(formatMoneyCents(1_250_050, "MXN")).toContain("12,500.50");
  });
});
