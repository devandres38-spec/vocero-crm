import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import {
  CatalogDomainError,
  addCatalogImage,
  createCatalogCategory,
  createCatalogItem,
  deleteCatalogBrandAsset,
  deleteCatalogCategory,
  deleteCatalogItem,
  getCatalogAppearance,
  getCatalogItem,
  getCatalogSummaryForBrain,
  getPublicCatalogBrandAsset,
  getPublicCatalogBySlug,
  getPublicCatalogImage,
  getPublicCatalogItemBySlug,
  listCatalogCategories,
  listCatalogItems,
  reorderCatalogCategories,
  reorderCatalogItemsInCategory,
  saveCatalogBrandAsset,
  searchCatalogForBrain,
  updateCatalogAppearance,
  updateCatalogCategory,
  updateCatalogItem,
} from "@/server/catalog/store";
import { GET as publicImageGet } from "@/app/api/public/catalog/[slug]/images/[imageId]/route";

function loadLocalEnvIfPresent(): void {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed
      .slice(eqIdx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

loadLocalEnvIfPresent();

const HAS_DB = Boolean(process.env.DATABASE_URL);
const MINIMAL_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02,
  0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
]);

describe("public catalog image route guardrails", () => {
  it("rechaza con 404 cualquier ID que no tenga prefijo cimg_ (ej. adjunto ma_ de WhatsApp)", async () => {
    const res = await publicImageGet(
      new Request("http://localhost/api/public/catalog/demo/images/ma_privado"),
      { params: Promise.resolve({ slug: "demo", imageId: "ma_privado" }) }
    );
    expect(res.status).toBe(404);
  });
});

describe.skipIf(!HAS_DB)("catalog store + PostgreSQL multi-tenant invariants", () => {
  const orgAId = newId("organization");
  const orgBId = newId("organization");
  const slugA = `cat-test-a-${Date.now()}`;
  const slugB = `cat-test-b-${Date.now()}`;
  const createdItemIds: { orgId: string; id: string }[] = [];

  beforeAll(async () => {
    const db = getDb();
    const now = new Date();
    await db.insert(schema.organization).values([
      {
        id: orgAId,
        name: "Clínica Bogotá",
        slug: slugA,
        metadata: JSON.stringify({
          branding: { name: "Clínica Bogotá", country: "CO", currency: "COP" },
        }),
        createdAt: now,
      },
      {
        id: orgBId,
        name: "Estudio Medellín",
        slug: slugB,
        metadata: JSON.stringify({
          branding: { name: "Estudio Medellín", country: "CO", currency: "COP" },
        }),
        createdAt: now,
      },
    ]);
  });

  afterAll(async () => {
    for (const ref of createdItemIds) {
      await deleteCatalogItem(ref.orgId, ref.id).catch(() => {});
    }
    const db = getDb();
    await db.delete(schema.organization).where(eq(schema.organization.id, orgAId));
    await db.delete(schema.organization).where(eq(schema.organization.id, orgBId));
  });

  it("gestiona categorías explícitas, unicidad por org, orden atómico y ON DELETE SET NULL sin borrar ítems", async () => {
    const cat1 = await createCatalogCategory(orgAId, "Tratamientos");
    const cat2 = await createCatalogCategory(orgAId, "Productos");
    const catEmpty = await createCatalogCategory(orgAId, "Próximamente");

    // Duplicado case-insensitive dentro de la misma org → 409
    await expect(
      createCatalogCategory(orgAId, "tratamientos")
    ).rejects.toMatchObject({
      code: "category_already_exists",
      status: 409,
    });

    // Otra organización SÍ puede usar el mismo nombre
    const catOrgB = await createCatalogCategory(orgBId, "Tratamientos");
    expect(catOrgB.id).not.toBe(cat1.id);

    // Org A NO puede asignar una categoría de Org B
    await expect(
      createCatalogItem(orgAId, {
        kind: "service",
        name: "Consulta cruzada",
        categoryId: catOrgB.id,
      })
    ).rejects.toMatchObject({
      code: "category_not_found",
      status: 422,
    });

    // Crear ítems: uno en cat1, uno en cat2, uno sin categoría, uno oculto en catEmpty
    const itemSvc = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Valoración dermatológica",
      description: "Evaluación personalizada",
      categoryId: cat1.id,
      priceCents: 150_000_00,
      visible: true,
    });
    createdItemIds.push({ orgId: orgAId, id: itemSvc.id });

    const itemProd = await createCatalogItem(orgAId, {
      kind: "product",
      name: "Protector solar FPS 50",
      description: "Toque seco",
      categoryId: cat2.id,
      priceCents: 85_000_00,
      visible: true,
    });
    createdItemIds.push({ orgId: orgAId, id: itemProd.id });

    const itemUncat = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Bono regalo",
      categoryId: null,
      priceCents: null,
      visible: true,
    });
    createdItemIds.push({ orgId: orgAId, id: itemUncat.id });

    const itemHidden = await createCatalogItem(orgAId, {
      kind: "product",
      name: "Kit interno",
      categoryId: catEmpty.id,
      priceCents: 50_000_00,
      visible: false,
    });
    createdItemIds.push({ orgId: orgAId, id: itemHidden.id });

    // Reordenar categorías: Productos primero, luego Tratamientos, luego Próximamente
    const reordered = await reorderCatalogCategories(orgAId, [
      cat2.id,
      cat1.id,
      catEmpty.id,
    ]);
    expect(reordered.map((c) => c.id)).toEqual([cat2.id, cat1.id, catEmpty.id]);

    // Catálogo público refleja el nuevo orden y omite categoría sin ítems visibles (catEmpty)
    const pub = await getPublicCatalogBySlug(slugA);
    expect(pub).not.toBeNull();
    expect(pub!.categories.map((c) => c.id)).toEqual([cat2.id, cat1.id]);
    expect(pub!.hasUncategorized).toBe(true);
    expect(pub!.items.map((i) => i.id)).toEqual([
      itemProd.id,
      itemSvc.id,
      itemUncat.id,
    ]);

    // Resumen y búsqueda para Nea reflejan orden de categorías y omiten ítems ocultos
    const summary = await getCatalogSummaryForBrain(orgAId, slugA);
    expect(summary?.totalItems).toBe(3);
    expect(summary?.categories).toEqual([
      { id: cat2.id, name: "Productos" },
      { id: cat1.id, name: "Tratamientos" },
    ]);
    expect(summary?.hasUncategorized).toBe(true);

    const byCatId = await searchCatalogForBrain(orgAId, slugA, {
      categoryId: cat1.id,
    });
    expect(byCatId.items.map((i) => i.id)).toEqual([itemSvc.id]);
    expect(byCatId.items[0]?.categoryName).toBe("Tratamientos");
    expect(byCatId.items[0]?.priceFormatted).toContain("150.000");

    const byUncat = await searchCatalogForBrain(orgAId, slugA, {
      categoryId: "uncategorized",
    });
    expect(byUncat.items.map((i) => i.id)).toEqual([itemUncat.id]);

    // Imágenes: visible accesible públicamente, oculta NO
    const imgVisible = await addCatalogImage(orgAId, itemProd.id, {
      bytes: MINIMAL_PNG,
      mimeType: "image/png",
      alt: "Portada",
    });
    const imgHidden = await addCatalogImage(orgAId, itemHidden.id, {
      bytes: MINIMAL_PNG,
      mimeType: "image/png",
      alt: "Oculta",
    });

    expect(await getPublicCatalogImage(slugA, imgVisible.id)).not.toBeNull();
    expect(await getPublicCatalogImage(slugA, imgHidden.id)).toBeNull();
    expect(await getPublicCatalogImage(slugB, imgVisible.id)).toBeNull();
    expect(await getPublicCatalogItemBySlug(slugA, itemHidden.id)).toBeNull();

    // Renombrar categoría actualiza el nombre resuelto en ítems
    await updateCatalogCategory(orgAId, cat1.id, "Consultas médicas");
    const updatedSvc = await getCatalogItem(orgAId, itemSvc.id);
    expect(updatedSvc?.categoryName).toBe("Consultas médicas");

    // Eliminar categoría deja sus ítems intactos con categoryId = null (ON DELETE SET NULL)
    const delRes = await deleteCatalogCategory(orgAId, cat1.id);
    expect(delRes).toEqual({ deleted: true, uncategorizedCount: 1 });

    const stillExists = await getCatalogItem(orgAId, itemSvc.id);
    expect(stillExists).not.toBeNull();
    expect(stillExists?.name).toBe("Valoración dermatológica");
    expect(stillExists?.categoryId).toBeNull();
    expect(stillExists?.categoryName).toBeNull();
    expect(stillExists?.visible).toBe(true);

    // Org B no ve nada de Org A
    expect(await listCatalogCategories(orgBId)).toHaveLength(1);
    expect(await listCatalogItems(orgBId)).toHaveLength(0);
    expect(await getCatalogItem(orgBId, itemProd.id)).toBeNull();
    expect(await updateCatalogItem(orgBId, itemProd.id, { name: "Hack" })).toBeNull();
    await expect(
      reorderCatalogCategories(orgBId, [catOrgB.id, cat2.id])
    ).rejects.toBeInstanceOf(CatalogDomainError);

    // Suspender Org A bloquea catálogo público e imágenes públicas
    const db = getDb();
    await db
      .update(schema.organization)
      .set({ suspendedAt: new Date() })
      .where(eq(schema.organization.id, orgAId));

    expect(await getPublicCatalogBySlug(slugA)).toBeNull();
    expect(await getPublicCatalogImage(slugA, imgVisible.id)).toBeNull();
  });

  it("reordena ítems dentro de una categoría y respeta apariencia + estado de publicación", async () => {
    // Reactivar Org A para este test
    const db = getDb();
    await db
      .update(schema.organization)
      .set({ suspendedAt: null })
      .where(eq(schema.organization.id, orgAId));

    const catOrd = await createCatalogCategory(orgAId, "Paquetes");
    const i1 = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Paquete Básico",
      categoryId: catOrd.id,
      priceCents: 100_000_00,
      visible: true,
    });
    const i2 = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Paquete Completo",
      categoryId: catOrd.id,
      priceCents: 200_000_00,
      visible: true,
    });
    createdItemIds.push({ orgId: orgAId, id: i1.id }, { orgId: orgAId, id: i2.id });

    // Reordenar dentro de catOrd: i2 primero, i1 segundo
    await reorderCatalogItemsInCategory(orgAId, catOrd.id, [i2.id, i1.id]);

    const pub = await getPublicCatalogBySlug(slugA);
    const inCatOrd = pub!.items.filter((i) => i.categoryId === catOrd.id);
    expect(inCatOrd.map((i) => i.id)).toEqual([i2.id, i1.id]);

    // Apariencia: título, descripción, acento, logo y despublicar
    await updateCatalogAppearance(orgAId, {
      title: "Boutique Bogotá",
      description: "Cuidado dermatológico personalizado",
      accent: "#3f6b66",
    });
    await saveCatalogBrandAsset(orgAId, "logo", MINIMAL_PNG, "image/png");

    const app = await getCatalogAppearance(orgAId);
    expect(app.resolved.title).toBe("Boutique Bogotá");
    expect(app.resolved.accent).toBe("#3f6b66");
    expect(app.logoUrl).toContain("/api/catalog/appearance/media/logo?v=");

    expect(await getPublicCatalogBrandAsset(slugA, "logo")).not.toBeNull();
    expect(await getPublicCatalogBrandAsset(slugB, "logo")).toBeNull();

    // Despublicar → catálogo público, logo público y resumen de Nea quedan bloqueados
    await updateCatalogAppearance(orgAId, { published: false });
    expect(await getPublicCatalogBySlug(slugA)).toBeNull();
    expect(await getPublicCatalogBrandAsset(slugA, "logo")).toBeNull();
    expect(await getCatalogSummaryForBrain(orgAId, slugA)).toBeNull();
    const brainUnpub = await searchCatalogForBrain(orgAId, slugA, {});
    expect(brainUnpub.items).toHaveLength(0);

    // Volver a publicar y quitar logo
    await updateCatalogAppearance(orgAId, { published: true });
    await deleteCatalogBrandAsset(orgAId, "logo");
    expect(await getPublicCatalogBrandAsset(slugA, "logo")).toBeNull();
  });
});
