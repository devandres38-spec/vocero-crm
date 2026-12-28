import { conCors, errorOAuth, leerFormulario, noExiste, preflight, servidorOAuth } from "@/server/oauth/puerta";
import { revocarTokenPorValor } from "@/server/oauth/servidor";

export const dynamic = "force-dynamic";

/**
 * RFC 7009 — Revocación multi-tenant. Siempre 200, exista o no el token: así
 * no sirve para averiguar qué tokens son válidos. Un refresco desconecta la
 * app entera dentro de su organización.
 */
export async function POST(req: Request) {
  const srv = servidorOAuth();
  if (!srv) return noExiste();
  const f = await leerFormulario(req);
  if (!f?.token) return errorOAuth(400, "invalid_request", "Falta token");
  await revocarTokenPorValor(f.token, f.client_id);
  return conCors(new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } }));
}

export const OPTIONS = preflight;
