import PDFDocument from "pdfkit";
import { eq } from "drizzle-orm";
import { normalizeBranding, resolveAccentSet, type Branding } from "@/lib/branding";
import { parseMetadata } from "@/lib/branding-metadata";
import {
  CATALOG_BRAND_MEDIA_KEYS,
  buildWhatsAppCatalogLink,
  extractCatalogAppearance,
  resolveCatalogAppearance,
} from "@/lib/catalog";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { formatMoneyCents } from "@/lib/money";
import {
  buildQuotePdfFilename,
  type QuoteEffectiveStatus,
  type QuoteItemKind,
  type QuoteStoredStatus,
} from "@/lib/quotes";
import { getRegionProfile } from "@/lib/region";
import { leerMedia } from "@/lib/storage/medios";
import {
  EDITORIAL_PDF_A4,
  EDITORIAL_PDF_PALETTE,
  normalizeImageToJpeg,
  paintEditorialPageBackground,
  renderEditorialFooter,
  sanitizePdfMultiline,
  sanitizePdfText,
} from "@/server/pdf/editorial";
import { getPublicQuoteByToken, getQuoteById } from "@/server/quotes/store";

/** 15 generaciones de PDF por minuto por organización. */
export const QUOTE_PDF_RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 15,
} as const;

export type QuotePdfItemInput = {
  kind: QuoteItemKind;
  name: string;
  description: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
};

export type QuotePdfRenderInput = {
  number: string;
  status: QuoteStoredStatus;
  effectiveStatus: QuoteEffectiveStatus;
  isTest: boolean;
  title: string | null;
  issuerName: string;
  contactName: string;
  contactPhone: string | null;
  currency: string;
  intlLocale: string;
  locale: "es" | "pt-BR";
  accent: string;
  logoBytes: Buffer | null;
  createdAt: Date;
  issuedAt: Date | null;
  validUntil: Date | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  notes: string | null;
  terms: string | null;
  cancelReason?: string | null;
  publicUrl: string | null;
  whatsappPhone: string | null;
  items: QuotePdfItemInput[];
};

export type GeneratedQuotePdf = {
  buffer: Buffer;
  filename: string;
  number: string;
};

function statusLabel(
  status: QuoteEffectiveStatus,
  locale: "es" | "pt-BR"
): string {
  if (locale === "pt-BR") {
    switch (status) {
      case "draft":
        return "Rascunho";
      case "issued":
        return "Emitida";
      case "sent":
        return "Enviada";
      case "accepted":
        return "Aceita";
      case "rejected":
        return "Recusada";
      case "cancelled":
        return "Anulada";
      case "expired":
        return "Vencida";
    }
  }
  switch (status) {
    case "draft":
      return "Borrador";
    case "issued":
      return "Emitida";
    case "sent":
      return "Enviada";
    case "accepted":
      return "Aceptada";
    case "rejected":
      return "Rechazada";
    case "cancelled":
      return "Anulada";
    case "expired":
      return "Vencida";
  }
}

function statusColors(
  status: QuoteEffectiveStatus,
  accentText: string,
  accentSoft: string
): { bg: string; ink: string } {
  const p = EDITORIAL_PDF_PALETTE;
  switch (status) {
    case "accepted":
      return { bg: p.statusAcceptedBg, ink: p.statusAcceptedInk };
    case "rejected":
      return { bg: p.statusRejectedBg, ink: p.statusRejectedInk };
    case "cancelled":
      return { bg: p.statusCancelledBg, ink: p.statusCancelledInk };
    case "expired":
    case "draft":
      return { bg: p.statusWarnBg, ink: p.statusWarnInk };
    default:
      return { bg: accentSoft, ink: accentText };
  }
}

function formatDateLabel(date: Date | null, intlLocale: string): string {
  if (!date) return "—";
  try {
    return sanitizePdfText(
      new Intl.DateTimeFormat(intlLocale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date)
    );
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function formatMoneySafe(
  cents: number,
  currency: string,
  intlLocale: string
): string {
  return sanitizePdfText(formatMoneyCents(cents, currency, intlLocale) ?? "0");
}

export async function renderQuotePdfDocument(
  input: QuotePdfRenderInput
): Promise<Buffer> {
  const { pageW, marginX, marginTop, footerReserve, contentW, contentBottom } =
    EDITORIAL_PDF_A4;
  const p = EDITORIAL_PDF_PALETTE;
  const accentSet = resolveAccentSet(input.accent, "light");
  const isPt = input.locale === "pt-BR";

  const safeIssuer = sanitizePdfText(input.issuerName) || "Cotización";
  const safeNumber = sanitizePdfText(input.number);
  const safeTitle = sanitizePdfText(input.title);
  const safeContact = sanitizePdfText(input.contactName) || "Cliente";
  const safePhone = sanitizePdfText(input.contactPhone);
  const safeNotes = sanitizePdfMultiline(input.notes);
  const safeTerms = sanitizePdfMultiline(input.terms);
  const safeCancelReason = sanitizePdfText(input.cancelReason);

  const logoJpeg = await normalizeImageToJpeg(
    input.logoBytes,
    144,
    144,
    "#ffffff",
    86
  );

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: {
        top: marginTop,
        bottom: footerReserve,
        left: marginX,
        right: marginX,
      },
      bufferPages: true,
      info: {
        Title: `${isPt ? "Orçamento" : "Cotización"} ${safeNumber}`,
        Author: safeIssuer,
        Subject: safeTitle || `${isPt ? "Orçamento" : "Cotización"} ${safeNumber}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    paintEditorialPageBackground(doc);
    doc.on("pageAdded", () => {
      paintEditorialPageBackground(doc);
    });

    // Barra superior editorial con acento del tenant
    doc.save().rect(0, 0, pageW, 5).fill(accentSet.accent).restore();

    let cursorY: number = marginTop;

    // Banda de aviso si es borrador, anulada o prueba de laboratorio
    if (input.isTest || input.effectiveStatus === "draft" || input.effectiveStatus === "cancelled") {
      const bannerText = input.isTest
        ? isPt
          ? "ORÇAMENTO DE TESTE (LABORATÓRIO) — Sem validade comercial"
          : "COTIZACIÓN DE PRUEBA (LABORATORIO) — Sin validez comercial"
        : input.effectiveStatus === "cancelled"
          ? `${isPt ? "ORÇAMENTO ANULADO" : "COTIZACIÓN ANULADA"}${safeCancelReason ? ` — ${safeCancelReason}` : ""}`
          : isPt
            ? "RASCUNHO INTERNO — Ainda não emitido para o cliente"
            : "BORRADOR INTERNO — Aún no emitido al cliente";
      doc
        .save()
        .roundedRect(marginX, cursorY, contentW, 24, 5)
        .fillAndStroke(p.statusWarnBg, p.borderWarm)
        .restore();
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(p.statusWarnInk)
        .text(bannerText, marginX + 10, cursorY + 7, {
          width: contentW - 20,
          ellipsis: true,
        });
      cursorY += 32;
    }

    // ── Cabecera: logo/monograma + negocio (izq) | número + estado (der) ────
    const logoSize = 44;
    if (logoJpeg) {
      doc
        .save()
        .roundedRect(marginX, cursorY, logoSize, logoSize, 8)
        .clip()
        .image(logoJpeg, marginX, cursorY, { width: logoSize, height: logoSize })
        .restore();
      doc
        .save()
        .roundedRect(marginX, cursorY, logoSize, logoSize, 8)
        .lineWidth(0.6)
        .stroke(p.borderWarm)
        .restore();
    } else {
      const initial = safeIssuer.charAt(0).toUpperCase() || "C";
      doc
        .save()
        .roundedRect(marginX, cursorY, logoSize, logoSize, 8)
        .fill(accentSet.accent)
        .restore();
      doc
        .font("Helvetica-Bold")
        .fontSize(20)
        .fillColor("#ffffff")
        .text(initial, marginX, cursorY + 12, {
          width: logoSize,
          align: "center",
        });
    }

    const leftTextX = marginX + logoSize + 12;
    const leftTextW = contentW * 0.56 - logoSize - 12;
    doc
      .font("Helvetica-Bold")
      .fontSize(15)
      .fillColor(p.inkPrimary)
      .text(safeIssuer, leftTextX, cursorY + 2, {
        width: leftTextW,
        ellipsis: true,
      });
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor(p.inkMuted)
      .text(
        isPt ? "Proposta comercial" : "Propuesta comercial",
        leftTextX,
        cursorY + 22,
        { width: leftTextW }
      );

    // Bloque derecho: número y badge de estado
    const rightColW = contentW * 0.4;
    const rightColX = marginX + contentW - rightColW;
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(p.inkMuted)
      .text(isPt ? "ORÇAMENTO" : "COTIZACIÓN", rightColX, cursorY, {
        width: rightColW,
        align: "right",
      });
    doc
      .font("Helvetica-Bold")
      .fontSize(16)
      .fillColor(p.inkPrimary)
      .text(safeNumber, rightColX, cursorY + 11, {
        width: rightColW,
        align: "right",
      });

    const badgeText = statusLabel(input.effectiveStatus, input.locale);
    const badgePalette = statusColors(
      input.effectiveStatus,
      accentSet.text,
      accentSet.soft
    );
    doc.font("Helvetica-Bold").fontSize(8);
    const badgeW = doc.widthOfString(badgeText) + 16;
    const badgeX = marginX + contentW - badgeW;
    const badgeY = cursorY + 32;
    doc
      .save()
      .roundedRect(badgeX, badgeY, badgeW, 17, 8)
      .fill(badgePalette.bg)
      .restore();
    doc
      .fillColor(badgePalette.ink)
      .text(badgeText, badgeX, badgeY + 4.5, {
        width: badgeW,
        align: "center",
      });

    cursorY += 58;

    // ── Tarjeta de metadatos (Cliente / Fechas / Moneda) ───────────────────
    const metaCardH = safeTitle ? 68 : 54;
    doc
      .save()
      .roundedRect(marginX, cursorY, contentW, metaCardH, 8)
      .fillAndStroke(p.cardBg, p.borderWarm)
      .restore();

    const col1X = marginX + 14;
    const col2X = marginX + contentW * 0.52;
    const col3X = marginX + contentW * 0.76;

    doc
      .font("Helvetica-Bold")
      .fontSize(7.5)
      .fillColor(p.inkMuted)
      .text(isPt ? "CLIENTE" : "PARA", col1X, cursorY + 11);
    doc
      .font("Helvetica-Bold")
      .fontSize(10.5)
      .fillColor(p.inkPrimary)
      .text(safeContact, col1X, cursorY + 22, {
        width: contentW * 0.46,
        ellipsis: true,
      });
    if (safePhone) {
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(p.inkSecondary)
        .text(safePhone, col1X, cursorY + 37, {
          width: contentW * 0.46,
          ellipsis: true,
        });
    }

    doc
      .font("Helvetica-Bold")
      .fontSize(7.5)
      .fillColor(p.inkMuted)
      .text(isPt ? "EMISSÃO" : "EMISIÓN", col2X, cursorY + 11);
    doc
      .font("Helvetica")
      .fontSize(9.5)
      .fillColor(p.inkPrimary)
      .text(
        formatDateLabel(input.issuedAt ?? input.createdAt, input.intlLocale),
        col2X,
        cursorY + 23
      );

    doc
      .font("Helvetica-Bold")
      .fontSize(7.5)
      .fillColor(p.inkMuted)
      .text(isPt ? "VALIDADE" : "VIGENCIA", col3X, cursorY + 11);
    doc
      .font("Helvetica")
      .fontSize(9.5)
      .fillColor(p.inkPrimary)
      .text(
        formatDateLabel(input.validUntil, input.intlLocale),
        col3X,
        cursorY + 23
      );

    if (safeTitle) {
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(p.inkSecondary)
        .text(
          `${isPt ? "Assunto" : "Asunto"}: ${safeTitle}`,
          col1X,
          cursorY + 51,
          { width: contentW - 28, ellipsis: true }
        );
    }

    cursorY += metaCardH + 16;

    // ── Tabla de conceptos ─────────────────────────────────────────────────
    const colDescW = contentW * 0.52;
    const colQtyW = contentW * 0.12;
    const colUnitW = contentW * 0.18;
    const colTotalW = contentW - colDescW - colQtyW - colUnitW;

    const colDescX = marginX + 10;
    const colQtyX = marginX + colDescW;
    const colUnitX = colQtyX + colQtyW;
    const colTotalX = colUnitX + colUnitW;

    const drawTableHeader = (y: number): number => {
      doc
        .save()
        .roundedRect(marginX, y, contentW, 24, 5)
        .fill(p.placeholderBg)
        .restore();
      doc.font("Helvetica-Bold").fontSize(8).fillColor(p.inkSecondary);
      doc.text(isPt ? "CONCEITO" : "CONCEPTO", colDescX, y + 8, {
        width: colDescW - 14,
      });
      doc.text(isPt ? "QTD" : "CANT.", colQtyX, y + 8, {
        width: colQtyW - 6,
        align: "right",
      });
      doc.text(isPt ? "UNITÁRIO" : "PRECIO UNIT.", colUnitX, y + 8, {
        width: colUnitW - 6,
        align: "right",
      });
      doc.text(isPt ? "VALOR" : "IMPORTE", colTotalX, y + 8, {
        width: colTotalW - 10,
        align: "right",
      });
      return y + 28;
    };

    cursorY = drawTableHeader(cursorY);

    for (const item of input.items) {
      const safeName = sanitizePdfText(item.name) || "Concepto";
      const safeDesc = sanitizePdfText(item.description);

      doc.font("Helvetica-Bold").fontSize(9.5);
      const nameH = doc.heightOfString(safeName, { width: colDescW - 16 });
      doc.font("Helvetica").fontSize(8);
      const descH = safeDesc
        ? doc.heightOfString(safeDesc, { width: colDescW - 16 })
        : 0;
      const rowH = Math.max(26, nameH + (descH > 0 ? descH + 3 : 0) + 12);

      if (cursorY + rowH > contentBottom - 16) {
        doc.addPage();
        cursorY = drawTableHeader(marginTop);
      }

      doc
        .font("Helvetica-Bold")
        .fontSize(9.5)
        .fillColor(p.inkPrimary)
        .text(safeName, colDescX, cursorY + 6, { width: colDescW - 16 });

      if (safeDesc) {
        doc
          .font("Helvetica")
          .fontSize(8)
          .fillColor(p.inkMuted)
          .text(safeDesc, colDescX, cursorY + 6 + nameH + 2, {
            width: colDescW - 16,
          });
      }

      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor(p.inkPrimary)
        .text(String(item.quantity), colQtyX, cursorY + 6, {
          width: colQtyW - 6,
          align: "right",
        });
      doc.text(
        formatMoneySafe(item.unitPriceCents, input.currency, input.intlLocale),
        colUnitX,
        cursorY + 6,
        { width: colUnitW - 6, align: "right" }
      );
      doc
        .font("Helvetica-Bold")
        .text(
          formatMoneySafe(item.lineTotalCents, input.currency, input.intlLocale),
          colTotalX,
          cursorY + 6,
          { width: colTotalW - 10, align: "right" }
        );

      cursorY += rowH;
      doc
        .save()
        .moveTo(marginX, cursorY)
        .lineTo(marginX + contentW, cursorY)
        .lineWidth(0.5)
        .stroke(p.borderWarm)
        .restore();
    }

    cursorY += 12;

    // ── Bloque de totales ──────────────────────────────────────────────────
    const totalsBoxW = 225;
    const totalsBoxX = marginX + contentW - totalsBoxW;
    const hasDiscount = input.discountCents > 0;
    const totalsBoxH = hasDiscount ? 74 : 54;

    if (cursorY + totalsBoxH > contentBottom) {
      doc.addPage();
      cursorY = marginTop;
    }

    doc
      .save()
      .roundedRect(totalsBoxX, cursorY, totalsBoxW, totalsBoxH, 8)
      .fillAndStroke(p.cardBg, p.borderWarm)
      .restore();

    let ty = cursorY + 10;
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor(p.inkSecondary)
      .text("Subtotal", totalsBoxX + 12, ty, { width: 95 });
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor(p.inkPrimary)
      .text(
        formatMoneySafe(input.subtotalCents, input.currency, input.intlLocale),
        totalsBoxX + 105,
        ty,
        { width: totalsBoxW - 117, align: "right" }
      );
    ty += 18;

    if (hasDiscount) {
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(p.inkSecondary)
        .text(isPt ? "Desconto" : "Descuento", totalsBoxX + 12, ty, {
          width: 95,
        });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(p.statusAcceptedInk)
        .text(
          `- ${formatMoneySafe(input.discountCents, input.currency, input.intlLocale)}`,
          totalsBoxX + 105,
          ty,
          { width: totalsBoxW - 117, align: "right" }
        );
      ty += 18;
    }

    doc
      .save()
      .moveTo(totalsBoxX + 12, ty - 3)
      .lineTo(totalsBoxX + totalsBoxW - 12, ty - 3)
      .lineWidth(0.6)
      .stroke(p.borderWarm)
      .restore();

    doc
      .font("Helvetica-Bold")
      .fontSize(11)
      .fillColor(p.inkPrimary)
      .text(`Total (${input.currency})`, totalsBoxX + 12, ty + 3, {
        width: 95,
      });
    doc
      .font("Helvetica-Bold")
      .fontSize(11.5)
      .fillColor(accentSet.text)
      .text(
        formatMoneySafe(input.totalCents, input.currency, input.intlLocale),
        totalsBoxX + 105,
        ty + 3,
        { width: totalsBoxW - 117, align: "right" }
      );

    cursorY += totalsBoxH + 16;

    // ── Observaciones y Condiciones comerciales ────────────────────────────
    const drawTextSection = (heading: string, body: string) => {
      doc.font("Helvetica").fontSize(8.5);
      const bodyH = doc.heightOfString(body, { width: contentW - 24 });
      const boxH = bodyH + 30;
      if (cursorY + boxH > contentBottom) {
        doc.addPage();
        cursorY = marginTop;
      }
      doc
        .save()
        .roundedRect(marginX, cursorY, contentW, boxH, 7)
        .fillAndStroke(p.cardBg, p.borderWarm)
        .restore();
      doc
        .font("Helvetica-Bold")
        .fontSize(8)
        .fillColor(p.inkMuted)
        .text(heading.toUpperCase(), marginX + 12, cursorY + 10);
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(p.inkSecondary)
        .text(body, marginX + 12, cursorY + 22, { width: contentW - 24 });
      cursorY += boxH + 10;
    };

    if (safeNotes) {
      drawTextSection(isPt ? "Observações" : "Observaciones", safeNotes);
    }
    if (safeTerms) {
      drawTextSection(
        isPt ? "Condições comerciais" : "Condiciones comerciales",
        safeTerms
      );
    }

    // ── Pie de página numerado ─────────────────────────────────────────────
    const whatsappUrl = buildWhatsAppCatalogLink(
      input.whatsappPhone,
      isPt
        ? `Olá, tenho uma dúvida sobre o orçamento ${safeNumber}.`
        : `Hola, tengo una consulta sobre la cotización ${safeNumber}.`
    );
    const links = [
      ...(input.publicUrl
        ? [
            {
              label: isPt ? "Ver e responder online" : "Ver y responder en línea",
              url: input.publicUrl,
            },
          ]
        : []),
      ...(whatsappUrl
        ? [{ label: "WhatsApp", url: whatsappUrl }]
        : []),
    ];

    renderEditorialFooter(doc, {
      leftTitle: `${safeIssuer} · ${safeNumber}`,
      links,
      accentTextColor: accentSet.text,
      pageOf: (page, total) =>
        isPt ? `Página ${page} de ${total}` : `Página ${page} de ${total}`,
    });

    doc.end();
  });
}

async function loadTenantLogo(organizationId: string): Promise<Buffer | null> {
  try {
    const file = await leerMedia(organizationId, CATALOG_BRAND_MEDIA_KEYS.logo);
    return file ? Buffer.from(file) : null;
  } catch {
    return null;
  }
}

export async function generateQuotePdf(
  organizationId: string,
  quoteId: string
): Promise<GeneratedQuotePdf | null> {
  const quote = await getQuoteById(organizationId, quoteId);
  if (!quote) return null;

  const db = getDb();
  const [[org], [waRow], logoBytes] = await Promise.all([
    db
      .select({
        id: schema.organization.id,
        name: schema.organization.name,
        metadata: schema.organization.metadata,
      })
      .from(schema.organization)
      .where(eq(schema.organization.id, organizationId))
      .limit(1),
    db
      .select({
        displayPhoneNumber: schema.metaCredentials.displayPhoneNumber,
      })
      .from(schema.metaCredentials)
      .where(scoped(schema.metaCredentials.organizationId, organizationId))
      .limit(1),
    loadTenantLogo(organizationId),
  ]);
  if (!org) return null;

  const meta = parseMetadata(org.metadata);
  const branding = normalizeBranding(
    (meta.branding as Partial<Branding> | undefined) ?? null
  );
  const region = getRegionProfile(branding.country);
  const appearance = resolveCatalogAppearance(
    extractCatalogAppearance(org.metadata),
    branding
  );

  const buffer = await renderQuotePdfDocument({
    number: quote.number,
    status: quote.status,
    effectiveStatus: quote.effectiveStatus,
    isTest: quote.isTest,
    title: quote.title,
    issuerName: quote.issuerNameSnapshot,
    contactName: quote.contactNameSnapshot,
    contactPhone: quote.contactPhoneSnapshot,
    currency: quote.currency,
    intlLocale: region.intlLocale,
    locale: region.locale,
    accent: appearance.accent,
    logoBytes,
    createdAt: quote.createdAt,
    issuedAt: quote.issuedAt,
    validUntil: quote.validUntil,
    subtotalCents: quote.subtotalCents,
    discountCents: quote.discountCents,
    totalCents: quote.totalCents,
    notes: quote.notes,
    terms: quote.terms,
    cancelReason: quote.cancelReason,
    publicUrl: quote.publicUrl,
    whatsappPhone: waRow?.displayPhoneNumber ?? null,
    items: quote.items,
  });

  return {
    buffer,
    filename: buildQuotePdfFilename(quote.number, quote.contactNameSnapshot),
    number: quote.number,
  };
}

export async function generatePublicQuotePdf(
  token: string
): Promise<GeneratedQuotePdf | null> {
  const pub = await getPublicQuoteByToken(token, { recordView: false });
  if (!pub) return null;

  const logoBytes = await loadTenantLogo(pub.organizationId);
  const buffer = await renderQuotePdfDocument({
    number: pub.quote.number,
    status: pub.quote.status,
    effectiveStatus: pub.quote.effectiveStatus,
    isTest: pub.quote.isTest,
    title: pub.quote.title,
    issuerName: pub.quote.issuerNameSnapshot,
    contactName: pub.quote.contactNameSnapshot,
    contactPhone: pub.quote.contactPhoneSnapshot,
    currency: pub.quote.currency,
    intlLocale: pub.intlLocale,
    locale: pub.locale,
    accent: pub.appearance.accent,
    logoBytes,
    createdAt: pub.quote.createdAt,
    issuedAt: pub.quote.issuedAt,
    validUntil: pub.quote.validUntil,
    subtotalCents: pub.quote.subtotalCents,
    discountCents: pub.quote.discountCents,
    totalCents: pub.quote.totalCents,
    notes: pub.quote.notes,
    terms: pub.quote.terms,
    cancelReason: pub.quote.cancelReason,
    publicUrl: pub.quote.publicUrl,
    whatsappPhone: pub.whatsappPhone,
    items: pub.quote.items,
  });

  return {
    buffer,
    filename: buildQuotePdfFilename(
      pub.quote.number,
      pub.quote.contactNameSnapshot
    ),
    number: pub.quote.number,
  };
}
