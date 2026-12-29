import PDFDocument from "pdfkit";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { normalizeBranding, resolveAccentSet, type Branding } from "@/lib/branding";
import { parseMetadata } from "@/lib/branding-metadata";
import {
  CATALOG_BRAND_MEDIA_KEYS,
  UNCATEGORIZED_FILTER,
  buildWhatsAppCatalogLink,
  extractCatalogAppearance,
  resolveCatalogAppearance,
  type CatalogKind,
} from "@/lib/catalog";
import {
  buildCatalogPdfFilename,
  buildCatalogShareUrl,
  normalizeCategoryIdList,
} from "@/lib/catalog-share";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { getEnv } from "@/lib/env";
import { formatMoneyCents } from "@/lib/money";
import { getRegionProfile } from "@/lib/region";
import { leerMedia } from "@/lib/storage/medios";
import {
  listCatalogCategories,
  listCatalogItems,
} from "@/server/catalog/store";

export const MAX_PDF_ITEMS = 100;

/** 15 generaciones de PDF por minuto por organización. */
export const CATALOG_PDF_RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 15,
} as const;

export type CatalogPdfItemInput = {
  id: string;
  kind: CatalogKind;
  name: string;
  description: string | null;
  priceFormatted: string | null;
  imageBytes: Buffer | null;
};

export type CatalogPdfSectionInput = {
  label: string;
  items: CatalogPdfItemInput[];
};

export type CatalogPdfRenderInput = {
  slug: string;
  baseUrl: string;
  title: string;
  description: string | null;
  accent: string;
  published: boolean;
  locale?: "es" | "pt-BR";
  whatsappPhone: string | null;
  logoBytes: Buffer | null;
  bannerBytes: Buffer | null;
  /** Cuando `true`, las imágenes ya fueron normalizadas a JPEG compacto por el llamador. */
  imagesPreNormalized?: boolean;
  selectedCategoryNames: string[];
  selectedCategoryIds?: string[];
  totalMatchingItems: number;
  truncated: boolean;
  sections: CatalogPdfSectionInput[];
};

export type GeneratedCatalogPdf = {
  buffer: Buffer;
  filename: string;
  title: string;
  selectedCategoryNames: string[];
  itemCount: number;
  totalMatching: number;
  truncated: boolean;
};

type PdfCopy = {
  subject: string;
  catalogFallback: string;
  othersLabel: string;
  itemFallback: string;
  service: string;
  product: string;
  priceOnRequest: string;
  viewItemOnline: string;
  viewWebCatalog: string;
  contactWhatsApp: string;
  selectionPrefix: string;
  refCount: (n: number) => string;
  pageOf: (page: number, total: number) => string;
  waGreeting: (title: string) => string;
  truncatedNote: (max: number, total: number, withWebLink: boolean) => string;
};

function getPdfCopy(locale: "es" | "pt-BR"): PdfCopy {
  if (locale === "pt-BR") {
    return {
      subject: "Catálogo de produtos e serviços",
      catalogFallback: "Catálogo",
      othersLabel: "Outros",
      itemFallback: "Sem nome",
      service: "Serviço",
      product: "Produto",
      priceOnRequest: "Preço sob consulta",
      viewItemOnline: "Ver item online",
      viewWebCatalog: "Ver catálogo web",
      contactWhatsApp: "Falar no WhatsApp",
      selectionPrefix: "Seleção",
      refCount: (n) => (n === 1 ? "1 item" : `${n} itens`),
      pageOf: (p, t) => `Página ${p} de ${t}`,
      waGreeting: (title) =>
        `Olá ${title}, vim pelo catálogo PDF e gostaria de mais informações.`,
      truncatedNote: (max, total, withWeb) =>
        withWeb
          ? `Exibindo os primeiros ${max} de ${total} itens. Explore o catálogo completo online pelo rodapé.`
          : `Exibindo os primeiros ${max} de ${total} itens visíveis.`,
    };
  }
  return {
    subject: "Catálogo de productos y servicios",
    catalogFallback: "Catálogo",
    othersLabel: "Otros",
    itemFallback: "Sin nombre",
    service: "Servicio",
    product: "Producto",
    priceOnRequest: "Precio a consultar",
    viewItemOnline: "Ver ficha en línea",
    viewWebCatalog: "Ver catálogo web",
    contactWhatsApp: "Escribir por WhatsApp",
    selectionPrefix: "Selección",
    refCount: (n) => (n === 1 ? "1 referencia" : `${n} referencias`),
    pageOf: (p, t) => `Página ${p} de ${t}`,
    waGreeting: (title) =>
      `Hola ${title}, vengo desde su catálogo PDF y quisiera más información.`,
    truncatedNote: (max, total, withWeb) =>
      withWeb
        ? `Mostrando las primeras ${max} de ${total} referencias. Explora el catálogo completo en línea desde el pie de página.`
        : `Mostrando las primeras ${max} de ${total} referencias visibles.`,
  };
}

// Paleta «Vitrina Editorial Cálida» (claro editorial sobre papel)
const PAPER_BG = "#faf9f6";
const CARD_BG = "#ffffff";
const PLACEHOLDER_BG = "#f3f1eb";
const BORDER_WARM = "#e7e3da";
const INK_PRIMARY = "#1c1b19";
const INK_SECONDARY = "#57534e";
const INK_MUTED = "#78716c";

// Geometría A4 en puntos (1 pt = 1/72 in)
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 36;
const MARGIN_TOP = 36;
const FOOTER_RESERVE = 46;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const CONTENT_BOTTOM = PAGE_H - FOOTER_RESERVE;
const CARD_GAP = 14;
const CARD_W = (CONTENT_W - CARD_GAP) / 2;
const CARD_IMG_H = 132;
const CARD_RADIUS = 8;

const WINANSI_EXTRA = new Set([
  0x20ac, // €
  0x201a, // ‚
  0x0192, // ƒ
  0x201e, // „
  0x2026, // …
  0x2020, // †
  0x2021, // ‡
  0x02c6, // ˆ
  0x2030, // ‰
  0x0160, // Š
  0x2039, // ‹
  0x0152, // Œ
  0x017d, // Ž
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // —
  0x02dc, // ˜
  0x2122, // ™
  0x0161, // š
  0x203a, // ›
  0x0153, // œ
  0x017e, // ž
  0x0178, // Ÿ
]);

/**
 * Normaliza espacios no separables (ej. `Intl.NumberFormat("es-CO")`) y elimina
 * caracteres fuera de WinAnsi (como emojis) para que las fuentes estándar de
 * PDFKit rendericen español y portugués impecablemente sin glifos rotos.
 */
export function sanitizePdfText(raw: string | null | undefined): string {
  if (!raw) return "";
  const normalized = raw
    .replace(/[\u00a0\u202f\u2007]/g, " ")
    .replace(/[\r\n\t]+/g, " ");

  let out = "";
  for (const ch of normalized) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRA.has(cp)) {
      out += ch;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

async function normalizeImageToJpeg(
  bytes: Buffer | null | undefined,
  width: number,
  height: number,
  background: string,
  quality: number
): Promise<Buffer | null> {
  if (!bytes || bytes.byteLength === 0) return null;
  try {
    return await sharp(bytes)
      .rotate()
      .resize(width, height, { fit: "cover", position: "centre" })
      .flatten({ background })
      .jpeg({ quality, mozjpeg: false })
      .toBuffer();
  } catch {
    return null;
  }
}

async function mapChunked<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    const out = await Promise.all(batch.map(fn));
    results.push(...out);
  }
  return results;
}

function paintPageBackground(doc: PDFKit.PDFDocument): void {
  doc.save();
  doc.rect(0, 0, PAGE_W, PAGE_H).fill(PAPER_BG);
  doc.restore();
}

function clipTopRoundedRect(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  doc
    .moveTo(x + r, y)
    .lineTo(x + w - r, y)
    .quadraticCurveTo(x + w, y, x + w, y + r)
    .lineTo(x + w, y + h)
    .lineTo(x, y + h)
    .lineTo(x, y + r)
    .quadraticCurveTo(x, y, x + r, y)
    .closePath()
    .clip();
}

export async function renderCatalogPdfDocument(
  input: CatalogPdfRenderInput
): Promise<Buffer> {
  const copy = getPdfCopy(input.locale ?? "es");
  const accentSet = resolveAccentSet(input.accent, "light");
  const safeTitle = sanitizePdfText(input.title) || copy.catalogFallback;
  const safeDescription = sanitizePdfText(input.description);

  const logoJpeg = input.imagesPreNormalized
    ? input.logoBytes
    : await normalizeImageToJpeg(input.logoBytes, 160, 160, "#ffffff", 86);
  const bannerJpeg = input.imagesPreNormalized
    ? input.bannerBytes
    : await normalizeImageToJpeg(input.bannerBytes, 1200, 280, PLACEHOLDER_BG, 82);

  const flatItems = input.sections.flatMap((s) => s.items);
  const imageMap = new Map<string, Buffer | null>();
  if (input.imagesPreNormalized) {
    for (const item of flatItems) {
      imageMap.set(item.id, item.imageBytes);
    }
  } else {
    const normalizedImages = await mapChunked(flatItems, 8, (item) =>
      normalizeImageToJpeg(item.imageBytes, 640, 480, PLACEHOLDER_BG, 80)
    );
    for (let i = 0; i < flatItems.length; i++) {
      const item = flatItems[i];
      if (item) imageMap.set(item.id, normalizedImages[i] ?? null);
    }
  }

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: {
        top: MARGIN_TOP,
        bottom: FOOTER_RESERVE,
        left: MARGIN_X,
        right: MARGIN_X,
      },
      bufferPages: true,
      info: {
        Title: safeTitle,
        Author: safeTitle,
        Subject: copy.subject,
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    // Fondo marfil cálido en todas las páginas
    paintPageBackground(doc);
    doc.on("pageAdded", () => {
      paintPageBackground(doc);
    });

    // Barra superior sutil con el acento del tenant en portada
    doc.save();
    doc.rect(0, 0, PAGE_W, 4).fill(accentSet.accent);
    doc.restore();

    let cursorY = MARGIN_TOP;

    // ── Cabecera editorial ─────────────────────────────────────────────────
    const logoSize = 44;
    const textX = MARGIN_X + logoSize + 14;
    const countLabel = copy.refCount(input.totalMatchingItems);

    doc.save();
    if (logoJpeg) {
      doc.roundedRect(MARGIN_X, cursorY, logoSize, logoSize, 8).clip();
      doc.image(logoJpeg, MARGIN_X, cursorY, {
        width: logoSize,
        height: logoSize,
      });
    } else {
      doc
        .roundedRect(MARGIN_X, cursorY, logoSize, logoSize, 8)
        .fill(accentSet.accent);
      const initial = (safeTitle[0] || "C").toUpperCase();
      doc
        .font("Times-Bold")
        .fontSize(22)
        .fillColor(accentSet.fg)
        .text(initial, MARGIN_X, cursorY + 11, {
          width: logoSize,
          align: "center",
          height: 24,
        });
    }
    doc.restore();

    if (logoJpeg) {
      doc
        .save()
        .roundedRect(MARGIN_X, cursorY, logoSize, logoSize, 8)
        .lineWidth(0.75)
        .stroke(BORDER_WARM)
        .restore();
    }

    const metaW = 110;
    const titleW = CONTENT_W - logoSize - 14 - metaW - 8;

    doc
      .font("Times-Bold")
      .fontSize(20)
      .fillColor(INK_PRIMARY)
      .text(safeTitle, textX, cursorY + 1, {
        width: titleW,
        height: 26,
        ellipsis: true,
      });

    doc.font("Helvetica").fontSize(8.5).fillColor(INK_MUTED);
    const countW = doc.widthOfString(countLabel);
    doc.text(countLabel, PAGE_W - MARGIN_X - countW, cursorY + 6, {
      lineBreak: false,
    });

    let headerTextBottom = cursorY + 25;
    if (safeDescription) {
      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor(INK_SECONDARY)
        .text(safeDescription, textX, headerTextBottom, {
          width: CONTENT_W - logoSize - 14,
          height: 26,
          ellipsis: true,
          lineGap: 1.5,
        });
      headerTextBottom += 28;
    }

    if (input.selectedCategoryNames.length > 0) {
      const filterLine = sanitizePdfText(
        `${copy.selectionPrefix}: ${input.selectedCategoryNames.join(" · ")}`
      );
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(accentSet.text)
        .text(filterLine, textX, Math.max(headerTextBottom, cursorY + 28), {
          width: CONTENT_W - logoSize - 14,
          height: 14,
          ellipsis: true,
        });
      headerTextBottom = Math.max(headerTextBottom, cursorY + 28) + 14;
    }

    cursorY = Math.max(cursorY + logoSize, headerTextBottom) + 14;

    if (bannerJpeg) {
      const bannerH = 112;
      doc.save();
      doc.roundedRect(MARGIN_X, cursorY, CONTENT_W, bannerH, 8).clip();
      doc.image(bannerJpeg, MARGIN_X, cursorY, {
        width: CONTENT_W,
        height: bannerH,
      });
      doc.restore();
      doc
        .save()
        .roundedRect(MARGIN_X, cursorY, CONTENT_W, bannerH, 8)
        .lineWidth(0.75)
        .stroke(BORDER_WARM)
        .restore();
      cursorY += bannerH + 14;
    } else {
      doc
        .save()
        .moveTo(MARGIN_X, cursorY)
        .lineTo(PAGE_W - MARGIN_X, cursorY)
        .lineWidth(0.75)
        .stroke(BORDER_WARM)
        .restore();
      cursorY += 14;
    }

    // ── Secciones por categoría en cuadrícula de 2 columnas ────────────────
    const canLinkWeb = input.published && input.baseUrl.trim().length > 0;
    const cardH = canLinkWeb ? 232 : 218;
    const sectionHeaderH = 28;

    for (const section of input.sections) {
      if (section.items.length === 0) continue;

      if (cursorY + sectionHeaderH + cardH > CONTENT_BOTTOM) {
        doc.addPage();
        cursorY = MARGIN_TOP;
      }

      const sectionLabel =
        sanitizePdfText(section.label) || copy.catalogFallback;
      doc
        .font("Times-Bold")
        .fontSize(14)
        .fillColor(INK_PRIMARY)
        .text(sectionLabel, MARGIN_X, cursorY, {
          width: CONTENT_W - 56,
          height: 18,
          ellipsis: true,
        });

      const secCountStr = String(section.items.length);
      doc.font("Helvetica").fontSize(8.5).fillColor(INK_MUTED);
      const secCountW = doc.widthOfString(secCountStr);
      doc.text(secCountStr, PAGE_W - MARGIN_X - secCountW, cursorY + 4, {
        lineBreak: false,
      });

      const lineY = cursorY + 20;
      doc
        .save()
        .moveTo(MARGIN_X, lineY)
        .lineTo(PAGE_W - MARGIN_X, lineY)
        .lineWidth(0.75)
        .stroke(BORDER_WARM)
        .moveTo(MARGIN_X, lineY)
        .lineTo(MARGIN_X + 26, lineY)
        .lineWidth(2)
        .stroke(accentSet.accent)
        .restore();

      cursorY = lineY + 10;

      for (let idx = 0; idx < section.items.length; idx += 2) {
        if (cursorY + cardH > CONTENT_BOTTOM) {
          doc.addPage();
          cursorY = MARGIN_TOP;
        }

        const pair = [section.items[idx], section.items[idx + 1]];
        for (let col = 0; col < pair.length; col++) {
          const item = pair[col];
          if (!item) continue;

          const x = MARGIN_X + col * (CARD_W + CARD_GAP);
          const y = cursorY;

          doc
            .save()
            .roundedRect(x, y, CARD_W, cardH, CARD_RADIUS)
            .fillAndStroke(CARD_BG, BORDER_WARM)
            .restore();

          const imgBuf = imageMap.get(item.id) ?? null;
          doc.save();
          clipTopRoundedRect(doc, x, y, CARD_W, CARD_IMG_H, CARD_RADIUS);
          doc.rect(x, y, CARD_W, CARD_IMG_H).fill(PLACEHOLDER_BG);
          if (imgBuf) {
            doc.image(imgBuf, x, y, {
              width: CARD_W,
              height: CARD_IMG_H,
            });
          } else {
            const kindLabel =
              item.kind === "service" ? copy.service : copy.product;
            doc.font("Times-Roman").fontSize(11).fillColor(INK_MUTED);
            const kw = doc.widthOfString(kindLabel);
            doc.text(
              kindLabel,
              x + (CARD_W - kw) / 2,
              y + CARD_IMG_H / 2 - 6,
              { lineBreak: false }
            );
          }
          doc.restore();

          doc
            .save()
            .moveTo(x, y + CARD_IMG_H)
            .lineTo(x + CARD_W, y + CARD_IMG_H)
            .lineWidth(0.5)
            .stroke(BORDER_WARM)
            .restore();

          const padX = 11;
          const bodyX = x + padX;
          const bodyW = CARD_W - padX * 2;
          let textY = y + CARD_IMG_H + 9;

          const itemName = sanitizePdfText(item.name) || copy.itemFallback;
          doc
            .font("Helvetica-Bold")
            .fontSize(10)
            .fillColor(INK_PRIMARY)
            .text(itemName, bodyX, textY, {
              width: bodyW,
              height: 25,
              ellipsis: true,
              lineGap: 1,
            });

          const nameMeasuredH = Math.min(
            25,
            doc
              .font("Helvetica-Bold")
              .fontSize(10)
              .heightOfString(itemName, { width: bodyW, lineGap: 1 })
          );
          textY += Math.max(14, nameMeasuredH) + 3;

          const priceText = sanitizePdfText(
            item.priceFormatted ?? copy.priceOnRequest
          );
          doc
            .font("Helvetica-Bold")
            .fontSize(10.5)
            .fillColor(accentSet.text)
            .text(priceText, bodyX, textY, {
              width: bodyW,
              height: 15,
              ellipsis: true,
            });
          textY += 16;

          const itemDesc = sanitizePdfText(item.description);
          const descMaxH = Math.max(
            0,
            y + cardH - (canLinkWeb ? 24 : 10) - textY
          );
          if (itemDesc && descMaxH >= 10) {
            doc
              .font("Helvetica")
              .fontSize(8.2)
              .fillColor(INK_SECONDARY)
              .text(itemDesc, bodyX, textY, {
                width: bodyW,
                height: descMaxH,
                ellipsis: true,
                lineGap: 1,
              });
          }

          if (canLinkWeb) {
            const itemUrl = buildCatalogShareUrl(input.baseUrl, input.slug, {
              itemId: item.id,
            });
            doc
              .font("Helvetica-Bold")
              .fontSize(8)
              .fillColor(accentSet.text)
              .text(copy.viewItemOnline, bodyX, y + cardH - 18, {
                lineBreak: false,
              });
            doc.link(x, y, CARD_W, cardH, itemUrl);
          }
        }

        cursorY += cardH + 12;
      }

      cursorY += 6;
    }

    // ── Aviso de límite si el catálogo excede MAX_PDF_ITEMS ────────────────
    if (input.truncated) {
      if (cursorY + 46 > CONTENT_BOTTOM) {
        doc.addPage();
        cursorY = MARGIN_TOP;
      }
      doc
        .save()
        .roundedRect(MARGIN_X, cursorY, CONTENT_W, 38, 6)
        .fillAndStroke(PLACEHOLDER_BG, BORDER_WARM)
        .restore();

      const note = copy.truncatedNote(
        MAX_PDF_ITEMS,
        input.totalMatchingItems,
        canLinkWeb
      );
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(INK_SECONDARY)
        .text(sanitizePdfText(note), MARGIN_X + 12, cursorY + 12, {
          width: CONTENT_W - 24,
          height: 22,
          ellipsis: true,
        });
    }

    // ── Pie de página numerado en todas las páginas ────────────────────────
    const catalogWebUrl = canLinkWeb
      ? buildCatalogShareUrl(input.baseUrl, input.slug, {
          categoryIds: input.selectedCategoryIds,
        })
      : null;
    const whatsappUrl = buildWhatsAppCatalogLink(
      input.whatsappPhone,
      copy.waGreeting(safeTitle)
    );

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const prevBottomMargin = doc.page.margins.bottom;
      // Permite escribir en la banda del pie sin que LineWrapper cree páginas en blanco
      doc.page.margins.bottom = 0;

      const footerLineY = PAGE_H - 36;
      const footerTextY = PAGE_H - 27;

      doc
        .save()
        .moveTo(MARGIN_X, footerLineY)
        .lineTo(PAGE_W - MARGIN_X, footerLineY)
        .lineWidth(0.5)
        .stroke(BORDER_WARM)
        .restore();

      let fx = MARGIN_X;
      doc.font("Helvetica-Bold").fontSize(8).fillColor(INK_SECONDARY);
      const footerTitle = safeTitle.slice(0, 38);
      doc.text(footerTitle, fx, footerTextY, { lineBreak: false });
      fx += doc.widthOfString(footerTitle);

      if (catalogWebUrl) {
        doc.font("Helvetica").fontSize(8).fillColor(INK_MUTED);
        const sep = "  ·  ";
        doc.text(sep, fx, footerTextY, { lineBreak: false });
        fx += doc.widthOfString(sep);

        const label = copy.viewWebCatalog;
        doc.font("Helvetica-Bold").fontSize(8).fillColor(accentSet.text);
        doc.text(label, fx, footerTextY, {
          lineBreak: false,
          link: catalogWebUrl,
        });
        fx += doc.widthOfString(label);
      }

      if (whatsappUrl) {
        doc.font("Helvetica").fontSize(8).fillColor(INK_MUTED);
        const sep = "  ·  ";
        doc.text(sep, fx, footerTextY, { lineBreak: false });
        fx += doc.widthOfString(sep);

        const label = copy.contactWhatsApp;
        doc.font("Helvetica-Bold").fontSize(8).fillColor(accentSet.text);
        doc.text(label, fx, footerTextY, {
          lineBreak: false,
          link: whatsappUrl,
        });
      }

      const pageLabel = copy.pageOf(i - range.start + 1, range.count);
      doc.font("Helvetica").fontSize(8).fillColor(INK_MUTED);
      const pageLabelW = doc.widthOfString(pageLabel);
      doc.text(pageLabel, PAGE_W - MARGIN_X - pageLabelW, footerTextY, {
        lineBreak: false,
      });

      doc.page.margins.bottom = prevBottomMargin;
    }

    doc.end();
  });
}

export async function generateCatalogPdf(
  organizationId: string,
  options?: { categoryIds?: readonly string[] }
): Promise<GeneratedCatalogPdf | null> {
  const db = getDb();
  const [[org], [waRow], categories, visibleItems] = await Promise.all([
    db
      .select({
        id: schema.organization.id,
        slug: schema.organization.slug,
        name: schema.organization.name,
        metadata: schema.organization.metadata,
      })
      .from(schema.organization)
      .where(eq(schema.organization.id, organizationId))
      .limit(1),
    db
      .select({
        displayPhoneNumber: schema.metaCredentials.displayPhoneNumber,
        status: schema.metaCredentials.status,
      })
      .from(schema.metaCredentials)
      .where(scoped(schema.metaCredentials.organizationId, organizationId))
      .limit(1),
    listCatalogCategories(organizationId),
    listCatalogItems(organizationId, { visible: "visible" }),
  ]);

  if (!org) return null;

  const requestedIds = normalizeCategoryIdList(options?.categoryIds);
  const requestedSet = new Set(requestedIds);

  const matchingItems =
    requestedSet.size === 0
      ? visibleItems
      : visibleItems.filter((item) =>
          requestedSet.has(item.categoryId ?? UNCATEGORIZED_FILTER)
        );

  if (matchingItems.length === 0) return null;

  const totalMatching = matchingItems.length;
  const truncated = totalMatching > MAX_PDF_ITEMS;
  const cappedItems = truncated
    ? matchingItems.slice(0, MAX_PDF_ITEMS)
    : matchingItems;

  const meta = parseMetadata(org.metadata);
  const rawBranding =
    (meta.branding as Partial<Branding> | undefined) ?? undefined;
  const branding = normalizeBranding({
    ...rawBranding,
    name: rawBranding?.name || org.name,
  });
  const copy = getPdfCopy(branding.locale);
  const rawAppearance = extractCatalogAppearance(org.metadata);
  const appearance = resolveCatalogAppearance(rawAppearance, branding);
  const region = getRegionProfile(branding.country, branding.locale);
  const slug = org.slug ?? organizationId;
  const whatsappPhone =
    waRow?.status === "connected" ? (waRow.displayPhoneNumber ?? null) : null;

  // Normaliza cada imagen al leerla (en lotes de 8) para evitar picos de RAM en Alpine
  const [logoBytes, bannerBytes, itemImages] = await Promise.all([
    appearance.logo
      ? leerMedia(organizationId, CATALOG_BRAND_MEDIA_KEYS.logo)
          .then((buf) => normalizeImageToJpeg(buf, 160, 160, "#ffffff", 86))
          .catch(() => null)
      : Promise.resolve(null),
    appearance.banner
      ? leerMedia(organizationId, CATALOG_BRAND_MEDIA_KEYS.banner)
          .then((buf) =>
            normalizeImageToJpeg(buf, 1200, 280, PLACEHOLDER_BG, 82)
          )
          .catch(() => null)
      : Promise.resolve(null),
    mapChunked(cappedItems, 8, async (item) => {
      const cover = item.images[0];
      if (!cover) return null;
      const raw = await leerMedia(organizationId, cover.id).catch(() => null);
      return normalizeImageToJpeg(raw, 640, 480, PLACEHOLDER_BG, 80);
    }),
  ]);

  const byCat = new Map<string, CatalogPdfItemInput[]>();
  const uncategorized: CatalogPdfItemInput[] = [];

  for (let i = 0; i < cappedItems.length; i++) {
    const item = cappedItems[i];
    if (!item) continue;
    const currency = item.currency ?? branding.currency;
    const pdfItem: CatalogPdfItemInput = {
      id: item.id,
      kind: item.kind,
      name: item.name,
      description: item.description,
      priceFormatted: formatMoneyCents(
        item.priceCents,
        currency,
        region.intlLocale
      ),
      imageBytes: itemImages[i] ?? null,
    };

    if (!item.categoryId) {
      uncategorized.push(pdfItem);
    } else {
      const list = byCat.get(item.categoryId) ?? [];
      list.push(pdfItem);
      byCat.set(item.categoryId, list);
    }
  }

  const sections: CatalogPdfSectionInput[] = [];
  for (const cat of categories) {
    const itemsInCat = byCat.get(cat.id);
    if (itemsInCat && itemsInCat.length > 0) {
      sections.push({ label: cat.name, items: itemsInCat });
    }
  }
  if (uncategorized.length > 0) {
    sections.push({
      label: categories.length > 0 ? copy.othersLabel : copy.catalogFallback,
      items: uncategorized,
    });
  }

  // Categorías filtradas basadas en `matchingItems` completos (preserva selección aunque el PDF trunque a 100)
  const matchingCatIds = new Set(
    matchingItems.map((i) => i.categoryId ?? UNCATEGORIZED_FILTER)
  );
  const selectedCategoryNames: string[] = [];
  const validSelectedIds: string[] = [];
  if (requestedSet.size > 0) {
    for (const cat of categories) {
      if (requestedSet.has(cat.id) && matchingCatIds.has(cat.id)) {
        selectedCategoryNames.push(cat.name);
        validSelectedIds.push(cat.id);
      }
    }
    if (
      requestedSet.has(UNCATEGORIZED_FILTER) &&
      matchingCatIds.has(UNCATEGORIZED_FILTER)
    ) {
      selectedCategoryNames.push(copy.othersLabel);
      validSelectedIds.push(UNCATEGORIZED_FILTER);
    }
  }

  const buffer = await renderCatalogPdfDocument({
    slug,
    baseUrl: getEnv().APP_BASE_URL,
    title: appearance.title,
    description: appearance.description,
    accent: appearance.accent,
    published: appearance.published,
    locale: branding.locale,
    whatsappPhone,
    logoBytes,
    bannerBytes,
    imagesPreNormalized: true,
    selectedCategoryNames,
    selectedCategoryIds: validSelectedIds,
    totalMatchingItems: totalMatching,
    truncated,
    sections,
  });

  const filename = buildCatalogPdfFilename(slug, selectedCategoryNames);
  return {
    buffer,
    filename,
    title: appearance.title,
    selectedCategoryNames,
    itemCount: cappedItems.length,
    totalMatching,
    truncated,
  };
}
