import { z } from "zod";
import { apiError } from "@/lib/api";
import {
  MAX_ITEM_QUANTITY,
  MAX_QUOTE_CANCEL_REASON_LEN,
  MAX_QUOTE_ITEMS,
  MAX_QUOTE_MONEY_CENTS,
  MAX_QUOTE_NOTES_LEN,
  MAX_QUOTE_PREFIX_LEN,
  MAX_QUOTE_RESPONSE_NOTE_LEN,
  MAX_QUOTE_TERMS_LEN,
  MAX_QUOTE_TITLE_LEN,
  MAX_QUOTE_VALIDITY_DAYS,
  MAX_UNIT_PRICE_CENTS,
  MIN_QUOTE_VALIDITY_DAYS,
  RESERVED_TEST_PREFIX,
} from "@/lib/quotes";
import { QuoteStoreError } from "@/server/quotes/store";

export const quoteItemInputSchema = z.object({
  catalogItemId: z.string().trim().min(1).max(64).nullable().optional(),
  kind: z.enum(["product", "service", "custom"]).optional(),
  name: z.string().trim().max(160).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  quantity: z.number().int().min(1).max(MAX_ITEM_QUANTITY),
  unitPriceCents: z
    .number()
    .int()
    .min(0)
    .max(MAX_UNIT_PRICE_CENTS)
    .optional(),
});

const optionalDateSchema = z
  .union([z.string().datetime({ offset: true }), z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      return new Date(`${val}T23:59:59.000Z`);
    }
    return new Date(val);
  });

export const createQuoteBodySchema = z.object({
  contactId: z.string().trim().min(1).max(64),
  conversationId: z.string().trim().min(1).max(64).nullable().optional(),
  title: z.string().trim().max(MAX_QUOTE_TITLE_LEN).nullable().optional(),
  discountCents: z
    .number()
    .int()
    .min(0)
    .max(MAX_QUOTE_MONEY_CENTS)
    .optional(),
  validUntil: optionalDateSchema,
  notes: z.string().trim().max(MAX_QUOTE_NOTES_LEN).nullable().optional(),
  terms: z.string().trim().max(MAX_QUOTE_TERMS_LEN).nullable().optional(),
  items: z.array(quoteItemInputSchema).min(1).max(MAX_QUOTE_ITEMS),
  issueNow: z.boolean().optional(),
});

export const updateQuoteBodySchema = z.object({
  contactId: z.string().trim().min(1).max(64).optional(),
  conversationId: z.string().trim().min(1).max(64).nullable().optional(),
  title: z.string().trim().max(MAX_QUOTE_TITLE_LEN).nullable().optional(),
  discountCents: z
    .number()
    .int()
    .min(0)
    .max(MAX_QUOTE_MONEY_CENTS)
    .optional(),
  validUntil: optionalDateSchema,
  notes: z.string().trim().max(MAX_QUOTE_NOTES_LEN).nullable().optional(),
  terms: z.string().trim().max(MAX_QUOTE_TERMS_LEN).nullable().optional(),
  items: z.array(quoteItemInputSchema).min(1).max(MAX_QUOTE_ITEMS),
});

export const quoteStatusBodySchema = z.object({
  action: z.enum(["issue", "mark_sent", "accept", "reject", "cancel"]),
  note: z.string().trim().max(MAX_QUOTE_RESPONSE_NOTE_LEN).nullable().optional(),
  reason: z.string().trim().max(MAX_QUOTE_CANCEL_REASON_LEN).nullable().optional(),
});

export const sendQuoteBodySchema = z.object({
  conversationId: z.string().trim().min(1).max(64),
  delivery: z.enum(["pdf", "link"]).default("pdf"),
});

export const updateQuoteSettingsBodySchema = z.object({
  prefix: z
    .string()
    .trim()
    .min(1)
    .max(MAX_QUOTE_PREFIX_LEN)
    .regex(/^[A-Za-z0-9-]+$/, "Usa solo letras, números o guion en el prefijo.")
    .refine(
      (v) => v.trim().toUpperCase() !== RESERVED_TEST_PREFIX,
      `El prefijo «${RESERVED_TEST_PREFIX}» está reservado para cotizaciones de prueba.`
    )
    .optional(),
  defaultValidityDays: z
    .number()
    .int()
    .min(MIN_QUOTE_VALIDITY_DAYS)
    .max(MAX_QUOTE_VALIDITY_DAYS)
    .optional(),
  defaultNotes: z.string().trim().max(MAX_QUOTE_NOTES_LEN).nullable().optional(),
  defaultTerms: z.string().trim().max(MAX_QUOTE_TERMS_LEN).nullable().optional(),
  aiQuotesEnabled: z.boolean().optional(),
});

export const publicRespondQuoteBodySchema = z.object({
  action: z.enum(["accept", "reject"]),
  note: z.string().trim().max(MAX_QUOTE_RESPONSE_NOTE_LEN).nullable().optional(),
});

export function handleQuoteError(err: unknown): Response | null {
  if (err instanceof QuoteStoreError) {
    return apiError(err.status, err.code, err.message);
  }
  return null;
}

export const PUBLIC_QUOTE_SECURITY_HEADERS: Record<string, string> = {
  "cache-control": "no-store, max-age=0",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
