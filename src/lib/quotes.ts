import { parseMetadata } from "@/lib/branding-metadata";
import type { Channel } from "@/lib/channels";
import {
  CHANNEL_SHARE_RULES,
  MAX_WHATSAPP_CAPTION_CHARS,
  truncateForChannel,
} from "@/lib/catalog-share";
import { isCurrency } from "@/lib/money";

export const QUOTE_STORED_STATUSES = [
  "draft",
  "issued",
  "sent",
  "accepted",
  "rejected",
  "cancelled",
] as const;

export type QuoteStoredStatus = (typeof QUOTE_STORED_STATUSES)[number];
export type QuoteEffectiveStatus = QuoteStoredStatus | "expired";
export type QuoteItemKind = "product" | "service" | "custom";
export type QuoteOrigin = "operator" | "ai";
export type QuoteCounterScope = "live" | "test";

/** Límites numéricos seguros para mantener exactitud exacta dentro de int8 y Number.MAX_SAFE_INTEGER. */
export const MAX_QUOTE_ITEMS = 50;
export const MAX_ITEM_QUANTITY = 10_000;
/** $100.000.000.000,00 (100 mil millones en unidades, en centavos). */
export const MAX_UNIT_PRICE_CENTS = 10_000_000_000_000;
/** $9.000.000.000.000,00 (< Number.MAX_SAFE_INTEGER = 9_007_199_254_740_991). */
export const MAX_QUOTE_MONEY_CENTS = 900_000_000_000_000;

export const MAX_QUOTE_PREFIX_LEN = 10;
export const MIN_QUOTE_VALIDITY_DAYS = 1;
export const MAX_QUOTE_VALIDITY_DAYS = 365;
export const MAX_QUOTE_NOTES_LEN = 1000;
export const MAX_QUOTE_TERMS_LEN = 2000;
export const MAX_QUOTE_TITLE_LEN = 120;
export const MAX_QUOTE_RESPONSE_NOTE_LEN = 400;
export const MAX_QUOTE_CANCEL_REASON_LEN = 300;
export const RESERVED_TEST_PREFIX = "TEST";

export type QuoteSettings = {
  prefix: string;
  defaultValidityDays: number;
  defaultNotes: string | null;
  defaultTerms: string | null;
  aiQuotesEnabled: boolean;
};

export const DEFAULT_QUOTE_SETTINGS: QuoteSettings = {
  prefix: "COT",
  defaultValidityDays: 15,
  defaultNotes: null,
  defaultTerms: null,
  aiQuotesEnabled: true,
};

export type QuoteDomainErrorCode =
  | "empty_items"
  | "too_many_items"
  | "invalid_quantity"
  | "invalid_unit_price"
  | "invalid_discount"
  | "discount_exceeds_subtotal"
  | "amount_overflow"
  | "invalid_currency"
  | "currency_mismatch";

export class QuoteDomainError extends Error {
  readonly code: QuoteDomainErrorCode;

  constructor(code: QuoteDomainErrorCode, message: string) {
    super(message);
    this.name = "QuoteDomainError";
    this.code = code;
  }
}

export type QuoteLineCalcInput = {
  quantity: number;
  unitPriceCents: number;
};

export type QuoteTotalsResult = {
  items: Array<{ lineTotalCents: number }>;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
};

const MAX_QUOTE_MONEY_BIGINT = BigInt(MAX_QUOTE_MONEY_CENTS);

/**
 * Calcula totales en centavos usando aritmética entera exacta en BigInt.
 * Evita redondeos, flotantes y desbordamientos silenciosos de int4/Number.
 */
export function calculateQuoteTotals(
  items: readonly QuoteLineCalcInput[],
  discountCents = 0
): QuoteTotalsResult {
  if (items.length === 0) {
    throw new QuoteDomainError(
      "empty_items",
      "La cotización debe incluir al menos un concepto."
    );
  }
  if (items.length > MAX_QUOTE_ITEMS) {
    throw new QuoteDomainError(
      "too_many_items",
      `Una cotización admite máximo ${MAX_QUOTE_ITEMS} conceptos.`
    );
  }
  if (
    !Number.isInteger(discountCents) ||
    discountCents < 0 ||
    discountCents > MAX_QUOTE_MONEY_CENTS
  ) {
    throw new QuoteDomainError(
      "invalid_discount",
      "El descuento global debe ser un monto entero positivo dentro del límite seguro."
    );
  }

  let subtotal = 0n;
  const computedItems: Array<{ lineTotalCents: number }> = [];

  for (const item of items) {
    if (
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_ITEM_QUANTITY
    ) {
      throw new QuoteDomainError(
        "invalid_quantity",
        `La cantidad debe ser un entero entre 1 y ${MAX_ITEM_QUANTITY}.`
      );
    }
    if (
      !Number.isInteger(item.unitPriceCents) ||
      item.unitPriceCents < 0 ||
      item.unitPriceCents > MAX_UNIT_PRICE_CENTS
    ) {
      throw new QuoteDomainError(
        "invalid_unit_price",
        "El precio unitario está fuera del rango permitido."
      );
    }

    const lineTotal = BigInt(item.quantity) * BigInt(item.unitPriceCents);
    if (lineTotal > MAX_QUOTE_MONEY_BIGINT) {
      throw new QuoteDomainError(
        "amount_overflow",
        "El importe de un concepto supera el límite máximo permitido."
      );
    }

    subtotal += lineTotal;
    if (subtotal > MAX_QUOTE_MONEY_BIGINT) {
      throw new QuoteDomainError(
        "amount_overflow",
        "El subtotal de la cotización supera el límite máximo permitido."
      );
    }

    computedItems.push({ lineTotalCents: Number(lineTotal) });
  }

  const discount = BigInt(discountCents);
  if (discount > subtotal) {
    throw new QuoteDomainError(
      "discount_exceeds_subtotal",
      "El descuento no puede superar el subtotal de la cotización."
    );
  }

  const total = subtotal - discount;
  return {
    items: computedItems,
    subtotalCents: Number(subtotal),
    discountCents: Number(discount),
    totalCents: Number(total),
  };
}

export function validateQuoteCurrencyConsistency(
  quoteCurrency: string,
  itemCurrencies: readonly (string | null | undefined)[]
): string {
  const normalizedQuote = quoteCurrency.trim().toUpperCase();
  if (!isCurrency(normalizedQuote)) {
    throw new QuoteDomainError(
      "invalid_currency",
      `Moneda no reconocida: ${quoteCurrency}.`
    );
  }

  for (const raw of itemCurrencies) {
    if (!raw) continue;
    const normalizedItem = raw.trim().toUpperCase();
    if (normalizedItem !== normalizedQuote) {
      throw new QuoteDomainError(
        "currency_mismatch",
        `No se pueden mezclar conceptos en ${normalizedItem} dentro de una cotización en ${normalizedQuote}.`
      );
    }
  }

  return normalizedQuote;
}

/**
 * Deriva `expired` de forma determinista sin requerir cron de expiración.
 * Solo una cotización emitida o enviada con vigencia vencida pasa a `expired`.
 */
export function resolveQuoteStatus(
  status: QuoteStoredStatus,
  validUntil: Date | string | null | undefined,
  now: Date = new Date()
): QuoteEffectiveStatus {
  if (status !== "issued" && status !== "sent") return status;
  if (!validUntil) return status;
  const deadline = validUntil instanceof Date ? validUntil : new Date(validUntil);
  if (Number.isNaN(deadline.getTime())) return status;
  return deadline.getTime() < now.getTime() ? "expired" : status;
}

export function normalizeQuotePrefix(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_QUOTE_SETTINGS.prefix;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_QUOTE_PREFIX_LEN);
  if (!cleaned || cleaned === RESERVED_TEST_PREFIX) {
    return DEFAULT_QUOTE_SETTINGS.prefix;
  }
  return cleaned;
}

function clampValidityDays(raw: unknown): number {
  const n = typeof raw === "number" ? Math.trunc(raw) : Number.NaN;
  if (!Number.isFinite(n)) return DEFAULT_QUOTE_SETTINGS.defaultValidityDays;
  return Math.min(MAX_QUOTE_VALIDITY_DAYS, Math.max(MIN_QUOTE_VALIDITY_DAYS, n));
}

function cleanOptionalText(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

export function normalizeQuoteSettings(
  partial: Partial<QuoteSettings> | null | undefined
): QuoteSettings {
  if (!partial) return { ...DEFAULT_QUOTE_SETTINGS };
  return {
    prefix: normalizeQuotePrefix(partial.prefix),
    defaultValidityDays: clampValidityDays(partial.defaultValidityDays),
    defaultNotes: cleanOptionalText(partial.defaultNotes, MAX_QUOTE_NOTES_LEN),
    defaultTerms: cleanOptionalText(partial.defaultTerms, MAX_QUOTE_TERMS_LEN),
    aiQuotesEnabled:
      typeof partial.aiQuotesEnabled === "boolean"
        ? partial.aiQuotesEnabled
        : DEFAULT_QUOTE_SETTINGS.aiQuotesEnabled,
  };
}

export function extractQuoteSettings(metadata: string | null): QuoteSettings {
  const meta = parseMetadata(metadata);
  const raw = meta.quoteSettings;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_QUOTE_SETTINGS };
  }
  return normalizeQuoteSettings(raw as Partial<QuoteSettings>);
}

export function quoteSettingsMetadata(
  metadata: string | null,
  patch: Partial<QuoteSettings>
): string {
  const meta = parseMetadata(metadata);
  const current = extractQuoteSettings(metadata);
  const next = normalizeQuoteSettings({ ...current, ...patch });
  return JSON.stringify({ ...meta, quoteSettings: next });
}

export function formatQuoteNumber(
  prefix: string,
  sequenceNumber: number,
  isTest: boolean
): string {
  const seq = Math.max(1, Math.trunc(sequenceNumber));
  const padded = String(seq).padStart(4, "0");
  if (isTest) return `${RESERVED_TEST_PREFIX}-${padded}`;
  return `${normalizeQuotePrefix(prefix)}-${padded}`;
}

export function buildQuotePublicUrl(baseUrl: string, publicToken: string): string {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  return `${normalizedBase}/cotizacion/${encodeURIComponent(publicToken)}`;
}

export function buildQuotePdfFilename(
  number: string,
  contactName?: string | null
): string {
  const slugify = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);

  const numPart = slugify(number) || "sin-numero";
  const contactPart = contactName ? slugify(contactName) : "";
  return contactPart
    ? `cotizacion-${numPart}-${contactPart}.pdf`
    : `cotizacion-${numPart}.pdf`;
}

export function formatQuoteShareText(input: {
  number: string;
  title?: string | null;
  totalFormatted: string;
  validUntilFormatted?: string | null;
  publicUrl: string;
  channel: Channel;
}): string {
  const isWa =
    (CHANNEL_SHARE_RULES[input.channel] ?? CHANNEL_SHARE_RULES.whatsapp)
      .textFormat === "whatsapp";
  const heading = isWa
    ? `*Cotización ${input.number}*`
    : `Cotización ${input.number}`;

  const lines: string[] = [heading];
  if (input.title?.trim()) {
    lines.push(input.title.trim());
  }
  lines.push(`Total: ${input.totalFormatted}`);
  if (input.validUntilFormatted) {
    lines.push(`Vigencia: hasta ${input.validUntilFormatted}`);
  }
  lines.push(`Ver y responder en línea: ${input.publicUrl}`);

  return truncateForChannel(lines.join("\n"), input.channel);
}

export function formatQuotePdfCaption(input: {
  number: string;
  title?: string | null;
  totalFormatted: string;
  validUntilFormatted?: string | null;
  publicUrl: string;
}): string {
  const lines: string[] = [`*Cotización ${input.number}*`];
  if (input.title?.trim()) {
    lines.push(input.title.trim());
  }
  lines.push(`Total: ${input.totalFormatted}`);
  if (input.validUntilFormatted) {
    lines.push(`Vigencia: hasta ${input.validUntilFormatted}`);
  }
  lines.push(`Aceptar o revisar en línea: ${input.publicUrl}`);

  return truncateForChannel(
    lines.join("\n"),
    "whatsapp",
    MAX_WHATSAPP_CAPTION_CHARS
  );
}
