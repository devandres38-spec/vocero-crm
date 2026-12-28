import { apiError } from "@/lib/api";
import {
  catalogImageResponseHeaders,
  isCatalogBrandSlot,
} from "@/lib/catalog";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { leerMedia } from "@/lib/storage/medios";
import { getPublicCatalogBrandAsset } from "@/server/catalog/store";

export const dynamic = "force-dynamic";

const PUBLIC_APPEARANCE_RATE_LIMIT = { windowMs: 60 * 1000, max: 180 };

type Ctx = { params: Promise<{ slug: string; slot: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const ip = clientIp(req.headers);
  const rl = checkRateLimit(`pub-cat-app:${ip}`, PUBLIC_APPEARANCE_RATE_LIMIT);
  if (!rl.allowed) {
    return apiError(429, "rate_limited", "Demasiadas solicitudes");
  }

  const { slug, slot } = await ctx.params;
  if (!isCatalogBrandSlot(slot)) {
    return apiError(404, "not_found", "Recurso no encontrado");
  }

  const asset = await getPublicCatalogBrandAsset(slug, slot);
  if (!asset) {
    return apiError(404, "not_found", "Imagen no encontrada");
  }

  let data: Buffer;
  try {
    data = await leerMedia(asset.organizationId, asset.key);
  } catch {
    return apiError(404, "not_found", "Imagen no disponible");
  }

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: catalogImageResponseHeaders(asset.mime, data.byteLength, "public"),
  });
}
