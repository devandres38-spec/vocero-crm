import { afterEach, describe, expect, it, vi } from "vitest";
import { isPublicSignupAllowed } from "@/server/auth/registration";

/** SaaS privado multi-tenant: el registro público está siempre deshabilitado. */

afterEach(() => vi.unstubAllEnvs());

describe("registro público deshabilitado (SaaS privado)", () => {
  it("instancia vacía → registro público cerrado", async () => {
    vi.stubEnv("ALLOW_SIGNUP", "");
    expect(await isPublicSignupAllowed()).toBe(false);
  });

  it("incluso con ALLOW_SIGNUP=true → permanece cerrado", async () => {
    vi.stubEnv("ALLOW_SIGNUP", "true");
    expect(await isPublicSignupAllowed()).toBe(false);
  });
});
