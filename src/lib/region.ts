import type { Locale } from "@/lib/i18n/locale";
import type { Currency } from "@/lib/money";

/**
 * Perfil regional minimalista por organización (CO / MX / BR).
 *
 * Permite configurar defaults por tenant (moneda, zona horaria, formato Intl,
 * código de país telefónico, idioma de plantillas y horario de seguimientos)
 * sin duplicar catálogos i18n ni romper la compatibilidad con upstream.
 */
export const COUNTRIES = ["CO", "MX", "BR"] as const;
export type CountryCode = (typeof COUNTRIES)[number];

export type RegionProfile = {
  code: CountryCode;
  name: string;
  locale: Locale;
  intlLocale: string;
  currency: Currency;
  timezone: string;
  callingCode: string;
  phoneExample: string;
  templateLanguage: string;
  followup: {
    hoursStart: number;
    hoursEnd: number;
    days: number[];
    maxPerDay: number;
    maxPerWeek: number;
  };
};

export const REGION_PROFILES: Record<CountryCode, RegionProfile> = {
  CO: {
    code: "CO",
    name: "Colombia",
    locale: "es",
    intlLocale: "es-CO",
    currency: "COP",
    timezone: "America/Bogota",
    callingCode: "57",
    phoneExample: "57 300 123 4567",
    templateLanguage: "es_CO",
    followup: {
      hoursStart: 420, // 07:00
      hoursEnd: 1140, // 19:00
      days: [1, 2, 3, 4, 5],
      maxPerDay: 1,
      maxPerWeek: 1,
    },
  },
  MX: {
    code: "MX",
    name: "México",
    locale: "es",
    intlLocale: "es-MX",
    currency: "MXN",
    timezone: "America/Mexico_City",
    callingCode: "52",
    phoneExample: "52 555 000 1234",
    templateLanguage: "es_MX",
    followup: {
      hoursStart: 540, // 09:00
      hoursEnd: 1200, // 20:00
      days: [1, 2, 3, 4, 5, 6],
      maxPerDay: 1,
      maxPerWeek: 2,
    },
  },
  BR: {
    code: "BR",
    name: "Brasil",
    locale: "pt-BR",
    intlLocale: "pt-BR",
    currency: "BRL",
    timezone: "America/Sao_Paulo",
    callingCode: "55",
    phoneExample: "55 11 99999 9999",
    templateLanguage: "pt_BR",
    followup: {
      hoursStart: 540,
      hoursEnd: 1200,
      days: [1, 2, 3, 4, 5, 6],
      maxPerDay: 1,
      maxPerWeek: 2,
    },
  },
};

export function isCountryCode(value: unknown): value is CountryCode {
  return (
    typeof value === "string" &&
    (COUNTRIES as readonly string[]).includes(value)
  );
}

export function getRegionProfile(
  country?: string | null,
  locale: Locale = "es"
): RegionProfile {
  if (isCountryCode(country)) return REGION_PROFILES[country];
  return locale === "pt-BR" ? REGION_PROFILES.BR : REGION_PROFILES.MX;
}
