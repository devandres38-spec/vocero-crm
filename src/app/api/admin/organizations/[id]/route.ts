import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { withSuperAdmin } from "@/lib/auth/super-admin";
import {
  getOrganizationDetail,
  updateOrganization,
} from "@/server/admin/tenants";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = withSuperAdmin(async (_admin, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const detail = await getOrganizationDetail(id);
  if (!detail) {
    return apiError(404, "not_found", "Organización no encontrada");
  }
  return Response.json(detail);
});

const patchOrgSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    slug: z.string().trim().min(2).max(48).optional(),
    suspended: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined || v.slug !== undefined || v.suspended !== undefined,
    { message: "Indica al menos un campo para actualizar" }
  );

export const PATCH = withSuperAdmin(async (admin, req: Request, ctx: Params) => {
  const body = await parseBody(req, patchOrgSchema);
  if (!body.ok) return body.response;

  const { id } = await ctx.params;
  const result = await updateOrganization(id, body.data, admin.userId);
  if (!result.ok) {
    return apiError(result.status, result.code, result.message);
  }
  return Response.json({ organization: result.organization });
});
