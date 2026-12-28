import { apiError, parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import {
  createCatalogItemBodySchema,
  type CatalogKind,
} from "@/lib/catalog";
import {
  CatalogDomainError,
  createCatalogItem,
  getOrganizationCatalogMeta,
  listCatalogCategories,
  listCatalogItems,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

function parseKindParam(raw: string | null): CatalogKind | null {
  if (raw === "product" || raw === "service") return raw;
  return null;
}

function parseVisibleParam(
  raw: string | null
): "all" | "visible" | "hidden" {
  if (raw === "visible" || raw === "hidden") return raw;
  return "all";
}

export const GET = withAuth(async (session, req: Request) => {
  const url = new URL(req.url);
  const q = url.searchParams.get("q");
  const categoryId = url.searchParams.get("categoryId");
  const kind = parseKindParam(url.searchParams.get("kind"));
  const visible = parseVisibleParam(url.searchParams.get("visible"));

  const [items, categories, meta] = await Promise.all([
    listCatalogItems(session.organizationId, { q, categoryId, kind, visible }),
    listCatalogCategories(session.organizationId),
    getOrganizationCatalogMeta(session.organizationId),
  ]);

  return Response.json({ items, categories, meta });
});

export const POST = withConfigAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, createCatalogItemBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const item = await createCatalogItem(session.organizationId, parsed.data);
    return Response.json({ item }, { status: 201 });
  } catch (err) {
    if (err instanceof CatalogDomainError) {
      return apiError(err.status, err.code, err.message);
    }
    throw err;
  }
});
