import { and, asc, eq, ilike, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { parseMetadata } from "@/lib/branding-metadata";
import { normalizeBranding, type Branding } from "@/lib/branding";
import {
  CATALOG_BRAND_MEDIA_KEYS,
  MAX_CATALOG_IMAGES,
  UNCATEGORIZED_FILTER,
  buildCatalogUrl,
  buildInternalCatalogAppearanceMediaUrl,
  buildInternalCatalogImageUrl,
  buildPublicCatalogAppearanceMediaUrl,
  buildPublicCatalogImageUrl,
  catalogAppearanceMetadata,
  extractCatalogAppearance,
  resolveCatalogAppearance,
  validateCategoryReorderIds,
  type CatalogAppearance,
  type CatalogBrandSlot,
  type CatalogImageMime,
  type CatalogKind,
  type ResolvedCatalogAppearance,
} from "@/lib/catalog";
import {
  buildCatalogShareUrl,
  normalizeCategoryIdList,
} from "@/lib/catalog-share";
import type { Channel } from "@/lib/channels";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { formatMoneyCents } from "@/lib/money";
import { getRegionProfile } from "@/lib/region";
import { borrarMedia, guardarMedia } from "@/lib/storage/medios";
import { getBranding } from "@/server/branding";
import { capabilitiesFor } from "@/server/channels/capabilities";

export type CatalogDomainErrorCode =
  | "category_not_found"
  | "category_already_exists"
  | "item_not_found"
  | "image_not_found"
  | "image_limit_exceeded"
  | "invalid_reorder";

export class CatalogDomainError extends Error {
  readonly code: CatalogDomainErrorCode;
  readonly status: number;

  constructor(code: CatalogDomainErrorCode, status: number, message: string) {
    super(message);
    this.name = "CatalogDomainError";
    this.code = code;
    this.status = status;
  }
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if ("code" in err && (err as { code?: string }).code === "23505") return true;
  if ("cause" in err) return isPgUniqueViolation((err as { cause?: unknown }).cause);
  return false;
}

export type CatalogCategoryRecord = {
  id: string;
  name: string;
  position: number;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CatalogImageRecord = {
  id: string;
  mimeType: string;
  sizeBytes: number;
  alt: string | null;
  position: number;
  url: string;
};

export type CatalogItemRecord = {
  id: string;
  kind: CatalogKind;
  name: string;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  priceCents: number | null;
  currency: string | null;
  visible: boolean;
  position: number;
  images: CatalogImageRecord[];
  createdAt: string;
  updatedAt: string;
};

export type CatalogAppearancePayload = {
  appearance: CatalogAppearance;
  resolved: ResolvedCatalogAppearance;
  logoUrl: string | null;
  bannerUrl: string | null;
  defaults: {
    name: string;
    accent: string;
    whatsappPhone: string | null;
  };
  slug: string;
  publicUrl: string;
};

export type PublicCatalogCategory = {
  id: string;
  name: string;
};

export type PublicCatalogItem = {
  id: string;
  kind: CatalogKind;
  name: string;
  description: string | null;
  categoryId: string | null;
  categoryName: string | null;
  priceCents: number | null;
  currency: string;
  priceFormatted: string | null;
  images: CatalogImageRecord[];
};

export type PublicCatalogOrg = {
  organizationId: string;
  slug: string;
  branding: Branding;
  appearance: ResolvedCatalogAppearance;
  logoUrl: string | null;
  bannerUrl: string | null;
  intlLocale: string;
  whatsappPhone: string | null;
};

export type PublicCatalogPayload = PublicCatalogOrg & {
  categories: PublicCatalogCategory[];
  hasUncategorized: boolean;
  items: PublicCatalogItem[];
};

export type BrainCatalogSummary = {
  publicUrl: string;
  totalItems: number;
  currency: string;
  supportsImages: boolean;
  supportsDocuments: boolean;
  categories: PublicCatalogCategory[];
  hasUncategorized: boolean;
};

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

async function attachImages(
  organizationId: string,
  itemIds: string[],
  imageUrlBuilder: (imageId: string) => string
): Promise<Map<string, CatalogImageRecord[]>> {
  const byItem = new Map<string, CatalogImageRecord[]>();
  if (itemIds.length === 0) return byItem;

  const db = getDb();
  const rows = await db
    .select()
    .from(schema.catalogItemImage)
    .where(
      scoped(
        schema.catalogItemImage.organizationId,
        organizationId,
        inArray(schema.catalogItemImage.itemId, itemIds)
      )
    )
    .orderBy(
      asc(schema.catalogItemImage.position),
      asc(schema.catalogItemImage.createdAt)
    );

  for (const row of rows) {
    const list = byItem.get(row.itemId) ?? [];
    list.push({
      id: row.id,
      mimeType: row.mimeType,
      sizeBytes: row.sizeBytes,
      alt: row.alt,
      position: row.position,
      url: imageUrlBuilder(row.id),
    });
    byItem.set(row.itemId, list);
  }
  return byItem;
}

export async function listCatalogCategories(
  organizationId: string
): Promise<CatalogCategoryRecord[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.catalogCategory.id,
      name: schema.catalogCategory.name,
      position: schema.catalogCategory.position,
      createdAt: schema.catalogCategory.createdAt,
      updatedAt: schema.catalogCategory.updatedAt,
      itemCount: sql<number>`count(${schema.catalogItem.id})::int`,
    })
    .from(schema.catalogCategory)
    .leftJoin(
      schema.catalogItem,
      and(
        eq(schema.catalogItem.categoryId, schema.catalogCategory.id),
        eq(schema.catalogItem.organizationId, organizationId)
      )
    )
    .where(scoped(schema.catalogCategory.organizationId, organizationId))
    .groupBy(schema.catalogCategory.id)
    .orderBy(
      asc(schema.catalogCategory.position),
      asc(schema.catalogCategory.createdAt)
    );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    position: row.position,
    itemCount: Number(row.itemCount ?? 0),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function createCatalogCategory(
  organizationId: string,
  name: string
): Promise<CatalogCategoryRecord> {
  const db = getDb();
  const [maxRow] = await db
    .select({
      maxPos: sql<number>`coalesce(max(${schema.catalogCategory.position}), -1)::int`,
    })
    .from(schema.catalogCategory)
    .where(scoped(schema.catalogCategory.organizationId, organizationId));

  const id = newId("catalogCategory");
  const now = new Date();
  const position = Number(maxRow?.maxPos ?? -1) + 1;

  try {
    const [inserted] = await db
      .insert(schema.catalogCategory)
      .values({
        id,
        organizationId,
        name,
        position,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (!inserted) {
      throw new Error("No se pudo crear la categoría");
    }

    return {
      id: inserted.id,
      name: inserted.name,
      position: inserted.position,
      itemCount: 0,
      createdAt: inserted.createdAt.toISOString(),
      updatedAt: inserted.updatedAt.toISOString(),
    };
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new CatalogDomainError(
        "category_already_exists",
        409,
        "Ya existe una categoría con ese nombre"
      );
    }
    throw err;
  }
}

export async function updateCatalogCategory(
  organizationId: string,
  categoryId: string,
  name: string
): Promise<CatalogCategoryRecord> {
  const db = getDb();
  try {
    const [updated] = await db
      .update(schema.catalogCategory)
      .set({ name, updatedAt: new Date() })
      .where(
        scoped(
          schema.catalogCategory.organizationId,
          organizationId,
          eq(schema.catalogCategory.id, categoryId)
        )
      )
      .returning();

    if (!updated) {
      throw new CatalogDomainError(
        "category_not_found",
        404,
        "Categoría no encontrada"
      );
    }

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.catalogItem)
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          eq(schema.catalogItem.categoryId, updated.id)
        )
      );

    return {
      id: updated.id,
      name: updated.name,
      position: updated.position,
      itemCount: Number(countRow?.count ?? 0),
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  } catch (err) {
    if (err instanceof CatalogDomainError) throw err;
    if (isPgUniqueViolation(err)) {
      throw new CatalogDomainError(
        "category_already_exists",
        409,
        "Ya existe una categoría con ese nombre"
      );
    }
    throw err;
  }
}

export async function deleteCatalogCategory(
  organizationId: string,
  categoryId: string
): Promise<{ deleted: true; uncategorizedCount: number }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: schema.catalogCategory.id })
      .from(schema.catalogCategory)
      .where(
        scoped(
          schema.catalogCategory.organizationId,
          organizationId,
          eq(schema.catalogCategory.id, categoryId)
        )
      )
      .limit(1);

    if (!existing) {
      throw new CatalogDomainError(
        "category_not_found",
        404,
        "Categoría no encontrada"
      );
    }

    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.catalogItem)
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          eq(schema.catalogItem.categoryId, categoryId)
        )
      );

    await tx
      .delete(schema.catalogCategory)
      .where(
        scoped(
          schema.catalogCategory.organizationId,
          organizationId,
          eq(schema.catalogCategory.id, categoryId)
        )
      );

    return {
      deleted: true,
      uncategorizedCount: Number(countRow?.count ?? 0),
    };
  });
}

export async function reorderCatalogCategories(
  organizationId: string,
  orderedIds: string[]
): Promise<CatalogCategoryRecord[]> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: schema.catalogCategory.id })
      .from(schema.catalogCategory)
      .where(scoped(schema.catalogCategory.organizationId, organizationId));

    const check = validateCategoryReorderIds(
      existing.map((r) => r.id),
      orderedIds
    );
    if (!check.ok) {
      throw new CatalogDomainError(
        "invalid_reorder",
        422,
        check.reason === "duplicate"
          ? "La lista de orden contiene categorías duplicadas"
          : "La lista debe incluir exactamente todas las categorías de la organización"
      );
    }

    const now = new Date();
    for (let idx = 0; idx < orderedIds.length; idx++) {
      const catId = orderedIds[idx];
      if (!catId) continue;
      await tx
        .update(schema.catalogCategory)
        .set({ position: idx, updatedAt: now })
        .where(
          scoped(
            schema.catalogCategory.organizationId,
            organizationId,
            eq(schema.catalogCategory.id, catId)
          )
        );
    }
  });

  return listCatalogCategories(organizationId);
}

export async function reorderCatalogItemsInCategory(
  organizationId: string,
  categoryId: string | null,
  orderedIds: string[]
): Promise<CatalogItemRecord[]> {
  if (categoryId !== null) {
    await assertCategoryOwnership(organizationId, categoryId);
  }

  const db = getDb();
  await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: schema.catalogItem.id })
      .from(schema.catalogItem)
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          categoryId === null
            ? isNull(schema.catalogItem.categoryId)
            : eq(schema.catalogItem.categoryId, categoryId)
        )
      );

    const check = validateCategoryReorderIds(
      existing.map((r) => r.id),
      orderedIds
    );
    if (!check.ok) {
      throw new CatalogDomainError(
        "invalid_reorder",
        422,
        check.reason === "duplicate"
          ? "La lista de orden contiene elementos duplicados"
          : "La lista debe incluir exactamente todos los elementos de la categoría"
      );
    }

    const now = new Date();
    for (let idx = 0; idx < orderedIds.length; idx++) {
      const itemId = orderedIds[idx];
      if (!itemId) continue;
      await tx
        .update(schema.catalogItem)
        .set({ position: idx, updatedAt: now })
        .where(
          scoped(
            schema.catalogItem.organizationId,
            organizationId,
            eq(schema.catalogItem.id, itemId)
          )
        );
    }
  });

  return listCatalogItems(organizationId);
}

async function assertCategoryOwnership(
  organizationId: string,
  categoryId: string | null | undefined
): Promise<void> {
  if (!categoryId) return;
  const db = getDb();
  const [row] = await db
    .select({ id: schema.catalogCategory.id })
    .from(schema.catalogCategory)
    .where(
      scoped(
        schema.catalogCategory.organizationId,
        organizationId,
        eq(schema.catalogCategory.id, categoryId)
      )
    )
    .limit(1);

  if (!row) {
    throw new CatalogDomainError(
      "category_not_found",
      422,
      "La categoría seleccionada no existe en esta organización"
    );
  }
}

export async function listCatalogItems(
  organizationId: string,
  filters?: {
    q?: string | null;
    categoryId?: string | null;
    kind?: CatalogKind | null;
    visible?: "all" | "visible" | "hidden";
  }
): Promise<CatalogItemRecord[]> {
  const db = getDb();
  const extra = [];

  const q = filters?.q?.trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    extra.push(
      or(
        ilike(schema.catalogItem.name, pattern),
        ilike(schema.catalogItem.description, pattern),
        ilike(schema.catalogCategory.name, pattern)
      )
    );
  }

  const categoryId = filters?.categoryId?.trim();
  if (categoryId === UNCATEGORIZED_FILTER) {
    extra.push(isNull(schema.catalogItem.categoryId));
  } else if (categoryId) {
    extra.push(eq(schema.catalogItem.categoryId, categoryId));
  }

  if (filters?.kind === "product" || filters?.kind === "service") {
    extra.push(eq(schema.catalogItem.kind, filters.kind));
  }

  if (filters?.visible === "visible") {
    extra.push(eq(schema.catalogItem.visible, true));
  } else if (filters?.visible === "hidden") {
    extra.push(eq(schema.catalogItem.visible, false));
  }

  const rows = await db
    .select({
      item: schema.catalogItem,
      categoryName: schema.catalogCategory.name,
      categoryPosition: schema.catalogCategory.position,
    })
    .from(schema.catalogItem)
    .leftJoin(
      schema.catalogCategory,
      and(
        eq(schema.catalogCategory.id, schema.catalogItem.categoryId),
        eq(schema.catalogCategory.organizationId, organizationId)
      )
    )
    .where(scoped(schema.catalogItem.organizationId, organizationId, ...extra))
    .orderBy(
      sql`coalesce(${schema.catalogCategory.position}, 2147483647) asc`,
      asc(schema.catalogItem.position),
      asc(schema.catalogItem.createdAt)
    );

  const imagesByItem = await attachImages(
    organizationId,
    rows.map((r) => r.item.id),
    buildInternalCatalogImageUrl
  );

  return rows.map(({ item, categoryName }) => ({
    id: item.id,
    kind: item.kind,
    name: item.name,
    description: item.description,
    categoryId: item.categoryId,
    categoryName: categoryName ?? null,
    priceCents: item.priceCents,
    currency: item.currency,
    visible: item.visible,
    position: item.position,
    images: imagesByItem.get(item.id) ?? [],
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  }));
}

export async function getCatalogItem(
  organizationId: string,
  itemId: string
): Promise<CatalogItemRecord | null> {
  const db = getDb();
  const [row] = await db
    .select({
      item: schema.catalogItem,
      categoryName: schema.catalogCategory.name,
    })
    .from(schema.catalogItem)
    .leftJoin(
      schema.catalogCategory,
      and(
        eq(schema.catalogCategory.id, schema.catalogItem.categoryId),
        eq(schema.catalogCategory.organizationId, organizationId)
      )
    )
    .where(
      scoped(
        schema.catalogItem.organizationId,
        organizationId,
        eq(schema.catalogItem.id, itemId)
      )
    )
    .limit(1);

  if (!row) return null;
  const imagesByItem = await attachImages(
    organizationId,
    [row.item.id],
    buildInternalCatalogImageUrl
  );

  return {
    id: row.item.id,
    kind: row.item.kind,
    name: row.item.name,
    description: row.item.description,
    categoryId: row.item.categoryId,
    categoryName: row.categoryName ?? null,
    priceCents: row.item.priceCents,
    currency: row.item.currency,
    visible: row.item.visible,
    position: row.item.position,
    images: imagesByItem.get(row.item.id) ?? [],
    createdAt: row.item.createdAt.toISOString(),
    updatedAt: row.item.updatedAt.toISOString(),
  };
}

async function nextItemPositionInCategory(
  organizationId: string,
  categoryId: string | null
): Promise<number> {
  const db = getDb();
  const [maxRow] = await db
    .select({
      maxPos: sql<number>`coalesce(max(${schema.catalogItem.position}), -1)::int`,
    })
    .from(schema.catalogItem)
    .where(
      scoped(
        schema.catalogItem.organizationId,
        organizationId,
        categoryId === null
          ? isNull(schema.catalogItem.categoryId)
          : eq(schema.catalogItem.categoryId, categoryId)
      )
    );
  return Number(maxRow?.maxPos ?? -1) + 1;
}

export async function createCatalogItem(
  organizationId: string,
  input: {
    kind: CatalogKind;
    name: string;
    description?: string | null;
    categoryId?: string | null;
    priceCents?: number | null;
    currency?: string | null;
    visible?: boolean;
  }
): Promise<CatalogItemRecord> {
  const categoryId = input.categoryId ?? null;
  await assertCategoryOwnership(organizationId, categoryId);

  const db = getDb();
  const id = newId("catalogItem");
  const now = new Date();
  const position = await nextItemPositionInCategory(organizationId, categoryId);

  await db.insert(schema.catalogItem).values({
    id,
    organizationId,
    kind: input.kind,
    name: input.name,
    description: input.description ?? null,
    categoryId,
    priceCents: input.priceCents ?? null,
    currency: input.currency ?? null,
    visible: input.visible ?? true,
    position,
    createdAt: now,
    updatedAt: now,
  });

  const created = await getCatalogItem(organizationId, id);
  if (!created) {
    throw new CatalogDomainError("item_not_found", 404, "Elemento no encontrado");
  }
  return created;
}

export async function updateCatalogItem(
  organizationId: string,
  itemId: string,
  input: {
    kind?: CatalogKind;
    name?: string;
    description?: string | null;
    categoryId?: string | null;
    priceCents?: number | null;
    currency?: string | null;
    visible?: boolean;
  }
): Promise<CatalogItemRecord | null> {
  if (input.categoryId !== undefined) {
    await assertCategoryOwnership(organizationId, input.categoryId);
  }

  const db = getDb();
  const [current] = await db
    .select({
      id: schema.catalogItem.id,
      categoryId: schema.catalogItem.categoryId,
    })
    .from(schema.catalogItem)
    .where(
      scoped(
        schema.catalogItem.organizationId,
        organizationId,
        eq(schema.catalogItem.id, itemId)
      )
    )
    .limit(1);

  if (!current) return null;

  const patch: {
    kind?: CatalogKind;
    name?: string;
    description?: string | null;
    categoryId?: string | null;
    priceCents?: number | null;
    currency?: string | null;
    visible?: boolean;
    position?: number;
    updatedAt: Date;
  } = { updatedAt: new Date() };

  if (input.kind !== undefined) patch.kind = input.kind;
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (input.categoryId !== undefined) {
    patch.categoryId = input.categoryId;
    if (input.categoryId !== current.categoryId) {
      patch.position = await nextItemPositionInCategory(
        organizationId,
        input.categoryId
      );
    }
  }
  if (input.priceCents !== undefined) patch.priceCents = input.priceCents;
  if (input.currency !== undefined) patch.currency = input.currency;
  if (input.visible !== undefined) patch.visible = input.visible;

  const [updated] = await db
    .update(schema.catalogItem)
    .set(patch)
    .where(
      scoped(
        schema.catalogItem.organizationId,
        organizationId,
        eq(schema.catalogItem.id, itemId)
      )
    )
    .returning({ id: schema.catalogItem.id });

  if (!updated) return null;
  return getCatalogItem(organizationId, updated.id);
}

export async function deleteCatalogItem(
  organizationId: string,
  itemId: string
): Promise<boolean> {
  const db = getDb();
  const images = await db
    .select({ id: schema.catalogItemImage.id })
    .from(schema.catalogItemImage)
    .where(
      scoped(
        schema.catalogItemImage.organizationId,
        organizationId,
        eq(schema.catalogItemImage.itemId, itemId)
      )
    );

  const [deleted] = await db
    .delete(schema.catalogItem)
    .where(
      scoped(
        schema.catalogItem.organizationId,
        organizationId,
        eq(schema.catalogItem.id, itemId)
      )
    )
    .returning({ id: schema.catalogItem.id });

  if (!deleted) return false;

  await Promise.all(images.map((img) => borrarMedia(organizationId, img.id)));
  return true;
}

export async function addCatalogImage(
  organizationId: string,
  itemId: string,
  input: {
    bytes: Uint8Array;
    mimeType: CatalogImageMime;
    alt?: string | null;
  }
): Promise<CatalogImageRecord> {
  const db = getDb();
  const [item] = await db
    .select({ id: schema.catalogItem.id })
    .from(schema.catalogItem)
    .where(
      scoped(
        schema.catalogItem.organizationId,
        organizationId,
        eq(schema.catalogItem.id, itemId)
      )
    )
    .limit(1);

  if (!item) {
    throw new CatalogDomainError("item_not_found", 404, "Elemento no encontrado");
  }

  const existing = await db
    .select({ position: schema.catalogItemImage.position })
    .from(schema.catalogItemImage)
    .where(
      scoped(
        schema.catalogItemImage.organizationId,
        organizationId,
        eq(schema.catalogItemImage.itemId, itemId)
      )
    );

  if (existing.length >= MAX_CATALOG_IMAGES) {
    throw new CatalogDomainError(
      "image_limit_exceeded",
      422,
      `Máximo ${MAX_CATALOG_IMAGES} imágenes por elemento`
    );
  }

  let maxPos = -1;
  for (const row of existing) {
    if (row.position > maxPos) maxPos = row.position;
  }

  const imageId = newId("catalogImage");
  await guardarMedia(organizationId, imageId, input.bytes, input.mimeType);

  try {
    const [inserted] = await db
      .insert(schema.catalogItemImage)
      .values({
        id: imageId,
        organizationId,
        itemId,
        mimeType: input.mimeType,
        sizeBytes: input.bytes.byteLength,
        alt: input.alt?.trim() || null,
        position: maxPos + 1,
        createdAt: new Date(),
      })
      .returning();

    if (!inserted) {
      throw new Error("No se pudo guardar el registro de imagen");
    }

    return {
      id: inserted.id,
      mimeType: inserted.mimeType,
      sizeBytes: inserted.sizeBytes,
      alt: inserted.alt,
      position: inserted.position,
      url: buildInternalCatalogImageUrl(inserted.id),
    };
  } catch (err) {
    await borrarMedia(organizationId, imageId);
    throw err;
  }
}

export async function deleteCatalogImage(
  organizationId: string,
  itemId: string,
  imageId: string
): Promise<boolean> {
  const db = getDb();
  const [deleted] = await db
    .delete(schema.catalogItemImage)
    .where(
      scoped(
        schema.catalogItemImage.organizationId,
        organizationId,
        eq(schema.catalogItemImage.itemId, itemId),
        eq(schema.catalogItemImage.id, imageId)
      )
    )
    .returning({ id: schema.catalogItemImage.id });

  if (!deleted) return false;
  await borrarMedia(organizationId, imageId);
  return true;
}

export async function getCatalogImageForOrg(
  organizationId: string,
  imageId: string
): Promise<{ id: string; organizationId: string; mimeType: string } | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: schema.catalogItemImage.id,
      organizationId: schema.catalogItemImage.organizationId,
      mimeType: schema.catalogItemImage.mimeType,
    })
    .from(schema.catalogItemImage)
    .where(
      scoped(
        schema.catalogItemImage.organizationId,
        organizationId,
        eq(schema.catalogItemImage.id, imageId)
      )
    )
    .limit(1);

  return row ?? null;
}

export async function getPublicCatalogImage(
  slug: string,
  imageId: string
): Promise<{ id: string; organizationId: string; mimeType: string } | null> {
  const db = getDb();
  const [row] = await db
    .select({
      id: schema.catalogItemImage.id,
      organizationId: schema.catalogItemImage.organizationId,
      mimeType: schema.catalogItemImage.mimeType,
      orgMetadata: schema.organization.metadata,
    })
    .from(schema.catalogItemImage)
    .innerJoin(
      schema.catalogItem,
      and(
        eq(schema.catalogItem.id, schema.catalogItemImage.itemId),
        eq(
          schema.catalogItem.organizationId,
          schema.catalogItemImage.organizationId
        )
      )
    )
    .innerJoin(
      schema.organization,
      eq(schema.organization.id, schema.catalogItem.organizationId)
    )
    .where(
      and(
        eq(schema.organization.slug, slug),
        isNull(schema.organization.suspendedAt),
        eq(schema.catalogItem.visible, true),
        eq(schema.catalogItemImage.id, imageId)
      )
    )
    .limit(1);

  if (!row) return null;
  if (!extractCatalogAppearance(row.orgMetadata).published) return null;

  return {
    id: row.id,
    organizationId: row.organizationId,
    mimeType: row.mimeType,
  };
}

async function getOrganizationWhatsAppDisplayPhone(
  organizationId: string
): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({
      displayPhoneNumber: schema.metaCredentials.displayPhoneNumber,
      status: schema.metaCredentials.status,
    })
    .from(schema.metaCredentials)
    .where(scoped(schema.metaCredentials.organizationId, organizationId))
    .limit(1);

  if (!row || row.status !== "connected") return null;
  return row.displayPhoneNumber ?? null;
}

export async function getCatalogAppearance(
  organizationId: string
): Promise<CatalogAppearancePayload> {
  const db = getDb();
  const [[org], whatsappPhone] = await Promise.all([
    db
      .select({
        id: schema.organization.id,
        slug: schema.organization.slug,
        name: schema.organization.name,
        metadata: schema.organization.metadata,
      })
      .from(schema.organization)
      .where(eq(schema.organization.id, organizationId))
      .limit(1),
    getOrganizationWhatsAppDisplayPhone(organizationId),
  ]);

  const meta = parseMetadata(org?.metadata ?? null);
  const rawBranding =
    (meta.branding as Partial<Branding> | undefined) ?? undefined;
  const branding = normalizeBranding({
    ...rawBranding,
    name: rawBranding?.name || org?.name,
  });
  const appearance = extractCatalogAppearance(org?.metadata ?? null);
  const resolved = resolveCatalogAppearance(appearance, branding);
  const slug = org?.slug ?? organizationId;

  return {
    appearance,
    resolved,
    logoUrl: appearance.logo
      ? buildInternalCatalogAppearanceMediaUrl("logo", appearance.logo.version)
      : null,
    bannerUrl: appearance.banner
      ? buildInternalCatalogAppearanceMediaUrl(
          "banner",
          appearance.banner.version
        )
      : null,
    defaults: {
      name: branding.name,
      accent: branding.accent,
      whatsappPhone,
    },
    slug,
    publicUrl: buildCatalogUrl(getEnv().APP_BASE_URL, slug),
  };
}

export async function updateCatalogAppearance(
  organizationId: string,
  patch: {
    published?: boolean;
    title?: string | null;
    description?: string | null;
    accent?: string | null;
  }
): Promise<CatalogAppearancePayload> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ metadata: schema.organization.metadata })
      .from(schema.organization)
      .where(eq(schema.organization.id, organizationId))
      .limit(1);

    const current = extractCatalogAppearance(row?.metadata ?? null);
    const next: CatalogAppearance = {
      ...current,
      published: patch.published ?? current.published,
      title: patch.title !== undefined ? patch.title : current.title,
      description:
        patch.description !== undefined
          ? patch.description
          : current.description,
      accent: patch.accent !== undefined ? patch.accent : current.accent,
    };
    const serialized = catalogAppearanceMetadata(row?.metadata ?? null, next);

    await tx
      .update(schema.organization)
      .set({ metadata: serialized })
      .where(eq(schema.organization.id, organizationId));
  });

  return getCatalogAppearance(organizationId);
}

export async function saveCatalogBrandAsset(
  organizationId: string,
  slot: CatalogBrandSlot,
  bytes: Uint8Array,
  mime: CatalogImageMime
): Promise<CatalogAppearancePayload> {
  const mediaKey = CATALOG_BRAND_MEDIA_KEYS[slot];
  await guardarMedia(organizationId, mediaKey, bytes, mime);

  const db = getDb();
  const version = Date.now();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ metadata: schema.organization.metadata })
      .from(schema.organization)
      .where(eq(schema.organization.id, organizationId))
      .limit(1);

    const current = extractCatalogAppearance(row?.metadata ?? null);
    const next: CatalogAppearance = {
      ...current,
      [slot]: { mime, version },
    };
    const serialized = catalogAppearanceMetadata(row?.metadata ?? null, next);
    await tx
      .update(schema.organization)
      .set({ metadata: serialized })
      .where(eq(schema.organization.id, organizationId));
  });

  return getCatalogAppearance(organizationId);
}

export async function deleteCatalogBrandAsset(
  organizationId: string,
  slot: CatalogBrandSlot
): Promise<CatalogAppearancePayload> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ metadata: schema.organization.metadata })
      .from(schema.organization)
      .where(eq(schema.organization.id, organizationId))
      .limit(1);

    const current = extractCatalogAppearance(row?.metadata ?? null);
    const next: CatalogAppearance = {
      ...current,
      [slot]: null,
    };
    const serialized = catalogAppearanceMetadata(row?.metadata ?? null, next);
    await tx
      .update(schema.organization)
      .set({ metadata: serialized })
      .where(eq(schema.organization.id, organizationId));
  });

  await borrarMedia(organizationId, CATALOG_BRAND_MEDIA_KEYS[slot]).catch(
    () => {}
  );
  return getCatalogAppearance(organizationId);
}

export async function getCatalogBrandAssetForOrg(
  organizationId: string,
  slot: CatalogBrandSlot
): Promise<{ organizationId: string; key: string; mime: string } | null> {
  const db = getDb();
  const [row] = await db
    .select({ metadata: schema.organization.metadata })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);

  if (!row) return null;
  const asset = extractCatalogAppearance(row.metadata)[slot];
  if (!asset) return null;
  return {
    organizationId,
    key: CATALOG_BRAND_MEDIA_KEYS[slot],
    mime: asset.mime,
  };
}

export async function getPublicCatalogBrandAsset(
  slug: string,
  slot: CatalogBrandSlot
): Promise<{ organizationId: string; key: string; mime: string } | null> {
  const db = getDb();
  const [org] = await db
    .select({
      id: schema.organization.id,
      metadata: schema.organization.metadata,
    })
    .from(schema.organization)
    .where(
      and(
        eq(schema.organization.slug, slug),
        isNull(schema.organization.suspendedAt)
      )
    )
    .limit(1);

  if (!org) return null;
  const appearance = extractCatalogAppearance(org.metadata);
  if (!appearance.published) return null;
  const asset = appearance[slot];
  if (!asset) return null;

  return {
    organizationId: org.id,
    key: CATALOG_BRAND_MEDIA_KEYS[slot],
    mime: asset.mime,
  };
}

export async function getOrganizationCatalogMeta(organizationId: string): Promise<{
  slug: string;
  publicUrl: string;
  title: string;
  accent: string;
  currency: string;
  intlLocale: string;
  whatsappConnected: boolean;
  published: boolean;
}> {
  const db = getDb();
  const [[org], branding, phone] = await Promise.all([
    db
      .select({
        id: schema.organization.id,
        slug: schema.organization.slug,
        metadata: schema.organization.metadata,
      })
      .from(schema.organization)
      .where(eq(schema.organization.id, organizationId))
      .limit(1),
    getBranding(organizationId),
    getOrganizationWhatsAppDisplayPhone(organizationId),
  ]);

  const slug = org?.slug ?? organizationId;
  const region = getRegionProfile(branding.country, branding.locale);
  const appearance = extractCatalogAppearance(org?.metadata ?? null);
  const resolved = resolveCatalogAppearance(appearance, branding);
  return {
    slug,
    publicUrl: buildCatalogUrl(getEnv().APP_BASE_URL, slug),
    title: resolved.title,
    accent: resolved.accent,
    currency: branding.currency,
    intlLocale: region.intlLocale,
    whatsappConnected: Boolean(phone),
    published: appearance.published,
  };
}

async function resolvePublicOrgBySlug(
  slug: string
): Promise<PublicCatalogOrg | null> {
  const db = getDb();
  const [org] = await db
    .select({
      id: schema.organization.id,
      slug: schema.organization.slug,
      name: schema.organization.name,
      metadata: schema.organization.metadata,
    })
    .from(schema.organization)
    .where(
      and(
        eq(schema.organization.slug, slug),
        isNull(schema.organization.suspendedAt)
      )
    )
    .limit(1);

  if (!org) return null;

  const rawAppearance = extractCatalogAppearance(org.metadata);
  if (!rawAppearance.published) return null;

  const meta = parseMetadata(org.metadata);
  const rawBranding =
    (meta.branding as Partial<Branding> | undefined) ?? undefined;
  const branding = normalizeBranding({
    ...rawBranding,
    name: rawBranding?.name || org.name,
  });
  const appearance = resolveCatalogAppearance(rawAppearance, branding);
  const resolvedSlug = org.slug ?? slug;
  const region = getRegionProfile(branding.country, branding.locale);
  const whatsappPhone = await getOrganizationWhatsAppDisplayPhone(org.id);

  return {
    organizationId: org.id,
    slug: resolvedSlug,
    branding: {
      ...branding,
      name: appearance.title,
      accent: appearance.accent,
    },
    appearance,
    logoUrl: appearance.logo
      ? buildPublicCatalogAppearanceMediaUrl(
          resolvedSlug,
          "logo",
          appearance.logo.version
        )
      : null,
    bannerUrl: appearance.banner
      ? buildPublicCatalogAppearanceMediaUrl(
          resolvedSlug,
          "banner",
          appearance.banner.version
        )
      : null,
    intlLocale: region.intlLocale,
    whatsappPhone,
  };
}

export async function isOrganizationCatalogPublished(
  organizationId: string
): Promise<boolean> {
  const db = getDb();
  const [org] = await db
    .select({ metadata: schema.organization.metadata })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  return extractCatalogAppearance(org?.metadata ?? null).published;
}

export async function listVisibleCategoriesInOrder(
  organizationId: string
): Promise<PublicCatalogCategory[]> {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.catalogCategory.id,
      name: schema.catalogCategory.name,
    })
    .from(schema.catalogCategory)
    .innerJoin(
      schema.catalogItem,
      and(
        eq(schema.catalogItem.categoryId, schema.catalogCategory.id),
        eq(schema.catalogItem.organizationId, organizationId),
        eq(schema.catalogItem.visible, true)
      )
    )
    .where(scoped(schema.catalogCategory.organizationId, organizationId))
    .groupBy(schema.catalogCategory.id)
    .orderBy(
      asc(schema.catalogCategory.position),
      asc(schema.catalogCategory.createdAt)
    );

  return rows;
}

export async function getPublicCatalogBySlug(
  slug: string
): Promise<PublicCatalogPayload | null> {
  const org = await resolvePublicOrgBySlug(slug);
  if (!org) return null;

  const db = getDb();
  const [rows, categories] = await Promise.all([
    db
      .select({
        item: schema.catalogItem,
        categoryName: schema.catalogCategory.name,
      })
      .from(schema.catalogItem)
      .leftJoin(
        schema.catalogCategory,
        and(
          eq(schema.catalogCategory.id, schema.catalogItem.categoryId),
          eq(schema.catalogCategory.organizationId, org.organizationId)
        )
      )
      .where(
        scoped(
          schema.catalogItem.organizationId,
          org.organizationId,
          eq(schema.catalogItem.visible, true)
        )
      )
      .orderBy(
        sql`coalesce(${schema.catalogCategory.position}, 2147483647) asc`,
        asc(schema.catalogItem.position),
        asc(schema.catalogItem.createdAt)
      ),
    listVisibleCategoriesInOrder(org.organizationId),
  ]);

  const imagesByItem = await attachImages(
    org.organizationId,
    rows.map((r) => r.item.id),
    (imgId) => buildPublicCatalogImageUrl(org.slug, imgId)
  );

  let hasUncategorized = false;
  const items: PublicCatalogItem[] = rows.map(({ item, categoryName }) => {
    if (!item.categoryId) hasUncategorized = true;
    const currency = item.currency ?? org.branding.currency;
    return {
      id: item.id,
      kind: item.kind,
      name: item.name,
      description: item.description,
      categoryId: item.categoryId,
      categoryName: categoryName ?? null,
      priceCents: item.priceCents,
      currency,
      priceFormatted: formatMoneyCents(item.priceCents, currency, org.intlLocale),
      images: imagesByItem.get(item.id) ?? [],
    };
  });

  return {
    ...org,
    categories,
    hasUncategorized,
    items,
  };
}

export async function getPublicCatalogItemBySlug(
  slug: string,
  itemId: string
): Promise<(PublicCatalogOrg & { item: PublicCatalogItem }) | null> {
  const org = await resolvePublicOrgBySlug(slug);
  if (!org) return null;

  const db = getDb();
  const [row] = await db
    .select({
      item: schema.catalogItem,
      categoryName: schema.catalogCategory.name,
    })
    .from(schema.catalogItem)
    .leftJoin(
      schema.catalogCategory,
      and(
        eq(schema.catalogCategory.id, schema.catalogItem.categoryId),
        eq(schema.catalogCategory.organizationId, org.organizationId)
      )
    )
    .where(
      scoped(
        schema.catalogItem.organizationId,
        org.organizationId,
        eq(schema.catalogItem.id, itemId),
        eq(schema.catalogItem.visible, true)
      )
    )
    .limit(1);

  if (!row) return null;

  const imagesByItem = await attachImages(
    org.organizationId,
    [row.item.id],
    (imgId) => buildPublicCatalogImageUrl(org.slug, imgId)
  );
  const currency = row.item.currency ?? org.branding.currency;

  return {
    ...org,
    item: {
      id: row.item.id,
      kind: row.item.kind,
      name: row.item.name,
      description: row.item.description,
      categoryId: row.item.categoryId,
      categoryName: row.categoryName ?? null,
      priceCents: row.item.priceCents,
      currency,
      priceFormatted: formatMoneyCents(
        row.item.priceCents,
        currency,
        org.intlLocale
      ),
      images: imagesByItem.get(row.item.id) ?? [],
    },
  };
}

export async function getCatalogSummaryForBrain(
  organizationId: string,
  slug: string,
  channel: Channel = "whatsapp"
): Promise<BrainCatalogSummary | null> {
  if (!(await isOrganizationCatalogPublished(organizationId))) return null;

  const db = getDb();
  const [[counts], categories, branding] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        uncategorized: sql<number>`count(*) filter (where ${schema.catalogItem.categoryId} is null)::int`,
      })
      .from(schema.catalogItem)
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          eq(schema.catalogItem.visible, true)
        )
      ),
    listVisibleCategoriesInOrder(organizationId),
    getBranding(organizationId),
  ]);

  const totalItems = Number(counts?.total ?? 0);
  if (totalItems === 0) return null;

  const caps = capabilitiesFor(channel);
  return {
    publicUrl: buildCatalogUrl(getEnv().APP_BASE_URL, slug),
    totalItems,
    currency: branding.currency,
    supportsImages: caps.outboundImages,
    supportsDocuments: caps.outboundDocuments,
    categories,
    hasUncategorized: Number(counts?.uncategorized ?? 0) > 0,
  };
}

export async function searchCatalogForBrain(
  organizationId: string,
  slug: string,
  filters: {
    q?: string | null;
    categoryId?: string | null;
    categoryIds?: readonly string[] | null;
    category?: string | null;
    kind?: CatalogKind | null;
    maxPriceCents?: number | null;
    limit?: number;
  }
): Promise<{
  publicUrl: string;
  filteredUrl: string;
  total: number;
  categories: PublicCatalogCategory[];
  items: {
    id: string;
    kind: CatalogKind;
    name: string;
    categoryId: string | null;
    categoryName: string | null;
    priceCents: number | null;
    currency: string;
    priceFormatted: string | null;
    summary: string | null;
    url: string;
    hasImage: boolean;
  }[];
}> {
  const baseUrl = getEnv().APP_BASE_URL;
  const publicUrl = buildCatalogUrl(baseUrl, slug);
  if (!(await isOrganizationCatalogPublished(organizationId))) {
    return {
      publicUrl,
      filteredUrl: publicUrl,
      total: 0,
      categories: [],
      items: [],
    };
  }

  const db = getDb();
  const [branding, categories] = await Promise.all([
    getBranding(organizationId),
    listVisibleCategoriesInOrder(organizationId),
  ]);
  const region = getRegionProfile(branding.country, branding.locale);
  const limit = Math.min(Math.max(filters.limit ?? 8, 1), 15);

  const extra = [eq(schema.catalogItem.visible, true)];

  const q = filters.q?.trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    extra.push(
      or(
        ilike(schema.catalogItem.name, pattern),
        ilike(schema.catalogItem.description, pattern),
        ilike(schema.catalogCategory.name, pattern)
      )!
    );
  }

  const multiIds = normalizeCategoryIdList(filters.categoryIds);
  const categoryId = filters.categoryId?.trim();
  const categoryName = filters.category?.trim();
  const effectiveUrlCategoryIds: string[] = [];

  if (multiIds.length > 0) {
    const hasUncat = multiIds.includes(UNCATEGORIZED_FILTER);
    const realIds = multiIds.filter((id) => id !== UNCATEGORIZED_FILTER);
    if (hasUncat && realIds.length > 0) {
      extra.push(
        or(
          isNull(schema.catalogItem.categoryId),
          inArray(schema.catalogItem.categoryId, realIds)
        )!
      );
    } else if (hasUncat) {
      extra.push(isNull(schema.catalogItem.categoryId));
    } else if (realIds.length > 0) {
      extra.push(inArray(schema.catalogItem.categoryId, realIds));
    }
    // Conserva orden configurado para la URL filtrada
    const reqSet = new Set(multiIds);
    for (const cat of categories) {
      if (reqSet.has(cat.id)) effectiveUrlCategoryIds.push(cat.id);
    }
    if (hasUncat) effectiveUrlCategoryIds.push(UNCATEGORIZED_FILTER);
  } else if (categoryId === UNCATEGORIZED_FILTER) {
    extra.push(isNull(schema.catalogItem.categoryId));
    effectiveUrlCategoryIds.push(UNCATEGORIZED_FILTER);
  } else if (categoryId) {
    extra.push(eq(schema.catalogItem.categoryId, categoryId));
    if (categories.some((c) => c.id === categoryId)) {
      effectiveUrlCategoryIds.push(categoryId);
    }
  } else if (categoryName) {
    extra.push(
      sql`lower(${schema.catalogCategory.name}) = lower(${categoryName})`
    );
    const matched = categories.find(
      (c) => c.name.toLowerCase() === categoryName.toLowerCase()
    );
    if (matched) effectiveUrlCategoryIds.push(matched.id);
  }

  if (filters.kind === "product" || filters.kind === "service") {
    extra.push(eq(schema.catalogItem.kind, filters.kind));
  }

  if (
    typeof filters.maxPriceCents === "number" &&
    Number.isFinite(filters.maxPriceCents) &&
    filters.maxPriceCents >= 0
  ) {
    // Postgres `integer` (int4) admite hasta 2_147_483_647 centavos; evita 22003 en presupuestos COP altos.
    const clampedCents = Math.min(Math.trunc(filters.maxPriceCents), 2_147_483_647);
    extra.push(lte(schema.catalogItem.priceCents, clampedCents));
  }

  const rows = await db
    .select({
      item: schema.catalogItem,
      categoryName: schema.catalogCategory.name,
    })
    .from(schema.catalogItem)
    .leftJoin(
      schema.catalogCategory,
      and(
        eq(schema.catalogCategory.id, schema.catalogItem.categoryId),
        eq(schema.catalogCategory.organizationId, organizationId)
      )
    )
    .where(scoped(schema.catalogItem.organizationId, organizationId, ...extra))
    .orderBy(
      sql`coalesce(${schema.catalogCategory.position}, 2147483647) asc`,
      asc(schema.catalogItem.position),
      asc(schema.catalogItem.createdAt)
    )
    .limit(limit);

  const returnedIds = rows.map((r) => r.item.id);
  const itemsWithImage = new Set<string>();
  if (returnedIds.length > 0) {
    const imgRows = await db
      .select({ itemId: schema.catalogItemImage.itemId })
      .from(schema.catalogItemImage)
      .where(
        scoped(
          schema.catalogItemImage.organizationId,
          organizationId,
          inArray(schema.catalogItemImage.itemId, returnedIds)
        )
      )
      .groupBy(schema.catalogItemImage.itemId);
    for (const r of imgRows) itemsWithImage.add(r.itemId);
  }

  const filteredUrl =
    effectiveUrlCategoryIds.length > 0
      ? buildCatalogShareUrl(baseUrl, slug, {
          categoryIds: effectiveUrlCategoryIds,
        })
      : publicUrl;

  return {
    publicUrl,
    filteredUrl,
    total: rows.length,
    categories,
    items: rows.map(({ item, categoryName: resolvedCategory }) => {
      const currency = item.currency ?? branding.currency;
      const summary = item.description
        ? item.description.slice(0, 220)
        : null;
      return {
        id: item.id,
        kind: item.kind,
        name: item.name,
        categoryId: item.categoryId,
        categoryName: resolvedCategory ?? null,
        priceCents: item.priceCents,
        currency,
        priceFormatted: formatMoneyCents(
          item.priceCents,
          currency,
          region.intlLocale
        ),
        summary,
        url: buildCatalogUrl(baseUrl, slug, item.id),
        hasImage: itemsWithImage.has(item.id),
      };
    }),
  };
}

export async function getCatalogItemForBrain(
  organizationId: string,
  slug: string,
  itemId: string
): Promise<{
  id: string;
  kind: CatalogKind;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  description: string | null;
  priceCents: number | null;
  currency: string;
  priceFormatted: string | null;
  url: string;
  imageCount: number;
} | null> {
  if (!(await isOrganizationCatalogPublished(organizationId))) return null;

  const db = getDb();
  const [branding, rows] = await Promise.all([
    getBranding(organizationId),
    db
      .select({
        item: schema.catalogItem,
        categoryName: schema.catalogCategory.name,
      })
      .from(schema.catalogItem)
      .leftJoin(
        schema.catalogCategory,
        and(
          eq(schema.catalogCategory.id, schema.catalogItem.categoryId),
          eq(schema.catalogCategory.organizationId, organizationId)
        )
      )
      .where(
        scoped(
          schema.catalogItem.organizationId,
          organizationId,
          eq(schema.catalogItem.id, itemId),
          eq(schema.catalogItem.visible, true)
        )
      )
      .limit(1),
  ]);

  const row = rows[0];
  if (!row) return null;

  const [imgCountRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.catalogItemImage)
    .where(
      scoped(
        schema.catalogItemImage.organizationId,
        organizationId,
        eq(schema.catalogItemImage.itemId, row.item.id)
      )
    );

  const region = getRegionProfile(branding.country, branding.locale);
  const currency = row.item.currency ?? branding.currency;

  return {
    id: row.item.id,
    kind: row.item.kind,
    name: row.item.name,
    categoryId: row.item.categoryId,
    categoryName: row.categoryName ?? null,
    description: row.item.description,
    priceCents: row.item.priceCents,
    currency,
    priceFormatted: formatMoneyCents(
      row.item.priceCents,
      currency,
      region.intlLocale
    ),
    url: buildCatalogUrl(getEnv().APP_BASE_URL, slug, row.item.id),
    imageCount: Number(imgCountRow?.count ?? 0),
  };
}
