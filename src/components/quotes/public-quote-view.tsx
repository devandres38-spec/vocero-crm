"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  XCircle,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatMoneyCents } from "@/lib/money";
import { MAX_QUOTE_RESPONSE_NOTE_LEN } from "@/lib/quotes";
import { cn } from "@/lib/utils";
import {
  QuoteStatusBadge,
  formatQuoteDate,
  formatQuoteDateTime,
  type SerializedQuoteDetail,
} from "@/components/quotes/quote-status-badge";

export function PublicQuoteView({
  token,
  intlLocale,
  initialQuote,
}: {
  token: string;
  intlLocale: string;
  initialQuote: SerializedQuoteDetail;
}) {
  const [quote, setQuote] = useState<SerializedQuoteDetail>(initialQuote);
  const [pendingAction, setPendingAction] = useState<"accept" | "reject" | null>(
    null
  );
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogTitleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (pendingAction) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingAction]);

  const canRespond =
    quote.effectiveStatus === "issued" || quote.effectiveStatus === "sent";

  const formatMoney = (cents: number) =>
    formatMoneyCents(cents, quote.currency, intlLocale) ?? "0";

  async function submitDecision() {
    if (!pendingAction || submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(
        `/api/public/quotes/${encodeURIComponent(token)}/respond`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: pendingAction,
            note: note.trim() || null,
          }),
        }
      );
      const payload = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            status?: "accepted" | "rejected";
            respondedAt?: string;
            clientResponseNote?: string | null;
            error?: { code?: string; message?: string };
          }
        | null;

      if (!res.ok || !payload?.ok || !payload.status) {
        setError(
          payload?.error?.message ??
            "No fue posible registrar tu respuesta. Intenta nuevamente."
        );
        setSubmitting(false);
        return;
      }

      setQuote((prev) => ({
        ...prev,
        status: payload.status!,
        effectiveStatus: payload.status!,
        respondedAt: payload.respondedAt ?? new Date().toISOString(),
        clientResponseNote: payload.clientResponseNote ?? null,
      }));
      setFeedback(
        payload.status === "accepted"
          ? "Confirmamos la aceptación de tu cotización. El equipo ya fue notificado."
          : "Registramos el rechazo de la cotización. Si deseas ajustes, puedes escribirnos."
      );
      setNote("");
      setPendingAction(null);
    } catch {
      setError("No se pudo conectar con el servidor. Intenta de nuevo.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="space-y-6">
      {quote.isTest && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-warning-soft bg-warning-tint px-4 py-3 text-sm text-warning-text"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <strong>Cotización de prueba (Laboratorio):</strong> generada en un
            entorno de simulación sin validez comercial.
          </span>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2.5 rounded-xl border border-success-soft bg-success-tint px-4 py-3 text-sm text-success-text"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{feedback}</span>
        </div>
      )}

      {/* Cabecera de la cotización */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-serif text-2xl font-medium tracking-tight text-foreground sm:text-3xl">
                Cotización {quote.number}
              </h2>
              <QuoteStatusBadge status={quote.effectiveStatus} />
            </div>
            {quote.title && (
              <p className="text-base text-text-2 [text-wrap:pretty]">
                {quote.title}
              </p>
            )}
          </div>

          <a
            href={`/api/public/quotes/${encodeURIComponent(token)}/pdf`}
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "min-h-11 shrink-0 px-4 sm:min-h-9"
            )}
          >
            <Download className="h-4 w-4" aria-hidden />
            Descargar PDF
          </a>
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-4 border-t border-border pt-5 sm:grid-cols-3">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-text-3">
              Preparada para
            </dt>
            <dd className="mt-1 text-sm font-semibold text-foreground">
              {quote.contactNameSnapshot}
            </dd>
            {quote.contactPhoneSnapshot && (
              <dd className="text-xs text-text-3">
                {quote.contactPhoneSnapshot}
              </dd>
            )}
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-text-3">
              Fecha de emisión
            </dt>
            <dd className="mt-1 text-sm font-medium text-foreground">
              {formatQuoteDate(quote.issuedAt ?? quote.createdAt, intlLocale)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-text-3">
              Vigente hasta
            </dt>
            <dd className="mt-1 text-sm font-medium text-foreground">
              {formatQuoteDate(quote.validUntil, intlLocale)}
            </dd>
          </div>
        </dl>
      </section>

      {/* Banner de estado final o bloqueado */}
      {quote.effectiveStatus === "accepted" && (
        <section className="flex items-start gap-3 rounded-2xl border border-success-soft bg-success-tint p-4 text-sm text-success-text">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold">
              Cotización aceptada el{" "}
              {formatQuoteDateTime(quote.respondedAt, intlLocale)}
            </p>
            {quote.clientResponseNote && (
              <p className="opacity-90">«{quote.clientResponseNote}»</p>
            )}
          </div>
        </section>
      )}

      {quote.effectiveStatus === "rejected" && (
        <section className="flex items-start gap-3 rounded-2xl border border-danger-soft bg-danger-tint p-4 text-sm text-danger-text">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold">
              Cotización rechazada el{" "}
              {formatQuoteDateTime(quote.respondedAt, intlLocale)}
            </p>
            {quote.clientResponseNote && (
              <p className="opacity-90">«{quote.clientResponseNote}»</p>
            )}
          </div>
        </section>
      )}

      {quote.effectiveStatus === "cancelled" && (
        <section className="flex items-start gap-3 rounded-2xl border border-border-strong bg-card p-4 text-sm text-text-2">
          <Ban className="mt-0.5 h-5 w-5 shrink-0 text-text-3" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold text-foreground">
              Esta cotización fue anulada y ya no puede aceptarse.
            </p>
            {quote.cancelReason && <p>Motivo: {quote.cancelReason}</p>}
          </div>
        </section>
      )}

      {quote.effectiveStatus === "expired" && (
        <section className="flex items-start gap-3 rounded-2xl border border-warning-soft bg-warning-tint p-4 text-sm text-warning-text">
          <Clock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">
              La vigencia de esta cotización venció el{" "}
              {formatQuoteDate(quote.validUntil, intlLocale)}.
            </p>
            <p className="mt-0.5 opacity-90">
              Solicita una versión actualizada si aún te interesa avanzar.
            </p>
          </div>
        </section>
      )}

      {/* Conceptos y totales */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="border-b border-border px-5 py-3.5 sm:px-6">
          <h3 className="text-sm font-semibold text-foreground">
            Detalle de conceptos
          </h3>
        </div>

        <div
          role="region"
          aria-label="Conceptos de la cotización"
          tabIndex={0}
          className="overflow-x-auto"
        >
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-subtle text-xs font-semibold uppercase tracking-wider text-text-3">
                <th scope="col" className="px-5 py-3 sm:px-6">
                  Concepto
                </th>
                <th scope="col" className="px-3 py-3 text-right">
                  Cant.
                </th>
                <th
                  scope="col"
                  className="hidden px-3 py-3 text-right sm:table-cell"
                >
                  Unitario
                </th>
                <th scope="col" className="px-5 py-3 text-right sm:px-6">
                  Importe
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {quote.items.map((item) => (
                <tr key={item.id}>
                  <td className="px-5 py-3.5 align-top sm:px-6">
                    <p className="font-medium text-foreground">{item.name}</p>
                    {item.description && (
                      <p className="mt-0.5 text-xs text-text-3 [text-wrap:pretty]">
                        {item.description}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-text-3 tabular-nums sm:hidden">
                      Unitario: {formatMoney(item.unitPriceCents)}
                    </p>
                  </td>
                  <td className="px-3 py-3.5 text-right align-top font-medium text-foreground tabular-nums">
                    {item.quantity}
                  </td>
                  <td className="hidden px-3 py-3.5 text-right align-top text-text-2 tabular-nums sm:table-cell">
                    {formatMoney(item.unitPriceCents)}
                  </td>
                  <td className="px-5 py-3.5 text-right align-top font-semibold text-foreground tabular-nums sm:px-6">
                    {formatMoney(item.lineTotalCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border-t border-border bg-subtle px-5 py-4 sm:px-6">
          <dl className="ml-auto max-w-xs space-y-2 text-sm">
            <div className="flex items-center justify-between text-text-2">
              <dt>Subtotal</dt>
              <dd className="tabular-nums">
                {formatMoney(quote.subtotalCents)}
              </dd>
            </div>
            {quote.discountCents > 0 && (
              <div className="flex items-center justify-between text-success-text">
                <dt>Descuento</dt>
                <dd className="tabular-nums">
                  − {formatMoney(quote.discountCents)}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-border pt-2.5 text-base font-bold text-foreground">
              <dt>Total ({quote.currency})</dt>
              <dd className="tabular-nums text-brand-text">
                {formatMoney(quote.totalCents)}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Observaciones y Condiciones */}
      {(quote.notes || quote.terms) && (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {quote.notes && (
            <div className="rounded-2xl border border-border bg-card p-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-text-3">
                Observaciones
              </h3>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-text-2">
                {quote.notes}
              </p>
            </div>
          )}
          {quote.terms && (
            <div className="rounded-2xl border border-border bg-card p-5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-text-3">
                Condiciones comerciales
              </h3>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-text-2">
                {quote.terms}
              </p>
            </div>
          )}
        </section>
      )}

      {/* Acciones de respuesta del cliente */}
      {canRespond && (
        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-base font-semibold text-foreground">
                ¿Deseas aprobar esta cotización?
              </h3>
              <p className="mt-0.5 text-sm text-text-2">
                Tu respuesta quedará registrada de inmediato para el equipo.
              </p>
            </div>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-10"
                onClick={() => {
                  setError(null);
                  setPendingAction("reject");
                }}
              >
                <XCircle className="h-4 w-4" aria-hidden />
                Rechazar
              </Button>
              <Button
                type="button"
                className="min-h-11 sm:min-h-10"
                onClick={() => {
                  setError(null);
                  setPendingAction("accept");
                }}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                Aceptar cotización
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Modal nativo de confirmación */}
      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        onCancel={(e) => {
          e.preventDefault();
          if (!submitting) setPendingAction(null);
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current && !submitting) {
            setPendingAction(null);
          }
        }}
        className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-0 text-foreground shadow-2xl overscroll-contain backdrop:bg-black/50 backdrop:overscroll-contain"
      >
        <div className="space-y-4 p-5 sm:p-6">
          <div>
            <h3 id={dialogTitleId} className="text-lg font-semibold text-foreground">
              {pendingAction === "accept"
                ? `¿Aceptar cotización ${quote.number}?`
                : `¿Rechazar cotización ${quote.number}?`}
            </h3>
            <p className="mt-1 text-sm text-text-2">
              {pendingAction === "accept"
                ? `Confirmarás el total de ${formatMoney(quote.totalCents)} y notificaremos al equipo.`
                : "Esta decisión quedará registrada y cerrará la cotización."}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="public-quote-response-note"
              className="block text-sm font-medium text-foreground"
            >
              Nota opcional
            </label>
            <Textarea
              id="public-quote-response-note"
              rows={3}
              maxLength={MAX_QUOTE_RESPONSE_NOTE_LEN}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                pendingAction === "accept"
                  ? "Ej. Confirmado, podemos empezar el lunes."
                  : "Ej. Prefiero ajustar cantidades antes de confirmar."
              }
              className="text-base sm:text-sm"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-danger-text">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              autoFocus={pendingAction === "reject"}
              disabled={submitting}
              onClick={() => setPendingAction(null)}
              className="min-h-11 sm:min-h-9"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant={pendingAction === "reject" ? "destructive" : "default"}
              disabled={submitting}
              onClick={() => void submitDecision()}
              className="min-h-11 sm:min-h-9"
            >
              {submitting
                ? "Registrando…"
                : pendingAction === "accept"
                  ? "Confirmar aceptación"
                  : "Confirmar rechazo"}
            </Button>
          </div>
        </div>
      </dialog>
    </article>
  );
}
