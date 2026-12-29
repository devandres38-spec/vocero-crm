"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Download, ExternalLink } from "lucide-react";
import { useEvents } from "@/components/use-events";
import { formatMoneyCents } from "@/lib/money";
import {
  QuoteStatusBadge,
  type SerializedQuoteSummary,
} from "@/components/quotes/quote-status-badge";

export function ContactQuotesSection({
  contactId,
  conversationId,
}: {
  contactId: string;
  conversationId: string;
}) {
  const [quotes, setQuotes] = useState<SerializedQuoteSummary[]>([]);
  const [intlLocale, setIntlLocale] = useState("es-CO");
  const [loaded, setLoaded] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        contactId,
        conversationId,
        limit: "3",
      });
      const res = await fetch(`/api/quotes?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        quotes?: SerializedQuoteSummary[];
        intlLocale?: string;
      };
      setQuotes(data.quotes ?? []);
      if (data.intlLocale) setIntlLocale(data.intlLocale);
    } finally {
      setLoaded(true);
    }
  }, [contactId, conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEvents({
    onQuoteUpdated: (ev) => {
      if (ev.contactId === contactId || ev.conversationId === conversationId) {
        void load();
      }
    },
  });

  async function copyLink(quote: SerializedQuoteSummary) {
    if (!quote.publicUrl) return;
    try {
      await navigator.clipboard.writeText(quote.publicUrl);
      setCopiedId(quote.id);
      setTimeout(() => setCopiedId((curr) => (curr === quote.id ? null : curr)), 1800);
    } catch {
      // portapapeles no disponible
    }
  }

  return (
    <section className="border-b p-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-2">
          Cotizaciones
        </h4>
        <Link
          href="/quotes"
          className="text-xs font-medium text-brand-text hover:underline"
        >
          Ver todas
        </Link>
      </div>

      {!loaded ? (
        <p className="text-xs text-text-3">Cargando…</p>
      ) : quotes.length === 0 ? (
        <p className="text-xs text-text-3">
          Aún no hay cotizaciones para este contacto. Usa el clip del compositor para crear y enviar una.
        </p>
      ) : (
        <ul className="space-y-2">
          {quotes.map((q) => (
            <li
              key={q.id}
              className="rounded-lg border border-border bg-subtle p-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-foreground">
                  {q.number}
                </span>
                <QuoteStatusBadge status={q.effectiveStatus} />
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="truncate text-text-2">
                  {q.title || `${q.itemCount} ${q.itemCount === 1 ? "concepto" : "conceptos"}`}
                </span>
                <span className="shrink-0 font-semibold text-foreground tabular-nums">
                  {formatMoneyCents(q.totalCents, q.currency, intlLocale) ?? "0"}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <a
                  href={`/api/quotes/${encodeURIComponent(q.id)}/pdf?download=1`}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-text-2 hover:bg-secondary hover:text-foreground"
                >
                  <Download className="h-3 w-3" aria-hidden />
                  PDF
                </a>
                {q.publicUrl && (
                  <>
                    <button
                      type="button"
                      onClick={() => void copyLink(q)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-text-2 hover:bg-secondary hover:text-foreground"
                    >
                      {copiedId === q.id ? (
                        <>
                          <Check className="h-3 w-3 text-success-text" aria-hidden />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden />
                          Enlace
                        </>
                      )}
                    </button>
                    <a
                      href={q.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-brand-text hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" aria-hidden />
                      Abrir
                    </a>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
