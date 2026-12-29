import { parseBody, withAuth } from "@/lib/api";
import type { QuoteEffectiveStatus } from "@/lib/quotes";
import {
  createQuoteBodySchema,
  handleQuoteError,
} from "@/server/quotes/http";
import { createQuote, listQuotes } from "@/server/quotes/store";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set<QuoteEffectiveStatus | "all">([
  "all",
  "draft",
  "issued",
  "sent",
  "accepted",
  "rejected",
  "cancelled",
  "expired",
]);

export const GET = withAuth(async (session, req: Request) => {
  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? undefined;
  const rawStatus = url.searchParams.get("status") ?? "all";
  const status = ALLOWED_STATUSES.has(rawStatus as QuoteEffectiveStatus | "all")
    ? (rawStatus as QuoteEffectiveStatus | "all")
    : "all";
  const contactId = url.searchParams.get("contactId") ?? undefined;
  const conversationId = url.searchParams.get("conversationId") ?? undefined;
  const rawLimit = Number(url.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50;

  try {
    const data = await listQuotes(session.organizationId, {
      q,
      status,
      contactId,
      conversationId,
      limit,
    });
    return Response.json(data);
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});

export const POST = withAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, createQuoteBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const quote = await createQuote(session.organizationId, {
      ...parsed.data,
      origin: "operator",
      createdByUserId: session.userId,
    });
    return Response.json({ quote }, { status: 201 });
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});
