import { eq } from "drizzle-orm";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { formatMoneyCents } from "@/lib/money";
import { formatQuotePdfCaption, formatQuoteShareText } from "@/lib/quotes";
import { capabilitiesFor } from "@/server/channels/capabilities";
import { pausarIaTrasEnvioDeLaBandeja } from "@/server/inbox/pausa-manual";
import { SendError, sendMediaMessage, sendText } from "@/server/inbox/send";
import { handleQuoteError, sendQuoteBodySchema } from "@/server/quotes/http";
import { generateQuotePdf } from "@/server/quotes/pdf";
import {
  getQuoteById,
  getQuoteSettings,
  issueQuote,
  markQuoteSent,
} from "@/server/quotes/store";
import { MediaValidationError } from "@/server/whatsapp/media";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const SEND_ERROR_STATUS: Record<SendError["code"], number> = {
  sandbox_violation: 403,
  not_connected: 409,
  reconnect_required: 409,
  window_closed: 409,
  message_limit: 409,
  text_too_long: 422,
  meta_error: 422,
  meta_unavailable: 503,
  upload_failed: 502,
  reply_unavailable: 422,
};

function formatDateShort(date: Date | null, intlLocale: string): string | null {
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Envía una cotización a una conversación del contacto.
 *
 * Diferencia emisión de envío confirmado:
 * 1. Si viene en `draft`, primero la emite (`issued`) para congelar snapshot y
 *    generar `publicToken`.
 * 2. Ejecuta el envío real (`sendMediaMessage` o `sendText`).
 * 3. Solo si la entrega se confirma sin error, marca `status = "sent"` + `sentAt`
 *    y pausa la IA. Si el canal falla, la cotización queda en `issued`.
 */
export const POST = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const parsed = await parseBody(req, sendQuoteBodySchema);
  if (!parsed.ok) return parsed.response;

  const { conversationId, delivery } = parsed.data;
  const db = getDb();

  const [conv] = await db
    .select({
      id: schema.conversation.id,
      contactId: schema.conversation.contactId,
      channel: schema.conversation.channel,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        session.organizationId,
        eq(schema.conversation.id, conversationId)
      )
    )
    .limit(1);

  if (!conv) {
    return apiError(404, "conversation_not_found", "Conversación no encontrada.");
  }

  let quote = await getQuoteById(session.organizationId, id);
  if (!quote) {
    return apiError(404, "quote_not_found", "Cotización no encontrada.");
  }

  if (conv.isTest) {
    return apiError(
      403,
      "sandbox_violation",
      "No se pueden enviar cotizaciones por canales reales desde conversaciones de prueba."
    );
  }

  if (quote.isTest !== conv.isTest) {
    return apiError(
      409,
      "test_scope_mismatch",
      "No se puede enviar una cotización de prueba a una conversación real ni viceversa."
    );
  }

  if (!quote.contactId || quote.contactId !== conv.contactId) {
    return apiError(
      409,
      "contact_mismatch",
      "La cotización no corresponde al contacto de esta conversación."
    );
  }

  if (quote.effectiveStatus === "cancelled") {
    return apiError(
      409,
      "quote_cancelled",
      "La cotización está anulada y no puede enviarse."
    );
  }
  if (
    quote.effectiveStatus === "expired" ||
    (quote.validUntil !== null && quote.validUntil.getTime() < Date.now())
  ) {
    return apiError(
      409,
      "quote_expired",
      "La cotización está vencida; actualiza su vigencia o duplícala antes de enviarla."
    );
  }
  if (quote.effectiveStatus === "accepted" || quote.effectiveStatus === "rejected") {
    return apiError(
      409,
      "quote_already_responded",
      "La cotización ya recibió respuesta final del cliente."
    );
  }

  const caps = capabilitiesFor(conv.channel);
  const actualDelivery =
    delivery === "pdf" && caps.outboundDocuments ? "pdf" : "link";

  if (delivery === "pdf" && !caps.outboundDocuments) {
    return apiError(
      422,
      "channel_without_documents",
      "Este canal no permite enviar documentos PDF; envíala como enlace web."
    );
  }

  try {
    if (quote.status === "draft") {
      quote = await issueQuote(session.organizationId, quote.id);
    }

    if (!quote.publicUrl) {
      return apiError(
        409,
        "quote_not_issued",
        "La cotización no tiene enlace público activo."
      );
    }

    const { intlLocale } = await getQuoteSettings(session.organizationId);
    const totalFormatted =
      formatMoneyCents(quote.totalCents, quote.currency, intlLocale) ??
      `${quote.totalCents / 100} ${quote.currency}`;
    const validUntilFormatted = formatDateShort(quote.validUntil, intlLocale);

    let messageId: string;

    if (actualDelivery === "pdf") {
      const generated = await generateQuotePdf(session.organizationId, quote.id);
      if (!generated) {
        return apiError(404, "quote_not_found", "Cotización no encontrada.");
      }
      const caption = formatQuotePdfCaption({
        number: quote.number,
        title: quote.title,
        totalFormatted,
        validUntilFormatted,
        publicUrl: quote.publicUrl,
      });
      const result = await sendMediaMessage({
        conversationId: conv.id,
        organizationId: session.organizationId,
        file: {
          data: generated.buffer,
          mimeType: "application/pdf",
          fileName: generated.filename,
        },
        caption,
      });
      messageId = result.messageId;
    } else {
      const text = formatQuoteShareText({
        number: quote.number,
        title: quote.title,
        totalFormatted,
        validUntilFormatted,
        publicUrl: quote.publicUrl,
        channel: conv.channel,
      });
      const result = await sendText({
        conversationId: conv.id,
        organizationId: session.organizationId,
        text,
      });
      messageId = result.messageId;
    }

    // Solo tras entrega confirmada promovemos a `sent` y pausamos la IA.
    const sentQuote = await markQuoteSent(session.organizationId, quote.id, {
      conversationId: conv.id,
    });
    await pausarIaTrasEnvioDeLaBandeja(session.organizationId, conv.id);

    return Response.json(
      { ok: true, messageId, delivery: actualDelivery, quote: sentQuote },
      { status: 201 }
    );
  } catch (err) {
    const handled = handleQuoteError(err);
    if (handled) return handled;
    if (err instanceof MediaValidationError) {
      return apiError(
        err.code === "too_large" ? 413 : 415,
        err.code,
        err.message
      );
    }
    if (err instanceof SendError) {
      return apiError(SEND_ERROR_STATUS[err.code], err.code, err.message);
    }
    throw err;
  }
});
