import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { apiError } from "@/lib/api";
import { leerSesion } from "@/lib/auth/leer-sesion";
import { UnauthorizedError } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";

export type SuperAdminContext = {
  userId: string;
  email: string;
  name: string;
};

export class ForbiddenError extends Error {
  constructor(message = "Acceso restringido al Super Admin") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * Exige una sesión autenticada de Super Admin activo (no suspendido).
 *
 * No requiere pertenecer a ninguna organización tenant: el Super Admin opera
 * en el plano global (`/admin` y `/api/admin/*`).
 */
export async function requireSuperAdmin(): Promise<SuperAdminContext> {
  const session = await leerSesion(await headers());
  if (!session) throw new UnauthorizedError();

  const [u] = await getDb()
    .select({
      id: schema.user.id,
      email: schema.user.email,
      name: schema.user.name,
      isSuperAdmin: schema.user.isSuperAdmin,
      suspendedAt: schema.user.suspendedAt,
    })
    .from(schema.user)
    .where(eq(schema.user.id, session.user.id))
    .limit(1);

  if (!u) throw new UnauthorizedError();
  if (!u.isSuperAdmin || u.suspendedAt) {
    throw new ForbiddenError();
  }

  return { userId: u.id, email: u.email, name: u.name };
}

export async function getSuperAdminOrNull(): Promise<SuperAdminContext | null> {
  try {
    return await requireSuperAdmin();
  } catch {
    return null;
  }
}

/**
 * Puerta para rutas de `/api/admin/*`: solo Super Admin autenticado y activo.
 */
export function withSuperAdmin<Args extends unknown[]>(
  handler: (admin: SuperAdminContext, ...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    let admin: SuperAdminContext;
    try {
      admin = await requireSuperAdmin();
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        return apiError(401, "unauthorized", "No autenticado");
      }
      if (err instanceof ForbiddenError) {
        return apiError(403, "forbidden", err.message);
      }
      throw err;
    }
    try {
      return await handler(admin, ...args);
    } catch (err) {
      console.error("[admin] error no controlado:", err);
      return apiError(500, "internal", "Error interno");
    }
  };
}
