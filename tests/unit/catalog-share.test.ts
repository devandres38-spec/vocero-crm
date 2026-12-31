import { describe, expect, it } from "vitest";
import { CHANNEL_ORDER } from "@/lib/channels";
import { UNCATEGORIZED_FILTER } from "@/lib/catalog";
import { CHANNEL_CAPABILITIES } from "@/server/channels/capabilities";
import {
  CHANNEL_SHARE_RULES,
  MAX_WHATSAPP_CAPTION_CHARS,
  buildCatalogPdfFilename,
  buildCatalogShareUrl,
  formatCatalogItemShareText,
  formatCatalogPdfCaption,
  formatCatalogWebLinkShareText,
  parseCatalogCategoryParams,
  resolveCatalogCategorySelection,
  truncateForChannel,
} from "@/lib/catalog-share";

describe("catalog-share", () => {
  it("mantiene CHANNEL_SHARE_RULES sincronizado con CHANNEL_CAPABILITIES en todos los canales", () => {
    for (const channel of CHANNEL_ORDER) {
      const serverCaps = CHANNEL_CAPABILITIES[channel];
      const clientRules = CHANNEL_SHARE_RULES[channel];
      expect(clientRules.textFormat).toBe(serverCaps.textFormat);
      expect(clientRules.maxTextBytes).toBe(serverCaps.maxTextBytes);
      expect(clientRules.maxTextChars).toBe(serverCaps.maxTextChars);
      expect(clientRules.outboundMedia).toBe(serverCaps.outboundMedia);
      expect(clientRules.outboundImages).toBe(serverCaps.outboundImages);
      expect(clientRules.outboundDocuments).toBe(serverCaps.outboundDocuments);
    }
  });

  describe("buildCatalogShareUrl", () => {
    it("construye URL del catálogo completo cuando no hay filtros", () => {
      expect(
        buildCatalogShareUrl("https://crm.ejemplo.co/", "clinica-aurora")
      ).toBe("https://crm.ejemplo.co/catalogo/clinica-aurora");
    });

    it("construye URL de ficha individual cuando se pasa itemId", () => {
      expect(
        buildCatalogShareUrl("https://crm.ejemplo.co", "clinica-aurora", {
          itemId: "citm_123",
          categoryIds: ["ccat_1"],
        })
      ).toBe("https://crm.ejemplo.co/catalogo/clinica-aurora/citm_123");
    });

    it("construye URL multi-categoría con ?categorias= deduplicando y soportando uncategorized", () => {
      expect(
        buildCatalogShareUrl("https://crm.ejemplo.co", "clinica-aurora", {
          categoryIds: ["ccat_1", "ccat_2", "ccat_1", UNCATEGORIZED_FILTER, ""],
        })
      ).toBe(
        "https://crm.ejemplo.co/catalogo/clinica-aurora?categorias=ccat_1,ccat_2,uncategorized"
      );
    });
  });

  describe("parseCatalogCategoryParams & resolveCatalogCategorySelection", () => {
    it("lee ?categorias= separado por comas y es retrocompatible con ?categoria=", () => {
      expect(
        parseCatalogCategoryParams({ categorias: "ccat_1, ccat_2, ccat_1" })
      ).toEqual(["ccat_1", "ccat_2"]);
      expect(parseCatalogCategoryParams({ categoria: "ccat_legacy" })).toEqual([
        "ccat_legacy",
      ]);
      expect(
        parseCatalogCategoryParams({
          categorias: "ccat_1,ccat_2",
          categoria: "ccat_2",
        })
      ).toEqual(["ccat_1", "ccat_2"]);
    });

    it("resuelve por ID, nombre (case-insensitive) y uncategorized ignorando desconocidos", () => {
      const cats = [
        { id: "ccat_1", name: "Consultas" },
        { id: "ccat_2", name: "Tratamientos" },
      ];
      expect(
        resolveCatalogCategorySelection(
          ["tratamientos", "ccat_1", "inexistente", UNCATEGORIZED_FILTER],
          cats,
          true
        )
      ).toEqual(["ccat_2", "ccat_1", UNCATEGORIZED_FILTER]);

      expect(
        resolveCatalogCategorySelection([UNCATEGORIZED_FILTER], cats, false)
      ).toEqual([]);
    });
  });

  describe("formatCatalogItemShareText", () => {
    const baseItem = {
      id: "citm_42",
      name: "Valoración inicial",
      description:
        "Evaluación personalizada de 45 minutos con diagnóstico completo y plan a medida.",
      priceFormatted: "$ 150.000",
    };

    it("usa negritas de WhatsApp e incluye precio, descripción y enlace cuando está publicado", () => {
      const text = formatCatalogItemShareText({
        item: baseItem,
        slug: "mi-clinica",
        baseUrl: "https://crm.ejemplo.co",
        published: true,
        channel: "whatsapp",
      });

      expect(text).toContain("*Valoración inicial*");
      expect(text).toContain("Precio: $ 150.000");
      expect(text).toContain("Evaluación personalizada de 45 minutos");
      expect(text).toContain(
        "https://crm.ejemplo.co/catalogo/mi-clinica/citm_42"
      );
    });

    it("omite formato markdown en Instagram y respeta el límite estricto de 1000 bytes conservando el enlace", () => {
      const longDesc = "Diagnóstico clínico avanzado con seguimiento continuo. ".repeat(
        40
      );
      const text = formatCatalogItemShareText({
        item: { ...baseItem, description: longDesc },
        slug: "mi-clinica",
        baseUrl: "https://crm.ejemplo.co",
        published: true,
        channel: "instagram",
      });

      expect(text).not.toContain("*Valoración inicial*");
      expect(text).toContain("Valoración inicial");
      expect(text).toContain(
        "https://crm.ejemplo.co/catalogo/mi-clinica/citm_42"
      );
      expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(1000);
    });

    it("omite el enlace web cuando el catálogo no está publicado (published: false)", () => {
      const text = formatCatalogItemShareText({
        item: baseItem,
        slug: "mi-clinica",
        baseUrl: "https://crm.ejemplo.co",
        published: false,
        channel: "whatsapp",
      });

      expect(text).toContain("*Valoración inicial*");
      expect(text).not.toContain("/catalogo/");
      expect(text).not.toContain("https://");
    });

    it("respeta el tope de 1024 caracteres cuando se genera como pie de foto (forCaption: true)", () => {
      const longDesc = "Descripción detallada del tratamiento premium. ".repeat(40);
      const caption = formatCatalogItemShareText({
        item: { ...baseItem, description: longDesc },
        slug: "mi-clinica",
        baseUrl: "https://crm.ejemplo.co",
        published: true,
        channel: "whatsapp",
        forCaption: true,
      });

      expect([...caption].length).toBeLessThanOrEqual(MAX_WHATSAPP_CAPTION_CHARS);
      expect(caption).toContain(
        "https://crm.ejemplo.co/catalogo/mi-clinica/citm_42"
      );
    });
  });

  describe("formatCatalogWebLinkShareText, formatCatalogPdfCaption y buildCatalogPdfFilename", () => {
    it("formatea mensaje de enlace completo y filtrado por categorías", () => {
      const full = formatCatalogWebLinkShareText({
        title: "Clínica Aurora",
        url: "https://crm.ejemplo.co/catalogo/aurora",
        channel: "whatsapp",
      });
      expect(full).toBe(
        "Te comparto nuestro catálogo de Clínica Aurora:\nhttps://crm.ejemplo.co/catalogo/aurora"
      );

      const filtered = formatCatalogWebLinkShareText({
        title: "Clínica Aurora",
        url: "https://crm.ejemplo.co/catalogo/aurora?categorias=ccat_1,ccat_2",
        categoryNames: ["Consultas", "Tratamientos"],
        channel: "instagram",
      });
      expect(filtered).toContain("Consultas, Tratamientos");
      expect(filtered).toContain("?categorias=ccat_1,ccat_2");
      expect(new TextEncoder().encode(filtered).length).toBeLessThanOrEqual(1000);
    });

    it("formatea pie de foto de PDF dentro de 1024 caracteres", () => {
      expect(
        formatCatalogPdfCaption({ title: "Clínica Aurora" })
      ).toBe("Te comparto nuestro catálogo de Clínica Aurora en PDF.");

      const filtered = formatCatalogPdfCaption({
        title: "Clínica Aurora",
        categoryNames: ["Consultas", "Planes"],
      });
      expect(filtered).toBe(
        "Te comparto el catálogo de Clínica Aurora (Consultas, Planes) en PDF."
      );
      expect([...filtered].length).toBeLessThanOrEqual(MAX_WHATSAPP_CAPTION_CHARS);
    });

    it("genera nombres de archivo PDF seguros en ASCII sin acentos ni símbolos", () => {
      expect(buildCatalogPdfFilename("Clínica_Aurora")).toBe(
        "catalogo-clinica-aurora.pdf"
      );
      expect(
        buildCatalogPdfFilename("plataforma", ["Consultas Médicas", "Planes & Más"])
      ).toBe("catalogo-plataforma-consultas-medicas-planes-mas.pdf");
    });

    it("trunca texto multibyte sin superar maxTextBytes en Instagram ni dejar pares sustitutos rotos", () => {
      const emojiSpam = "🦷 Clínica ✨ ".repeat(120);
      const out = truncateForChannel(emojiSpam, "instagram");
      expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(1000);
      expect(out.endsWith("…")).toBe(true);
      // Ningún surrogate huérfano UTF-16
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out)).toBe(false);
    });

    it("soporta locale pt-BR, Messenger (2000 bytes), TikTok (6000 chars) y limpia asteriscos en WhatsApp", () => {
      const waClean = formatCatalogItemShareText({
        item: {
          id: "citm_pt",
          name: "Kit *Premium* 2x1",
          description: "Cuidado completo.",
          priceFormatted: null,
        },
        slug: "clinica-sp",
        baseUrl: "https://crm.ejemplo.br",
        published: true,
        channel: "whatsapp",
        locale: "pt-BR",
      });
      expect(waClean).toContain("*Kit Premium 2x1*");
      expect(waClean).toContain("Preço sob consulta");

      const msgrLong = formatCatalogItemShareText({
        item: {
          id: "citm_m",
          name: "Plan Empresarial",
          description: "Descripción extensa con acentos áéíóú. ".repeat(80),
          priceFormatted: "$ 450.000",
        },
        slug: "empresa",
        baseUrl: "https://crm.ejemplo.co",
        published: true,
        channel: "messenger",
      });
      expect(new TextEncoder().encode(msgrLong).length).toBeLessThanOrEqual(2000);
      expect(msgrLong).not.toContain("*Plan Empresarial*");
      expect(msgrLong).toContain("/catalogo/empresa/citm_m");

      const tiktokLong = truncateForChannel("a".repeat(6500), "tiktok");
      expect([...tiktokLong].length).toBeLessThanOrEqual(6000);
    });
  });
});
