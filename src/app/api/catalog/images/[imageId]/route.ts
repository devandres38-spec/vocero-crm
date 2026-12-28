import { apiError, withAuth } from "@/lib/api";
import { catalogImageResponseHeaders } from "@/lib/catalog";
import { leerMedia } from "@/lib/storage/medios";
import { getCatalogImageForOrg } from "@/server/catalog/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ imageId: string }> };

export const GET = withAuth(async (session, _req: Request, ctx: Ctx) => {
  const { imageId } = await ctx.params;
  if (!imageId.startsWith("cimg_")) {
    return apiError(404, "not_found", "Imagen no encontrada");
  }

  const image = await getCatalogImageForOrg(session.organizationId, imageId);
  if (!image) {
    return apiError(404, "not_found", "Imagen no encontrada");
  }

  let data: Buffer;
  try {
    data = await leerMedia(image.organizationId, image.id);
  } catch {
    return apiError(404, "not_found", "Archivo de imagen no disponible");
  }

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: catalogImageResponseHeaders(
      image.mimeType,
      data.byteLength,
      "private"
    ),
  });
});
