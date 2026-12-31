import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { getAuth, runInternalSignup } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import {
  inspectEmailForAttach,
  reattachOrphanUser,
  rejectionForDisposition,
} from "@/server/admin/reattach";

/**
 * Invitaciones de un solo uso con enlace copiable y expiración (sin SMTP).
 *
 * El token crudo nunca se persiste: en BD solo vive su SHA-256 (`token_hash`).
 * El enlace completo se entrega una única vez al Super Admin al crearlo.
 */

export const INVITE_ROLES = ["owner", "admin", "member"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export const DEFAULT_INVITE_EXPIRY_HOURS = 72;
export const MIN_INVITE_EXPIRY_HOURS = 1;
export const MAX_INVITE_EXPIRY_HOURS = 720;

export function hashInviteToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function generateInviteToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashInviteToken(raw) };
}

export function buildInviteUrl(baseUrl: string, rawToken: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  return `${clean}/invite/${rawToken}`;
}

export type InvitationState =
  | "valid"
  | "expired"
  | "used"
  | "revoked"
  | "organization_suspended";

/** Regla pura del estado efectivo de una invitación. */
export function classifyInvitation(
  inv: { status: string; expiresAt: Date },
  orgSuspendedAt: Date | null,
  now: Date = new Date()
): InvitationState {
  if (orgSuspendedAt) return "organization_suspended";
  if (inv.status === "accepted") return "used";
  if (inv.status === "revoked") return "revoked";
  if (inv.status !== "pending") return "revoked";
  if (inv.expiresAt.getTime() <= now.getTime()) return "expired";
  return "valid";
}

export type CreatedInvitation = {
  id: string;
  organizationId: string;
  email: string;
  role: InviteRole;
  status: string;
  expiresAt: string;
  inviteUrl: string;
};

export async function createInvitation(input: {
  organizationId: string;
  email: string;
  role: InviteRole;
  inviterId: string;
  expiresInHours?: number;
  baseUrl?: string;
}): Promise<
  | { ok: true; data: CreatedInvitation }
  | { ok: false; status: number; code: string; message: string }
> {
  const db = getDb();
  const [org] = await db
    .select({
      id: schema.organization.id,
      suspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.organization)
    .where(eq(schema.organization.id, input.organizationId))
    .limit(1);

  if (!org) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Organización no encontrada",
    };
  }
  if (org.suspendedAt) {
    return {
      ok: false,
      status: 409,
      code: "organization_suspended",
      message: "No se pueden emitir invitaciones para una organización suspendida",
    };
  }

  const email = input.email.trim().toLowerCase();
  const inspection = await inspectEmailForAttach(email);
  if (inspection.exists && inspection.disposition !== "reusable_orphan") {
    return {
      ok: false,
      ...rejectionForDisposition(inspection.disposition),
    };
  }

  const hours = Math.min(
    MAX_INVITE_EXPIRY_HOURS,
    Math.max(
      MIN_INVITE_EXPIRY_HOURS,
      Math.round(input.expiresInHours ?? DEFAULT_INVITE_EXPIRY_HOURS)
    )
  );
  const expiresAt = new Date(Date.now() + hours * 3_600_000);
  const { raw, hash } = generateInviteToken();
  const id = newId("invitation");

  await db.transaction(async (tx) => {
    // Revocar invitaciones pendientes anteriores del mismo correo en esta org.
    await tx
      .update(schema.invitation)
      .set({ status: "revoked" })
      .where(
        and(
          eq(schema.invitation.organizationId, org.id),
          sql`lower(${schema.invitation.email}) = ${email}`,
          eq(schema.invitation.status, "pending")
        )
      );

    await tx.insert(schema.invitation).values({
      id,
      organizationId: org.id,
      email,
      role: input.role,
      status: "pending",
      expiresAt,
      inviterId: input.inviterId,
      tokenHash: hash,
    });
  });

  const base =
    input.baseUrl ?? process.env.APP_BASE_URL ?? "http://localhost:3000";
  return {
    ok: true,
    data: {
      id,
      organizationId: org.id,
      email,
      role: input.role,
      status: "pending",
      expiresAt: expiresAt.toISOString(),
      inviteUrl: buildInviteUrl(base, raw),
    },
  };
}

export async function revokeInvitation(
  invitationId: string
): Promise<boolean> {
  const [updated] = await getDb()
    .update(schema.invitation)
    .set({ status: "revoked" })
    .where(
      and(
        eq(schema.invitation.id, invitationId),
        eq(schema.invitation.status, "pending")
      )
    )
    .returning({ id: schema.invitation.id });
  return Boolean(updated);
}

export type InvitationPreview =
  | {
      valid: true;
      email: string;
      role: InviteRole;
      organizationName: string;
      expiresAt: string;
    }
  | {
      valid: false;
      reason:
        | "not_found"
        | "expired"
        | "used"
        | "revoked"
        | "organization_suspended";
    };

export async function inspectInvitation(
  rawToken: string
): Promise<InvitationPreview> {
  if (!rawToken || rawToken.length < 16 || rawToken.length > 200) {
    return { valid: false, reason: "not_found" };
  }
  const hash = hashInviteToken(rawToken);
  const [row] = await getDb()
    .select({
      status: schema.invitation.status,
      expiresAt: schema.invitation.expiresAt,
      email: schema.invitation.email,
      role: schema.invitation.role,
      orgName: schema.organization.name,
      orgSuspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.invitation)
    .innerJoin(
      schema.organization,
      eq(schema.invitation.organizationId, schema.organization.id)
    )
    .where(eq(schema.invitation.tokenHash, hash))
    .limit(1);

  if (!row) return { valid: false, reason: "not_found" };

  const state = classifyInvitation(
    { status: row.status, expiresAt: row.expiresAt },
    row.orgSuspendedAt
  );
  if (state !== "valid") {
    return { valid: false, reason: state };
  }

  const role: InviteRole =
    row.role === "owner" || row.role === "admin" || row.role === "member"
      ? row.role
      : "owner";

  return {
    valid: true,
    email: row.email,
    role,
    organizationName: row.orgName,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function acceptInvitation(input: {
  rawToken: string;
  name: string;
  password: string;
}): Promise<
  | { ok: true; email: string; organizationId: string; role: InviteRole }
  | { ok: false; status: number; code: string; message: string }
> {
  if (!input.rawToken || input.rawToken.length < 16 || input.rawToken.length > 200) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Enlace de invitación inválido",
    };
  }

  const db = getDb();
  const hash = hashInviteToken(input.rawToken);
  const now = new Date();

  const [row] = await db
    .select({
      id: schema.invitation.id,
      organizationId: schema.invitation.organizationId,
      email: schema.invitation.email,
      role: schema.invitation.role,
      status: schema.invitation.status,
      expiresAt: schema.invitation.expiresAt,
      orgSuspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.invitation)
    .innerJoin(
      schema.organization,
      eq(schema.invitation.organizationId, schema.organization.id)
    )
    .where(eq(schema.invitation.tokenHash, hash))
    .limit(1);

  if (!row) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Enlace de invitación inválido",
    };
  }

  const state = classifyInvitation(
    { status: row.status, expiresAt: row.expiresAt },
    row.orgSuspendedAt,
    now
  );
  if (state !== "valid") {
    const messages: Record<Exclude<InvitationState, "valid">, string> = {
      expired: "Este enlace de invitación ha expirado",
      used: "Este enlace de invitación ya fue utilizado",
      revoked: "Este enlace de invitación fue revocado",
      organization_suspended: "Esta organización está suspendida",
    };
    return {
      ok: false,
      status: 409,
      code: state,
      message: messages[state],
    };
  }

  const email = row.email.trim().toLowerCase();
  const inspection = await inspectEmailForAttach(email);
  if (inspection.exists && inspection.disposition !== "reusable_orphan") {
    return {
      ok: false,
      ...rejectionForDisposition(inspection.disposition),
    };
  }

  // Reclamo atómico de un solo uso: impide condiciones de carrera concurrentes.
  const [claimed] = await db
    .update(schema.invitation)
    .set({ status: "accepted", acceptedAt: now })
    .where(
      and(
        eq(schema.invitation.id, row.id),
        eq(schema.invitation.status, "pending"),
        gt(schema.invitation.expiresAt, now)
      )
    )
    .returning({ id: schema.invitation.id });

  if (!claimed) {
    return {
      ok: false,
      status: 409,
      code: "used",
      message: "Este enlace de invitación ya no está disponible",
    };
  }

  const role: InviteRole =
    row.role === "owner" || row.role === "admin" || row.role === "member"
      ? row.role
      : "owner";

  const restorePending = () =>
    db
      .update(schema.invitation)
      .set({ status: "pending", acceptedAt: null })
      .where(eq(schema.invitation.id, row.id))
      .catch(() => {});

  if (inspection.exists && inspection.disposition === "reusable_orphan") {
    const reattached = await reattachOrphanUser({
      userId: inspection.userId,
      name: input.name,
      password: input.password,
      organizationId: row.organizationId,
      role,
    });
    if (!reattached.ok) {
      await restorePending();
      return reattached;
    }
    await db
      .update(schema.invitation)
      .set({ acceptedUserId: reattached.userId })
      .where(eq(schema.invitation.id, row.id));
    return {
      ok: true,
      email,
      organizationId: row.organizationId,
      role,
    };
  }

  let newUserId: string;
  try {
    const auth = getAuth();
    const res = await runInternalSignup(() =>
      auth.api.signUpEmail({
        body: {
          name: input.name.trim(),
          email,
          password: input.password,
        },
      })
    );
    newUserId = res.user.id;
  } catch (err) {
    await restorePending();
    const msg =
      err instanceof Error ? err.message : "No se pudo crear la cuenta";
    return {
      ok: false,
      status: /exist/i.test(msg) ? 409 : 422,
      code: /exist/i.test(msg) ? "duplicate_email" : "invalid",
      message: msg,
    };
  }

  await db.transaction(async (tx) => {
    await tx.insert(schema.member).values({
      id: newId("member"),
      organizationId: row.organizationId,
      userId: newUserId,
      role,
    });
    await tx
      .update(schema.invitation)
      .set({ acceptedUserId: newUserId })
      .where(eq(schema.invitation.id, row.id));
    await tx
      .update(schema.session)
      .set({ activeOrganizationId: row.organizationId })
      .where(eq(schema.session.userId, newUserId));
  });

  return {
    ok: true,
    email,
    organizationId: row.organizationId,
    role,
  };
}
