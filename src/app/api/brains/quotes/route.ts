import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import type { QuoteEffectiveStatus } from "@/lib/quotes";
import { MAX_QUOTE_NOTES_LEN, MAX_QUOTE_TITLE_LEN } from "@/lib/quotes";
import { requireBrainAuth } from "@/server/brains/auth";
import {
  createQuoteForBrain,
  listQuotesForBrain,
} from "@/server/quotes/brain-quotes";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set<QuoteEffectiveStatus | "all">([
  "all",
  "issued",
  "sent",
  "accepted",
  "rejected",
  "cancelled",
  "expired",
]);

const createBodySchema = z
  .object({
    dispatchId: z.string().trim().min(1).max(128),
    conversationId: z.string().trim().min(1).max(64),
    items: z
      .array(
        z
          .object({
            itemId: z.string().trim().min(1).max(64),
            quantity: z.number().int().min(1).max(100),
          })
          .strict()
      )
      .min(1)
      .max(20),
    title: z.string().trim().max(MAX_QUOTE_TITLE_LEN).nullable().optional(),
    notes: z.string().trim().max(MAX_QUOTE_NOTES_LEN).nullable().optional(),
    replaceQuoteId: z.string().trim().min(1).max(64).nullable().optional(),
    dropIfSuperseded: z.boolean().optional(),
  })
  .strict();

export async function GET(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const url = new URL(req.url);
  const conversationId = url.searchParams.get("conversationId")?.trim();
  if (!conversationId) {
    return apiError(422, "invalid", "Falta conversationId");
  }

  const q = url.searchParams.get("q") ?? undefined;
  const rawStatus = url.searchParams.get("status") ?? "all";
  const status = ALLOWED_STATUSES.has(rawStatus as QuoteEffectiveStatus | "all")
    ? (rawStatus as QuoteEffectiveStatus | "all")
    : "all";
  const rawLimit = Number(url.searchParams.get("limit") ?? "10");
  const limit = Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 10;
  const rawOffset = Number(url.searchParams.get("offset") ?? "0");
  const offset = Number.isFinite(rawOffset) ? Math.trunc(rawOffset) : 0;

  const quotes = await listQuotesForBrain(auth.organizationId, conversationId, {
    q,
    status,
    limit,
    offset,
  });
  if (quotes === null) {
    return apiError(404, "not_found", "Conversación no encontrada");
  }
  return Response.json({ quotes });
}

export async function POST(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const parsed = await parseBody(req, createBodySchema);
  if (!parsed.ok) return parsed.response;

  const result = await createQuoteForBrain(auth.organizationId, parsed.data);
  return Response.json(result.body, { status: result.status });
}
