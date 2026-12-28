import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { withSuperAdmin } from "@/lib/auth/super-admin";
import { updateUserAccess } from "@/server/admin/tenants";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchUserSchema = z
  .object({
    suspended: z.boolean().optional(),
    memberId: z.string().min(1).optional(),
    role: z.enum(["owner", "admin", "member"]).optional(),
    removeMemberId: z.string().min(1).optional(),
  })
  .refine(
    (v) =>
      v.suspended !== undefined ||
      (v.memberId !== undefined && v.role !== undefined) ||
      v.removeMemberId !== undefined,
    { message: "Indica al menos una acción válida" }
  );

export const PATCH = withSuperAdmin(async (admin, req: Request, ctx: Params) => {
  const body = await parseBody(req, patchUserSchema);
  if (!body.ok) return body.response;

  const { id } = await ctx.params;
  const result = await updateUserAccess(id, body.data, admin.userId);
  if (!result.ok) {
    return apiError(result.status, result.code, result.message);
  }
  return Response.json({ user: result.user });
});
