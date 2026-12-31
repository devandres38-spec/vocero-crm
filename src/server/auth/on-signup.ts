import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Hook tras crear usuario en Better Auth.
 *
 * En modo SaaS privado multi-tenant, las organizaciones las crea únicamente el
 * Super Admin desde `/admin`: registrar un usuario nunca crea automáticamente
 * una organización nueva.
 */
export async function onUserCreated(_userId: string, _userName: string) {
  return;
}

export type ResolvedMembership = {
  organizationId: string;
  role: string;
  organizationSuspendedAt: Date | null;
};

/** Organización activa de un usuario (prefiere una activa si tiene varias). */
export async function resolveActiveOrganizationId(
  userId: string
): Promise<string | null> {
  return (await resolveMembership(userId))?.organizationId ?? null;
}

/**
 * Resuelve la membresía efectiva de un usuario desde la base de datos.
 *
 * Si la sesión ya indica `preferredOrgId`, valida que el usuario siga siendo
 * miembro de ESA organización (nunca permite saltar a otra). Si no, toma la
 * primera membresía activa (o la primera disponible si está suspendida, para
 * reportar explícitamente el bloqueo).
 */
export async function resolveMembership(
  userId: string,
  preferredOrgId?: string | null
): Promise<ResolvedMembership | null> {
  const db = getDb();
  let effectivePreferred = preferredOrgId ?? null;
  if (!effectivePreferred) {
    const [u] = await db
      .select({ primaryOrganizationId: schema.user.primaryOrganizationId })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1);
    effectivePreferred = u?.primaryOrganizationId ?? null;
  }

  if (effectivePreferred) {
    const [exact] = await db
      .select({
        organizationId: schema.member.organizationId,
        role: schema.member.role,
        organizationSuspendedAt: schema.organization.suspendedAt,
      })
      .from(schema.member)
      .innerJoin(
        schema.organization,
        eq(schema.member.organizationId, schema.organization.id)
      )
      .where(
        and(
          eq(schema.member.userId, userId),
          eq(schema.member.organizationId, effectivePreferred)
        )
      )
      .limit(1);
    if (exact) return exact;
  }

  const rows = await db
    .select({
      organizationId: schema.member.organizationId,
      role: schema.member.role,
      organizationSuspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.member)
    .innerJoin(
      schema.organization,
      eq(schema.member.organizationId, schema.organization.id)
    )
    .where(eq(schema.member.userId, userId))
    .orderBy(asc(schema.member.createdAt), asc(schema.member.id));

  if (rows.length === 0) return null;
  return rows.find((r) => r.organizationSuspendedAt === null) ?? rows[0] ?? null;
}

/** true si la organización existe y no está suspendida. */
export async function isOrganizationActive(
  organizationId: string
): Promise<boolean> {
  if (!organizationId) return false;
  const [org] = await getDb()
    .select({ suspendedAt: schema.organization.suspendedAt })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  return Boolean(org && org.suspendedAt === null);
}
