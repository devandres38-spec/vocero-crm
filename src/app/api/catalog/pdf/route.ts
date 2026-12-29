import { apiError, withAuth } from "@/lib/api";
import { parseCatalogCategoryParams } from "@/lib/catalog-share";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  CATALOG_PDF_RATE_LIMIT,
  generateCatalogPdf,
} from "@/server/catalog/pdf";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session, req: Request) => {
  const rl = checkRateLimit(
    `catalog-pdf:${session.organizationId}`,
    CATALOG_PDF_RATE_LIMIT
  );
  if (!rl.allowed) {
    return apiError(
      429,
      "rate_limited",
      "Demasiadas generaciones de PDF seguidas. Espera unos segundos e inténtalo de nuevo."
    );
  }

  const url = new URL(req.url);
  const rawCategoryIds = url.searchParams.get("categoryIds");
  const categoryIds = parseCatalogCategoryParams({
    categorias: rawCategoryIds,
  });
  const download = url.searchParams.get("download") === "1";

  const generated = await generateCatalogPdf(session.organizationId, {
    categoryIds: categoryIds.length > 0 ? categoryIds : undefined,
  });

  if (!generated) {
    return apiError(
      422,
      "empty_catalog",
      "No hay elementos visibles en el catálogo para generar el PDF con la selección actual."
    );
  }

  const disposition = download ? "attachment" : "inline";
  return new Response(new Uint8Array(generated.buffer), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-length": String(generated.buffer.byteLength),
      "content-disposition": `${disposition}; filename="${generated.filename}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "x-catalog-item-count": String(generated.itemCount),
      "x-catalog-total-matching": String(generated.totalMatching),
      "x-catalog-truncated": generated.truncated ? "1" : "0",
    },
  });
});
