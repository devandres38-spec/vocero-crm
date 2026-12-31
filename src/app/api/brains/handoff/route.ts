import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { toHandoffReason } from "@/server/bot/handoff";
import { requireBrainAuth } from "@/server/brains/auth";
import { publish } from "@/server/events/bus";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  reason: z.string().optional(),
});

export async function POST(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const [conv] = await db
    .select({
      id: schema.conversation.id,
      handoffAt: schema.conversation.handoffAt,
    })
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

  if (!conv.handoffAt) {
    // En modo multi-org Nea puede mandar `sin_credencial`; se mapea a `error`
    // en el esquema del CRM (o conserva el catálogo de `toHandoffReason`).
    const raw = body.data.reason?.trim().toLowerCase();
    const reason =
      raw === "sin_credencial" ? "error" : toHandoffReason(body.data.reason);

    await db
      .update(schema.conversation)
      .set({
        aiEnabled: false,
        handoffAt: new Date(),
        handoffReason: reason,
        updatedAt: new Date(),
      })
      .where(
        scoped(
          schema.conversation.organizationId,
          auth.organizationId,
          eq(schema.conversation.id, conv.id)
        )
      );
    publish(auth.organizationId, {
      type: "conversation.updated",
      data: { conversation: { id: conv.id } },
    });
  }
  return Response.json({ ok: true });
}
