import { apiError, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import {
  MAX_CATALOG_BANNER_BYTES,
  MAX_CATALOG_LOGO_BYTES,
  catalogImageResponseHeaders,
  isCatalogBrandSlot,
  sniffCatalogImageMime,
} from "@/lib/catalog";
import { leerMedia } from "@/lib/storage/medios";
import {
  deleteCatalogBrandAsset,
  getCatalogBrandAssetForOrg,
  saveCatalogBrandAsset,
} from "@/server/catalog/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slot: string }> };

export const GET = withAuth(async (session, _req: Request, ctx: Ctx) => {
  const { slot } = await ctx.params;
  if (!isCatalogBrandSlot(slot)) {
    return apiError(404, "not_found", "Recurso no encontrado");
  }

  const asset = await getCatalogBrandAssetForOrg(session.organizationId, slot);
  if (!asset) {
    return apiError(404, "not_found", "Imagen no encontrada");
  }

  let data: Buffer;
  try {
    data = await leerMedia(asset.organizationId, asset.key);
  } catch {
    return apiError(404, "not_found", "Archivo no disponible");
  }

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: catalogImageResponseHeaders(asset.mime, data.byteLength, "private"),
  });
});

export const PUT = withConfigAuth(async (session, req: Request, ctx: Ctx) => {
  const { slot } = await ctx.params;
  if (!isCatalogBrandSlot(slot)) {
    return apiError(404, "not_found", "Recurso no encontrado");
  }

  let bytes: Uint8Array;
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return apiError(422, "invalid_body", "Formulario inválido");
    }
    const file = form.get("file");
    if (!(file instanceof Blob)) {
      return apiError(422, "missing_file", "Debes adjuntar una imagen");
    }
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    bytes = new Uint8Array(await req.arrayBuffer());
  }

  if (bytes.byteLength === 0) {
    return apiError(422, "empty_file", "El archivo está vacío");
  }

  const maxBytes =
    slot === "logo" ? MAX_CATALOG_LOGO_BYTES : MAX_CATALOG_BANNER_BYTES;
  if (bytes.byteLength > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return apiError(
      422,
      "file_too_large",
      `La imagen supera el máximo permitido de ${mb} MB`
    );
  }

  const mime = sniffCatalogImageMime(bytes);
  if (!mime) {
    return apiError(
      422,
      "unsupported_image",
      "Solo se permiten imágenes JPEG, PNG o WebP válidas"
    );
  }

  const data = await saveCatalogBrandAsset(
    session.organizationId,
    slot,
    bytes,
    mime
  );
  return Response.json(data);
});

export const DELETE = withConfigAuth(
  async (session, _req: Request, ctx: Ctx) => {
    const { slot } = await ctx.params;
    if (!isCatalogBrandSlot(slot)) {
      return apiError(404, "not_found", "Recurso no encontrado");
    }
    const data = await deleteCatalogBrandAsset(session.organizationId, slot);
    return Response.json(data);
  }
);
