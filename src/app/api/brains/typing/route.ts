import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { requireBrainAuth } from "@/server/brains/auth";
import { mostrarEscribiendo } from "@/server/whatsapp/escribiendo";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ conversationId: z.string().min(1) });

export async function POST(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const [conv] = await getDb()
    .select()
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        auth.organizationId,
        eq(schema.conversation.id, body.data.conversationId)
      )
    )
    .limit(1);
  if (!conv) return apiError(404, "not_found", "Conversación no encontrada");
  if (conv.isTest) return Response.json({ ok: false, reason: "sandbox" });
  if (!conv.aiEnabled || conv.handoffAt) {
    return Response.json({ ok: false, reason: "ai_paused" });
  }

  const r = await mostrarEscribiendo(auth.organizationId, conv);
  if (!r.ok && r.reason === "no_connection") {
    return apiError(409, "no_connection", "WhatsApp no está conectado");
  }
  return Response.json(r);
}
