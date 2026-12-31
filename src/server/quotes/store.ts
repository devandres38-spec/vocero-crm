import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { normalizeBranding, type Branding } from "@/lib/branding";
import { parseMetadata } from "@/lib/branding-metadata";
import {
  extractCatalogAppearance,
  resolveCatalogAppearance,
  type ResolvedCatalogAppearance,
} from "@/lib/catalog";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import {
  MAX_QUOTE_CANCEL_REASON_LEN,
  MAX_QUOTE_NOTES_LEN,
  MAX_QUOTE_RESPONSE_NOTE_LEN,
  MAX_QUOTE_TERMS_LEN,
  MAX_QUOTE_TITLE_LEN,
  QuoteDomainError,
  buildQuotePublicUrl,
  calculateQuoteTotals,
  extractQuoteSettings,
  formatQuoteNumber,
  quoteSettingsMetadata,
  resolveQuoteStatus,
  validateQuoteCurrencyConsistency,
  type QuoteCounterScope,
  type QuoteEffectiveStatus,
  type QuoteItemKind,
  type QuoteOrigin,
  type QuoteSettings,
  type QuoteStoredStatus,
} from "@/lib/quotes";
import { getRegionProfile } from "@/lib/region";
import { publish } from "@/server/events/bus";

const PUBLIC_TOKEN_RE = /^[0-9a-f]{48}$/;

export type QuoteStoreErrorCode =
  | "quote_not_found"
  | "contact_not_found"
  | "conversation_not_found"
  | "catalog_item_not_found"
  | "item_without_price"
  | "invalid_item"
  | "quote_immutable"
  | "quote_not_draft"
  | "quote_already_responded"
  | "quote_already_cancelled"
  | "quote_cancelled"
  | "quote_expired"
  | "use_delete_for_draft"
  | "invalid_transition"
  | "currency_mismatch"
  | "invalid_currency"
  | "empty_items"
  | "too_many_items"
  | "invalid_quantity"
  | "invalid_unit_price"
  | "invalid_discount"
  | "discount_exceeds_subtotal"
  | "amount_overflow";

export class QuoteStoreError extends Error {
  readonly status: number;
  readonly code: QuoteStoreErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: QuoteStoreErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "QuoteStoreError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type QuoteItemInput = {
  catalogItemId?: string | null;
  kind?: QuoteItemKind;
  name?: string;
  description?: string | null;
  quantity: number;
  unitPriceCents?: number;
};

export type CreateQuoteInput = {
  contactId: string;
  conversationId?: string | null;
  title?: string | null;
  discountCents?: number;
  validUntil?: Date | null;
  notes?: string | null;
  terms?: string | null;
  items: QuoteItemInput[];
  issueNow?: boolean;
  origin?: QuoteOrigin;
  createdByUserId?: string | null;
  isTest?: boolean;
};

export type UpdateDraftQuoteInput = {
  contactId?: string;
  conversationId?: string | null;
  title?: string | null;
  discountCents?: number;
  validUntil?: Date | null;
  notes?: string | null;
  terms?: string | null;
  items: QuoteItemInput[];
};

export type QuoteItemDTO = {
  id: string;
  catalogItemId: string | null;
  kind: QuoteItemKind;
  name: string;
  description: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  position: number;
};

export type QuoteSummaryDTO = {
  id: string;
  contactId: string | null;
  conversationId: string | null;
  isTest: boolean;
  number: string;
  sequenceNumber: number;
  publicToken: string | null;
  publicUrl: string | null;
  status: QuoteStoredStatus;
  effectiveStatus: QuoteEffectiveStatus;
  origin: QuoteOrigin;
  currency: string;
  title: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  validUntil: Date | null;
  notes: string | null;
  terms: string | null;
  contactNameSnapshot: string;
  contactPhoneSnapshot: string | null;
  issuerNameSnapshot: string;
  issuedAt: Date | null;
  sentAt: Date | null;
  viewedAt: Date | null;
  respondedAt: Date | null;
  clientResponseNote: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  itemCount: number;
};

export type QuoteDetailDTO = QuoteSummaryDTO & {
  items: QuoteItemDTO[];
};

export type QuoteListCounts = {
  total: number;
  draft: number;
  issued: number;
  sent: number;
  accepted: number;
  rejected: number;
  cancelled: number;
  expired: number;
};

export type PublicQuoteDTO = {
  quote: QuoteDetailDTO;
  organizationId: string;
  slug: string;
  branding: Branding;
  appearance: ResolvedCatalogAppearance;
  intlLocale: string;
  locale: "es" | "pt-BR";
  whatsappPhone: string | null;
  viewedAt: Date | null;
  effectiveStatus: QuoteEffectiveStatus;
};

function generatePublicToken(): string {
  return randomBytes(24).toString("hex");
}

function cleanText(raw: string | null | undefined, maxLen: number): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function rethrowDomainError(err: unknown): never {
  if (err instanceof QuoteDomainError) {
    throw new QuoteStoreError(422, err.code, err.message);
  }
  throw err;
}

function defaultValidUntilDate(days: number, now = new Date()): Date {
  const d = new Date(now.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  // Fija el vencimiento al cierre del día UTC para evitar expiraciones prematuras a mediodía.
  d.setUTCHours(23, 59, 59, 0);
  return d;
}

function toQuoteSummaryDTO(
  row: typeof schema.quote.$inferSelect,
  itemCount: number,
  now = new Date()
): QuoteSummaryDTO {
  const effectiveStatus = resolveQuoteStatus(row.status, row.validUntil, now);
  const publicUrl =
    row.status !== "draft" && row.publicToken
      ? buildQuotePublicUrl(getEnv().APP_BASE_URL, row.publicToken)
      : null;

  return {
    id: row.id,
    contactId: row.contactId,
    conversationId: row.conversationId,
    isTest: row.isTest,
    number: row.number,
    sequenceNumber: row.sequenceNumber,
    publicToken: row.status !== "draft" ? row.publicToken : null,
    publicUrl,
    status: row.status,
    effectiveStatus,
    origin: row.origin,
    currency: row.currency,
    title: row.title,
    subtotalCents: row.subtotalCents,
    discountCents: row.discountCents,
    totalCents: row.totalCents,
    validUntil: row.validUntil,
    notes: row.notes,
    terms: row.terms,
    contactNameSnapshot: row.contactNameSnapshot,
    contactPhoneSnapshot: row.contactPhoneSnapshot,
    issuerNameSnapshot: row.issuerNameSnapshot,
    issuedAt: row.issuedAt,
    sentAt: row.sentAt,
    viewedAt: row.viewedAt,
    respondedAt: row.respondedAt,
    clientResponseNote: row.clientResponseNote,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    itemCount,
  };
}

function toQuoteItemDTO(row: typeof schema.quoteItem.$inferSelect): QuoteItemDTO {
  return {
    id: row.id,
    catalogItemId: row.catalogItemId,
    kind: row.kind,
    name: row.name,
    description: row.description,
    quantity: row.quantity,
    unitPriceCents: row.unitPriceCents,
    lineTotalCents: row.lineTotalCents,
    position: row.position,
  };
}

async function loadOrgQuoteContext(organizationId: string) {
  const db = getDb();
  const [org] = await db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      slug: schema.organization.slug,
      metadata: schema.organization.metadata,
      suspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);

  if (!org) {
    throw new QuoteStoreError(404, "quote_not_found", "Organización no encontrada.");
  }

  const meta = parseMetadata(org.metadata);
  const branding = normalizeBranding(
    (meta.branding as Partial<Branding> | undefined) ?? null
  );
  const region = getRegionProfile(branding.country);
  const settings = extractQuoteSettings(org.metadata);

  return {
    org,
    branding,
    region,
    settings,
    currency: branding.currency,
    issuerName: branding.name?.trim() || org.name,
  };
}

type ResolvedQuoteItem = {
  catalogItemId: string | null;
  kind: QuoteItemKind;
  name: string;
  description: string | null;
  quantity: number;
  unitPriceCents: number;
};

async function resolveQuoteItems(
  organizationId: string,
  quoteCurrency: string,
  rawItems: readonly QuoteItemInput[]
): Promise<{
  resolved: ResolvedQuoteItem[];
}> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new QuoteStoreError(
      422,
      "empty_items",
      "La cotización debe incluir al menos un concepto."
    );
  }

  const db = getDb();
  const catalogIds = [
    ...new Set(
      rawItems
        .map((i) => i.catalogItemId?.trim() || null)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  const catalogMap = new Map<string, typeof schema.catalogItem.$inferSelect>();
  if (catalogIds.length > 0) {
    const rows = await db
      .select()
      .from(schema.catalogItem)
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          inArray(schema.catalogItem.id, catalogIds)
        )
      );
    for (const row of rows) {
      catalogMap.set(row.id, row);
    }
  }

  const itemCurrencies: Array<string | null> = [];
  const resolved: ResolvedQuoteItem[] = [];

  for (const item of rawItems) {
    const catId = item.catalogItemId?.trim() || null;
    if (catId) {
      const cat = catalogMap.get(catId);
      if (!cat) {
        throw new QuoteStoreError(
          404,
          "catalog_item_not_found",
          "Uno de los elementos del catálogo ya no existe en esta organización."
        );
      }
      itemCurrencies.push(cat.currency ?? null);
      const unitPrice =
        item.unitPriceCents !== undefined ? item.unitPriceCents : cat.priceCents;
      if (unitPrice === null || unitPrice === undefined) {
        throw new QuoteStoreError(
          422,
          "item_without_price",
          `El elemento «${cat.name}» no tiene precio definido.`,
          { itemId: cat.id, itemName: cat.name }
        );
      }
      resolved.push({
        catalogItemId: cat.id,
        kind: cat.kind,
        name: cleanText(item.name, 160) ?? cat.name,
        description:
          item.description !== undefined
            ? cleanText(item.description, 500)
            : cat.description,
        quantity: item.quantity,
        unitPriceCents: unitPrice,
      });
    } else {
      const name = cleanText(item.name, 160);
      if (!name) {
        throw new QuoteStoreError(
          422,
          "invalid_item",
          "Cada concepto manual debe tener un nombre."
        );
      }
      if (item.unitPriceCents === undefined || item.unitPriceCents === null) {
        throw new QuoteStoreError(
          422,
          "invalid_unit_price",
          `El concepto «${name}» requiere un precio unitario.`
        );
      }
      resolved.push({
        catalogItemId: null,
        kind: item.kind ?? "custom",
        name,
        description: cleanText(item.description, 500),
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
      });
    }
  }

  try {
    validateQuoteCurrencyConsistency(quoteCurrency, itemCurrencies);
  } catch (err) {
    rethrowDomainError(err);
  }

  return { resolved };
}

function calculateQuoteTotalsSafe(
  items: readonly { quantity: number; unitPriceCents: number }[],
  discountCents: number
) {
  try {
    return calculateQuoteTotals(items, discountCents);
  } catch (err) {
    rethrowDomainError(err);
  }
}

export async function getQuoteSettings(organizationId: string): Promise<{
  settings: QuoteSettings;
  currency: string;
  intlLocale: string;
  organizationName: string;
}> {
  const ctx = await loadOrgQuoteContext(organizationId);
  return {
    settings: ctx.settings,
    currency: ctx.currency,
    intlLocale: ctx.region.intlLocale,
    organizationName: ctx.issuerName,
  };
}

export async function updateQuoteSettings(
  organizationId: string,
  patch: Partial<QuoteSettings>
): Promise<QuoteSettings> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const locked = await tx.execute<{ metadata: string | null }>(
      sql`SELECT metadata FROM organization WHERE id = ${organizationId} FOR UPDATE`
    );
    const row = locked[0];
    if (!row) {
      throw new QuoteStoreError(404, "quote_not_found", "Organización no encontrada.");
    }
    const nextMeta = quoteSettingsMetadata(row.metadata, patch);
    await tx
      .update(schema.organization)
      .set({ metadata: nextMeta })
      .where(eq(schema.organization.id, organizationId));
    return extractQuoteSettings(nextMeta);
  });
}

export async function listQuotes(
  organizationId: string,
  filters?: {
    q?: string;
    status?: QuoteEffectiveStatus | "all";
    contactId?: string;
    conversationId?: string;
    limit?: number;
  }
): Promise<{
  quotes: QuoteSummaryDTO[];
  summary: QuoteListCounts;
  settings: QuoteSettings;
  currency: string;
  intlLocale: string;
}> {
  const db = getDb();
  const ctx = await loadOrgQuoteContext(organizationId);
  const limit = Math.min(100, Math.max(1, filters?.limit ?? 50));

  let scopeTest = false;
  if (filters?.conversationId) {
    const [conv] = await db
      .select({ id: schema.conversation.id, isTest: schema.conversation.isTest })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.id, filters.conversationId)
        )
      )
      .limit(1);
    if (conv?.isTest) {
      scopeTest = true;
    }
  }

  const conditions = [eq(schema.quote.isTest, scopeTest)];
  if (filters?.contactId) {
    conditions.push(eq(schema.quote.contactId, filters.contactId));
  }
  if (scopeTest && filters?.conversationId) {
    conditions.push(eq(schema.quote.conversationId, filters.conversationId));
  }

  const rows = await db
    .select()
    .from(schema.quote)
    .where(scoped(schema.quote.organizationId, organizationId, ...conditions))
    .orderBy(desc(schema.quote.createdAt))
    .limit(500);

  const ids = rows.map((r) => r.id);
  const itemCounts = new Map<string, number>();
  if (ids.length > 0) {
    const counts = await db
      .select({
        quoteId: schema.quoteItem.quoteId,
        count: sql<number>`count(*)::int`,
      })
      .from(schema.quoteItem)
      .where(
        scoped(
          schema.quoteItem.organizationId,
          organizationId,
          inArray(schema.quoteItem.quoteId, ids)
        )
      )
      .groupBy(schema.quoteItem.quoteId);
    for (const c of counts) {
      itemCounts.set(c.quoteId, c.count);
    }
  }

  const now = new Date();
  const summary: QuoteListCounts = {
    total: 0,
    draft: 0,
    issued: 0,
    sent: 0,
    accepted: 0,
    rejected: 0,
    cancelled: 0,
    expired: 0,
  };

  const dtos = rows.map((r) => {
    const dto = toQuoteSummaryDTO(r, itemCounts.get(r.id) ?? 0, now);
    summary.total += 1;
    summary[dto.effectiveStatus] += 1;
    return dto;
  });

  const qNorm = filters?.q ? normalizeSearch(filters.q) : "";
  const statusFilter = filters?.status && filters.status !== "all" ? filters.status : null;

  const filtered = dtos.filter((item) => {
    if (statusFilter && item.effectiveStatus !== statusFilter) return false;
    if (!qNorm) return true;
    const haystack = normalizeSearch(
      [
        item.number,
        item.title ?? "",
        item.contactNameSnapshot,
        item.contactPhoneSnapshot ?? "",
      ].join(" ")
    );
    return haystack.includes(qNorm);
  });

  return {
    quotes: filtered.slice(0, limit),
    summary,
    settings: ctx.settings,
    currency: ctx.currency,
    intlLocale: ctx.region.intlLocale,
  };
}

export async function getQuoteById(
  organizationId: string,
  quoteId: string
): Promise<QuoteDetailDTO | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.quote)
    .where(scoped(schema.quote.organizationId, organizationId, eq(schema.quote.id, quoteId)))
    .limit(1);
  if (!row) return null;

  const items = await db
    .select()
    .from(schema.quoteItem)
    .where(
      scoped(
        schema.quoteItem.organizationId,
        organizationId,
        eq(schema.quoteItem.quoteId, quoteId)
      )
    )
    .orderBy(asc(schema.quoteItem.position), asc(schema.quoteItem.createdAt));

  return {
    ...toQuoteSummaryDTO(row, items.length),
    items: items.map(toQuoteItemDTO),
  };
}

export async function createQuote(
  organizationId: string,
  input: CreateQuoteInput
): Promise<QuoteDetailDTO> {
  const db = getDb();
  const ctx = await loadOrgQuoteContext(organizationId);

  const [contact] = await db
    .select({
      id: schema.contact.id,
      name: schema.contact.name,
      phone: schema.contact.phone,
    })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.id, input.contactId)
      )
    )
    .limit(1);
  if (!contact) {
    throw new QuoteStoreError(
      404,
      "contact_not_found",
      "El contacto seleccionado no existe en esta organización."
    );
  }

  let isTest = Boolean(input.isTest);
  let conversationId: string | null = null;
  if (input.conversationId) {
    const [conv] = await db
      .select({
        id: schema.conversation.id,
        contactId: schema.conversation.contactId,
        isTest: schema.conversation.isTest,
      })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          organizationId,
          eq(schema.conversation.id, input.conversationId)
        )
      )
      .limit(1);
    if (!conv || conv.contactId !== contact.id) {
      throw new QuoteStoreError(
        404,
        "conversation_not_found",
        "La conversación indicada no pertenece al contacto en esta organización."
      );
    }
    conversationId = conv.id;
    isTest = conv.isTest || isTest;
  }

  const discountCents = input.discountCents ?? 0;
  const { resolved } = await resolveQuoteItems(
    organizationId,
    ctx.currency,
    input.items
  );
  const totals = calculateQuoteTotalsSafe(resolved, discountCents);

  const now = new Date();
  const validUntil =
    input.validUntil !== undefined
      ? input.validUntil
      : defaultValidUntilDate(ctx.settings.defaultValidityDays, now);
  const notes =
    input.notes !== undefined
      ? cleanText(input.notes, MAX_QUOTE_NOTES_LEN)
      : ctx.settings.defaultNotes;
  const terms =
    input.terms !== undefined
      ? cleanText(input.terms, MAX_QUOTE_TERMS_LEN)
      : ctx.settings.defaultTerms;
  const title = cleanText(input.title, MAX_QUOTE_TITLE_LEN);

  const scope: QuoteCounterScope = isTest ? "test" : "live";
  const quoteId = newId("quote");
  const status: QuoteStoredStatus = input.issueNow ? "issued" : "draft";
  const publicToken = input.issueNow ? generatePublicToken() : null;
  const issuedAt = input.issueNow ? now : null;

  const { insertedQuote, insertedItems } = await db.transaction(async (tx) => {
    const counterRows = await tx.execute<{ last_number: number }>(sql`
      INSERT INTO quote_counter (organization_id, scope, last_number, updated_at)
      VALUES (${organizationId}, ${scope}, 1, now())
      ON CONFLICT (organization_id, scope)
      DO UPDATE SET last_number = quote_counter.last_number + 1, updated_at = now()
      RETURNING last_number
    `);
    const sequenceNumber = Number(counterRows[0]?.last_number ?? 1);
    const number = formatQuoteNumber(ctx.settings.prefix, sequenceNumber, isTest);

    const [created] = await tx
      .insert(schema.quote)
      .values({
        id: quoteId,
        organizationId,
        contactId: contact.id,
        conversationId,
        isTest,
        number,
        sequenceNumber,
        publicToken,
        status,
        origin: input.origin ?? "operator",
        createdByUserId: input.createdByUserId ?? null,
        currency: ctx.currency,
        title,
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        totalCents: totals.totalCents,
        validUntil,
        notes,
        terms,
        contactNameSnapshot: contact.name?.trim() || contact.phone || "Cliente",
        contactPhoneSnapshot: contact.phone,
        issuerNameSnapshot: ctx.issuerName,
        issuedAt,
        sentAt: null,
        viewedAt: null,
        respondedAt: null,
        clientResponseNote: null,
        cancelledAt: null,
        cancelReason: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!created) {
      throw new QuoteStoreError(404, "quote_not_found", "No se pudo crear la cotización.");
    }

    const itemRows = resolved.map((item, idx) => ({
      id: newId("quoteItem"),
      organizationId,
      quoteId: created.id,
      catalogItemId: item.catalogItemId,
      kind: item.kind,
      name: item.name,
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineTotalCents: totals.items[idx]!.lineTotalCents,
      position: idx,
      createdAt: now,
    }));

    const inserted = await tx.insert(schema.quoteItem).values(itemRows).returning();
    return { insertedQuote: created, insertedItems: inserted };
  });

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: insertedQuote.id,
      contactId: insertedQuote.contactId,
      conversationId: insertedQuote.conversationId,
    },
  });

  return {
    ...toQuoteSummaryDTO(insertedQuote, insertedItems.length, now),
    items: insertedItems.map(toQuoteItemDTO),
  };
}

export async function updateDraftQuote(
  organizationId: string,
  quoteId: string,
  input: UpdateDraftQuoteInput
): Promise<QuoteDetailDTO> {
  const db = getDb();

  const updated = await db.transaction(async (tx) => {
    const locked = await tx
      .select()
      .from(schema.quote)
      .where(
        scoped(schema.quote.organizationId, organizationId, eq(schema.quote.id, quoteId))
      )
      .for("update")
      .limit(1);
    const existing = locked[0];
    if (!existing) {
      throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
    }
    if (existing.status !== "draft") {
      throw new QuoteStoreError(
        409,
        "quote_immutable",
        "Una cotización emitida no puede editarse; duplícala para crear una nueva versión."
      );
    }

    let contactId = existing.contactId;
    let contactNameSnapshot = existing.contactNameSnapshot;
    let contactPhoneSnapshot = existing.contactPhoneSnapshot;
    const contactChanged =
      Boolean(input.contactId) && input.contactId !== existing.contactId;

    if (contactChanged && input.contactId) {
      const [contact] = await tx
        .select({
          id: schema.contact.id,
          name: schema.contact.name,
          phone: schema.contact.phone,
        })
        .from(schema.contact)
        .where(
          scoped(
            schema.contact.organizationId,
            organizationId,
            eq(schema.contact.id, input.contactId)
          )
        )
        .limit(1);
      if (!contact) {
        throw new QuoteStoreError(
          404,
          "contact_not_found",
          "El contacto seleccionado no existe en esta organización."
        );
      }
      contactId = contact.id;
      contactNameSnapshot = contact.name?.trim() || contact.phone || "Cliente";
      contactPhoneSnapshot = contact.phone;
    }

    // Si cambió el contacto y no se indicó conversación nueva, desvincula la anterior.
    let conversationId = contactChanged ? null : existing.conversationId;
    if (input.conversationId !== undefined) {
      if (input.conversationId === null) {
        conversationId = null;
      } else {
        const [conv] = await tx
          .select({
            id: schema.conversation.id,
            contactId: schema.conversation.contactId,
            isTest: schema.conversation.isTest,
          })
          .from(schema.conversation)
          .where(
            scoped(
              schema.conversation.organizationId,
              organizationId,
              eq(schema.conversation.id, input.conversationId)
            )
          )
          .limit(1);
        if (
          !conv ||
          conv.contactId !== contactId ||
          conv.isTest !== existing.isTest
        ) {
          throw new QuoteStoreError(
            404,
            "conversation_not_found",
            "La conversación indicada no es compatible con esta cotización."
          );
        }
        conversationId = conv.id;
      }
    }

    const { resolved } = await resolveQuoteItems(
      organizationId,
      existing.currency,
      input.items
    );
    const discountCents = input.discountCents ?? existing.discountCents;
    const totals = calculateQuoteTotalsSafe(resolved, discountCents);
    const now = new Date();

    const [saved] = await tx
      .update(schema.quote)
      .set({
        contactId,
        conversationId,
        contactNameSnapshot,
        contactPhoneSnapshot,
        title:
          input.title !== undefined
            ? cleanText(input.title, MAX_QUOTE_TITLE_LEN)
            : existing.title,
        subtotalCents: totals.subtotalCents,
        discountCents: totals.discountCents,
        totalCents: totals.totalCents,
        validUntil:
          input.validUntil !== undefined ? input.validUntil : existing.validUntil,
        notes:
          input.notes !== undefined
            ? cleanText(input.notes, MAX_QUOTE_NOTES_LEN)
            : existing.notes,
        terms:
          input.terms !== undefined
            ? cleanText(input.terms, MAX_QUOTE_TERMS_LEN)
            : existing.terms,
        updatedAt: now,
      })
      .where(
        scoped(schema.quote.organizationId, organizationId, eq(schema.quote.id, quoteId))
      )
      .returning();
    if (!saved) {
      throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
    }

    await tx
      .delete(schema.quoteItem)
      .where(
        scoped(
          schema.quoteItem.organizationId,
          organizationId,
          eq(schema.quoteItem.quoteId, quoteId)
        )
      );

    const insertedItems = await tx
      .insert(schema.quoteItem)
      .values(
        resolved.map((item, idx) => ({
          id: newId("quoteItem"),
          organizationId,
          quoteId: saved.id,
          catalogItemId: item.catalogItemId,
          kind: item.kind,
          name: item.name,
          description: item.description,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          lineTotalCents: totals.items[idx]!.lineTotalCents,
          position: idx,
          createdAt: now,
        }))
      )
      .returning();

    return { saved, insertedItems, now };
  });

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: updated.saved.id,
      contactId: updated.saved.contactId,
      conversationId: updated.saved.conversationId,
    },
  });

  return {
    ...toQuoteSummaryDTO(updated.saved, updated.insertedItems.length, updated.now),
    items: updated.insertedItems.map(toQuoteItemDTO),
  };
}

export async function deleteDraftQuote(
  organizationId: string,
  quoteId: string
): Promise<void> {
  const db = getDb();
  const deleted = await db
    .delete(schema.quote)
    .where(
      scoped(
        schema.quote.organizationId,
        organizationId,
        eq(schema.quote.id, quoteId),
        eq(schema.quote.status, "draft")
      )
    )
    .returning({
      id: schema.quote.id,
      contactId: schema.quote.contactId,
      conversationId: schema.quote.conversationId,
    });

  if (deleted[0]) {
    publish(organizationId, {
      type: "quote.updated",
      data: {
        quoteId: deleted[0].id,
        contactId: deleted[0].contactId,
        conversationId: deleted[0].conversationId,
      },
    });
    return;
  }

  const [exists] = await db
    .select({ id: schema.quote.id })
    .from(schema.quote)
    .where(
      scoped(schema.quote.organizationId, organizationId, eq(schema.quote.id, quoteId))
    )
    .limit(1);
  if (exists) {
    throw new QuoteStoreError(
      409,
      "quote_immutable",
      "No se puede eliminar una cotización emitida; si deseas invalidarla, anúlala."
    );
  }
  throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
}

export async function duplicateQuote(
  organizationId: string,
  quoteId: string,
  createdByUserId?: string | null
): Promise<QuoteDetailDTO> {
  const source = await getQuoteById(organizationId, quoteId);
  if (!source) {
    throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
  }

  const db = getDb();
  const ctx = await loadOrgQuoteContext(organizationId);
  const now = new Date();
  const validUntil = defaultValidUntilDate(ctx.settings.defaultValidityDays, now);
  const scope: QuoteCounterScope = source.isTest ? "test" : "live";
  const newQuoteId = newId("quote");

  const { insertedQuote, insertedItems } = await db.transaction(async (tx) => {
    const counterRows = await tx.execute<{ last_number: number }>(sql`
      INSERT INTO quote_counter (organization_id, scope, last_number, updated_at)
      VALUES (${organizationId}, ${scope}, 1, now())
      ON CONFLICT (organization_id, scope)
      DO UPDATE SET last_number = quote_counter.last_number + 1, updated_at = now()
      RETURNING last_number
    `);
    const sequenceNumber = Number(counterRows[0]?.last_number ?? 1);
    const number = formatQuoteNumber(
      ctx.settings.prefix,
      sequenceNumber,
      source.isTest
    );

    const [created] = await tx
      .insert(schema.quote)
      .values({
        id: newQuoteId,
        organizationId,
        contactId: source.contactId,
        conversationId: source.conversationId,
        isTest: source.isTest,
        number,
        sequenceNumber,
        publicToken: null,
        status: "draft",
        origin: "operator",
        createdByUserId: createdByUserId ?? null,
        currency: source.currency,
        title: source.title,
        subtotalCents: source.subtotalCents,
        discountCents: source.discountCents,
        totalCents: source.totalCents,
        validUntil,
        notes: source.notes,
        terms: source.terms,
        contactNameSnapshot: source.contactNameSnapshot,
        contactPhoneSnapshot: source.contactPhoneSnapshot,
        issuerNameSnapshot: ctx.issuerName,
        issuedAt: null,
        sentAt: null,
        viewedAt: null,
        respondedAt: null,
        clientResponseNote: null,
        cancelledAt: null,
        cancelReason: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!created) {
      throw new QuoteStoreError(404, "quote_not_found", "No se pudo duplicar la cotización.");
    }

    const inserted = await tx
      .insert(schema.quoteItem)
      .values(
        source.items.map((item, idx) => ({
          id: newId("quoteItem"),
          organizationId,
          quoteId: created.id,
          catalogItemId: item.catalogItemId,
          kind: item.kind,
          name: item.name,
          description: item.description,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          lineTotalCents: item.lineTotalCents,
          position: idx,
          createdAt: now,
        }))
      )
      .returning();

    return { insertedQuote: created, insertedItems: inserted };
  });

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: insertedQuote.id,
      contactId: insertedQuote.contactId,
      conversationId: insertedQuote.conversationId,
    },
  });

  return {
    ...toQuoteSummaryDTO(insertedQuote, insertedItems.length, now),
    items: insertedItems.map(toQuoteItemDTO),
  };
}

/**
 * Emite un borrador (`draft → issued`), congelando snapshot y generando
 * `publicToken` criptográfico de 192 bits. No marca la cotización como enviada.
 */
export async function issueQuote(
  organizationId: string,
  quoteId: string
): Promise<QuoteDetailDTO> {
  const db = getDb();
  const ctx = await loadOrgQuoteContext(organizationId);
  const now = new Date();
  const fallbackValidUntil = defaultValidUntilDate(
    ctx.settings.defaultValidityDays,
    now
  );

  const updated = await db
    .update(schema.quote)
    .set({
      status: "issued",
      publicToken: generatePublicToken(),
      issuerNameSnapshot: ctx.issuerName,
      validUntil: sql`COALESCE(${schema.quote.validUntil}, ${fallbackValidUntil.toISOString()}::timestamp)`,
      issuedAt: now,
      updatedAt: now,
    })
    .where(
      scoped(
        schema.quote.organizationId,
        organizationId,
        eq(schema.quote.id, quoteId),
        eq(schema.quote.status, "draft")
      )
    )
    .returning();

  if (!updated[0]) {
    const existing = await getQuoteById(organizationId, quoteId);
    if (!existing) {
      throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
    }
    throw new QuoteStoreError(
      409,
      "quote_not_draft",
      "Solo los borradores pueden emitirse."
    );
  }

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: updated[0].id,
      contactId: updated[0].contactId,
      conversationId: updated[0].conversationId,
    },
  });

  const detail = await getQuoteById(organizationId, quoteId);
  if (!detail) {
    throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
  }
  return detail;
}

/**
 * Registra el envío confirmado de una cotización ya emitida (`issued → sent`).
 * Si ya estaba en `sent`, actualiza `updatedAt` conservando el `sentAt` original.
 *
 * Reemplazos seguros: si la cotización tenía `replacesQuoteId`, anula
 * atómicamente la versión previa en la misma transacción (`WHERE status IN
 * ('issued', 'sent')`) únicamente tras confirmarse la entrega de la nueva,
 * preservando cualquier aceptación/rechazo concurrente del cliente.
 */
export async function markQuoteSent(
  organizationId: string,
  quoteId: string,
  opts?: { conversationId?: string | null }
): Promise<QuoteDetailDTO> {
  const db = getDb();
  const now = new Date();

  const txResult = await db.transaction(async (tx) => {
    const updated = await tx
      .update(schema.quote)
      .set({
        status: "sent",
        sentAt: sql`COALESCE(${schema.quote.sentAt}, ${now.toISOString()}::timestamp)`,
        conversationId: opts?.conversationId
          ? opts.conversationId
          : schema.quote.conversationId,
        updatedAt: now,
      })
      .where(
        scoped(
          schema.quote.organizationId,
          organizationId,
          eq(schema.quote.id, quoteId),
          inArray(schema.quote.status, ["issued", "sent"]),
          or(
            isNull(schema.quote.validUntil),
            gte(schema.quote.validUntil, now)
          )
        )
      )
      .returning();

    const sentRow = updated[0];
    if (!sentRow) return null;

    let cancelledReplaced: {
      id: string;
      contactId: string | null;
      conversationId: string | null;
    } | null = null;

    if (sentRow.replacesQuoteId) {
      const cancelled = await tx
        .update(schema.quote)
        .set({
          status: "cancelled",
          cancelledAt: now,
          cancelReason: `Reemplazada por ${sentRow.number}`,
          updatedAt: now,
        })
        .where(
          scoped(
            schema.quote.organizationId,
            organizationId,
            eq(schema.quote.id, sentRow.replacesQuoteId),
            inArray(schema.quote.status, ["issued", "sent"])
          )
        )
        .returning({
          id: schema.quote.id,
          contactId: schema.quote.contactId,
          conversationId: schema.quote.conversationId,
        });
      cancelledReplaced = cancelled[0] ?? null;
    }

    return { sentRow, cancelledReplaced };
  });

  if (!txResult) {
    const existing = await getQuoteById(organizationId, quoteId);
    if (!existing) {
      throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
    }
    if (existing.status === "draft") {
      throw new QuoteStoreError(
        409,
        "quote_not_draft",
        "Emite primero la cotización antes de marcarla como enviada."
      );
    }
    if (existing.status === "cancelled") {
      throw new QuoteStoreError(
        409,
        "quote_cancelled",
        "La cotización está anulada y no puede enviarse."
      );
    }
    if (existing.effectiveStatus === "expired") {
      throw new QuoteStoreError(
        409,
        "quote_expired",
        "La cotización está vencida; duplícala para emitir una nueva."
      );
    }
    throw new QuoteStoreError(
      409,
      "quote_already_responded",
      "La cotización ya recibió una respuesta final."
    );
  }

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: txResult.sentRow.id,
      contactId: txResult.sentRow.contactId,
      conversationId: txResult.sentRow.conversationId,
    },
  });

  if (txResult.cancelledReplaced) {
    publish(organizationId, {
      type: "quote.updated",
      data: {
        quoteId: txResult.cancelledReplaced.id,
        contactId: txResult.cancelledReplaced.contactId,
        conversationId: txResult.cancelledReplaced.conversationId,
      },
    });
  }

  const detail = await getQuoteById(organizationId, quoteId);
  if (!detail) {
    throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
  }
  return detail;
}

/**
 * Anula atómicamente una cotización emitida o enviada, bloqueando cualquier
 * aceptación o rechazo posterior desde el enlace público.
 */
export async function cancelQuote(
  organizationId: string,
  quoteId: string,
  reason?: string | null
): Promise<QuoteDetailDTO> {
  const db = getDb();
  const now = new Date();
  const cleanedReason = cleanText(reason, MAX_QUOTE_CANCEL_REASON_LEN);

  const updated = await db
    .update(schema.quote)
    .set({
      status: "cancelled",
      cancelledAt: now,
      cancelReason: cleanedReason,
      updatedAt: now,
    })
    .where(
      scoped(
        schema.quote.organizationId,
        organizationId,
        eq(schema.quote.id, quoteId),
        inArray(schema.quote.status, ["issued", "sent"])
      )
    )
    .returning();

  if (!updated[0]) {
    const existing = await getQuoteById(organizationId, quoteId);
    if (!existing) {
      throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
    }
    if (existing.status === "draft") {
      throw new QuoteStoreError(
        409,
        "use_delete_for_draft",
        "Los borradores se eliminan directamente en lugar de anularse."
      );
    }
    if (existing.status === "cancelled") {
      throw new QuoteStoreError(
        409,
        "quote_already_cancelled",
        "La cotización ya se encuentra anulada."
      );
    }
    throw new QuoteStoreError(
      409,
      "quote_already_responded",
      "No se puede anular una cotización que ya fue aceptada o rechazada."
    );
  }

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: updated[0].id,
      contactId: updated[0].contactId,
      conversationId: updated[0].conversationId,
    },
  });

  const detail = await getQuoteById(organizationId, quoteId);
  if (!detail) {
    throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
  }
  return detail;
}

export async function transitionQuoteStatus(
  organizationId: string,
  quoteId: string,
  action: "issue" | "mark_sent" | "accept" | "reject" | "cancel",
  opts?: { note?: string | null; reason?: string | null }
): Promise<QuoteDetailDTO> {
  if (action === "issue") return issueQuote(organizationId, quoteId);
  if (action === "mark_sent") return markQuoteSent(organizationId, quoteId);
  if (action === "cancel") return cancelQuote(organizationId, quoteId, opts?.reason);

  const db = getDb();
  const now = new Date();
  const nextStatus: QuoteStoredStatus =
    action === "accept" ? "accepted" : "rejected";
  const note = cleanText(opts?.note, MAX_QUOTE_RESPONSE_NOTE_LEN);

  const updated = await db
    .update(schema.quote)
    .set({
      status: nextStatus,
      respondedAt: now,
      clientResponseNote: note,
      updatedAt: now,
    })
    .where(
      scoped(
        schema.quote.organizationId,
        organizationId,
        eq(schema.quote.id, quoteId),
        inArray(schema.quote.status, ["issued", "sent"]),
        or(
          isNull(schema.quote.validUntil),
          gte(schema.quote.validUntil, now)
        )
      )
    )
    .returning();

  if (!updated[0]) {
    const existing = await getQuoteById(organizationId, quoteId);
    if (!existing) {
      throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
    }
    if (existing.status === "cancelled") {
      throw new QuoteStoreError(
        409,
        "quote_cancelled",
        "La cotización fue anulada y no puede cambiar de estado."
      );
    }
    if (existing.effectiveStatus === "expired") {
      throw new QuoteStoreError(
        409,
        "quote_expired",
        "La cotización está vencida."
      );
    }
    throw new QuoteStoreError(
      409,
      "invalid_transition",
      "No es posible aplicar esta transición en el estado actual."
    );
  }

  publish(organizationId, {
    type: "quote.updated",
    data: {
      quoteId: updated[0].id,
      contactId: updated[0].contactId,
      conversationId: updated[0].conversationId,
    },
  });

  const detail = await getQuoteById(organizationId, quoteId);
  if (!detail) {
    throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
  }
  return detail;
}

export async function getPublicQuoteByToken(
  token: string,
  opts?: { recordView?: boolean }
): Promise<PublicQuoteDTO | null> {
  if (!PUBLIC_TOKEN_RE.test(token)) return null;

  const db = getDb();
  const rows = await db
    .select({
      quote: schema.quote,
      orgId: schema.organization.id,
      orgName: schema.organization.name,
      orgSlug: schema.organization.slug,
      orgMetadata: schema.organization.metadata,
      orgSuspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.quote)
    .innerJoin(
      schema.organization,
      eq(schema.organization.id, schema.quote.organizationId)
    )
    .where(eq(schema.quote.publicToken, token))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  if (row.orgSuspendedAt !== null) return null;
  // Defensa en profundidad: los borradores nunca son accesibles públicamente.
  if (row.quote.status === "draft") return null;

  const now = new Date();
  let viewedAt = row.quote.viewedAt;
  if (
    opts?.recordView !== false &&
    viewedAt === null &&
    (row.quote.status === "issued" || row.quote.status === "sent")
  ) {
    const marked = await db
      .update(schema.quote)
      .set({ viewedAt: now })
      .where(
        and(
          eq(schema.quote.id, row.quote.id),
          eq(schema.quote.organizationId, row.orgId),
          isNull(schema.quote.viewedAt)
        )
      )
      .returning({ viewedAt: schema.quote.viewedAt });
    if (marked[0]?.viewedAt) {
      viewedAt = marked[0].viewedAt;
    }
  }

  const items = await db
    .select()
    .from(schema.quoteItem)
    .where(
      scoped(
        schema.quoteItem.organizationId,
        row.orgId,
        eq(schema.quoteItem.quoteId, row.quote.id)
      )
    )
    .orderBy(asc(schema.quoteItem.position), asc(schema.quoteItem.createdAt));

  const meta = parseMetadata(row.orgMetadata);
  const branding = normalizeBranding(
    (meta.branding as Partial<Branding> | undefined) ?? null
  );
  const region = getRegionProfile(branding.country);
  const appearance = resolveCatalogAppearance(
    extractCatalogAppearance(row.orgMetadata),
    branding
  );

  const [waCred] = await db
    .select({ displayPhoneNumber: schema.metaCredentials.displayPhoneNumber })
    .from(schema.metaCredentials)
    .where(eq(schema.metaCredentials.organizationId, row.orgId))
    .limit(1);

  const quoteWithView: typeof schema.quote.$inferSelect = {
    ...row.quote,
    viewedAt,
  };
  const dto: QuoteDetailDTO = {
    ...toQuoteSummaryDTO(quoteWithView, items.length, now),
    items: items.map(toQuoteItemDTO),
  };

  return {
    quote: dto,
    organizationId: row.orgId,
    slug: row.orgSlug ?? "",
    branding,
    appearance,
    intlLocale: region.intlLocale,
    locale: region.locale,
    whatsappPhone: waCred?.displayPhoneNumber ?? null,
    viewedAt,
    effectiveStatus: dto.effectiveStatus,
  };
}

export async function respondToPublicQuote(
  token: string,
  action: "accept" | "reject",
  note?: string | null
): Promise<{
  quoteId: string;
  number: string;
  status: "accepted" | "rejected";
  respondedAt: Date;
  clientResponseNote: string | null;
}> {
  if (!PUBLIC_TOKEN_RE.test(token)) {
    throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
  }

  const db = getDb();
  const rows = await db
    .select({
      id: schema.quote.id,
      organizationId: schema.quote.organizationId,
      contactId: schema.quote.contactId,
      conversationId: schema.quote.conversationId,
      number: schema.quote.number,
      status: schema.quote.status,
      validUntil: schema.quote.validUntil,
      orgSuspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.quote)
    .innerJoin(
      schema.organization,
      eq(schema.organization.id, schema.quote.organizationId)
    )
    .where(eq(schema.quote.publicToken, token))
    .limit(1);

  const target = rows[0];
  if (!target || target.orgSuspendedAt !== null || target.status === "draft") {
    throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
  }

  const now = new Date();
  const nextStatus: "accepted" | "rejected" =
    action === "accept" ? "accepted" : "rejected";
  const cleanedNote = cleanText(note, MAX_QUOTE_RESPONSE_NOTE_LEN);

  const updated = await db
    .update(schema.quote)
    .set({
      status: nextStatus,
      respondedAt: now,
      clientResponseNote: cleanedNote,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.quote.id, target.id),
        eq(schema.quote.organizationId, target.organizationId),
        inArray(schema.quote.status, ["issued", "sent"]),
        or(
          isNull(schema.quote.validUntil),
          gte(schema.quote.validUntil, now)
        )
      )
    )
    .returning();

  if (!updated[0]) {
    const [fresh] = await db
      .select({
        status: schema.quote.status,
        validUntil: schema.quote.validUntil,
      })
      .from(schema.quote)
      .where(
        scoped(
          schema.quote.organizationId,
          target.organizationId,
          eq(schema.quote.id, target.id)
        )
      )
      .limit(1);
    if (!fresh) {
      throw new QuoteStoreError(404, "quote_not_found", "Cotización no encontrada.");
    }
    if (fresh.status === "cancelled") {
      throw new QuoteStoreError(
        409,
        "quote_cancelled",
        "Esta cotización fue anulada y ya no puede responderse."
      );
    }
    if (fresh.status === "accepted" || fresh.status === "rejected") {
      throw new QuoteStoreError(
        409,
        "quote_already_responded",
        "Esta cotización ya fue respondida anteriormente."
      );
    }
    if (resolveQuoteStatus(fresh.status, fresh.validUntil, now) === "expired") {
      throw new QuoteStoreError(
        409,
        "quote_expired",
        "La vigencia de esta cotización expiró."
      );
    }
    throw new QuoteStoreError(
      409,
      "invalid_transition",
      "No fue posible registrar la respuesta."
    );
  }

  publish(target.organizationId, {
    type: "quote.updated",
    data: {
      quoteId: target.id,
      contactId: target.contactId,
      conversationId: target.conversationId,
    },
  });

  return {
    quoteId: target.id,
    number: target.number,
    status: nextStatus,
    respondedAt: now,
    clientResponseNote: cleanedNote,
  };
}
