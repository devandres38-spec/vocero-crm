import { withSuperAdmin } from "@/lib/auth/super-admin";
import { listAllUsers } from "@/server/admin/tenants";

export const dynamic = "force-dynamic";

export const GET = withSuperAdmin(async () => {
  const users = await listAllUsers();
  return Response.json({ users });
});
