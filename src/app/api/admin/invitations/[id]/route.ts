import { apiError } from "@/lib/api";
import { withSuperAdmin } from "@/lib/auth/super-admin";
import { revokeInvitation } from "@/server/admin/invitations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const DELETE = withSuperAdmin(async (_admin, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const revoked = await revokeInvitation(id);
  if (!revoked) {
    return apiError(404, "not_found", "Invitación pendiente no encontrada");
  }
  return Response.json({ ok: true });
});
