import { apiError } from "@/lib/api";
import { catalogImageResponseHeaders } from "@/lib/catalog";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { leerMedia } from "@/lib/storage/medios";
import { getPublicCatalogImage } from "@/server/catalog/store";

export const dynamic = "force-dynamic";

const PUBLIC_IMAGE_RATE_LIMIT = { windowMs: 60 * 1000, max: 180 };

type Ctx = { params: Promise<{ slug: string; imageId: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const ip = clientIp(req.headers);
  const rl = checkRateLimit(`pub-cat-img:${ip}`, PUBLIC_IMAGE_RATE_LIMIT);
  if (!rl.allowed) {
    return apiError(429, "rate_limited", "Demasiadas solicitudes");
  }

  const { slug, imageId } = await ctx.params;
  if (!imageId.startsWith("cimg_")) {
    return apiError(404, "not_found", "Imagen no encontrada");
  }

  const image = await getPublicCatalogImage(slug, imageId);
  if (!image) {
    return apiError(404, "not_found", "Imagen no encontrada");
  }

  let data: Buffer;
  try {
    data = await leerMedia(image.organizationId, image.id);
  } catch {
    return apiError(404, "not_found", "Imagen no disponible");
  }

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: catalogImageResponseHeaders(
      image.mimeType,
      data.byteLength,
      "public"
    ),
  });
}
