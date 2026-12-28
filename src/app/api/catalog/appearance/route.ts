import { parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { updateCatalogAppearanceBodySchema } from "@/lib/catalog";
import {
  getCatalogAppearance,
  updateCatalogAppearance,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  const data = await getCatalogAppearance(session.organizationId);
  return Response.json(data);
});

export const PATCH = withConfigAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, updateCatalogAppearanceBodySchema);
  if (!parsed.ok) return parsed.response;

  const data = await updateCatalogAppearance(
    session.organizationId,
    parsed.data
  );
  return Response.json(data);
});
