import { checkRateLimit } from "@/lib/rate-limit";
import {
  conCors,
  errorOAuth,
  ipDe,
  leerFormulario,
  noExiste,
  preflight,
  servidorOAuth,
} from "@/server/oauth/puerta";
import {
  canjearCodigo,
  refrescar,
  resolverClienteDeToken,
  tokenPorValor,
} from "@/server/oauth/servidor";

export const dynamic = "force-dynamic";

/**
 * Endpoint de token multi-tenant: canjea el código (con PKCE) o rota un
 * refresco resolviendo la organización estrictamente desde el token firmado
 * en BD y validando que `client_id` pertenezca al grant.
 */
export async function POST(req: Request) {
  const srv = servidorOAuth();
  if (!srv) return noExiste();
  const f = await leerFormulario(req);
  if (!f) return errorOAuth(400, "invalid_request", "Cuerpo ilegible");

  if (!f.client_id) {
    return errorOAuth(401, "invalid_client", "Falta client_id");
  }
  const limite = checkRateLimit(`oauth_token:${f.client_id}:${ipDe(req)}`, {
    windowMs: 60_000,
    max: 30,
  });
  if (!limite.allowed) {
    return errorOAuth(
      429,
      "slow_down",
      "Demasiadas peticiones de token; espera un minuto"
    );
  }

  let r: Awaited<ReturnType<typeof canjearCodigo>>;
  if (f.grant_type === "authorization_code") {
    if (!f.code || !f.redirect_uri || !f.code_verifier) {
      return errorOAuth(
        400,
        "invalid_request",
        "Faltan code, redirect_uri o code_verifier"
      );
    }
    const fila = await tokenPorValor(f.code, "code");
    if (!fila) {
      return errorOAuth(400, "invalid_grant", "Código desconocido");
    }
    const resolvedClientId = resolverClienteDeToken(
      fila.token.organizationId,
      f.client_id
    );
    if (!resolvedClientId || fila.grant.clientId !== resolvedClientId) {
      return errorOAuth(
        401,
        "invalid_client",
        "client_id no corresponde a esta autorización"
      );
    }
    r = await canjearCodigo({
      organizationId: fila.token.organizationId,
      clientId: resolvedClientId,
      code: f.code,
      redirectUri: f.redirect_uri,
      verifier: f.code_verifier,
    });
  } else if (f.grant_type === "refresh_token") {
    if (!f.refresh_token) {
      return errorOAuth(400, "invalid_request", "Falta refresh_token");
    }
    const fila = await tokenPorValor(f.refresh_token, "refresh");
    if (!fila) {
      return errorOAuth(400, "invalid_grant", "Refresh token desconocido");
    }
    const resolvedClientId = resolverClienteDeToken(
      fila.token.organizationId,
      f.client_id
    );
    if (!resolvedClientId || fila.grant.clientId !== resolvedClientId) {
      return errorOAuth(
        401,
        "invalid_client",
        "client_id no corresponde a esta autorización"
      );
    }
    r = await refrescar({
      organizationId: fila.token.organizationId,
      clientId: resolvedClientId,
      refresh: f.refresh_token,
      scope: f.scope,
    });
  } else {
    return errorOAuth(
      400,
      "unsupported_grant_type",
      "grant_type admitidos: authorization_code y refresh_token"
    );
  }

  if ("error" in r) {
    console.info(
      `[oauth] token rechazado (${f.grant_type}) ${f.client_id}: ${r.descripcion}`
    );
    return errorOAuth(400, r.error, r.descripcion);
  }
  return conCors(
    Response.json(r, {
      headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
    })
  );
}

export const OPTIONS = preflight;
