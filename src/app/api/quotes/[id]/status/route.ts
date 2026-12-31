import { parseBody, withAuth } from "@/lib/api";
import {
  handleQuoteError,
  quoteStatusBodySchema,
} from "@/server/quotes/http";
import { transitionQuoteStatus } from "@/server/quotes/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const parsed = await parseBody(req, quoteStatusBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const quote = await transitionQuoteStatus(
      session.organizationId,
      id,
      parsed.data.action,
      { note: parsed.data.note, reason: parsed.data.reason }
    );
    return Response.json({ quote });
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});
