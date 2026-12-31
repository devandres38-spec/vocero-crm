import type { CSSProperties } from "react";
import { resolveAccentSet } from "@/lib/branding";

/**
 * Inyecta los acentos calculados (claro y oscuro) de cada tenant para
 * `[data-catalog-brand]`. Las paletas de superficie («Vitrina Editorial Cálida»
 * en claro `#faf9f6`/`#ffffff` y oscuro `#151412`/`#1e1c19`) viven en
 * `globals.css` y son totalmente independientes del tema del CRM.
 */
export function publicCatalogBrandStyle(accentHex: string): CSSProperties {
  const light = resolveAccentSet(accentHex, "light");
  const dark = resolveAccentSet(accentHex, "dark");
  const vars: Record<string, string> = {
    "--cat-light-accent": light.accent,
    "--cat-light-hover": light.hover,
    "--cat-light-soft": light.soft,
    "--cat-light-tint": light.tint,
    "--cat-light-text": light.text,
    "--cat-light-fg": light.fg,
    "--cat-dark-accent": dark.accent,
    "--cat-dark-hover": dark.hover,
    "--cat-dark-soft": dark.soft,
    "--cat-dark-tint": dark.tint,
    "--cat-dark-text": dark.text,
    "--cat-dark-fg": dark.fg,
  };
  // SAFETY: CSSProperties admite variables CSS personalizadas `--*` en React.
  return vars as CSSProperties;
}

/** Monograma SVG inline del tenant para aislar el favicon en rutas públicas. */
export function tenantMonogramIconDataUri(
  title: string,
  accentHex: string
): string {
  const accent = resolveAccentSet(accentHex, "light");
  const initial = (title.trim()[0] || "C")
    .toUpperCase()
    .replace(/[<>&"']/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${accent.accent}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="${accent.fg}" font-family="Georgia,serif" font-weight="600" font-size="32">${initial}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
