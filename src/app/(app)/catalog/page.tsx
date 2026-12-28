import { redirect } from "next/navigation";
import { canConfigure } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";
import {
  getCatalogAppearance,
  getOrganizationCatalogMeta,
  listCatalogCategories,
  listCatalogItems,
} from "@/server/catalog/store";
import { CatalogClient } from "@/components/catalog/catalog-client";

export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");

  const [initialItems, initialCategories, initialMeta, initialAppearance] =
    await Promise.all([
      listCatalogItems(session.organizationId),
      listCatalogCategories(session.organizationId),
      getOrganizationCatalogMeta(session.organizationId),
      getCatalogAppearance(session.organizationId),
    ]);

  return (
    <CatalogClient
      puedeConfigurar={canConfigure(session.role)}
      initialItems={initialItems}
      initialCategories={initialCategories}
      initialMeta={initialMeta}
      initialAppearance={initialAppearance}
    />
  );
}
