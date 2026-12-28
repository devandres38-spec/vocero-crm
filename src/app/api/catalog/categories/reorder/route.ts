import { apiError, parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { reorderCategoriesBodySchema } from "@/lib/catalog";
import {
  CatalogDomainError,
  reorderCatalogCategories,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

export const PATCH = withConfigAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, reorderCategoriesBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const categories = await reorderCatalogCategories(
      session.organizationId,
      parsed.data.orderedIds
    );
    return Response.json({ categories });
  } catch (err) {
    if (err instanceof CatalogDomainError) {
      return apiError(err.status, err.code, err.message);
    }
    throw err;
  }
});
