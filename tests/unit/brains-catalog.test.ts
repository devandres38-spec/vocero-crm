import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { resetRateLimit } from "@/lib/rate-limit";
import { credencialDerivada } from "@/server/brains/auth";
import {
  createCatalogCategory,
  createCatalogItem,
  getCatalogSummaryForBrain,
  reorderCatalogCategories,
} from "@/server/catalog/store";
import { GET as brainsCatalogGet } from "@/app/api/brains/catalog/route";
import { GET as brainsCatalogItemGet } from "@/app/api/brains/catalog/[id]/route";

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
const TEST_BOT_SECRET =
  process.env.BOT_API_KEY && process.env.BOT_API_KEY.length >= 16
    ? process.env.BOT_API_KEY
    : "test-brain-secret-for-catalog-tests-123456";

describe.skipIf(!HAS_DB)("GET /api/brains/catalog y /api/brains/catalog/[id]", () => {
  const orgAId = newId("organization");
  const orgBId = newId("organization");
  const slugA = `brains-cat-a-${Date.now()}`;
  const slugB = `brains-cat-b-${Date.now()}`;
  let originalBotKey: string | undefined;
  let catFirstId = "";
  let catSecondId = "";
  let visibleItemId = "";
  let hiddenItemId = "";
  let orgBItemId = "";

  beforeAll(async () => {
    originalBotKey = process.env.BOT_API_KEY;
    process.env.BOT_API_KEY = TEST_BOT_SECRET;
    resetRateLimit();

    const db = getDb();
    const now = new Date();
    await db.insert(schema.organization).values([
      {
        id: orgAId,
        name: "Spa Cali",
        slug: slugA,
        metadata: JSON.stringify({
          branding: { name: "Spa Cali", country: "CO", currency: "COP" },
        }),
        createdAt: now,
      },
      {
        id: orgBId,
        name: "Taller Barranquilla",
        slug: slugB,
        metadata: JSON.stringify({
          branding: {
            name: "Taller Barranquilla",
            country: "CO",
            currency: "COP",
          },
        }),
        createdAt: now,
      },
    ]);

    const c1 = await createCatalogCategory(orgAId, "Masajes");
    const c2 = await createCatalogCategory(orgAId, "Aceites");
    await reorderCatalogCategories(orgAId, [c2.id, c1.id]);
    catFirstId = c2.id;
    catSecondId = c1.id;

    const item1 = await createCatalogItem(orgAId, {
      kind: "product",
      name: "Aceite esencial lavanda",
      description: "Botella 30 ml",
      categoryId: c2.id,
      priceCents: 65_000_00,
      visible: true,
    });
    const item2 = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Masaje relajante 60 min",
      description: "Sesión individual",
      categoryId: c1.id,
      priceCents: 180_000_00,
      visible: true,
    });
    const itemHidden = await createCatalogItem(orgAId, {
      kind: "service",
      name: "Tarifa interna empleados",
      categoryId: c1.id,
      priceCents: 10_000_00,
      visible: false,
    });
    const itemB = await createCatalogItem(orgBId, {
      kind: "product",
      name: "Llanta rin 16",
      priceCents: 350_000_00,
      visible: true,
    });

    visibleItemId = item1.id;
    hiddenItemId = itemHidden.id;
    orgBItemId = itemB.id;
    expect(item2.id).toBeTruthy();
  });

  afterAll(async () => {
    if (originalBotKey === undefined) delete process.env.BOT_API_KEY;
    else process.env.BOT_API_KEY = originalBotKey;

    const db = getDb();
    await db.delete(schema.organization).where(eq(schema.organization.id, orgAId));
    await db.delete(schema.organization).where(eq(schema.organization.id, orgBId));
  });

  function headersFor(orgId: string, orgHeader: string) {
    return {
      authorization: `Bearer ${credencialDerivada(TEST_BOT_SECRET, orgId)}`,
      "x-vocero-organization": orgHeader,
    };
  }

  it("retorna ítems visibles en orden de categorías y filtra por categoryId, category y maxPriceCents", async () => {
    const res = await brainsCatalogGet(
      new Request("http://localhost/api/brains/catalog", {
        headers: headersFor(orgAId, slugA),
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.categories).toEqual([
      { id: catFirstId, name: "Aceites" },
      { id: catSecondId, name: "Masajes" },
    ]);
    expect(body.items.map((i: { name: string }) => i.name)).toEqual([
      "Aceite esencial lavanda",
      "Masaje relajante 60 min",
    ]);
    expect(body.items[0].url).toContain(`/catalogo/${slugA}/${visibleItemId}`);
    expect(body.items[0].priceFormatted).toContain("65.000");

    // Filtrado por nombre de categoría y precio máximo
    const resMax = await brainsCatalogGet(
      new Request(
        `http://localhost/api/brains/catalog?category=aceites&maxPriceCents=7000000`,
        { headers: headersFor(orgAId, slugA) }
      )
    );
    const bodyMax = await resMax.json();
    expect(bodyMax.items).toHaveLength(1);
    expect(bodyMax.items[0].id).toBe(visibleItemId);
  });

  it("bloquea acceso a ítems ocultos, ítems de otro tenant, credenciales cruzadas y tenants suspendidos", async () => {
    // Oculto → 404
    const resHidden = await brainsCatalogItemGet(
      new Request(`http://localhost/api/brains/catalog/${hiddenItemId}`, {
        headers: headersFor(orgAId, slugA),
      }),
      { params: Promise.resolve({ id: hiddenItemId }) }
    );
    expect(resHidden.status).toBe(404);

    // Ítem de Org B con credenciales de Org A → 404
    const resCrossItem = await brainsCatalogItemGet(
      new Request(`http://localhost/api/brains/catalog/${orgBItemId}`, {
        headers: headersFor(orgAId, slugA),
      }),
      { params: Promise.resolve({ id: orgBItemId }) }
    );
    expect(resCrossItem.status).toBe(404);

    // Token de Org A con header de Org B → 401
    const resCrossAuth = await brainsCatalogGet(
      new Request("http://localhost/api/brains/catalog", {
        headers: headersFor(orgAId, slugB),
      })
    );
    expect(resCrossAuth.status).toBe(401);

    // Org sin ítems visibles → summary null (se omite de /api/brains/context)
    const emptyOrgId = newId("organization");
    const db = getDb();
    await db.insert(schema.organization).values({
      id: emptyOrgId,
      name: "Vacía",
      slug: `empty-${Date.now()}`,
      createdAt: new Date(),
    });
    expect(await getCatalogSummaryForBrain(emptyOrgId, "empty")).toBeNull();
    await db
      .delete(schema.organization)
      .where(eq(schema.organization.id, emptyOrgId));

    // Org A suspendida → 403 organization_suspended
    await db
      .update(schema.organization)
      .set({ suspendedAt: new Date() })
      .where(eq(schema.organization.id, orgAId));

    const resSuspended = await brainsCatalogGet(
      new Request("http://localhost/api/brains/catalog", {
        headers: headersFor(orgAId, slugA),
      })
    );
    expect(resSuspended.status).toBe(403);
    expect((await resSuspended.json()).error.code).toBe(
      "organization_suspended"
    );
  });
});
