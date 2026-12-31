import { createHmac, timingSafeEqual } from "node:crypto";
import { eq, or } from "drizzle-orm";
import { apiError } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import {
  BOT_API_BUDGET,
  BOT_AUTH_FAILURES,
  isBotKeyConfigured,
} from "@/server/bot/auth";
import { markBotSeen } from "@/server/bot/status";

/**
 * Autenticación multi-organización para `/api/brains/*` (espejo de
 * `nea-agent/app/multiorg.py`).
 *
 * Contrato compartido entre repositorios:
 *   credencial(org) = base64url_nopad(HMAC-SHA256(secreto, "vocero:cerebro:v1:{org_id}"))
 *
 * El secreto de despliegue es `BOT_API_KEY` (el mismo que firma el despacho en
 * `src/server/brains/config.ts`), de modo que una sola instancia de Nea en modo
 * multi-organización atiende a todos los tenants con una credencial derivada
 * única por organización y aislamiento estricto.
 */

export const DOMINIO_CREDENCIAL = "vocero:cerebro:v1";

/** Credencial derivada de UNA organización (43 chars base64url sin '='). */
export function credencialDerivada(
  secretoDespliegue: string,
  organizationId: string
): string {
  return createHmac("sha256", secretoDespliegue)
    .update(`${DOMINIO_CREDENCIAL}:${organizationId}`, "utf8")
    .digest("base64url");
}

export function verificarCredencialDerivada(
  secretoDespliegue: string,
  organizationId: string,
  proporcionada: string | null
): boolean {
  if (!secretoDespliegue || !organizationId || !proporcionada) return false;
  const esperada = Buffer.from(
    credencialDerivada(secretoDespliegue, organizationId),
    "utf8"
  );
  const recibida = Buffer.from(proporcionada, "utf8");
  return (
    esperada.length === recibida.length && timingSafeEqual(esperada, recibida)
  );
}

function bearerDe(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth) {
    const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
    if (m?.[1]) return m[1];
  }
  const key = req.headers.get("x-api-key")?.trim();
  return key || null;
}

export type BrainAuthContext = {
  organizationId: string;
  slug: string;
};

/**
 * Valida `Authorization: Bearer <credencial_derivada>` + `X-Vocero-Organization`.
 *
 * - Primero autentica la credencial derivada contra la organización indicada.
 * - Si la credencial no corresponde a esa organización → 401 (nunca 403/404 que
 *   filtre la existencia o estado de otros tenants).
 * - Si la organización está suspendida → 403 `organization_suspended`.
 */
export async function requireBrainAuth(
  req: Request
): Promise<BrainAuthContext | Response> {
  const secret = process.env.BOT_API_KEY ?? "";
  const token = bearerDe(req);
  const orgRef = req.headers.get("x-vocero-organization")?.trim() ?? "";

  const reject = () => {
    const ip = clientIp(req.headers);
    const fails = checkRateLimit(`brain-api-fail:${ip}`, BOT_AUTH_FAILURES);
    return fails.allowed
      ? apiError(401, "unauthorized", "No autorizado")
      : apiError(429, "rate_limited", "Demasiados intentos fallidos");
  };

  if (!isBotKeyConfigured() || !token || !orgRef) {
    return reject();
  }

  const [org] = await getDb()
    .select({
      id: schema.organization.id,
      slug: schema.organization.slug,
      suspendedAt: schema.organization.suspendedAt,
    })
    .from(schema.organization)
    .where(
      or(
        eq(schema.organization.slug, orgRef),
        eq(schema.organization.id, orgRef)
      )
    )
    .limit(1);

  if (!org || !verificarCredencialDerivada(secret, org.id, token)) {
    return reject();
  }

  markBotSeen();

  if (org.suspendedAt) {
    return apiError(
      403,
      "organization_suspended",
      "Esta organización está suspendida"
    );
  }

  const rl = checkRateLimit(`brain-api:${org.id}`, BOT_API_BUDGET);
  if (!rl.allowed) {
    return apiError(429, "rate_limited", "Demasiadas solicitudes");
  }

  return {
    organizationId: org.id,
    slug: org.slug ?? org.id,
  };
}
