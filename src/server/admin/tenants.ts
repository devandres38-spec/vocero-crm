import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { DEFAULT_BRANDING } from "@/lib/branding";
import { brandingMetadata } from "@/lib/branding-metadata";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import type { Locale } from "@/lib/i18n/locale";
import { initialPipelineStages } from "@/lib/pipeline-seed";
import { getRegionProfile, isCountryCode, type CountryCode } from "@/lib/region";
import { DEFAULT_WEEKLY_HOURS } from "@/server/agenda/settings";
import {
  closeStreamsForOrganization,
  closeStreamsForUser,
} from "@/server/events/bus";
import { HORAS_REACTIVACION_NUEVAS } from "@/server/inbox/reactivacion";

/**
 * Operaciones globales de administración multi-tenant (exclusivas de Super Admin).
 */

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export function guardOrganizationSuspension(input: {
  targetOrgId: string;
  actorPrimaryOrgId: string | null;
  actorIsMemberOfTarget: boolean;
  isAnySuperAdminPrimaryOrg: boolean;
}):
  | { allowed: true }
  | {
      allowed: false;
      code:
        | "cannot_suspend_own_organization"
        | "cannot_suspend_super_admin_organization";
    } {
  if (
    input.actorPrimaryOrgId === input.targetOrgId ||
    input.actorIsMemberOfTarget
  ) {
    return { allowed: false, code: "cannot_suspend_own_organization" };
  }
  if (input.isAnySuperAdminPrimaryOrg) {
    return { allowed: false, code: "cannot_suspend_super_admin_organization" };
  }
  return { allowed: true };
}

export function guardSuperAdminMembershipChange(input: {
  targetIsSuperAdmin: boolean;
  targetIsActor: boolean;
  membershipOrgId: string;
  targetPrimaryOrgId: string | null;
  action: "remove" | "role";
  newRole?: "owner" | "admin" | "member";
}):
  | { allowed: true }
  | {
      allowed: false;
      code:
        | "cannot_remove_own_membership"
        | "cannot_demote_super_admin_owner";
    } {
  const isProtected =
    (input.targetIsSuperAdmin || input.targetIsActor) &&
    input.targetPrimaryOrgId !== null &&
    input.membershipOrgId === input.targetPrimaryOrgId;

  if (!isProtected) return { allowed: true };

  if (input.action === "remove") {
    return { allowed: false, code: "cannot_remove_own_membership" };
  }
  if (input.action === "role" && input.newRole && input.newRole !== "owner") {
    return { allowed: false, code: "cannot_demote_super_admin_owner" };
  }
  return { allowed: true };
}

/** Revoca todas las sesiones activas de un usuario y cierra sus streams SSE en vivo. */
export async function revokeUserSessions(userId: string): Promise<void> {
  await getDb().delete(schema.session).where(eq(schema.session.userId, userId));
  closeStreamsForUser(userId);
}

/**
 * Revoca sesiones activas y cierra streams SSE de todos los miembros (no Super
 * Admin) de una organización al suspenderla, garantizando bloqueo inmediato.
 */
export async function revokeOrganizationSessions(
  organizationId: string
): Promise<void> {
  const db = getDb();
  const members = await db
    .select({
      userId: schema.member.userId,
      isSuperAdmin: schema.user.isSuperAdmin,
    })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .where(eq(schema.member.organizationId, organizationId));

  const userIds = [
    ...new Set(members.flatMap((m) => (m.isSuperAdmin ? [] : [m.userId]))),
  ];
  if (userIds.length > 0) {
    await db
      .delete(schema.session)
      .where(inArray(schema.session.userId, userIds));
  }
  closeStreamsForOrganization(organizationId);
}

/**
 * Garantiza de forma idempotente que un Super Admin cuente con su propia
 * organización principal activa (`primaryOrganizationId`) y rol `owner`,
 * permitiéndole operar todas las funciones del CRM aisladas en su propio tenant.
 */
export async function ensureSuperAdminOrganization(
  userId: string,
  options?: { name?: string; slug?: string; locale?: Locale }
): Promise<{ id: string; name: string; slug: string | null }> {
  const db = getDb();
  const [u] = await db
    .select({
      id: schema.user.id,
      name: schema.user.name,
      primaryOrganizationId: schema.user.primaryOrganizationId,
    })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .limit(1);

  if (!u) {
    throw new Error("Usuario Super Admin no encontrado");
  }

  let orgId = u.primaryOrganizationId;

  if (orgId) {
    const [existingOrg] = await db
      .select({
        id: schema.organization.id,
        name: schema.organization.name,
        slug: schema.organization.slug,
        suspendedAt: schema.organization.suspendedAt,
      })
      .from(schema.organization)
      .where(eq(schema.organization.id, orgId))
      .limit(1);

    if (!existingOrg) {
      orgId = null;
    } else if (existingOrg.suspendedAt) {
      await db
        .update(schema.organization)
        .set({ suspendedAt: null })
        .where(eq(schema.organization.id, existingOrg.id));
    }
  }

  if (!orgId) {
    const [existingMembership] = await db
      .select({
        organizationId: schema.member.organizationId,
        suspendedAt: schema.organization.suspendedAt,
      })
      .from(schema.member)
      .innerJoin(
        schema.organization,
        eq(schema.member.organizationId, schema.organization.id)
      )
      .where(eq(schema.member.userId, userId))
      .orderBy(asc(schema.member.createdAt), asc(schema.member.id))
      .limit(1);

    if (existingMembership && existingMembership.suspendedAt === null) {
      orgId = existingMembership.organizationId;
    }
  }

  if (!orgId) {
    const orgName = options?.name?.trim() || "Organización principal";
    const baseSlug = normalizeSlug(options?.slug?.trim() || "plataforma");
    let created = await createTenantOrganization({
      name: orgName,
      slug: isValidSlug(baseSlug) ? baseSlug : "plataforma",
      locale: options?.locale,
    });
    if (!created.ok && created.code === "duplicate_slug") {
      created = await createTenantOrganization({
        name: orgName,
        slug: `${isValidSlug(baseSlug) ? baseSlug.slice(0, 36) : "plataforma"}-${userId.slice(-6).toLowerCase()}`,
        locale: options?.locale,
      });
    }
    if (!created.ok) {
      throw new Error(created.message);
    }
    orgId = created.organization.id;
  }

  const [existingMember] = await db
    .select({ id: schema.member.id, role: schema.member.role })
    .from(schema.member)
    .where(
      and(
        eq(schema.member.organizationId, orgId),
        eq(schema.member.userId, userId)
      )
    )
    .limit(1);

  if (!existingMember) {
    await db
      .insert(schema.member)
      .values({
        id: newId("member"),
        organizationId: orgId,
        userId,
        role: "owner",
      })
      .onConflictDoNothing();
  } else if (existingMember.role !== "owner") {
    await db
      .update(schema.member)
      .set({ role: "owner" })
      .where(eq(schema.member.id, existingMember.id));
  }

  await db
    .update(schema.user)
    .set({ primaryOrganizationId: orgId, updatedAt: new Date() })
    .where(eq(schema.user.id, userId));

  await db
    .update(schema.session)
    .set({ activeOrganizationId: orgId })
    .where(
      and(
        eq(schema.session.userId, userId),
        sql`${schema.session.activeOrganizationId} is null`
      )
    );

  const [org] = await db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      slug: schema.organization.slug,
    })
    .from(schema.organization)
    .where(eq(schema.organization.id, orgId))
    .limit(1);

  return org!;
}

export async function createTenantOrganization(input: {
  name: string;
  slug?: string;
  locale?: Locale;
  country?: CountryCode;
}): Promise<
  | {
      ok: true;
      organization: {
        id: string;
        name: string;
        slug: string;
        suspendedAt: string | null;
        createdAt: string;
      };
    }
  | { ok: false; status: number; code: string; message: string }
> {
  const name = input.name.trim();
  const slug = normalizeSlug(input.slug?.trim() || name);
  if (!isValidSlug(slug)) {
    return {
      ok: false,
      status: 422,
      code: "invalid_slug",
      message:
        "El slug debe tener entre 2 y 48 caracteres (letras minúsculas, números y guiones)",
    };
  }

  const db = getDb();
  const [existing] = await db
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .where(eq(schema.organization.slug, slug))
    .limit(1);
  if (existing) {
    return {
      ok: false,
      status: 409,
      code: "duplicate_slug",
      message: "Ya existe una organización con ese slug",
    };
  }

  const orgId = newId("organization");
  const envCountry = isCountryCode(process.env.DEFAULT_COUNTRY)
    ? process.env.DEFAULT_COUNTRY
    : undefined;
  const explicitCountry = input.country ?? envCountry;
  const locale: Locale =
    input.locale === "pt-BR"
      ? "pt-BR"
      : explicitCountry
        ? getRegionProfile(explicitCountry).locale
        : "es";
  const region = getRegionProfile(explicitCountry, locale);
  const initialBranding = {
    ...DEFAULT_BRANDING,
    name,
    locale,
    currency: explicitCountry ? region.currency : DEFAULT_BRANDING.currency,
    country: explicitCountry,
  };
  const created = await db.transaction(async (tx) => {
    const [org] = await tx
      .insert(schema.organization)
      .values({
        id: orgId,
        name,
        slug,
        metadata: brandingMetadata(null, initialBranding),
      })
      .returning({
        id: schema.organization.id,
        name: schema.organization.name,
        slug: schema.organization.slug,
        suspendedAt: schema.organization.suspendedAt,
        createdAt: schema.organization.createdAt,
      });

    await tx.insert(schema.pipelineStage).values(
      initialPipelineStages(locale).map((s, i) => ({
        id: newId("stage"),
        organizationId: orgId,
        name: s.name,
        position: i,
        kind: s.kind,
      }))
    );

    await tx.insert(schema.agentProfile).values({
      id: newId("agentProfile"),
      organizationId: orgId,
      reactivateAfterHours: HORAS_REACTIVACION_NUEVAS,
      followupHoursStart: region.followup.hoursStart,
      followupHoursEnd: region.followup.hoursEnd,
      followupDays: region.followup.days,
      followupMaxPerDay: region.followup.maxPerDay,
      followupMaxPerWeek: region.followup.maxPerWeek,
    });

    if (explicitCountry) {
      await tx.insert(schema.calendarSettings).values({
        id: newId("calendarSettings"),
        organizationId: orgId,
        timezone: region.timezone,
        weeklyHours: DEFAULT_WEEKLY_HOURS,
      });
    }

    return org!;
  });

  return {
    ok: true,
    organization: {
      id: created.id,
      name: created.name,
      slug: created.slug ?? slug,
      suspendedAt: created.suspendedAt?.toISOString() ?? null,
      createdAt: created.createdAt.toISOString(),
    },
  };
}

export async function listOrganizations() {
  const db = getDb();
  const orgs = await db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      slug: schema.organization.slug,
      suspendedAt: schema.organization.suspendedAt,
      createdAt: schema.organization.createdAt,
    })
    .from(schema.organization)
    .orderBy(desc(schema.organization.createdAt));

  if (orgs.length === 0) return [];

  const [memberCounts, contactCounts, convCounts, pendingInvites] =
    await Promise.all([
      db
        .select({ orgId: schema.member.organizationId, n: count() })
        .from(schema.member)
        .groupBy(schema.member.organizationId),
      db
        .select({ orgId: schema.contact.organizationId, n: count() })
        .from(schema.contact)
        .groupBy(schema.contact.organizationId),
      db
        .select({ orgId: schema.conversation.organizationId, n: count() })
        .from(schema.conversation)
        .where(eq(schema.conversation.isTest, false))
        .groupBy(schema.conversation.organizationId),
      db
        .select({ orgId: schema.invitation.organizationId, n: count() })
        .from(schema.invitation)
        .where(
          and(
            eq(schema.invitation.status, "pending"),
            sql`${schema.invitation.expiresAt} > now()`
          )
        )
        .groupBy(schema.invitation.organizationId),
    ]);

  const toMap = (rows: { orgId: string; n: number }[]) =>
    new Map(rows.map((r) => [r.orgId, Number(r.n)]));
  const mMap = toMap(memberCounts);
  const cMap = toMap(contactCounts);
  const vMap = toMap(convCounts);
  const iMap = toMap(pendingInvites);

  return orgs.map((o) => ({
    id: o.id,
    name: o.name,
    slug: o.slug,
    suspendedAt: o.suspendedAt?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(),
    counts: {
      members: mMap.get(o.id) ?? 0,
      contacts: cMap.get(o.id) ?? 0,
      conversations: vMap.get(o.id) ?? 0,
      pendingInvitations: iMap.get(o.id) ?? 0,
    },
  }));
}

export async function getOrganizationDetail(organizationId: string) {
  const db = getDb();
  const [org] = await db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      slug: schema.organization.slug,
      suspendedAt: schema.organization.suspendedAt,
      createdAt: schema.organization.createdAt,
    })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  if (!org) return null;

  const [members, invitations] = await Promise.all([
    db
      .select({
        memberId: schema.member.id,
        role: schema.member.role,
        joinedAt: schema.member.createdAt,
        userId: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        isSuperAdmin: schema.user.isSuperAdmin,
        suspendedAt: schema.user.suspendedAt,
      })
      .from(schema.member)
      .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
      .where(eq(schema.member.organizationId, organizationId))
      .orderBy(schema.member.createdAt),
    db
      .select({
        id: schema.invitation.id,
        email: schema.invitation.email,
        role: schema.invitation.role,
        status: schema.invitation.status,
        expiresAt: schema.invitation.expiresAt,
        acceptedAt: schema.invitation.acceptedAt,
        createdAt: schema.invitation.createdAt,
      })
      .from(schema.invitation)
      .where(eq(schema.invitation.organizationId, organizationId))
      .orderBy(desc(schema.invitation.createdAt))
      .limit(50),
  ]);

  const now = Date.now();
  return {
    organization: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      suspendedAt: org.suspendedAt?.toISOString() ?? null,
      createdAt: org.createdAt.toISOString(),
    },
    members: members.map((m) => ({
      memberId: m.memberId,
      userId: m.userId,
      name: m.name,
      email: m.email,
      role: m.role,
      isSuperAdmin: m.isSuperAdmin,
      suspendedAt: m.suspendedAt?.toISOString() ?? null,
      joinedAt: m.joinedAt.toISOString(),
    })),
    invitations: invitations.map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role ?? "owner",
      status:
        inv.status === "pending" && inv.expiresAt.getTime() <= now
          ? "expired"
          : inv.status,
      expiresAt: inv.expiresAt.toISOString(),
      acceptedAt: inv.acceptedAt?.toISOString() ?? null,
      createdAt: inv.createdAt.toISOString(),
    })),
  };
}

export async function updateOrganization(
  organizationId: string,
  patch: { name?: string; slug?: string; suspended?: boolean },
  actorUserId?: string
): Promise<
  | {
      ok: true;
      organization: {
        id: string;
        name: string;
        slug: string | null;
        suspendedAt: string | null;
      };
    }
  | { ok: false; status: number; code: string; message: string }
> {
  const db = getDb();
  const [current] = await db
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId))
    .limit(1);
  if (!current) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Organización no encontrada",
    };
  }

  if (patch.suspended === true) {
    const [actorRow, actorMember, primaryOwner] = await Promise.all([
      actorUserId
        ? db
            .select({ primaryOrganizationId: schema.user.primaryOrganizationId })
            .from(schema.user)
            .where(eq(schema.user.id, actorUserId))
            .limit(1)
        : Promise.resolve([]),
      actorUserId
        ? db
            .select({ id: schema.member.id })
            .from(schema.member)
            .where(
              and(
                eq(schema.member.organizationId, organizationId),
                eq(schema.member.userId, actorUserId)
              )
            )
            .limit(1)
        : Promise.resolve([]),
      db
        .select({ id: schema.user.id })
        .from(schema.user)
        .where(
          and(
            eq(schema.user.isSuperAdmin, true),
            eq(schema.user.primaryOrganizationId, organizationId)
          )
        )
        .limit(1),
    ]);

    const guard = guardOrganizationSuspension({
      targetOrgId: organizationId,
      actorPrimaryOrgId: actorRow[0]?.primaryOrganizationId ?? null,
      actorIsMemberOfTarget: actorMember.length > 0,
      isAnySuperAdminPrimaryOrg: primaryOwner.length > 0,
    });
    if (!guard.allowed) {
      return {
        ok: false,
        status: 409,
        code: guard.code,
        message:
          guard.code === "cannot_suspend_own_organization"
            ? "No puedes suspender tu propia organización"
            : "No se puede suspender la organización principal de un Super Admin",
      };
    }
  }

  const updates: Partial<typeof schema.organization.$inferInsert> = {};
  if (patch.name !== undefined) updates.name = patch.name.trim();
  if (patch.slug !== undefined) {
    const slug = normalizeSlug(patch.slug);
    if (!isValidSlug(slug)) {
      return {
        ok: false,
        status: 422,
        code: "invalid_slug",
        message: "Slug inválido",
      };
    }
    const [dup] = await db
      .select({ id: schema.organization.id })
      .from(schema.organization)
      .where(eq(schema.organization.slug, slug))
      .limit(1);
    if (dup && dup.id !== organizationId) {
      return {
        ok: false,
        status: 409,
        code: "duplicate_slug",
        message: "Ya existe otra organización con ese slug",
      };
    }
    updates.slug = slug;
  }
  if (patch.suspended !== undefined) {
    updates.suspendedAt = patch.suspended ? new Date() : null;
  }

  const [updated] = await db
    .update(schema.organization)
    .set(updates)
    .where(eq(schema.organization.id, organizationId))
    .returning({
      id: schema.organization.id,
      name: schema.organization.name,
      slug: schema.organization.slug,
      suspendedAt: schema.organization.suspendedAt,
    });

  if (patch.suspended === true) {
    await revokeOrganizationSessions(organizationId);
  }

  return {
    ok: true,
    organization: {
      id: updated!.id,
      name: updated!.name,
      slug: updated!.slug,
      suspendedAt: updated!.suspendedAt?.toISOString() ?? null,
    },
  };
}

export async function listAllUsers() {
  const db = getDb();
  const [users, memberships] = await Promise.all([
    db
      .select({
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        isSuperAdmin: schema.user.isSuperAdmin,
        primaryOrganizationId: schema.user.primaryOrganizationId,
        suspendedAt: schema.user.suspendedAt,
        createdAt: schema.user.createdAt,
      })
      .from(schema.user)
      .orderBy(desc(schema.user.createdAt)),
    db
      .select({
        memberId: schema.member.id,
        userId: schema.member.userId,
        organizationId: schema.member.organizationId,
        role: schema.member.role,
        organizationName: schema.organization.name,
        organizationSlug: schema.organization.slug,
        organizationSuspendedAt: schema.organization.suspendedAt,
      })
      .from(schema.member)
      .innerJoin(
        schema.organization,
        eq(schema.member.organizationId, schema.organization.id)
      ),
  ]);

  const byUser = new Map<string, typeof memberships>();
  for (const m of memberships) {
    const list = byUser.get(m.userId) ?? [];
    list.push(m);
    byUser.set(m.userId, list);
  }

  return users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    isSuperAdmin: u.isSuperAdmin,
    primaryOrganizationId: u.primaryOrganizationId,
    suspendedAt: u.suspendedAt?.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
    memberships: (byUser.get(u.id) ?? []).map((m) => ({
      memberId: m.memberId,
      organizationId: m.organizationId,
      organizationName: m.organizationName,
      organizationSlug: m.organizationSlug,
      role: m.role,
      organizationSuspended: m.organizationSuspendedAt !== null,
    })),
  }));
}

export async function updateUserAccess(
  userId: string,
  patch: {
    suspended?: boolean;
    memberId?: string;
    role?: "owner" | "admin" | "member";
    removeMemberId?: string;
  },
  actorUserId: string
): Promise<
  | {
      ok: true;
      user: { id: string; suspendedAt: string | null };
    }
  | { ok: false; status: number; code: string; message: string }
> {
  const db = getDb();
  const [target] = await db
    .select({
      id: schema.user.id,
      isSuperAdmin: schema.user.isSuperAdmin,
      primaryOrganizationId: schema.user.primaryOrganizationId,
      suspendedAt: schema.user.suspendedAt,
    })
    .from(schema.user)
    .where(eq(schema.user.id, userId))
    .limit(1);

  if (!target) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Usuario no encontrado",
    };
  }

  if (patch.suspended === true) {
    if (target.id === actorUserId || target.isSuperAdmin) {
      return {
        ok: false,
        status: 409,
        code: "cannot_suspend_super_admin",
        message: "No se puede suspender a un Super Admin",
      };
    }
  }

  if (patch.memberId && patch.role) {
    const [m] = await db
      .select({
        id: schema.member.id,
        organizationId: schema.member.organizationId,
      })
      .from(schema.member)
      .where(
        and(
          eq(schema.member.id, patch.memberId),
          eq(schema.member.userId, userId)
        )
      )
      .limit(1);
    if (m) {
      const guard = guardSuperAdminMembershipChange({
        targetIsSuperAdmin: target.isSuperAdmin,
        targetIsActor: target.id === actorUserId,
        membershipOrgId: m.organizationId,
        targetPrimaryOrgId: target.primaryOrganizationId,
        action: "role",
        newRole: patch.role,
      });
      if (!guard.allowed) {
        return {
          ok: false,
          status: 409,
          code: guard.code,
          message:
            "No se puede quitar el rol de propietario en la organización principal del Super Admin",
        };
      }
    }
  }

  if (patch.removeMemberId) {
    const [m] = await db
      .select({
        id: schema.member.id,
        organizationId: schema.member.organizationId,
      })
      .from(schema.member)
      .where(
        and(
          eq(schema.member.id, patch.removeMemberId),
          eq(schema.member.userId, userId)
        )
      )
      .limit(1);
    if (m) {
      const guard = guardSuperAdminMembershipChange({
        targetIsSuperAdmin: target.isSuperAdmin,
        targetIsActor: target.id === actorUserId,
        membershipOrgId: m.organizationId,
        targetPrimaryOrgId: target.primaryOrganizationId,
        action: "remove",
      });
      if (!guard.allowed) {
        return {
          ok: false,
          status: 409,
          code: guard.code,
          message:
            "No puedes quitar la membresía de la organización principal de un Super Admin",
        };
      }
    }
  }

  let suspendedAt = target.suspendedAt;
  if (patch.suspended !== undefined) {
    suspendedAt = patch.suspended ? new Date() : null;
    await db
      .update(schema.user)
      .set({ suspendedAt, updatedAt: new Date() })
      .where(eq(schema.user.id, userId));
    if (patch.suspended) {
      await revokeUserSessions(userId);
    }
  }

  if (patch.memberId && patch.role) {
    await db
      .update(schema.member)
      .set({ role: patch.role })
      .where(
        and(
          eq(schema.member.id, patch.memberId),
          eq(schema.member.userId, userId)
        )
      );
  }

  if (patch.removeMemberId) {
    // Nunca borramos la fila de `user`: se preservan FKs, auditoría y suspensión.
    await db
      .delete(schema.member)
      .where(
        and(
          eq(schema.member.id, patch.removeMemberId),
          eq(schema.member.userId, userId)
        )
      );
    await revokeUserSessions(userId);
  }

  return {
    ok: true,
    user: {
      id: target.id,
      suspendedAt: suspendedAt?.toISOString() ?? null,
    },
  };
}
