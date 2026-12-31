import { describe, expect, it, vi } from "vitest";
import {
  classifyClaimFallback,
  REPLY_CLAIM_LEASE_MS,
  shouldReleaseClaimOnError,
} from "@/server/brains/idempotency";
import { IaPausadaEnEnvio, SendError } from "@/server/inbox/send";

describe("idempotencia atómica de POST /api/brains/messages", () => {
  it("detecta un despacho ya respondido y devuelve su messageId para deduplicación", () => {
    expect(
      classifyClaimFallback({
        replyMessageId: "msg_existing_1",
        replyClaimedAt: null,
      })
    ).toEqual({
      status: "already_replied",
      messageId: "msg_existing_1",
    });
  });

  it("reporta in_progress cuando otro worker tiene el lease activo sin haber completado", () => {
    expect(
      classifyClaimFallback({
        replyMessageId: null,
        replyClaimedAt: new Date(),
      })
    ).toEqual({ status: "in_progress" });
    expect(REPLY_CLAIM_LEASE_MS).toBeGreaterThanOrEqual(30_000);
  });

  it("reporta not_found cuando la fila de despacho no existe", () => {
    expect(classifyClaimFallback(undefined)).toEqual({ status: "not_found" });
  });

  it("libera el lease SOLO ante fallos deterministas previos al envío externo", () => {
    expect(shouldReleaseClaimOnError(new IaPausadaEnEnvio())).toBe(true);
    expect(
      shouldReleaseClaimOnError(new SendError("window_closed", "Fuera de ventana"))
    ).toBe(true);
    expect(
      shouldReleaseClaimOnError(new SendError("message_limit", "Tope"))
    ).toBe(true);
    expect(
      shouldReleaseClaimOnError(new SendError("text_too_long", "Largo"))
    ).toBe(true);
    expect(
      shouldReleaseClaimOnError(new SendError("sandbox_violation", "Sandbox"))
    ).toBe(true);
    expect(
      shouldReleaseClaimOnError(new SendError("not_connected", "Canal desconectado"))
    ).toBe(true);
  });

  it("mantiene el lease ante fallos ambiguos de red o proveedor para evitar envíos duplicados", () => {
    expect(
      shouldReleaseClaimOnError(new SendError("meta_error", "502 Upstream"))
    ).toBe(false);
    expect(shouldReleaseClaimOnError(new Error("ETIMEDOUT"))).toBe(false);
    expect(shouldReleaseClaimOnError("unexpected")).toBe(false);
  });
});

vi.mock("@/server/brains/auth", () => ({
  requireBrainAuth: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  getDb: vi.fn(),
  schema: {
    conversation: {
      organizationId: "organization_id",
      id: "id",
      aiEnabled: "ai_enabled",
      handoffAt: "handoff_at",
      isTest: "is_test",
    },
  },
}));
vi.mock("@/server/dispatch/outbox", () => ({
  despachoDe: vi.fn(),
  despachoSuperado: vi.fn(),
}));
vi.mock("@/server/inbox/send", async (orig) => {
  const actual = await orig<typeof import("@/server/inbox/send")>();
  return { ...actual, sendText: vi.fn() };
});
vi.mock("@/server/lab/sandbox", () => ({
  guardarRespuestaDePrueba: vi.fn(),
}));
vi.mock("@/server/brains/idempotency", async (orig) => {
  const actual = await orig<typeof import("@/server/brains/idempotency")>();
  return {
    ...actual,
    claimDispatchReply: vi.fn(),
    completeDispatchReply: vi.fn(),
    releaseDispatchReplyClaim: vi.fn(),
  };
});

describe("route handler POST /api/brains/messages con idempotencia", () => {
  it("devuelve messageId deduplicado sin volver a llamar a sendText", async () => {
    const { requireBrainAuth } = await import("@/server/brains/auth");
    const { getDb } = await import("@/lib/db");
    const { despachoDe, despachoSuperado } = await import(
      "@/server/dispatch/outbox"
    );
    const { sendText } = await import("@/server/inbox/send");
    const { claimDispatchReply } = await import("@/server/brains/idempotency");

    vi.mocked(requireBrainAuth).mockResolvedValue({
      organizationId: "org_1",
      slug: "org-1",
    });
    vi.mocked(getDb).mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              { aiEnabled: true, handoffAt: null, isTest: false },
            ],
          }),
        }),
      }),
    } as never);
    vi.mocked(despachoDe).mockResolvedValue({
      id: "dsp_1",
      organizationId: "org_1",
      conversationId: "cv_1",
      status: "entregado",
    } as never);
    vi.mocked(despachoSuperado).mockResolvedValue(false);
    vi.mocked(claimDispatchReply).mockResolvedValue({
      status: "already_replied",
      messageId: "msg_prev_99",
    });

    const { POST } = await import("@/app/api/brains/messages/route");
    const res = await POST(
      new Request("http://localhost:3000/api/brains/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dispatchId: "dsp_1",
          conversationId: "cv_1",
          text: "Hola",
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      messageId: "msg_prev_99",
      deduplicated: true,
    });
    expect(sendText).not.toHaveBeenCalled();
  });

  it("devuelve 409 reply_in_progress ante concurrencia simultánea sobre el mismo dispatch", async () => {
    const { requireBrainAuth } = await import("@/server/brains/auth");
    const { getDb } = await import("@/lib/db");
    const { despachoDe, despachoSuperado } = await import(
      "@/server/dispatch/outbox"
    );
    const { sendText } = await import("@/server/inbox/send");
    const { claimDispatchReply } = await import("@/server/brains/idempotency");

    vi.mocked(requireBrainAuth).mockResolvedValue({
      organizationId: "org_1",
      slug: "org-1",
    });
    vi.mocked(getDb).mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              { aiEnabled: true, handoffAt: null, isTest: false },
            ],
          }),
        }),
      }),
    } as never);
    vi.mocked(despachoDe).mockResolvedValue({
      id: "dsp_2",
      organizationId: "org_1",
      conversationId: "cv_1",
      status: "entregado",
    } as never);
    vi.mocked(despachoSuperado).mockResolvedValue(false);
    vi.mocked(claimDispatchReply).mockResolvedValue({
      status: "in_progress",
    });

    const { POST } = await import("@/app/api/brains/messages/route");
    const res = await POST(
      new Request("http://localhost:3000/api/brains/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dispatchId: "dsp_2",
          conversationId: "cv_1",
          text: "Hola concurrente",
        }),
      })
    );

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("reply_in_progress");
    expect(sendText).not.toHaveBeenCalled();
  });

  it("reintento de un dispatch ya respondido devuelve 200 deduplicated incluso si la IA fue pausada después", async () => {
    const { requireBrainAuth } = await import("@/server/brains/auth");
    const { getDb } = await import("@/lib/db");
    const { despachoDe } = await import("@/server/dispatch/outbox");
    const { sendText } = await import("@/server/inbox/send");

    vi.mocked(requireBrainAuth).mockResolvedValue({
      organizationId: "org_1",
      slug: "org-1",
    });
    vi.mocked(getDb).mockReturnValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              { aiEnabled: false, handoffAt: new Date(), isTest: false },
            ],
          }),
        }),
      }),
    } as never);
    vi.mocked(despachoDe).mockResolvedValue({
      id: "dsp_done",
      organizationId: "org_1",
      conversationId: "cv_1",
      status: "entregado",
      replyMessageId: "msg_already_sent",
    } as never);

    const { POST } = await import("@/app/api/brains/messages/route");
    const res = await POST(
      new Request("http://localhost:3000/api/brains/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          dispatchId: "dsp_done",
          conversationId: "cv_1",
          text: "Reintento tardío",
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      messageId: "msg_already_sent",
      deduplicated: true,
    });
    expect(sendText).not.toHaveBeenCalled();
  });
});
