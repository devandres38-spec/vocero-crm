import { parseBody } from "@/lib/api";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import {
  PUBLIC_QUOTE_SECURITY_HEADERS,
  handleQuoteError,
  publicRespondQuoteBodySchema,
} from "@/server/quotes/http";
import { respondToPublicQuote } from "@/server/quotes/store";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ token: string }> };

const PUBLIC_RESPOND_RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 10,
} as const;

export async function POST(req: Request, ctx: Params): Promise<Response> {
  const ip = clientIp(req.headers);
  const rl = checkRateLimit(
    `public-quote-respond:${ip}`,
    PUBLIC_RESPOND_RATE_LIMIT
  );
  if (!rl.allowed) {
    return Response.json(
      {
        error: {
          code: "rate_limited",
          message: "Demasiados intentos. Espera un momento e inténtalo de nuevo.",
        },
      },
      { status: 429, headers: PUBLIC_QUOTE_SECURITY_HEADERS }
    );
  }

  const parsed = await parseBody(req, publicRespondQuoteBodySchema);
  if (!parsed.ok) {
    const body = await parsed.response.text();
    return new Response(body, {
      status: parsed.response.status,
      headers: {
        ...PUBLIC_QUOTE_SECURITY_HEADERS,
        "content-type": "application/json",
      },
    });
  }

  const { token } = await ctx.params;
  try {
    const result = await respondToPublicQuote(
      token,
      parsed.data.action,
      parsed.data.note
    );
    return Response.json(
      { ok: true, ...result },
      { status: 200, headers: PUBLIC_QUOTE_SECURITY_HEADERS }
    );
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) {
      const text = await handled.text();
      return new Response(text, {
        status: handled.status,
        headers: {
          ...PUBLIC_QUOTE_SECURITY_HEADERS,
          "content-type": "application/json",
        },
      });
    }
    throw err;
  }
}
