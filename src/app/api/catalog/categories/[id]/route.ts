import { apiError, parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { updateCategoryBodySchema } from "@/lib/catalog";
import {
  CatalogDomainError,
  deleteCatalogCategory,
  updateCatalogCategory,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withConfigAuth(async (session, req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const parsed = await parseBody(req, updateCategoryBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const category = await updateCatalogCategory(
      session.organizationId,
      id,
      parsed.data.name
    );
    return Response.json({ category });
  } catch (err) {
    if (err instanceof CatalogDomainError) {
      return apiError(err.status, err.code, err.message);
    }
    throw err;
  }
});

export const DELETE = withConfigAuth(
  async (session, _req: Request, ctx: Ctx) => {
    const { id } = await ctx.params;
    try {
      const result = await deleteCatalogCategory(session.organizationId, id);
      return Response.json(result);
    } catch (err) {
      if (err instanceof CatalogDomainError) {
        return apiError(err.status, err.code, err.message);
      }
      throw err;
    }
  }
);
