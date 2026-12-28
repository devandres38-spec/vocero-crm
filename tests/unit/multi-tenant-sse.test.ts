import { describe, expect, it, vi } from "vitest";
import {
  closeStreamsForOrganization,
  closeStreamsForUser,
  registerStream,
} from "@/server/events/bus";

describe("cierre inmediato de streams SSE por suspensión", () => {
  it("closeStreamsForUser cierra solo streams de ese usuario", () => {
    const closeA = vi.fn();
    const closeB = vi.fn();
    const u1 = registerStream({ userId: "usr_a", organizationId: "org_1" }, closeA);
    const u2 = registerStream({ userId: "usr_b", organizationId: "org_1" }, closeB);
    expect(closeStreamsForUser("usr_a")).toBe(1);
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(closeB).not.toHaveBeenCalled();
    // Segunda llamada es idempotente (ya cerrado y desregistrado).
    expect(closeStreamsForUser("usr_a")).toBe(0);
    u1();
    u2();
  });

  it("closeStreamsForOrganization cierra todos los streams de esa org sin afectar otras orgs", () => {
    const closeOrg1A = vi.fn();
    const closeOrg1B = vi.fn();
    const closeOrg2 = vi.fn();
    const u1 = registerStream({ userId: "usr_1", organizationId: "org_1" }, closeOrg1A);
    const u2 = registerStream({ userId: "usr_2", organizationId: "org_1" }, closeOrg1B);
    const u3 = registerStream({ userId: "usr_3", organizationId: "org_2" }, closeOrg2);
    expect(closeStreamsForOrganization("org_1")).toBe(2);
    expect(closeOrg1A).toHaveBeenCalledTimes(1);
    expect(closeOrg1B).toHaveBeenCalledTimes(1);
    expect(closeOrg2).not.toHaveBeenCalled();
    u1();
    u2();
    u3();
  });
});
