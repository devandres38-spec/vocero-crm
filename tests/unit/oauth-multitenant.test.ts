import { afterEach, describe, expect, it, vi } from "vitest";
import { servidorOAuth } from "@/server/oauth/puerta";
import { clientePermitidoEnOrganizacion } from "@/server/oauth/servidor";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("aislamiento multi-tenant en el ciclo de vida OAuth 2.1", () => {
  it("servidorOAuth está activo con API_V1=on sin depender de resolveInstanceOrg single-tenant", () => {
    vi.stubEnv("API_V1", "on");
    vi.stubEnv("APP_BASE_URL", "https://crm.ejemplo.com/app");
    expect(servidorOAuth()).toEqual({ origen: "https://crm.ejemplo.com" });

    vi.stubEnv("API_V1", "off");
    expect(servidorOAuth()).toBeNull();
  });

  it("permite clientes de plataforma (organizationId=null) y clientes de la propia org, pero rechaza clientes de otra org", () => {
    expect(
      clientePermitidoEnOrganizacion({ organizationId: null }, "org_a")
    ).toBe(true);
    expect(
      clientePermitidoEnOrganizacion({ organizationId: null }, "org_b")
    ).toBe(true);
    expect(
      clientePermitidoEnOrganizacion({ organizationId: "org_a" }, "org_a")
    ).toBe(true);
    expect(
      clientePermitidoEnOrganizacion({ organizationId: "org_b" }, "org_a")
    ).toBe(false);
  });
});
