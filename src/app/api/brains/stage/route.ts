import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { moverEtapaPorElCerebro } from "@/server/bot/stage";
import { requireBrainAuth } from "@/server/brains/auth";
import { publish } from "@/server/events/bus";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  stage: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const res = await moverEtapaPorElCerebro({
    organizationId: auth.organizationId,
    ...body.data,
  });
  if (!res.ok) return apiError(res.status, res.code, res.message);

  if (res.changed) {
    publish(auth.organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: res.conversationId } },
    });
  }
  return Response.json({ ok: true, changed: res.changed, lead: res.lead });
}
