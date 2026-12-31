import { withAuth } from "@/lib/api";
import { handleQuoteError } from "@/server/quotes/http";
import { duplicateQuote } from "@/server/quotes/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const POST = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  try {
    const quote = await duplicateQuote(
      session.organizationId,
      id,
      session.userId
    );
    return Response.json({ quote }, { status: 201 });
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});
