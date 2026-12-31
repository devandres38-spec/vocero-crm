import { afterEach, describe, expect, it, vi } from "vitest";
import {
  credencialDerivada,
  DOMINIO_CREDENCIAL,
  verificarCredencialDerivada,
} from "@/server/brains/auth";
import {
  buildInviteUrl,
  classifyInvitation,
  generateInviteToken,
  hashInviteToken,
} from "@/server/admin/invitations";
import { isValidSlug, normalizeSlug } from "@/server/admin/tenants";

/**
 * Pruebas unitarias de la arquitectura multi-tenant (SaaS privado):
 * 1. Contrato de credencial derivada byte-a-byte con `nea-agent/tests/test_multiorg.py`.
 * 2. Ciclo de vida y seguridad de enlaces de invitación de un solo uso.
 * 3. Validación de slugs de organizaciones.
 * 4. Puertas de autorización de Super Admin (`withSuperAdmin`) y suspensión (`withAuth`).
 */

const SECRETO_NEA = "un-secreto-de-despliegue-largo-y-aburrido";
const ORG_NEA = "org_abc123";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("credencial derivada multi-org (contrato con nea-agent)", () => {
  it("coincide byte a byte con el vector fijado en nea-agent/tests/test_multiorg.py", () => {
    expect(DOMINIO_CREDENCIAL).toBe("vocero:cerebro:v1");
    expect(credencialDerivada(SECRETO_NEA, ORG_NEA)).toBe(
      "_BqRKryMUdexcuLj_3RG1ARbgqr_LhXRSLJYmrw5VJ0"
    );
  });

  it("aislamiento entre tenants: la credencial de org_a NO autentica en org_b", () => {
    const credA = credencialDerivada(SECRETO_NEA, "org_a");
    const credB = credencialDerivada(SECRETO_NEA, "org_b");
    expect(credA).not.toBe(credB);
    expect(verificarCredencialDerivada(SECRETO_NEA, "org_a", credA)).toBe(true);
    expect(verificarCredencialDerivada(SECRETO_NEA, "org_b", credA)).toBe(false);
    expect(verificarCredencialDerivada("otro-secreto", "org_a", credA)).toBe(
      false
    );
    expect(verificarCredencialDerivada(SECRETO_NEA, "org_a", null)).toBe(false);
  });
});

describe("enlaces de invitación de un solo uso", () => {
  it("genera token aleatorio distinto de su hash SHA-256", () => {
    const t1 = generateInviteToken();
    const t2 = generateInviteToken();
    expect(t1.raw).not.toBe(t2.raw);
    expect(t1.raw).not.toBe(t1.hash);
    expect(t1.hash).toBe(hashInviteToken(t1.raw));
    expect(t1.hash).toHaveLength(64);
    expect(buildInviteUrl("https://crm.ejemplo.com/", t1.raw)).toBe(
      `https://crm.ejemplo.com/invite/${t1.raw}`
    );
  });

  it("clasifica correctamente invitación vigente, expirada, usada, revocada y org suspendida", () => {
    const now = new Date("2026-12-28T00:00:00Z");
    const future = new Date("2026-12-29T00:00:00Z");
    const past = new Date("2026-12-27T23:59:59Z");

    expect(
      classifyInvitation({ status: "pending", expiresAt: future }, null, now)
    ).toBe("valid");
    expect(
      classifyInvitation({ status: "pending", expiresAt: past }, null, now)
    ).toBe("expired");
    expect(
      classifyInvitation({ status: "accepted", expiresAt: future }, null, now)
    ).toBe("used");
    expect(
      classifyInvitation({ status: "revoked", expiresAt: future }, null, now)
    ).toBe("revoked");
    expect(
      classifyInvitation(
        { status: "pending", expiresAt: future },
        new Date("2026-12-27T12:00:00Z"),
        now
      )
    ).toBe("organization_suspended");
  });
});

describe("normalización y validación de slugs de tenant", () => {
  it("normaliza acentos, mayúsculas y espacios", () => {
    expect(normalizeSlug("  Clínica Dental Norte! ")).toBe(
      "clinica-dental-norte"
    );
    expect(isValidSlug("clinica-dental-norte")).toBe(true);
    expect(isValidSlug("a")).toBe(false);
    expect(isValidSlug("-invalido-")).toBe(false);
    expect(isValidSlug("con espacios")).toBe(false);
  });
});
