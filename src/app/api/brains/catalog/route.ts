import { type CatalogKind } from "@/lib/catalog";
import { parseCatalogCategoryParams } from "@/lib/catalog-share";
import { requireBrainAuth } from "@/server/brains/auth";
import { searchCatalogForBrain } from "@/server/catalog/store";

export const dynamic = "force-dynamic";

function parseKind(raw: string | null): CatalogKind | null {
  if (raw === "product" || raw === "service") return raw;
  return null;
}

function parseNonNegativeInt(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.trunc(n);
}

/**
 * Consulta autenticada del catálogo visible de una organización para Nea Agent.
 * Respeta el orden explícito de categorías (`catalog_category.position`) y
 * nunca expone elementos ocultos ni de otros tenants.
 */
export async function GET(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const url = new URL(req.url);
  const q = url.searchParams.get("q");
  const rawCategoryIds = url.searchParams.get("categoryIds");
  const categoryIds = parseCatalogCategoryParams({
    categorias: rawCategoryIds,
  });
  const categoryId = url.searchParams.get("categoryId");
  const category = url.searchParams.get("category");
  const kind = parseKind(url.searchParams.get("kind"));
  const maxPriceCents = parseNonNegativeInt(
    url.searchParams.get("maxPriceCents")
  );
  const limit = parseNonNegativeInt(url.searchParams.get("limit")) ?? 8;

  const result = await searchCatalogForBrain(auth.organizationId, auth.slug, {
    q,
    categoryIds: categoryIds.length > 0 ? categoryIds : undefined,
    categoryId,
    category,
    kind,
    maxPriceCents,
    limit,
  });

  return Response.json(result);
}
