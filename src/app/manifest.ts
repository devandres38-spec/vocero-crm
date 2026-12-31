import type { MetadataRoute } from "next";
import { getSessionOrNull } from "@/lib/auth/session";
import { DEFAULT_BRANDING } from "@/lib/branding";
import { productName } from "@/lib/channels";
import { buildManifest } from "@/lib/pwa";
import { getBranding } from "@/server/branding";
import { enabledChannels } from "@/server/channels/enabled";

export const dynamic = "force-dynamic";

/**
 * 048 — El manifest de la app instalable (`/manifest.webmanifest`).
 * En modo multi-tenant usa la marca de la organización autenticada o la marca
 * neutral por defecto cuando no hay sesión.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const session = await getSessionOrNull().catch(() => null);
  const branding = await getBranding(session?.organizationId).catch(
    () => DEFAULT_BRANDING
  );
  return buildManifest(branding, `${productName([...enabledChannels()])} de ${branding.name}`);
}
