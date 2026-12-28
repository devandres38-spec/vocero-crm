import { getSessionOrNull } from "@/lib/auth/session";
import { parseAppIconParams } from "@/lib/pwa";
import { appIconResponse } from "@/server/app-icon";

export const dynamic = "force-dynamic";

/**
 * 048 — El icono PNG de la app instalada (`?size=180|192|512`,
 * `&purpose=maskable`, `&v=` de caché). En modo multi-tenant usa la marca de
 * la organización de la sesión activa (o default sin sesión) y se sirve con
 * `Cache-Control: private` + `Vary: Cookie` para impedir contaminación de caché.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const params = parseAppIconParams(url.searchParams);
  if (!params) {
    return Response.json(
      { error: { code: "invalid_size", message: "size debe ser 180, 192 o 512 y purpose any o maskable" } },
      { status: 400 }
    );
  }
  const session = await getSessionOrNull().catch(() => null);
  const imagen = await appIconResponse(
    params.size,
    params.purpose,
    session?.organizationId
  );
  const headers = new Headers(imagen.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set(
    "cache-control",
    url.searchParams.has("v")
      ? "private, max-age=31536000, immutable"
      : "private, max-age=60"
  );
  headers.set("vary", "Cookie");
  return new Response(imagen.body, { status: 200, headers });
}
