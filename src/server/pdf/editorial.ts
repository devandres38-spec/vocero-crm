import sharp from "sharp";

// Paleta «Vitrina Editorial Cálida» sobre papel A4
export const EDITORIAL_PDF_PALETTE = {
  paperBg: "#faf9f6",
  cardBg: "#ffffff",
  placeholderBg: "#f3f1eb",
  borderWarm: "#e7e3da",
  inkPrimary: "#1c1b19",
  inkSecondary: "#57534e",
  inkMuted: "#78716c",
  statusAcceptedBg: "#e9f5ee",
  statusAcceptedInk: "#166534",
  statusRejectedBg: "#fdecec",
  statusRejectedInk: "#991b1b",
  statusCancelledBg: "#f3f1eb",
  statusCancelledInk: "#57534e",
  statusWarnBg: "#fef3c7",
  statusWarnInk: "#92400e",
} as const;

// Geometría A4 en puntos (1 pt = 1/72 in)
export const EDITORIAL_PDF_A4 = {
  pageW: 595.28,
  pageH: 841.89,
  marginX: 36,
  marginTop: 36,
  footerReserve: 46,
  contentW: 595.28 - 36 * 2,
  contentBottom: 841.89 - 46,
} as const;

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

function keepWinAnsiChars(text: string): string {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      (cp >= 0x20 && cp <= 0x7e) ||
      (cp >= 0xa0 && cp <= 0xff) ||
      WINANSI_EXTRA.has(cp)
    ) {
      out += ch;
    }
  }
  return out;
}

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
  return keepWinAnsiChars(normalized).replace(/\s+/g, " ").trim();
}

/**
 * Conserva saltos de línea intencionales (para observaciones y condiciones),
 * sanitizando cada línea a WinAnsi seguro.
 */
export function sanitizePdfMultiline(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) =>
      keepWinAnsiChars(
        line.replace(/[\u00a0\u202f\u2007]/g, " ").replace(/\t+/g, " ")
      )
        .replace(/[ ]{2,}/g, " ")
        .trim()
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function normalizeImageToJpeg(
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

export function paintEditorialPageBackground(doc: PDFKit.PDFDocument): void {
  doc.save();
  doc
    .rect(0, 0, EDITORIAL_PDF_A4.pageW, EDITORIAL_PDF_A4.pageH)
    .fill(EDITORIAL_PDF_PALETTE.paperBg);
  doc.restore();
}

export type EditorialFooterLink = {
  label: string;
  url: string;
};

/**
 * Dibuja un pie de página editorial numerado sobre todas las páginas
 * almacenadas (`bufferPages: true`) sin provocar saltos de página extra.
 */
export function renderEditorialFooter(
  doc: PDFKit.PDFDocument,
  options: {
    leftTitle: string;
    links: EditorialFooterLink[];
    accentTextColor: string;
    pageOf: (page: number, total: number) => string;
  }
): void {
  const { pageW, pageH, marginX } = EDITORIAL_PDF_A4;
  const { borderWarm, inkSecondary, inkMuted } = EDITORIAL_PDF_PALETTE;
  const range = doc.bufferedPageRange();

  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const prevBottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    const footerLineY = pageH - 36;
    const footerTextY = pageH - 27;

    doc
      .save()
      .moveTo(marginX, footerLineY)
      .lineTo(pageW - marginX, footerLineY)
      .lineWidth(0.5)
      .stroke(borderWarm)
      .restore();

    let fx = marginX;
    doc.font("Helvetica-Bold").fontSize(8).fillColor(inkSecondary);
    const footerTitle = options.leftTitle.slice(0, 38);
    doc.text(footerTitle, fx, footerTextY, { lineBreak: false });
    fx += doc.widthOfString(footerTitle);

    for (const item of options.links) {
      doc.font("Helvetica").fontSize(8).fillColor(inkMuted);
      const sep = "  ·  ";
      doc.text(sep, fx, footerTextY, { lineBreak: false });
      fx += doc.widthOfString(sep);

      doc.font("Helvetica-Bold").fontSize(8).fillColor(options.accentTextColor);
      doc.text(item.label, fx, footerTextY, {
        lineBreak: false,
        link: item.url,
      });
      fx += doc.widthOfString(item.label);
    }

    const pageLabel = options.pageOf(i - range.start + 1, range.count);
    doc.font("Helvetica").fontSize(8).fillColor(inkMuted);
    const pageLabelW = doc.widthOfString(pageLabel);
    doc.text(pageLabel, pageW - marginX - pageLabelW, footerTextY, {
      lineBreak: false,
    });

    doc.page.margins.bottom = prevBottomMargin;
  }
}
