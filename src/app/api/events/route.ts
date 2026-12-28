import { and, eq, isNull } from "drizzle-orm";
import { requireSession, UnauthorizedError } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import { registerStream, subscribe } from "@/server/events/bus";

/**
 * Canal SSE de la bandeja (contrato sse.md).
 *
 * - Headers exactos + heartbeat ~25s para sobrevivir detrás de Caddy/Traefik.
 * - Registra el stream en `bus.ts` para cierre inmediato en este proceso cuando
 *   el Super Admin suspende al usuario o a su organización.
 * - En cada heartbeat revalida en BD que el usuario y la organización sigan
 *   activos y con membresía vigente (cubre también suspensiones hechas fuera
 *   de este proceso).
 */
export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 25_000;
const encoder = new TextEncoder();

function isSuspendedError(err: unknown): err is Error {
  return err instanceof Error && err.name === "SuspendedError";
}

async function isStreamStillAuthorized(
  userId: string,
  organizationId: string
): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: schema.member.id })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .innerJoin(
      schema.organization,
      eq(schema.member.organizationId, schema.organization.id)
    )
    .where(
      and(
        eq(schema.member.userId, userId),
        eq(schema.member.organizationId, organizationId),
        isNull(schema.user.suspendedAt),
        isNull(schema.organization.suspendedAt)
      )
    )
    .limit(1);
  return Boolean(row);
}

export async function GET(req: Request) {
  let session;
  try {
    session = await requireSession();
  } catch (err) {
    if (isSuspendedError(err)) {
      return new Response(err.message, { status: 403 });
    }
    if (err instanceof UnauthorizedError) {
      return new Response("No autenticado", { status: 401 });
    }
    throw err;
  }
  const { userId, organizationId } = session;

  let cleanup: (() => void) | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup?.();
        }
      };

      send(`: conectado\n\n`);

      const unsubscribe = subscribe(organizationId, (event) => {
        send(
          `event: ${event.type}\n` +
            `id: ${Date.now()}\n` +
            `data: ${JSON.stringify(event.data)}\n\n`
        );
      });

      const unregister = registerStream({ userId, organizationId }, () => {
        cleanup?.();
      });

      const heartbeat = setInterval(() => {
        void isStreamStillAuthorized(userId, organizationId)
          .then((ok) => {
            if (!ok) {
              cleanup?.();
              return;
            }
            send(`: ping\n\n`);
          })
          .catch(() => {
            send(`: ping\n\n`);
          });
      }, HEARTBEAT_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unregister();
        unsubscribe();
        try {
          controller.close();
        } catch {
          // ya cerrado
        }
      };

      req.signal.addEventListener("abort", () => cleanup?.());
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    },
  });
}
