import { apiError, parseBody, withAuth } from "@/lib/api";
import {
  handleQuoteError,
  updateQuoteBodySchema,
} from "@/server/quotes/http";
import {
  deleteDraftQuote,
  getQuoteById,
  updateDraftQuote,
} from "@/server/quotes/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const quote = await getQuoteById(session.organizationId, id);
  if (!quote) {
    return apiError(404, "quote_not_found", "Cotización no encontrada.");
  }
  return Response.json({ quote });
});

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const parsed = await parseBody(req, updateQuoteBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const quote = await updateDraftQuote(
      session.organizationId,
      id,
      parsed.data
    );
    return Response.json({ quote });
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});

export const DELETE = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  try {
    await deleteDraftQuote(session.organizationId, id);
    return Response.json({ ok: true });
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});
