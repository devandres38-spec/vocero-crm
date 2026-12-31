import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { leerSesion } from "@/lib/auth/leer-sesion";
import { getDb, schema } from "@/lib/db";
import { resolveMembership } from "@/server/auth/on-signup";

export type SessionContext = {
  userId: string;
  organizationId: string;
  role: string;
  isSuperAdmin?: boolean;
};

export class UnauthorizedError extends Error {
  constructor(message = "No autenticado") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class SuspendedError extends Error {
  constructor(
    readonly code: "account_suspended" | "organization_suspended",
    message: string
  ) {
    super(message);
    this.name = "SuspendedError";
  }
}

/**
 * Sesión + organización activa para route handlers y server components.
 *
 * Verifica en cada petición:
 * 1. Sesión válida en Better Auth.
 * 2. Que la cuenta del usuario no esté suspendida.
 * 3. Que tenga membresía vigente en BD y que su organización no esté suspendida.
 */
export async function requireSession(): Promise<SessionContext> {
  const session = await leerSesion(await headers());
  if (!session) throw new UnauthorizedError();

  const [u] = await getDb()
    .select({
      isSuperAdmin: schema.user.isSuperAdmin,
      primaryOrganizationId: schema.user.primaryOrganizationId,
      suspendedAt: schema.user.suspendedAt,
    })
    .from(schema.user)
    .where(eq(schema.user.id, session.user.id))
    .limit(1);
  if (!u) throw new UnauthorizedError();
  if (u.suspendedAt) {
    throw new SuspendedError("account_suspended", "Tu cuenta está suspendida");
  }

  const activeOrgId =
    (session.session as { activeOrganizationId?: string | null } | undefined)
      ?.activeOrganizationId ??
    u.primaryOrganizationId ??
    null;
  const membership = await resolveMembership(session.user.id, activeOrgId);
  if (!membership) {
    throw new UnauthorizedError("Sesión sin organización activa");
  }
  if (membership.organizationSuspendedAt) {
    throw new SuspendedError(
      "organization_suspended",
      "Esta organización está suspendida"
    );
  }
  return {
    userId: session.user.id,
    organizationId: membership.organizationId,
    role: membership.role,
    isSuperAdmin: u.isSuperAdmin,
  };
}

/** Igual que requireSession pero devuelve null en vez de lanzar. */
export async function getSessionOrNull(): Promise<SessionContext | null> {
  try {
    return await requireSession();
  } catch {
    return null;
  }
}
