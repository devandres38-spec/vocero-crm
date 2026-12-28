import { and, eq, isNull } from "drizzle-orm";
import { canConfigure } from "@/lib/auth/roles";
import { getDb, schema } from "@/lib/db";

/**
 * 069 — Qué puede hacer HOY la persona detrás de una llave o de una app
 * conectada por OAuth.
 *
 * En modo multi-tenant valida además que ni la persona ni su organización estén
 * suspendidas: suspender revoca de inmediato todas sus llaves y tokens OAuth.
 */
export const CAPACIDADES = ["read", "operate", "configure"] as const;
export type Capacidad = (typeof CAPACIDADES)[number];

/** El rol vigente de la persona en la organización activa, o null si perdió acceso. */
export async function rolVigente(userId: string, organizationId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ role: schema.member.role })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .innerJoin(schema.organization, eq(schema.member.organizationId, schema.organization.id))
    .where(
      and(
        eq(schema.member.userId, userId),
        eq(schema.member.organizationId, organizationId),
        isNull(schema.user.suspendedAt),
        isNull(schema.organization.suspendedAt)
      )
    )
    .limit(1);
  return row?.role ?? null;
}

export function rolPuede(role: string, capacidad: string): boolean {
  if (capacidad === "configure") return canConfigure(role);
  return capacidad === "read" || capacidad === "operate";
}
