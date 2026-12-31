import { apiError, withAuth } from "@/lib/api";
import { checkRateLimit } from "@/lib/rate-limit";
import { QUOTE_PDF_RATE_LIMIT, generateQuotePdf } from "@/server/quotes/pdf";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = withAuth(async (session, req: Request, ctx: Params) => {
  const rl = checkRateLimit(
    `quote-pdf:${session.organizationId}`,
    QUOTE_PDF_RATE_LIMIT
  );
  if (!rl.allowed) {
    return apiError(
      429,
      "rate_limited",
      "Demasiadas generaciones de PDF seguidas. Espera unos segundos e inténtalo de nuevo."
    );
  }

  const { id } = await ctx.params;
  const generated = await generateQuotePdf(session.organizationId, id);
  if (!generated) {
    return apiError(404, "quote_not_found", "Cotización no encontrada.");
  }

  const download = new URL(req.url).searchParams.get("download") === "1";
  const disposition = download ? "attachment" : "inline";

  return new Response(new Uint8Array(generated.buffer), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-length": String(generated.buffer.byteLength),
      "content-disposition": `${disposition}; filename="${generated.filename}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
});
