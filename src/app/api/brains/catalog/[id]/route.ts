import { apiError } from "@/lib/api";
import { requireBrainAuth } from "@/server/brains/auth";
import { getCatalogItemForBrain } from "@/server/catalog/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const { id } = await ctx.params;
  const item = await getCatalogItemForBrain(auth.organizationId, auth.slug, id);
  if (!item) {
    return apiError(404, "not_found", "Elemento no encontrado");
  }

  return Response.json({ item });
}
