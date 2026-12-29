import { z } from "zod";
import { parseBody } from "@/lib/api";
import { requireBrainAuth } from "@/server/brains/auth";
import { executeBrainCatalogShare } from "@/server/catalog/brain-share";

export const dynamic = "force-dynamic";

const commonFields = {
  dispatchId: z.string().trim().min(1).max(128),
  conversationId: z.string().trim().min(1).max(128),
  reenviar: z.boolean().optional(),
  dropIfSuperseded: z.boolean().optional(),
};

const bodySchema = z.discriminatedUnion("kind", [
  z.object({
    ...commonFields,
    kind: z.literal("item"),
    itemId: z.string().trim().min(1).max(128),
  }),
  z.object({
    ...commonFields,
    kind: z.literal("pdf"),
    categoryIds: z.array(z.string().trim().min(1).max(128)).max(30).optional(),
  }),
]);

/**
 * Envío atómico de recursos del catálogo desde Nea Agent:
 * - `kind: "item"` envía la portada + pie oficial de un elemento visible.
 * - `kind: "pdf"` genera bajo demanda el catálogo PDF editorial (completo o por
 *   categorías) y lo envía por el canal si admite documentos.
 */
export async function POST(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const parsed = await parseBody(req, bodySchema);
  if (!parsed.ok) return parsed.response;

  const result = await executeBrainCatalogShare({
    ...parsed.data,
    organizationId: auth.organizationId,
    slug: auth.slug,
  });

  return Response.json(result.body, { status: result.status });
}
