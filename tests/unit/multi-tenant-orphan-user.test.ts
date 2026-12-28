import { describe, expect, it } from "vitest";
import { classifyExistingUserForReattach } from "@/server/admin/reattach";
import {
  guardOrganizationSuspension,
  guardSuperAdminMembershipChange,
} from "@/server/admin/tenants";

describe("reutilización segura de usuarios huérfanos sin borrado destructivo", () => {
  it("permite re-vincular únicamente cuentas sin membresías, activas y no Super Admin", () => {
    expect(
      classifyExistingUserForReattach({
        isSuperAdmin: false,
        suspendedAt: null,
        membershipCount: 0,
      })
    ).toBe("reusable_orphan");
  });

  it("bloquea cuentas suspendidas aunque ya no tengan membresías (preserva restricción de suspensión)", () => {
    expect(
      classifyExistingUserForReattach({
        isSuperAdmin: false,
        suspendedAt: new Date("2026-12-27T10:00:00Z"),
        membershipCount: 0,
      })
    ).toBe("suspended");
  });

  it("bloquea usuarios con membresías activas en cualquier organización", () => {
    expect(
      classifyExistingUserForReattach({
        isSuperAdmin: false,
        suspendedAt: null,
        membershipCount: 1,
      })
    ).toBe("active_member");
  });

  it("bloquea cuentas Super Admin independientemente de sus membresías", () => {
    expect(
      classifyExistingUserForReattach({
        isSuperAdmin: true,
        suspendedAt: null,
        membershipCount: 0,
      })
    ).toBe("super_admin");
  });
});

describe("protección anti-autobloqueo de la organización principal del Super Admin", () => {
  it("impide que el Super Admin suspenda su propia organización principal", () => {
    const res = guardOrganizationSuspension({
      targetOrgId: "org_sa",
      actorPrimaryOrgId: "org_sa",
      actorIsMemberOfTarget: true,
      isAnySuperAdminPrimaryOrg: true,
    });
    expect(res).toEqual({
      allowed: false,
      code: "cannot_suspend_own_organization",
    });
  });

  it("impide suspender una organización donde el Super Admin actor es miembro activo", () => {
    const res = guardOrganizationSuspension({
      targetOrgId: "org_other",
      actorPrimaryOrgId: "org_sa",
      actorIsMemberOfTarget: true,
      isAnySuperAdminPrimaryOrg: false,
    });
    expect(res).toEqual({
      allowed: false,
      code: "cannot_suspend_own_organization",
    });
  });

  it("impide suspender la organización principal de otro Super Admin", () => {
    const res = guardOrganizationSuspension({
      targetOrgId: "org_sa2",
      actorPrimaryOrgId: "org_sa1",
      actorIsMemberOfTarget: false,
      isAnySuperAdminPrimaryOrg: true,
    });
    expect(res).toEqual({
      allowed: false,
      code: "cannot_suspend_super_admin_organization",
    });
  });

  it("permite suspender una organización cliente normal", () => {
    const res = guardOrganizationSuspension({
      targetOrgId: "org_tenant",
      actorPrimaryOrgId: "org_sa",
      actorIsMemberOfTarget: false,
      isAnySuperAdminPrimaryOrg: false,
    });
    expect(res).toEqual({ allowed: true });
  });

  it("impide quitar la membresía principal o degradar el rol owner de un Super Admin", () => {
    expect(
      guardSuperAdminMembershipChange({
        targetIsSuperAdmin: true,
        targetIsActor: true,
        membershipOrgId: "org_sa",
        targetPrimaryOrgId: "org_sa",
        action: "remove",
      })
    ).toEqual({ allowed: false, code: "cannot_remove_own_membership" });

    expect(
      guardSuperAdminMembershipChange({
        targetIsSuperAdmin: true,
        targetIsActor: true,
        membershipOrgId: "org_sa",
        targetPrimaryOrgId: "org_sa",
        action: "role",
        newRole: "member",
      })
    ).toEqual({ allowed: false, code: "cannot_demote_super_admin_owner" });

    expect(
      guardSuperAdminMembershipChange({
        targetIsSuperAdmin: false,
        targetIsActor: false,
        membershipOrgId: "org_tenant",
        targetPrimaryOrgId: null,
        action: "remove",
      })
    ).toEqual({ allowed: true });
  });
});
