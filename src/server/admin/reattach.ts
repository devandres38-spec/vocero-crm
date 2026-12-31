import { and, count, eq, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { closeStreamsForUser } from "@/server/events/bus";

/**
 * Reutilización no destructiva de cuentas huérfanas (0 membresías).
 *
 * Al quitar a alguien de una organización nunca se borra su fila en `user`:
 * así se conservan la integridad referencial (`conversation_note`,
 * `lead_stage_event`, `invitation`, `api_key`), la trazabilidad histórica y el
 * estado de suspensión (`user.suspended_at`). Solo una cuenta sin membresías,
 * no suspendida y no Super Admin puede re-vincularse con nueva contraseña.
 */

export type ExistingUserDisposition =
  | "reusable_orphan"
  | "suspended"
  | "active_member"
  | "super_admin";

export function classifyExistingUserForReattach(existing: {
  isSuperAdmin: boolean;
  suspendedAt: Date | null;
  membershipCount: number;
}): ExistingUserDisposition {
  if (existing.isSuperAdmin) return "super_admin";
  if (existing.suspendedAt !== null) return "suspended";
  if (existing.membershipCount > 0) return "active_member";
  return "reusable_orphan";
}

export type EmailAttachInspection =
  | { exists: false }
  | {
      exists: true;
      userId: string;
      disposition: ExistingUserDisposition;
    };

export async function inspectEmailForAttach(
  rawEmail: string
): Promise<EmailAttachInspection> {
  const db = getDb();
  const email = rawEmail.trim().toLowerCase();
  const [u] = await db
    .select({
      id: schema.user.id,
      isSuperAdmin: schema.user.isSuperAdmin,
      suspendedAt: schema.user.suspendedAt,
    })
    .from(schema.user)
    .where(sql`lower(${schema.user.email}) = ${email}`)
    .limit(1);

  if (!u) return { exists: false };

  const [m] = await db
    .select({ n: count() })
    .from(schema.member)
    .where(eq(schema.member.userId, u.id));

  return {
    exists: true,
    userId: u.id,
    disposition: classifyExistingUserForReattach({
      isSuperAdmin: u.isSuperAdmin,
      suspendedAt: u.suspendedAt,
      membershipCount: Number(m?.n ?? 0),
    }),
  };
}

export function rejectionForDisposition(
  disposition: Exclude<ExistingUserDisposition, "reusable_orphan">
): { status: number; code: string; message: string } {
  switch (disposition) {
    case "suspended":
      return {
        status: 409,
        code: "user_suspended",
        message:
          "Esa cuenta está suspendida y no puede reutilizarse sin reactivarla antes",
      };
    case "super_admin":
      return {
        status: 409,
        code: "duplicate_email",
        message: "Ese correo pertenece a una cuenta de Super Admin",
      };
    case "active_member":
      return {
        status: 409,
        code: "duplicate_email",
        message: "Ya existe una cuenta activa con ese correo",
      };
  }
}

/**
 * Re-vincula de forma atómica una cuenta huérfana a una organización,
 * actualizando nombre y contraseña con el hasher nativo de Better Auth.
 */
export async function reattachOrphanUser(input: {
  userId: string;
  name: string;
  password: string;
  organizationId: string;
  role: "owner" | "admin" | "member";
}): Promise<
  | { ok: true; userId: string }
  | { ok: false; status: number; code: string; message: string }
> {
  const passwordHash = await hashPassword(input.password);
  const db = getDb();
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const [u] = await tx
      .select({
        id: schema.user.id,
        isSuperAdmin: schema.user.isSuperAdmin,
        suspendedAt: schema.user.suspendedAt,
      })
      .from(schema.user)
      .where(eq(schema.user.id, input.userId))
      .for("update")
      .limit(1);

    if (!u) {
      return {
        ok: false as const,
        status: 404,
        code: "not_found",
        message: "Cuenta no encontrada",
      };
    }

    const [m] = await tx
      .select({ n: count() })
      .from(schema.member)
      .where(eq(schema.member.userId, u.id));

    const disposition = classifyExistingUserForReattach({
      isSuperAdmin: u.isSuperAdmin,
      suspendedAt: u.suspendedAt,
      membershipCount: Number(m?.n ?? 0),
    });

    if (disposition !== "reusable_orphan") {
      return {
        ok: false as const,
        ...rejectionForDisposition(disposition),
      };
    }

    await tx
      .update(schema.user)
      .set({ name: input.name.trim(), updatedAt: now })
      .where(eq(schema.user.id, u.id));

    const [updatedAccount] = await tx
      .update(schema.account)
      .set({ password: passwordHash, updatedAt: now })
      .where(
        and(
          eq(schema.account.userId, u.id),
          eq(schema.account.providerId, "credential")
        )
      )
      .returning({ id: schema.account.id });

    if (!updatedAccount) {
      await tx.insert(schema.account).values({
        id: newId("account"),
        accountId: u.id,
        providerId: "credential",
        userId: u.id,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
    }

    await tx.insert(schema.member).values({
      id: newId("member"),
      organizationId: input.organizationId,
      userId: u.id,
      role: input.role,
    });

    await tx
      .delete(schema.session)
      .where(eq(schema.session.userId, u.id));

    return { ok: true as const, userId: u.id };
  });

  if (result.ok) {
    closeStreamsForUser(result.userId);
  }
  return result;
}
