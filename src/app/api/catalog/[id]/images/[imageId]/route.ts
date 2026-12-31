import { apiError } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { deleteCatalogImage } from "@/server/catalog/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; imageId: string }> };

export const DELETE = withConfigAuth(
  async (session, _req: Request, ctx: Ctx) => {
    const { id, imageId } = await ctx.params;
    const deleted = await deleteCatalogImage(
      session.organizationId,
      id,
      imageId
    );
    if (!deleted) return apiError(404, "not_found", "Imagen no encontrada");
    return Response.json({ deleted: true });
  }
);
