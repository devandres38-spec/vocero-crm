import { parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import {
  handleQuoteError,
  updateQuoteSettingsBodySchema,
} from "@/server/quotes/http";
import { getQuoteSettings, updateQuoteSettings } from "@/server/quotes/store";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) => {
  try {
    const data = await getQuoteSettings(session.organizationId);
    return Response.json(data);
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});

export const PATCH = withConfigAuth(async (session, req: Request) => {
  const parsed = await parseBody(req, updateQuoteSettingsBodySchema);
  if (!parsed.ok) return parsed.response;

  try {
    const settings = await updateQuoteSettings(
      session.organizationId,
      parsed.data
    );
    return Response.json({ settings });
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    throw err;
  }
});
