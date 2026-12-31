import { describe, expect, it } from "vitest";
import {
  DEFAULT_CATALOG_APPEARANCE,
  MAX_CATALOG_IMAGE_BYTES,
  MAX_CATALOG_IMAGES,
  UNCATEGORIZED_FILTER,
  buildCatalogUrl,
  buildWhatsAppCatalogLink,
  catalogAppearanceMetadata,
  extractCatalogAppearance,
  normalizeCatalogAppearance,
  normalizeCategoryName,
  resolveCatalogAppearance,
  sniffCatalogImageMime,
  validateCategoryReorderIds,
} from "@/lib/catalog";
import { DEFAULT_BRANDING } from "@/lib/branding";

describe("catalog pure helpers", () => {
  it("sniffCatalogImageMime acepta JPEG, PNG y WebP por magic bytes", () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
    ]);
    const webp = Uint8Array.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);

    expect(sniffCatalogImageMime(jpeg)).toBe("image/jpeg");
    expect(sniffCatalogImageMime(png)).toBe("image/png");
    expect(sniffCatalogImageMime(webp)).toBe("image/webp");
  });

  it("sniffCatalogImageMime rechaza SVG, HTML y buffers inválidos", () => {
    const svg = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
    const xmlSvg = new TextEncoder().encode('<?xml version="1.0"?><svg/>');
    const html = new TextEncoder().encode("<!doctype html><html></html>");
    const gif = new TextEncoder().encode("GIF89a......");
    const empty = new Uint8Array(0);
    const shortWebp = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00]);

    expect(sniffCatalogImageMime(svg)).toBeNull();
    expect(sniffCatalogImageMime(xmlSvg)).toBeNull();
    expect(sniffCatalogImageMime(html)).toBeNull();
    expect(sniffCatalogImageMime(gif)).toBeNull();
    expect(sniffCatalogImageMime(empty)).toBeNull();
    expect(sniffCatalogImageMime(shortWebp)).toBeNull();
  });

  it("normalizeCategoryName limpia espacios y valida límites", () => {
    expect(normalizeCategoryName("  Tratamientos   faciales  ")).toBe(
      "Tratamientos faciales"
    );
    expect(normalizeCategoryName("   ")).toBeNull();
    expect(normalizeCategoryName("a".repeat(61))).toBeNull();
    expect(normalizeCategoryName("a".repeat(60))).toBe("a".repeat(60));
  });

  it("buildCatalogUrl construye URL pública del catálogo y de un elemento", () => {
    expect(buildCatalogUrl("https://crm.ejemplo.co/", "mi-clinica")).toBe(
      "https://crm.ejemplo.co/catalogo/mi-clinica"
    );
    expect(
      buildCatalogUrl("https://crm.ejemplo.co", "mi-clinica", "citm_abc123")
    ).toBe("https://crm.ejemplo.co/catalogo/mi-clinica/citm_abc123");
  });

  it("buildWhatsAppCatalogLink normaliza el número y codifica el mensaje", () => {
    const link = buildWhatsAppCatalogLink(
      "+57 300 123 4567",
      "Hola, me interesa el plan Pro"
    );
    expect(link).toBe(
      "https://wa.me/573001234567?text=Hola%2C%20me%20interesa%20el%20plan%20Pro"
    );
    expect(buildWhatsAppCatalogLink("", "Hola")).toBeNull();
    expect(buildWhatsAppCatalogLink("123", "Hola")).toBeNull();
    expect(buildWhatsAppCatalogLink(null, "Hola")).toBeNull();
  });

  it("validateCategoryReorderIds exige permutación exacta de las categorías del tenant", () => {
    const existing = ["ccat_1", "ccat_2", "ccat_3"];
    expect(validateCategoryReorderIds(existing, ["ccat_3", "ccat_1", "ccat_2"])).toEqual({
      ok: true,
    });
    expect(validateCategoryReorderIds(existing, ["ccat_1", "ccat_2"])).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(
      validateCategoryReorderIds(existing, ["ccat_1", "ccat_1", "ccat_3"])
    ).toEqual({
      ok: false,
      reason: "duplicate",
    });
    expect(
      validateCategoryReorderIds(existing, ["ccat_1", "ccat_2", "ccat_ajena"])
    ).toEqual({
      ok: false,
      reason: "mismatch",
    });
  });

  it("expone constantes esperadas de límites", () => {
    expect(MAX_CATALOG_IMAGES).toBe(5);
    expect(MAX_CATALOG_IMAGE_BYTES).toBe(5 * 1024 * 1024);
    expect(UNCATEGORIZED_FILTER).toBe("uncategorized");
  });

  it("normalizeCatalogAppearance y catalogAppearanceMetadata preservan branding y aplican fallbacks", () => {
    const existingMeta = JSON.stringify({
      branding: { name: "Clínica Sol", accent: "#3f6b66", currency: "COP" },
    });

    const normalized = normalizeCatalogAppearance({
      published: false,
      title: "  Catálogo Sol  ",
      description: "  Servicios y cuidado  ",
      accent: "#AA4422",
      logo: { mime: "image/png", version: 12345 },
      banner: { mime: "image/svg+xml", version: 999 },
    });

    expect(normalized).toEqual({
      published: false,
      title: "Catálogo Sol",
      description: "Servicios y cuidado",
      accent: "#aa4422",
      logo: { mime: "image/png", version: 12345 },
      banner: null,
    });

    const serialized = catalogAppearanceMetadata(existingMeta, normalized);
    const parsed = JSON.parse(serialized);
    expect(parsed.branding.name).toBe("Clínica Sol");
    expect(extractCatalogAppearance(serialized)).toEqual(normalized);

    const resolvedDefaults = resolveCatalogAppearance(
      DEFAULT_CATALOG_APPEARANCE,
      { ...DEFAULT_BRANDING, name: "Clínica Sol", accent: "#3f6b66" }
    );
    expect(resolvedDefaults.title).toBe("Clínica Sol");
    expect(resolvedDefaults.accent).toBe("#3f6b66");
    expect(resolvedDefaults.published).toBe(true);
  });
});
