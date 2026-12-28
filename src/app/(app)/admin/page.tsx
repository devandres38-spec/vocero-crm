import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import { getSessionOrNull } from "@/lib/auth/session";
import { getSuperAdminOrNull } from "@/lib/auth/super-admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Administración de plataforma",
};

/**
 * Panel global de administración multi-tenant unificado dentro de `AppShell`.
 *
 * Autorización estricta server-side: un usuario sin `is_super_admin` jamás
 * llega a renderizar este componente y es redirigido a `/inbox`.
 */
export default async function AdminPage() {
  const admin = await getSuperAdminOrNull();
  if (!admin) redirect("/inbox");
  const session = await getSessionOrNull();
  return (
    <AdminDashboard
      ownOrganizationId={session?.organizationId ?? null}
      currentUserId={admin.userId}
    />
  );
}
