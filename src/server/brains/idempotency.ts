import { and, eq, isNull, lt, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { IaPausadaEnEnvio, SendError } from "@/server/inbox/send";

/**
 * Idempotencia atómica para `POST /api/brains/messages`.
 *
 * Un despacho (`dispatch.id`) solo puede generar una respuesta saliente.
 * Antes de enviar al canal externo, el handler reclama un lease atómico en
 * Postgres (`reply_claimed_at`) condicionado a `reply_message_id IS NULL`.
 *
 * - Si ya existe `reply_message_id`, devuelve `already_replied` (sin reenviar).
 * - Si otro worker mantiene un lease vigente (< 60 s), devuelve `in_progress`.
 * - Si el envío falla ANTES de tocar el proveedor externo (ventana cerrada,
 *   IA pausada, tope, texto largo, sandbox), se libera el lease.
 * - Si el fallo es ambiguo (error de red/proveedor), el lease se conserva hasta
 *   vencer para evitar duplicados al cliente final.
 */

export const REPLY_CLAIM_LEASE_MS = 60_000;

const DETERMINISTIC_PRE_SEND_CODES: ReadonlySet<SendError["code"]> = new Set([
  "window_closed",
  "sandbox_violation",
  "message_limit",
  "text_too_long",
  "not_connected",
  "reconnect_required",
  "reply_unavailable",
]);

export type ClaimResult =
  | { status: "claimed" }
  | { status: "already_replied"; messageId: string }
  | { status: "in_progress" }
  | { status: "not_found" };

export function classifyClaimFallback(
  row:
    | { replyMessageId: string | null; replyClaimedAt: Date | null }
    | undefined
): Exclude<ClaimResult, { status: "claimed" }> {
  if (!row) return { status: "not_found" };
  if (row.replyMessageId) {
    return { status: "already_replied", messageId: row.replyMessageId };
  }
  return { status: "in_progress" };
}

export function shouldReleaseClaimOnError(err: unknown): boolean {
  if (err instanceof IaPausadaEnEnvio) return true;
  if (err instanceof SendError) {
    return DETERMINISTIC_PRE_SEND_CODES.has(err.code);
  }
  return false;
}

export async function claimDispatchReply(
  organizationId: string,
  dispatchId: string,
  now: Date = new Date()
): Promise<ClaimResult> {
  const db = getDb();
  const staleCutoff = new Date(now.getTime() - REPLY_CLAIM_LEASE_MS);

  const [claimed] = await db
    .update(schema.dispatch)
    .set({ replyClaimedAt: now, updatedAt: now })
    .where(
      and(
        scoped(
          schema.dispatch.organizationId,
          organizationId,
          eq(schema.dispatch.id, dispatchId)
        ),
        isNull(schema.dispatch.replyMessageId),
        or(
          isNull(schema.dispatch.replyClaimedAt),
          lt(schema.dispatch.replyClaimedAt, staleCutoff)
        )
      )
    )
    .returning({ id: schema.dispatch.id });

  if (claimed) return { status: "claimed" };

  const [existing] = await db
    .select({
      replyMessageId: schema.dispatch.replyMessageId,
      replyClaimedAt: schema.dispatch.replyClaimedAt,
    })
    .from(schema.dispatch)
    .where(
      scoped(
        schema.dispatch.organizationId,
        organizationId,
        eq(schema.dispatch.id, dispatchId)
      )
    )
    .limit(1);

  return classifyClaimFallback(existing);
}

export async function completeDispatchReply(
  organizationId: string,
  dispatchId: string,
  messageId: string
): Promise<void> {
  await getDb()
    .update(schema.dispatch)
    .set({
      replyMessageId: messageId,
      replyClaimedAt: null,
      updatedAt: new Date(),
    })
    .where(
      scoped(
        schema.dispatch.organizationId,
        organizationId,
        eq(schema.dispatch.id, dispatchId)
      )
    );
}

export async function releaseDispatchReplyClaim(
  organizationId: string,
  dispatchId: string
): Promise<void> {
  await getDb()
    .update(schema.dispatch)
    .set({
      replyClaimedAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        scoped(
          schema.dispatch.organizationId,
          organizationId,
          eq(schema.dispatch.id, dispatchId)
        ),
        isNull(schema.dispatch.replyMessageId)
      )
    );
}
