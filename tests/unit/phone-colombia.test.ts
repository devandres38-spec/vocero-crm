import { describe, expect, it } from "vitest";
import { formatPhone } from "@/lib/utils";
import { normalizeMx, normalizeRecipient } from "@/lib/meta/client";

describe("numeración telefónica Colombia (+57, CRC 10 dígitos)", () => {
  it("formatea celulares colombianos (+57 3XX XXX XXXX) y fijos (+57 60X XXX XXXX)", () => {
    expect(formatPhone("573001234567", "es")).toBe("+57 300 123 4567");
    expect(formatPhone("+573159876543", "es")).toBe("+57 315 987 6543");
    expect(formatPhone("576012345678", "es")).toBe("+57 601 234 5678");
    expect(formatPhone("576045551234", "es")).toBe("+57 604 555 1234");
  });

  it("no altera identidades colombianas en normalizeMx ni normalizeRecipient y conserva 521→52", () => {
    expect(normalizeMx("573001234567")).toBe("573001234567");
    expect(normalizeRecipient("573001234567")).toBe("573001234567");
    expect(normalizeMx("5215512345678")).toBe("525512345678");
  });
});
