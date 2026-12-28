import { redirect } from "next/navigation";
import { getSessionOrNull } from "@/lib/auth/session";
import { guideFirst } from "@/server/onboarding/guide";

export const dynamic = "force-dynamic";

/**
 * La raíz decide a dónde se entra:
 * - Cualquier usuario autenticado (incluido Super Admin en su propia org)
 *   con pasos pendientes → `/onboarding`.
 * - Resto → `/inbox` (que redirige a `/login` si no hay sesión).
 */
export default async function Home() {
  const session = await getSessionOrNull();
  if (session && (await guideFirst(session))) redirect("/onboarding");
  redirect("/inbox");
}
