import type { Channel } from "@/lib/channels";
import { UNCATEGORIZED_FILTER, buildCatalogUrl } from "@/lib/catalog";

export const MAX_WHATSAPP_CAPTION_CHARS = 1024;
const MAX_ITEM_DESCRIPTION_SUMMARY_CHARS = 280;

export type ChannelShareRule = {
  textFormat: "whatsapp" | "plain";
  maxTextBytes: number | null;
  maxTextChars: number | null;
  outboundMedia: boolean;
  outboundImages: boolean;
  outboundDocuments: boolean;
};

/**
 * Reglas cliente-seguras sincronizadas con `CHANNEL_CAPABILITIES`
 * (`src/server/channels/capabilities.ts`). Existe una prueba unitaria que
 * verifica su paridad exacta para evitar deriva entre cliente y servidor.
 */
export const CHANNEL_SHARE_RULES: Record<Channel, ChannelShareRule> = {
  whatsapp: {
    textFormat: "whatsapp",
    maxTextBytes: null,
    maxTextChars: 4096,
    outboundMedia: true,
    outboundImages: true,
    outboundDocuments: true,
  },
  instagram: {
    textFormat: "plain",
    maxTextBytes: 1000,
    maxTextChars: null,
    outboundMedia: false,
    outboundImages: false,
    outboundDocuments: false,
  },
  messenger: {
    textFormat: "plain",
    maxTextBytes: 2000,
    maxTextChars: null,
    outboundMedia: false,
    outboundImages: false,
    outboundDocuments: false,
  },
  tiktok: {
    textFormat: "plain",
    maxTextBytes: null,
    maxTextChars: 6000,
    outboundMedia: false,
    outboundImages: false,
    outboundDocuments: false,
  },
};

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

function clampByLimits(
  text: string,
  maxChars: number | null,
  maxBytes: number | null
): string {
  const chars = [...text];
  const withinChars = maxChars === null || chars.length <= maxChars;
  const withinBytes = maxBytes === null || utf8ByteLength(text) <= maxBytes;
  if (withinChars && withinBytes) return text;

  const ellipsis = "…";
  const ellipsisBytes = utf8ByteLength(ellipsis);
  const charBudget =
    maxChars === null ? chars.length : Math.max(0, maxChars - 1);
  const byteBudget =
    maxBytes === null ? Number.POSITIVE_INFINITY : Math.max(0, maxBytes - ellipsisBytes);

  let out = "";
  let usedBytes = 0;
  let count = 0;

  for (const ch of chars) {
    if (count >= charBudget) break;
    const chBytes = utf8ByteLength(ch);
    if (usedBytes + chBytes > byteBudget) break;
    out += ch;
    usedBytes += chBytes;
    count++;
  }

  return `${out.trimEnd()}${ellipsis}`;
}

export function truncateForChannel(
  text: string,
  channel: Channel,
  maxCharsOverride?: number
): string {
  const rules = CHANNEL_SHARE_RULES[channel] ?? CHANNEL_SHARE_RULES.whatsapp;
  const maxChars =
    maxCharsOverride !== undefined
      ? rules.maxTextChars !== null
        ? Math.min(rules.maxTextChars, maxCharsOverride)
        : maxCharsOverride
      : rules.maxTextChars;
  return clampByLimits(text, maxChars, rules.maxTextBytes);
}

export function normalizeCategoryIdList(
  categoryIds: readonly string[] | undefined | null
): string[] {
  if (!categoryIds || categoryIds.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of categoryIds) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function buildCatalogShareUrl(
  baseUrl: string,
  slug: string,
  options?: {
    itemId?: string;
    categoryIds?: readonly string[];
  }
): string {
  if (options?.itemId) {
    return buildCatalogUrl(baseUrl, slug, options.itemId);
  }
  const base = buildCatalogUrl(baseUrl, slug);
  const ids = normalizeCategoryIdList(options?.categoryIds);
  if (ids.length === 0) return base;
  const encoded = ids.map((id) => encodeURIComponent(id)).join(",");
  return `${base}?categorias=${encoded}`;
}

export function parseCatalogCategoryParams(params: {
  categorias?: string | string[] | null;
  categoria?: string | string[] | null;
}): string[] {
  const rawSources: string[] = [];
  const pushSource = (val: string | string[] | null | undefined) => {
    if (!val) return;
    if (Array.isArray(val)) {
      for (const v of val) rawSources.push(v);
    } else {
      rawSources.push(val);
    }
  };
  pushSource(params.categorias);
  pushSource(params.categoria);

  const tokens: string[] = [];
  for (const src of rawSources) {
    for (const part of src.split(",")) {
      const trimmed = part.trim();
      if (trimmed) tokens.push(trimmed);
    }
  }
  return normalizeCategoryIdList(tokens);
}

export function resolveCatalogCategorySelection(
  rawTokens: readonly string[],
  categories: readonly { id: string; name: string }[],
  hasUncategorized: boolean
): string[] {
  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawTokens) {
    const token = raw.trim();
    if (!token) continue;
    let match: string | null = null;
    if (token === UNCATEGORIZED_FILTER) {
      if (hasUncategorized) match = UNCATEGORIZED_FILTER;
    } else {
      const byId = categories.find((c) => c.id === token);
      if (byId) {
        match = byId.id;
      } else {
        const lower = token.toLowerCase();
        const byName = categories.find((c) => c.name.toLowerCase() === lower);
        if (byName) match = byName.id;
      }
    }
    if (match && !seen.has(match)) {
      seen.add(match);
      resolved.push(match);
    }
  }
  return resolved;
}

function collapseWhitespace(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/\s+/g, " ").trim();
}

export type FormatCatalogItemShareInput = {
  item: {
    id: string;
    name: string;
    description?: string | null;
    priceFormatted?: string | null;
  };
  slug: string;
  baseUrl: string;
  published: boolean;
  channel: Channel;
  forCaption?: boolean;
  locale?: "es" | "pt-BR";
};

export function formatCatalogItemShareText(
  input: FormatCatalogItemShareInput
): string {
  const rules =
    CHANNEL_SHARE_RULES[input.channel] ?? CHANNEL_SHARE_RULES.whatsapp;
  const isPt = input.locale === "pt-BR";
  const cleanName = collapseWhitespace(input.item.name);
  const titleLine =
    rules.textFormat === "whatsapp"
      ? `*${cleanName.replace(/\*/g, "")}*`
      : cleanName;

  const priceLine = input.item.priceFormatted
    ? `${isPt ? "Preço" : "Precio"}: ${input.item.priceFormatted}`
    : isPt
      ? "Preço sob consulta"
      : "Precio a consultar";

  const urlLine =
    input.published && input.baseUrl.trim().length > 0
      ? buildCatalogShareUrl(input.baseUrl, input.slug, {
          itemId: input.item.id,
        })
      : null;

  const rawDesc = collapseWhitespace(input.item.description);
  const summaryDesc = rawDesc
    ? clampByLimits(rawDesc, MAX_ITEM_DESCRIPTION_SUMMARY_CHARS, null)
    : "";

  const maxChars = input.forCaption
    ? rules.maxTextChars !== null
      ? Math.min(rules.maxTextChars, MAX_WHATSAPP_CAPTION_CHARS)
      : MAX_WHATSAPP_CAPTION_CHARS
    : rules.maxTextChars;
  const maxBytes = rules.maxTextBytes;

  const assemble = (desc: string): string => {
    const parts = [titleLine, priceLine];
    if (desc) parts.push(desc);
    if (urlLine) parts.push(urlLine);
    return parts.join("\n");
  };

  const full = assemble(summaryDesc);
  const fits = (candidate: string): boolean =>
    (maxChars === null || [...candidate].length <= maxChars) &&
    (maxBytes === null || utf8ByteLength(candidate) <= maxBytes);

  if (fits(full)) return full;

  if (summaryDesc) {
    const withoutDesc = assemble("");
    if (fits(withoutDesc)) {
      // Reservamos espacio exacto para la descripción sin sacrificar la URL
      const overheadChars = [...withoutDesc].length + 1; // +1 por '\n'
      const overheadBytes = utf8ByteLength(withoutDesc) + 1;
      const availChars =
        maxChars === null ? null : Math.max(0, maxChars - overheadChars);
      const availBytes =
        maxBytes === null ? null : Math.max(0, maxBytes - overheadBytes);

      if (
        (availChars === null || availChars >= 16) &&
        (availBytes === null || availBytes >= 20)
      ) {
        const trimmedDesc = clampByLimits(rawDesc, availChars, availBytes);
        const withTrimmed = assemble(trimmedDesc);
        if (fits(withTrimmed)) return withTrimmed;
      }
      return withoutDesc;
    }
  }

  return clampByLimits(assemble(""), maxChars, maxBytes);
}

export function formatCatalogWebLinkShareText(input: {
  title: string;
  url: string;
  categoryNames?: readonly string[];
  channel: Channel;
  locale?: "es" | "pt-BR";
}): string {
  const isPt = input.locale === "pt-BR";
  const cleanTitle = collapseWhitespace(input.title) || "Catálogo";
  const names = (input.categoryNames ?? [])
    .map((n) => collapseWhitespace(n))
    .filter(Boolean);

  const header =
    names.length > 0
      ? isPt
        ? `Compartilho nosso catálogo de ${cleanTitle} (${names.join(", ")}):`
        : `Te comparto nuestro catálogo de ${cleanTitle} (${names.join(", ")}):`
      : isPt
        ? `Compartilho nosso catálogo de ${cleanTitle}:`
        : `Te comparto nuestro catálogo de ${cleanTitle}:`;

  const full = `${header}\n${input.url}`;
  const rules =
    CHANNEL_SHARE_RULES[input.channel] ?? CHANNEL_SHARE_RULES.whatsapp;
  const fits = (candidate: string): boolean =>
    (rules.maxTextChars === null ||
      [...candidate].length <= rules.maxTextChars) &&
    (rules.maxTextBytes === null ||
      utf8ByteLength(candidate) <= rules.maxTextBytes);

  if (fits(full)) return full;

  const urlSuffix = `\n${input.url}`;
  const availChars =
    rules.maxTextChars === null
      ? null
      : Math.max(0, rules.maxTextChars - [...urlSuffix].length);
  const availBytes =
    rules.maxTextBytes === null
      ? null
      : Math.max(0, rules.maxTextBytes - utf8ByteLength(urlSuffix));

  if (
    (availChars === null || availChars >= 12) &&
    (availBytes === null || availBytes >= 16)
  ) {
    const trimmedHeader = clampByLimits(header, availChars, availBytes);
    const candidate = `${trimmedHeader}${urlSuffix}`;
    if (fits(candidate)) return candidate;
  }

  return clampByLimits(input.url, rules.maxTextChars, rules.maxTextBytes);
}

export function formatCatalogPdfCaption(input: {
  title: string;
  categoryNames?: readonly string[];
  locale?: "es" | "pt-BR";
}): string {
  const isPt = input.locale === "pt-BR";
  const cleanTitle = collapseWhitespace(input.title) || "Catálogo";
  const names = (input.categoryNames ?? [])
    .map((n) => collapseWhitespace(n))
    .filter(Boolean);

  const raw =
    names.length > 0
      ? isPt
        ? `Compartilho o catálogo de ${cleanTitle} (${names.join(", ")}) em PDF.`
        : `Te comparto el catálogo de ${cleanTitle} (${names.join(", ")}) en PDF.`
      : isPt
        ? `Compartilho nosso catálogo de ${cleanTitle} em PDF.`
        : `Te comparto nuestro catálogo de ${cleanTitle} en PDF.`;

  return clampByLimits(raw, MAX_WHATSAPP_CAPTION_CHARS, null);
}

function slugifyAscii(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function buildCatalogPdfFilename(
  slug: string,
  categoryNames?: readonly string[]
): string {
  const baseSlug = slugifyAscii(slug) || "catalogo";
  const catParts = (categoryNames ?? [])
    .map(slugifyAscii)
    .filter(Boolean)
    .slice(0, 3);

  const combined = ["catalogo", baseSlug, ...catParts].join("-");
  const safeBase = combined.slice(0, 72).replace(/-+$/g, "") || "catalogo";
  return `${safeBase}.pdf`;
}
