import { apiError, parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { updateCatalogItemBodySchema } from "@/lib/catalog";
import {
  CatalogDomainError,
  deleteCatalogItem,
  getCatalogItem,
  updateCatalogItem,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withAuth(async (session, _req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const item = await getCatalogItem(session.organizationId, id);
  if (!item) return apiError(404, "not_found", "Elemento no encontrado");
  return Response.json({ item });
});

export const PATCH = withConfigAuth(async (session, req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const parsed = await parseBody(req, updateCatalogItemBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const item = await updateCatalogItem(
      session.organizationId,
      id,
      parsed.data
    );
    if (!item) return apiError(404, "not_found", "Elemento no encontrado");
    return Response.json({ item });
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
    const deleted = await deleteCatalogItem(session.organizationId, id);
    if (!deleted) return apiError(404, "not_found", "Elemento no encontrado");
    return Response.json({ deleted: true });
  }
);
