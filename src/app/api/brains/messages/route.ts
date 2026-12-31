import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { MENSAJE_SUPERADO, pideCallarSiSuperado } from "@/server/bot/respuesta";
import { requireBrainAuth } from "@/server/brains/auth";
import {
  claimDispatchReply,
  completeDispatchReply,
  releaseDispatchReplyClaim,
  shouldReleaseClaimOnError,
} from "@/server/brains/idempotency";
import { despachoDe, despachoSuperado } from "@/server/dispatch/outbox";
import { IaPausadaEnEnvio, SendError, sendText } from "@/server/inbox/send";
import { guardarRespuestaDePrueba } from "@/server/lab/sandbox";
import { markIssuedQuotesDeliveredInText } from "@/server/quotes/brain-quotes";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  dispatchId: z.string().trim().min(1).max(128),
  conversationId: z.string().min(1),
  text: z.string().trim().min(1).max(4096),
  dropIfSuperseded: z.boolean().optional(),
});

const iaPausada = () =>
  apiError(409, "ai_paused", "La IA está en pausa en esta conversación");

/**
 * Respuesta multi-organización del cerebro (`POST /api/brains/messages`).
 * Exige `dispatchId` y devuelve `201` al crear/enviar el mensaje.
 */
export async function POST(req: Request) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;
  const { organizationId } = auth;

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  const db = getDb();
  const [conv] = await db
    .select({
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, body.data.conversationId)
      )
    )
    .limit(1);
  if (!conv) return apiError(404, "not_found", "Conversación no encontrada");

  const despacho = await despachoDe(organizationId, body.data.dispatchId);
  if (!despacho) {
    return apiError(404, "dispatch_desconocido", "Despacho no encontrado");
  }
  if (despacho.conversationId !== body.data.conversationId) {
    return apiError(
      422,
      "conversacion_no_corresponde",
      "El despacho no pertenece a esa conversación"
    );
  }
  if (despacho.replyMessageId) {
    return Response.json(
      { messageId: despacho.replyMessageId, deduplicated: true },
      { status: 200 }
    );
  }
  if (pideCallarSiSuperado(body.data) && (await despachoSuperado(despacho))) {
    return apiError(409, "dispatch_superado", MENSAJE_SUPERADO);
  }

  if (!conv.aiEnabled || conv.handoffAt) {
    return iaPausada();
  }

  const claim = await claimDispatchReply(organizationId, body.data.dispatchId);
  if (claim.status === "already_replied") {
    return Response.json(
      { messageId: claim.messageId, deduplicated: true },
      { status: 200 }
    );
  }
  if (claim.status === "in_progress") {
    return apiError(
      409,
      "reply_in_progress",
      "Ya hay una respuesta en curso para este despacho"
    );
  }
  if (claim.status === "not_found") {
    return apiError(404, "dispatch_desconocido", "Despacho no encontrado");
  }

  if (conv.isTest) {
    let guardada: { messageId: string };
    try {
      guardada = await guardarRespuestaDePrueba({
        organizationId,
        conversationId: body.data.conversationId,
        text: body.data.text,
      });
    } catch (err) {
      await releaseDispatchReplyClaim(organizationId, body.data.dispatchId);
      throw err;
    }
    await completeDispatchReply(
      organizationId,
      body.data.dispatchId,
      guardada.messageId
    );
    await markIssuedQuotesDeliveredInText(
      organizationId,
      body.data.conversationId,
      body.data.text
    );
    return Response.json(
      { messageId: guardada.messageId, status: "sent" },
      { status: 201 }
    );
  }

  try {
    const result = await sendText({
      conversationId: body.data.conversationId,
      organizationId,
      text: body.data.text,
      aiGenerated: true,
    });
    await completeDispatchReply(
      organizationId,
      body.data.dispatchId,
      result.messageId
    );
    await markIssuedQuotesDeliveredInText(
      organizationId,
      body.data.conversationId,
      body.data.text
    );
    return Response.json({ messageId: result.messageId }, { status: 201 });
  } catch (err) {
    if (shouldReleaseClaimOnError(err)) {
      await releaseDispatchReplyClaim(organizationId, body.data.dispatchId);
    }
    if (err instanceof IaPausadaEnEnvio) return iaPausada();
    if (err instanceof SendError) {
      if (err.code === "window_closed") {
        return apiError(422, "fuera_de_ventana", err.message);
      }
      if (err.code === "sandbox_violation") {
        return apiError(409, "sandbox_violation", err.message);
      }
      if (err.code === "message_limit") {
        return apiError(409, "message_limit", err.message);
      }
      if (err.code === "text_too_long") {
        return apiError(422, "invalid_body", err.message);
      }
      return apiError(502, err.code, err.message);
    }
    throw err;
  }
}
