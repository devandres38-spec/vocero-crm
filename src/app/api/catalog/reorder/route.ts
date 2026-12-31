import { apiError, parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { reorderCatalogItemsBodySchema } from "@/lib/catalog";
import {
  CatalogDomainError,
  reorderCatalogItemsInCategory,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

export const PATCH = withConfigAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, reorderCatalogItemsBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const items = await reorderCatalogItemsInCategory(
      session.organizationId,
      parsed.data.categoryId,
      parsed.data.orderedIds
    );
    return Response.json({ items });
  } catch (err) {
    if (err instanceof CatalogDomainError) {
      return apiError(err.status, err.code, err.message);
    }
    throw err;
  }
});
