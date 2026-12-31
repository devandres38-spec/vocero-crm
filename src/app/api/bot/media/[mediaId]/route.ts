import { apiError } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { serveBrainMedia } from "@/server/bot/media";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ mediaId: string }> }
) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg(req);
  if (!organizationId) {
    return apiError(
      409,
      "no_org",
      "Indica la organización en X-Vocero-Organization o usa /api/brains/*"
    );
  }

  const { mediaId } = await ctx.params;
  return serveBrainMedia(organizationId, mediaId);
}
