import { apiError } from "@/lib/api";
import { isMockEnabled } from "@/lib/env";
import { pensarPorElCerebro } from "@/server/bot/llm-proxy";
import { requireBrainAuth } from "@/server/brains/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Proxy OpenAI-compatible multi-organización (`POST /api/brains/llm/{ruta}`).
 *
 * Usa exclusivamente la llave de IA del tenant (`Ajustes → IA`) en producción,
 * evitando cobrarle a la plataforma el consumo de otros tenants.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ ruta: string[] }> }
) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const { ruta } = await params;
  const r = await pensarPorElCerebro({
    organizationId: auth.organizationId,
    ruta: ruta.map(encodeURIComponent).join("/"),
    cuerpoCrudo: await req.text(),
    contentType: req.headers.get("content-type"),
    allowEnvFallback: isMockEnabled(),
  });
  if (!r.ok) return apiError(r.status, r.code, r.message);
  return new Response(r.cuerpo, {
    status: r.status,
    headers: { "Content-Type": r.contentType },
  });
}
