import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { withSuperAdmin } from "@/lib/auth/super-admin";
import { COUNTRIES } from "@/lib/region";
import {
  createTenantOrganization,
  listOrganizations,
} from "@/server/admin/tenants";

export const dynamic = "force-dynamic";

export const GET = withSuperAdmin(async () => {
  const organizations = await listOrganizations();
  return Response.json({ organizations });
});

const createOrgSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().min(2).max(48).optional(),
  locale: z.enum(["es", "pt-BR"]).optional(),
  country: z.enum(COUNTRIES).optional(),
});

export const POST = withSuperAdmin(async (_admin, req: Request) => {
  const body = await parseBody(req, createOrgSchema);
  if (!body.ok) return body.response;

  const result = await createTenantOrganization(body.data);
  if (!result.ok) {
    return apiError(result.status, result.code, result.message);
  }
  return Response.json(
    { organization: result.organization },
    { status: 201 }
  );
});
