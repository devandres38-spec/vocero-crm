import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { PUBLIC_QUOTE_SECURITY_HEADERS } from "@/server/quotes/http";
import { generatePublicQuotePdf } from "@/server/quotes/pdf";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const PUBLIC_PDF_RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 20,
} as const;

export async function GET(req: Request, ctx: Params): Promise<Response> {
  const ip = clientIp(req.headers);
  const rl = checkRateLimit(`public-quote-pdf:${ip}`, PUBLIC_PDF_RATE_LIMIT);
  if (!rl.allowed) {
    return Response.json(
      {
        error: {
          code: "rate_limited",
          message: "Demasiadas solicitudes. Intenta de nuevo en unos segundos.",
        },
      },
      { status: 429, headers: PUBLIC_QUOTE_SECURITY_HEADERS }
    );
  }

  const { token } = await ctx.params;
  const generated = await generatePublicQuotePdf(token);
  if (!generated) {
    return Response.json(
      { error: { code: "quote_not_found", message: "Cotización no encontrada." } },
      { status: 404, headers: PUBLIC_QUOTE_SECURITY_HEADERS }
    );
  }

  const download = new URL(req.url).searchParams.get("download") !== "0";
  const disposition = download ? "attachment" : "inline";

  return new Response(new Uint8Array(generated.buffer), {
    status: 200,
    headers: {
      ...PUBLIC_QUOTE_SECURITY_HEADERS,
      "content-type": "application/pdf",
      "content-length": String(generated.buffer.byteLength),
      "content-disposition": `${disposition}; filename="${generated.filename}"`,
    },
  });
}
