import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  authUser: null as { id: string } | null,
  dbUser: null as {
    id: string;
    email: string;
    name: string;
    isSuperAdmin: boolean;
    suspendedAt: Date | null;
  } | null,
  membership: null as {
    organizationId: string;
    role: string;
    organizationSuspendedAt: Date | null;
  } | null,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

vi.mock("@/lib/auth/leer-sesion", () => ({
  leerSesion: async () =>
    state.authUser
      ? { user: state.authUser, session: { activeOrganizationId: null } }
      : null,
}));

vi.mock("@/server/auth/on-signup", () => ({
  resolveMembership: async () => state.membership,
  isOrganizationActive: async () => true,
}));

vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (state.dbUser ? [state.dbUser] : []),
        }),
      }),
    }),
  }),
}));

import { withAuth } from "@/lib/api";
import { withSuperAdmin } from "@/lib/auth/super-admin";

describe("autorización server-side: Super Admin vs Tenant vs Suspendido", () => {
  it("withSuperAdmin: sin sesión → 401", async () => {
    state.authUser = null;
    state.dbUser = null;
    const handler = withSuperAdmin(async () => Response.json({ ok: true }));
    const res = await handler();
    expect(res.status).toBe(401);
  });

  it("withSuperAdmin: propietario de tenant (no Super Admin) → 403", async () => {
    state.authUser = { id: "usr_owner" };
    state.dbUser = {
      id: "usr_owner",
      email: "owner@tenant-a.test",
      name: "Owner A",
      isSuperAdmin: false,
      suspendedAt: null,
    };
    const handler = withSuperAdmin(async () => Response.json({ ok: true }));
    const res = await handler();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden");
  });

  it("withSuperAdmin: Super Admin suspendido → 403", async () => {
    state.authUser = { id: "usr_sa" };
    state.dbUser = {
      id: "usr_sa",
      email: "sa@plataforma.test",
      name: "Super Admin",
      isSuperAdmin: true,
      suspendedAt: new Date("2026-12-27T00:00:00Z"),
    };
    const handler = withSuperAdmin(async () => Response.json({ ok: true }));
    const res = await handler();
    expect(res.status).toBe(403);
  });

  it("withSuperAdmin: Super Admin activo sin organización tenant → 200", async () => {
    state.authUser = { id: "usr_sa" };
    state.dbUser = {
      id: "usr_sa",
      email: "sa@plataforma.test",
      name: "Super Admin",
      isSuperAdmin: true,
      suspendedAt: null,
    };
    state.membership = null;
    const handler = withSuperAdmin(async (admin) =>
      Response.json({ email: admin.email })
    );
    const res = await handler();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: "sa@plataforma.test" });
  });

  it("withAuth: usuario suspendido → 403 account_suspended", async () => {
    state.authUser = { id: "usr_1" };
    state.dbUser = {
      id: "usr_1",
      email: "u@tenant.test",
      name: "U",
      isSuperAdmin: false,
      suspendedAt: new Date("2026-12-27T00:00:00Z"),
    };
    state.membership = {
      organizationId: "org_a",
      role: "owner",
      organizationSuspendedAt: null,
    };
    const handler = withAuth(async () => Response.json({ ok: true }));
    const res = await handler();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("account_suspended");
  });

  it("withAuth: organización suspendida → 403 organization_suspended", async () => {
    state.authUser = { id: "usr_1" };
    state.dbUser = {
      id: "usr_1",
      email: "u@tenant.test",
      name: "U",
      isSuperAdmin: false,
      suspendedAt: null,
    };
    state.membership = {
      organizationId: "org_a",
      role: "owner",
      organizationSuspendedAt: new Date("2026-12-27T00:00:00Z"),
    };
    const handler = withAuth(async () => Response.json({ ok: true }));
    const res = await handler();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("organization_suspended");
  });

  it("withAuth: usuario y organización activos → 200 con su organizationId", async () => {
    state.authUser = { id: "usr_1" };
    state.dbUser = {
      id: "usr_1",
      email: "u@tenant.test",
      name: "U",
      isSuperAdmin: false,
      suspendedAt: null,
    };
    state.membership = {
      organizationId: "org_a",
      role: "owner",
      organizationSuspendedAt: null,
    };
    const handler = withAuth(async (session) =>
      Response.json({ org: session.organizationId, role: session.role })
    );
    const res = await handler();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ org: "org_a", role: "owner" });
  });
});
