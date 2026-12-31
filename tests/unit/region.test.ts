import { describe, expect, it } from "vitest";
import { getRegionProfile } from "@/lib/region";
import { intlLocale } from "@/lib/i18n/locale";

describe("perfil regional multi-tenant (CO / MX / BR)", () => {
  it("resuelve Colombia (CO) con es-CO, COP, America/Bogota, +57, es_CO y horario de seguimiento Lun-Vie 07:00-19:00", () => {
    const co = getRegionProfile("CO", "es");
    expect(co).toMatchObject({
      code: "CO",
      intlLocale: "es-CO",
      currency: "COP",
      timezone: "America/Bogota",
      callingCode: "57",
      phoneExample: "57 300 123 4567",
      templateLanguage: "es_CO",
      followup: {
        hoursStart: 420,
        hoursEnd: 1140,
        days: [1, 2, 3, 4, 5],
        maxPerDay: 1,
        maxPerWeek: 1,
      },
    });
    expect(intlLocale("es", "CO")).toBe("es-CO");
  });

  it("preserva compatibilidad upstream cuando no hay country (MX para es, BR para pt-BR)", () => {
    expect(intlLocale("es")).toBe("es-MX");
    expect(intlLocale("pt-BR")).toBe("pt-BR");
    expect(getRegionProfile(undefined, "es").code).toBe("MX");
    expect(getRegionProfile(undefined, "pt-BR").code).toBe("BR");
  });
});
