import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { withSuperAdmin } from "@/lib/auth/super-admin";
import {
  createInvitation,
  DEFAULT_INVITE_EXPIRY_HOURS,
  INVITE_ROLES,
  MAX_INVITE_EXPIRY_HOURS,
  MIN_INVITE_EXPIRY_HOURS,
} from "@/server/admin/invitations";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const createInviteSchema = z.object({
  email: z.string().trim().email().max(200),
  role: z.enum(INVITE_ROLES).default("owner"),
  expiresInHours: z
    .number()
    .int()
    .min(MIN_INVITE_EXPIRY_HOURS)
    .max(MAX_INVITE_EXPIRY_HOURS)
    .default(DEFAULT_INVITE_EXPIRY_HOURS),
});

export const POST = withSuperAdmin(async (admin, req: Request, ctx: Params) => {
  const body = await parseBody(req, createInviteSchema);
  if (!body.ok) return body.response;

  const { id } = await ctx.params;
  const result = await createInvitation({
    organizationId: id,
    email: body.data.email,
    role: body.data.role,
    inviterId: admin.userId,
    expiresInHours: body.data.expiresInHours,
  });

  if (!result.ok) {
    return apiError(result.status, result.code, result.message);
  }
  return Response.json({ invitation: result.data }, { status: 201 });
});
