import { apiError, parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { createCategoryBodySchema } from "@/lib/catalog";
import {
  CatalogDomainError,
  createCatalogCategory,
  listCatalogCategories,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const categories = await listCatalogCategories(session.organizationId);
  return Response.json({ categories });
});

export const POST = withConfigAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, createCategoryBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const category = await createCatalogCategory(
      session.organizationId,
      parsed.data.name
    );
    return Response.json({ category }, { status: 201 });
  } catch (err) {
    if (err instanceof CatalogDomainError) {
      return apiError(err.status, err.code, err.message);
    }
    throw err;
  }
});
