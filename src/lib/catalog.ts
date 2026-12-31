import { z } from "zod";
import {
  isValidHex,
  type Branding,
} from "@/lib/branding";
import { parseMetadata } from "@/lib/branding-metadata";
import { CURRENCIES } from "@/lib/money";

export const CATALOG_KINDS = ["product", "service"] as const;
export type CatalogKind = (typeof CATALOG_KINDS)[number];

export const CATALOG_IMAGE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type CatalogImageMime = (typeof CATALOG_IMAGE_MIMES)[number];

export const CATALOG_BRAND_SLOTS = ["logo", "banner"] as const;
export type CatalogBrandSlot = (typeof CATALOG_BRAND_SLOTS)[number];

export const CATALOG_BRAND_MEDIA_KEYS: Record<CatalogBrandSlot, string> = {
  logo: "catalog-logo",
  banner: "catalog-banner",
};

export const MAX_CATALOG_IMAGES = 5;
export const MAX_CATALOG_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_CATALOG_LOGO_BYTES = 2 * 1024 * 1024;
export const MAX_CATALOG_BANNER_BYTES = 5 * 1024 * 1024;
export const MAX_CATALOG_PRICE_CENTS = 1_000_000_000_00;
export const UNCATEGORIZED_FILTER = "uncategorized";

export type CatalogBrandAsset = {
  mime: CatalogImageMime;
  version: number;
};

export type CatalogAppearance = {
  published: boolean;
  title: string | null;
  description: string | null;
  accent: string | null;
  logo: CatalogBrandAsset | null;
  banner: CatalogBrandAsset | null;
};

export type ResolvedCatalogAppearance = {
  published: boolean;
  title: string;
  description: string | null;
  accent: string;
  logo: CatalogBrandAsset | null;
  banner: CatalogBrandAsset | null;
};

export const DEFAULT_CATALOG_APPEARANCE: CatalogAppearance = {
  published: true,
  title: null,
  description: null,
  accent: null,
  logo: null,
  banner: null,
};

export function isCatalogBrandSlot(value: string): value is CatalogBrandSlot {
  return value === "logo" || value === "banner";
}

function isCatalogImageMime(value: unknown): value is CatalogImageMime {
  return (
    typeof value === "string" &&
    (CATALOG_IMAGE_MIMES as readonly string[]).includes(value)
  );
}

function normalizeBrandAsset(raw: unknown): CatalogBrandAsset | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as { mime?: unknown; version?: unknown };
  if (!isCatalogImageMime(obj.mime)) return null;
  if (typeof obj.version !== "number" || !Number.isFinite(obj.version)) {
    return null;
  }
  return {
    mime: obj.mime,
    version: Math.max(1, Math.floor(obj.version)),
  };
}

export function normalizeCatalogAppearance(raw: unknown): CatalogAppearance {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_CATALOG_APPEARANCE };
  }
  const obj = raw as {
    published?: unknown;
    title?: unknown;
    description?: unknown;
    accent?: unknown;
    logo?: unknown;
    banner?: unknown;
  };
  const published = typeof obj.published === "boolean" ? obj.published : true;
  const title =
    typeof obj.title === "string" && obj.title.trim().length > 0
      ? obj.title.trim().slice(0, 80)
      : null;
  const description =
    typeof obj.description === "string" && obj.description.trim().length > 0
      ? obj.description.trim().slice(0, 240)
      : null;
  const accent =
    typeof obj.accent === "string" && isValidHex(obj.accent.trim())
      ? obj.accent.trim().toLowerCase()
      : null;

  return {
    published,
    title,
    description,
    accent,
    logo: normalizeBrandAsset(obj.logo),
    banner: normalizeBrandAsset(obj.banner),
  };
}

export function extractCatalogAppearance(
  metadata: string | null
): CatalogAppearance {
  const meta = parseMetadata(metadata);
  return normalizeCatalogAppearance(meta.catalogAppearance);
}

export function catalogAppearanceMetadata(
  metadata: string | null,
  appearance: CatalogAppearance
): string {
  const meta = parseMetadata(metadata);
  return JSON.stringify({
    ...meta,
    catalogAppearance: normalizeCatalogAppearance(appearance),
  });
}

export function resolveCatalogAppearance(
  appearance: CatalogAppearance,
  branding: Branding
): ResolvedCatalogAppearance {
  return {
    published: appearance.published,
    title: appearance.title ?? branding.name,
    description: appearance.description,
    accent: appearance.accent ?? branding.accent,
    logo: appearance.logo,
    banner: appearance.banner,
  };
}

export function normalizeCategoryName(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (cleaned.length < 1 || cleaned.length > 60) return null;
  return cleaned;
}

/**
 * Verifica el tipo real de una imagen de catálogo inspeccionando sus magic
 * bytes. Acepta únicamente JPEG, PNG y WebP; rechaza SVG, HTML y otros
 * formatos para evitar ejecución de scripts en el mismo origen.
 */
export function sniffCatalogImageMime(
  bytes: Uint8Array
): CatalogImageMime | null {
  if (bytes.length < 4) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

export function buildCatalogUrl(
  baseUrl: string,
  slug: string,
  itemId?: string
): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const encodedSlug = encodeURIComponent(slug);
  if (!itemId) return `${cleanBase}/catalogo/${encodedSlug}`;
  return `${cleanBase}/catalogo/${encodedSlug}/${encodeURIComponent(itemId)}`;
}

export function buildPublicCatalogImageUrl(
  slug: string,
  imageId: string
): string {
  return `/api/public/catalog/${encodeURIComponent(slug)}/images/${encodeURIComponent(imageId)}`;
}

export function buildInternalCatalogImageUrl(imageId: string): string {
  return `/api/catalog/images/${encodeURIComponent(imageId)}`;
}

export function buildPublicCatalogAppearanceMediaUrl(
  slug: string,
  slot: CatalogBrandSlot,
  version: number
): string {
  return `/api/public/catalog/${encodeURIComponent(slug)}/appearance/${slot}?v=${version}`;
}

export function buildInternalCatalogAppearanceMediaUrl(
  slot: CatalogBrandSlot,
  version: number
): string {
  return `/api/catalog/appearance/media/${slot}?v=${version}`;
}

export function buildWhatsAppCatalogLink(
  displayPhone: string | null | undefined,
  message: string
): string | null {
  if (!displayPhone) return null;
  const digits = displayPhone.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function validateCategoryReorderIds(
  existingIds: readonly string[],
  orderedIds: readonly string[]
): { ok: true } | { ok: false; reason: "duplicate" | "mismatch" } {
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (seen.has(id)) return { ok: false, reason: "duplicate" };
    seen.add(id);
  }
  if (seen.size !== existingIds.length) {
    return { ok: false, reason: "mismatch" };
  }
  for (const id of existingIds) {
    if (!seen.has(id)) return { ok: false, reason: "mismatch" };
  }
  return { ok: true };
}

export function catalogImageResponseHeaders(
  mimeType: string,
  byteLength: number,
  visibility: "public" | "private"
): Record<string, string> {
  return {
    "content-type": mimeType,
    "content-length": String(byteLength),
    "content-disposition": "inline",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "cache-control":
      visibility === "public"
        ? "public, max-age=31536000, immutable"
        : "private, max-age=86400",
  };
}

export const categoryNameSchema = z
  .string()
  .transform((v) => v.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "El nombre de la categoría es obligatorio")
      .max(60, "Máximo 60 caracteres")
  );

export const createCategoryBodySchema = z.object({
  name: categoryNameSchema,
});

export const updateCategoryBodySchema = z.object({
  name: categoryNameSchema,
});

export const reorderCategoriesBodySchema = z.object({
  orderedIds: z.array(z.string().min(1)).max(200),
});

export const reorderCatalogItemsBodySchema = z.object({
  categoryId: z.string().trim().min(1).nullable(),
  orderedIds: z.array(z.string().min(1)).max(500),
});

const optionalTrimmed = (max: number) =>
  z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().max(max))
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

export const updateCatalogAppearanceBodySchema = z
  .object({
    published: z.boolean().optional(),
    title: optionalTrimmed(80),
    description: optionalTrimmed(240),
    accent: z
      .string()
      .transform((v) => v.trim())
      .transform((v) => (v.length === 0 ? null : v.toLowerCase()))
      .refine((v) => v === null || isValidHex(v), {
        message: "El color debe ser un código hex válido (#RRGGBB)",
      })
      .nullable()
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Debes enviar al menos un campo para actualizar",
  });

export const createCatalogItemBodySchema = z.object({
  kind: z.enum(CATALOG_KINDS).default("product"),
  name: z
    .string()
    .transform((v) => v.trim())
    .pipe(
      z
        .string()
        .min(1, "El nombre es obligatorio")
        .max(120, "Máximo 120 caracteres")
    ),
  description: optionalTrimmed(2000),
  categoryId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? null : v)),
  priceCents: z
    .number()
    .int()
    .min(0, "El precio no puede ser negativo")
    .max(MAX_CATALOG_PRICE_CENTS, "Precio fuera de rango")
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? null : v)),
  currency: z
    .enum(CURRENCIES)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? null : v)),
  visible: z.boolean().optional().default(true),
});

export const updateCatalogItemBodySchema = z
  .object({
    kind: z.enum(CATALOG_KINDS).optional(),
    name: z
      .string()
      .transform((v) => v.trim())
      .pipe(
        z
          .string()
          .min(1, "El nombre es obligatorio")
          .max(120, "Máximo 120 caracteres")
      )
      .optional(),
    description: optionalTrimmed(2000),
    categoryId: z.string().trim().min(1).nullable().optional(),
    priceCents: z
      .number()
      .int()
      .min(0, "El precio no puede ser negativo")
      .max(MAX_CATALOG_PRICE_CENTS, "Precio fuera de rango")
      .nullable()
      .optional(),
    currency: z.enum(CURRENCIES).nullable().optional(),
    visible: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "Debes enviar al menos un campo para actualizar",
  });
