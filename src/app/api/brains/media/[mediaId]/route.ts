import { serveBrainMedia } from "@/server/bot/media";
import { requireBrainAuth } from "@/server/brains/auth";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ mediaId: string }> }
) {
  const auth = await requireBrainAuth(req);
  if (auth instanceof Response) return auth;

  const { mediaId } = await ctx.params;
  return serveBrainMedia(auth.organizationId, mediaId);
}
