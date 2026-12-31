import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { AUTH_RATE_LIMIT, checkRateLimit, clientIp } from "@/lib/rate-limit";
import { acceptInvitation } from "@/server/admin/invitations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const acceptSchema = z.object({
  name: z.string().trim().min(1, "Ingresa tu nombre").max(120),
  password: z
    .string()
    .min(8, "La contraseña debe tener al menos 8 caracteres")
    .max(128),
});

/**
 * Aceptación de enlace de invitación de un solo uso: crea el usuario con su
 * propia contraseña y le asigna su membresía en la organización invitadora.
 */
export async function POST(req: Request, ctx: Params) {
  const rl = checkRateLimit(
    `invite-accept:${clientIp(req.headers)}`,
    AUTH_RATE_LIMIT
  );
  if (!rl.allowed) {
    return apiError(429, "rate_limited", "Demasiados intentos; espera unos minutos");
  }

  const body = await parseBody(req, acceptSchema);
  if (!body.ok) return body.response;

  const { token } = await ctx.params;
  const result = await acceptInvitation({
    rawToken: token,
    name: body.data.name,
    password: body.data.password,
  });

  if (!result.ok) {
    return apiError(result.status, result.code, result.message);
  }

  return Response.json(
    { ok: true, email: result.email, role: result.role },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}
