import { apiError } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import {
  MAX_CATALOG_IMAGE_BYTES,
  sniffCatalogImageMime,
} from "@/lib/catalog";
import { CatalogDomainError, addCatalogImage } from "@/server/catalog/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withConfigAuth(async (session, req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(
      422,
      "invalid_body",
      "Envía la imagen como multipart/form-data en el campo file"
    );
  }

  const file = form.get("file");
  if (!(file instanceof Blob)) {
    return apiError(422, "missing_file", "Debes adjuntar una imagen");
  }

  if (file.size === 0) {
    return apiError(422, "empty_file", "El archivo está vacío");
  }

  if (file.size > MAX_CATALOG_IMAGE_BYTES) {
    return apiError(
      422,
      "file_too_large",
      "La imagen supera el máximo permitido de 5 MB"
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const detectedMime = sniffCatalogImageMime(bytes);
  if (!detectedMime) {
    return apiError(
      422,
      "unsupported_image",
      "Solo se permiten imágenes JPEG, PNG o WebP válidas"
    );
  }

  const rawAlt = form.get("alt");
  const alt = typeof rawAlt === "string" ? rawAlt.slice(0, 140) : null;

  try {
    const image = await addCatalogImage(session.organizationId, id, {
      bytes,
      mimeType: detectedMime,
      alt,
    });
    return Response.json({ image }, { status: 201 });
  } catch (err) {
    if (err instanceof CatalogDomainError) {
      return apiError(err.status, err.code, err.message);
    }
    throw err;
  }
});
