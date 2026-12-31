"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FileText, Link2, Plus, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatMoneyCents } from "@/lib/money";
import { DEFAULT_QUOTE_SETTINGS, type QuoteSettings } from "@/lib/quotes";
import {
  QuoteStatusBadge,
  formatQuoteDate,
  type SerializedQuoteDetail,
  type SerializedQuoteSummary,
} from "@/components/quotes/quote-status-badge";
import { QuoteEditorDialog } from "@/components/quotes/quote-editor-dialog";

export function QuoteShareDialog({
  open,
  onClose,
  conversationId,
  contact,
  supportsDocuments,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  conversationId: string;
  contact: { id: string; name: string; phone: string | null };
  supportsDocuments: boolean;
  onSent: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const [quotes, setQuotes] = useState<SerializedQuoteSummary[]>([]);
  const [settings, setSettings] = useState<QuoteSettings>(
    DEFAULT_QUOTE_SETTINGS
  );
  const [currency, setCurrency] = useState("COP");
  const [intlLocale, setIntlLocale] = useState("es-CO");
  const [loaded, setLoaded] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!open || editorOpen) {
      if (dialog.open) dialog.close();
      return;
    }
    if (!dialog.open) dialog.showModal();

    const ctrl = new AbortController();
    const params = new URLSearchParams({
      contactId: contact.id,
      conversationId,
      limit: "20",
    });
    fetch(`/api/quotes?${params.toString()}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) {
          setError("No se pudieron cargar las cotizaciones de este contacto.");
          setLoaded(true);
          return;
        }
        const data = (await res.json()) as {
          quotes: SerializedQuoteSummary[];
          settings: QuoteSettings;
          currency: string;
          intlLocale: string;
        };
        setQuotes(data.quotes ?? []);
        if (data.settings) setSettings(data.settings);
        if (data.currency) setCurrency(data.currency);
        if (data.intlLocale) setIntlLocale(data.intlLocale);
        setError(null);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError("No se pudo conectar con el servidor.");
        setLoaded(true);
      });
    return () => ctrl.abort();
  }, [open, editorOpen, contact.id, conversationId]);

  async function handleSend(quoteId: string, delivery: "pdf" | "link") {
    if (sendingId) return;
    setSendingId(`${quoteId}:${delivery}`);
    setError(null);
    try {
      const res = await fetch(`/api/quotes/${encodeURIComponent(quoteId)}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId, delivery }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: { message?: string } }
        | null;
      if (!res.ok || !payload?.ok) {
        setError(
          payload?.error?.message ??
            "No fue posible enviar la cotización. Revisa la conexión del canal."
        );
        return;
      }
      onSent();
      onClose();
    } catch {
      setError("No se pudo conectar con el servidor para enviar la cotización.");
    } finally {
      setSendingId(null);
    }
  }

  function handleCreated(created: SerializedQuoteDetail) {
    setQuotes((prev) => [created, ...prev]);
    setEditorOpen(false);
  }

  const sendableQuotes = quotes.filter(
    (q) =>
      q.effectiveStatus === "draft" ||
      q.effectiveStatus === "issued" ||
      q.effectiveStatus === "sent"
  );

  return (
    <>
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onCancel={(e) => {
          e.preventDefault();
          if (!sendingId) onClose();
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current && !sendingId) onClose();
        }}
        className="m-auto max-h-[min(86dvh,680px)] w-[min(560px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-border bg-card p-0 text-foreground shadow-2xl overscroll-contain backdrop:bg-black/50 backdrop:overscroll-contain"
      >
        <div className="flex max-h-[min(86dvh,680px)] flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold text-foreground">
                Enviar cotización
              </h2>
              <p className="truncate text-xs text-text-3">
                {contact.name}
                {supportsDocuments
                  ? " · PDF o enlace web"
                  : " · Solo enlace web en este canal"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => !sendingId && onClose()}
              aria-label="Cerrar selector de cotizaciones"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-3 hover:bg-secondary hover:text-foreground"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-text-2">
                Cotizaciones disponibles para enviar
              </p>
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => setEditorOpen(true)}
                className="min-h-9"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Nueva cotización
              </Button>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-lg border border-danger-soft bg-danger-tint px-3 py-2 text-xs text-danger-text"
              >
                {error}
              </p>
            )}

            {!loaded ? (
              <p className="py-6 text-center text-sm text-text-3">
                Cargando cotizaciones…
              </p>
            ) : sendableQuotes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border-strong bg-subtle px-4 py-8 text-center">
                <FileText
                  className="mx-auto h-7 w-7 text-text-3"
                  strokeWidth={1.6}
                  aria-hidden
                />
                <p className="mt-2 text-sm font-medium text-foreground">
                  Sin cotizaciones listas para este contacto
                </p>
                <p className="mt-1 text-xs text-text-3">
                  Crea una cotización desde el catálogo o con conceptos manuales y envíala en un clic.
                </p>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {sendableQuotes.map((q) => {
                  const total =
                    formatMoneyCents(q.totalCents, q.currency, intlLocale) ?? "0";
                  const busyPdf = sendingId === `${q.id}:pdf`;
                  const busyLink = sendingId === `${q.id}:link`;
                  return (
                    <li
                      key={q.id}
                      className="rounded-xl border border-border bg-subtle p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-semibold text-foreground">
                              {q.number}
                            </span>
                            <QuoteStatusBadge status={q.effectiveStatus} />
                          </div>
                          {q.title && (
                            <p className="mt-0.5 truncate text-xs text-text-2">
                              {q.title}
                            </p>
                          )}
                          <p className="mt-0.5 text-xs text-text-3">
                            {q.itemCount}{" "}
                            {q.itemCount === 1 ? "concepto" : "conceptos"} ·
                            Vigente hasta {formatQuoteDate(q.validUntil, intlLocale)}
                          </p>
                        </div>
                        <span className="shrink-0 text-sm font-bold text-foreground tabular-nums">
                          {total}
                        </span>
                      </div>

                      {q.status === "draft" && (
                        <p className="text-[11px] text-text-3">
                          Al enviarla se emitirá automáticamente y quedará congelada.
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        {supportsDocuments && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={Boolean(sendingId)}
                            onClick={() => void handleSend(q.id, "pdf")}
                            className="min-h-9 flex-1"
                          >
                            <Send className="h-3.5 w-3.5" aria-hidden />
                            {busyPdf ? "Enviando PDF…" : "Enviar PDF + enlace"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant={supportsDocuments ? "outline" : "default"}
                          disabled={Boolean(sendingId)}
                          onClick={() => void handleSend(q.id, "link")}
                          className="min-h-9 flex-1"
                        >
                          <Link2 className="h-3.5 w-3.5" aria-hidden />
                          {busyLink ? "Enviando…" : "Enviar enlace web"}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </dialog>

      <QuoteEditorDialog
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        onSaved={handleCreated}
        currency={currency}
        intlLocale={intlLocale}
        defaultSettings={settings}
        lockedContact={contact}
        lockedConversationId={conversationId}
      />
    </>
  );
}
