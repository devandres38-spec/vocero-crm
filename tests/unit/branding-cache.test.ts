import { describe, expect, it, vi } from "vitest";

const { getBrandingContext, getSessionOrNull } = vi.hoisted(() => ({
  getBrandingContext: vi.fn(),
  getSessionOrNull: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ getSessionOrNull }));
vi.mock("@/server/branding", () => ({
  getBrandingContext,
  getBranding: async (orgId?: string) =>
    (await getBrandingContext(orgId)).branding,
}));
vi.mock("@/server/whatsapp/media", () => ({ readMediaFile: vi.fn() }));

import { DEFAULT_BRANDING } from "@/lib/branding";
import { GET as getFavicon } from "@/app/api/branding/favicon/route";
import { GET as getAppIcon } from "@/app/api/branding/app-icon/route";
import { GET as getSettingsBranding } from "@/app/api/settings/branding/route";

describe("aislamiento de caché HTTP para branding multi-tenant", () => {
  it("favicon responde Cache-Control: private y Vary: Cookie para evitar contaminación entre tenants", async () => {
    getSessionOrNull.mockResolvedValue({
      userId: "u_1",
      organizationId: "org_a",
      role: "owner",
    });
    getBrandingContext.mockResolvedValue({
      organizationId: "org_a",
      branding: { ...DEFAULT_BRANDING, name: "Tenant A" },
    });

    const withVersion = await getFavicon(
      new Request("http://localhost:3000/api/branding/favicon?v=123")
    );
    expect(withVersion.status).toBe(200);
    expect(withVersion.headers.get("cache-control")).toMatch(/^private,/);
    expect(withVersion.headers.get("cache-control")).not.toContain("public");
    expect(withVersion.headers.get("vary")).toContain("Cookie");
    expect(getBrandingContext).toHaveBeenCalledWith("org_a");

    const withoutVersion = await getFavicon(
      new Request("http://localhost:3000/api/branding/favicon")
    );
    expect(withoutVersion.headers.get("cache-control")).toMatch(/^private,/);
    expect(withoutVersion.headers.get("vary")).toContain("Cookie");
  });

  it("app-icon propaga session.organizationId y responde Cache-Control: private + Vary: Cookie", async () => {
    getSessionOrNull.mockResolvedValue({
      userId: "u_2",
      organizationId: "org_b",
      role: "owner",
    });
    getBrandingContext.mockResolvedValue({
      organizationId: "org_b",
      branding: { ...DEFAULT_BRANDING, name: "Tenant B" },
    });

    const res = await getAppIcon(
      new Request("http://localhost:3000/api/branding/app-icon?size=192&v=g1")
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/^private,/);
    expect(res.headers.get("cache-control")).not.toContain("public");
    expect(res.headers.get("vary")).toContain("Cookie");
    expect(getBrandingContext).toHaveBeenCalledWith("org_b");
  });

  it("GET /api/settings/branding responde Cache-Control: private y Vary: Cookie", async () => {
    getSessionOrNull.mockResolvedValue({
      userId: "u_1",
      organizationId: "org_a",
      role: "owner",
    });
    getBrandingContext.mockResolvedValue({
      organizationId: "org_a",
      branding: { ...DEFAULT_BRANDING, name: "Tenant A" },
    });

    const res = await getSettingsBranding();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/^private,/);
    expect(res.headers.get("vary")).toContain("Cookie");
  });
});
