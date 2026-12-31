import { apiError } from "@/lib/api";
import { AUTH_RATE_LIMIT, checkRateLimit, clientIp } from "@/lib/rate-limit";
import { inspectInvitation } from "@/server/admin/invitations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const INSPECT_LIMIT = { windowMs: AUTH_RATE_LIMIT.windowMs, max: 30 };

/**
 * Vista previa pública de un enlace de invitación (no revela secretos ni IDs internos).
 */
export async function GET(req: Request, ctx: Params) {
  const rl = checkRateLimit(`invite-get:${clientIp(req.headers)}`, INSPECT_LIMIT);
  if (!rl.allowed) {
    return apiError(429, "rate_limited", "Demasiados intentos; espera unos minutos");
  }
  const { token } = await ctx.params;
  const preview = await inspectInvitation(token);
  return Response.json(preview, {
    status: preview.valid ? 200 : 404,
    headers: { "Cache-Control": "no-store" },
  });
}
