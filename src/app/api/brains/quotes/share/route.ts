import { z } from "zod";
import { parseBody } from "@/lib/api";
import { requireBrainAuth } from "@/server/brains/auth";
import { shareQuotePdfForBrain } from "@/server/quotes/brain-quotes";

export const dynamic = "force-dynamic";

const shareBodySchema = z
  .object({
    dispatchId: z.string().trim().min(1).max(128),
    conversationId: z.string().trim().min(1).max(64),
    quoteId: z.string().trim().min(1).max(64),
    reenviar: z.boolean().optional(),
    dropIfSuperseded: z.boolean().optional(),
  })
  .strict();

export async function POST(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const parsed = await parseBody(req, shareBodySchema);
  if (!parsed.ok) return parsed.response;

  const result = await shareQuotePdfForBrain(auth.organizationId, parsed.data);
  return Response.json(result.body, { status: result.status });
}
