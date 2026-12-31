"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  FileText,
  Pencil,
  Plus,
  Search,
  Send,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useEvents } from "@/components/use-events";
import { formatMoneyCents } from "@/lib/money";
import {
  MAX_QUOTE_CANCEL_REASON_LEN,
  MAX_QUOTE_NOTES_LEN,
  MAX_QUOTE_PREFIX_LEN,
  MAX_QUOTE_TERMS_LEN,
  MAX_QUOTE_VALIDITY_DAYS,
  MIN_QUOTE_VALIDITY_DAYS,
  type QuoteEffectiveStatus,
  type QuoteSettings,
} from "@/lib/quotes";
import { cn } from "@/lib/utils";
import { QuoteEditorDialog } from "@/components/quotes/quote-editor-dialog";
import {
  QuoteStatusBadge,
  formatQuoteDate,
  formatQuoteDateTime,
  quoteStatusLabel,
  type SerializedQuoteDetail,
  type SerializedQuoteSummary,
} from "@/components/quotes/quote-status-badge";

type SummaryCounts = {
  total: number;
  draft: number;
  issued: number;
  sent: number;
  accepted: number;
  rejected: number;
  cancelled: number;
  expired: number;
};

type StatusFilter = "all" | QuoteEffectiveStatus;

const STATUS_FILTER_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "Todas" },
  { value: "draft", label: "Borradores" },
  { value: "issued", label: "Emitidas" },
  { value: "sent", label: "Enviadas" },
  { value: "accepted", label: "Aceptadas" },
  { value: "rejected", label: "Rechazadas" },
  { value: "expired", label: "Vencidas" },
  { value: "cancelled", label: "Anuladas" },
];

export function QuotesClient({
  puedeConfigurar,
  initialQuotes,
  initialSummary,
  initialSettings,
  currency,
  intlLocale,
}: {
  puedeConfigurar: boolean;
  initialQuotes: SerializedQuoteSummary[];
  initialSummary: SummaryCounts;
  initialSettings: QuoteSettings;
  currency: string;
  intlLocale: string;
}) {
  const [tab, setTab] = useState<"list" | "settings">("list");
  const [quotes, setQuotes] = useState<SerializedQuoteSummary[]>(initialQuotes);
  const [summary, setSummary] = useState<SummaryCounts>(initialSummary);
  const [settings, setSettings] = useState<QuoteSettings>(initialSettings);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQuote, setEditingQuote] = useState<SerializedQuoteDetail | null>(
    null
  );
  const [detailQuote, setDetailQuote] = useState<SerializedQuoteDetail | null>(
    null
  );
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] =
    useState<SerializedQuoteSummary | null>(null);
  const [cancelTarget, setCancelTarget] =
    useState<SerializedQuoteSummary | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  // Formulario de configuración comercial
  const [prefixInput, setPrefixInput] = useState(initialSettings.prefix);
  const [validityInput, setValidityInput] = useState(
    String(initialSettings.defaultValidityDays)
  );
  const [defaultNotesInput, setDefaultNotesInput] = useState(
    initialSettings.defaultNotes ?? ""
  );
  const [defaultTermsInput, setDefaultTermsInput] = useState(
    initialSettings.defaultTerms ?? ""
  );
  const [aiQuotesInput, setAiQuotesInput] = useState(
    initialSettings.aiQuotesEnabled
  );
  const [savingSettings, setSavingSettings] = useState(false);

  const detailDialogRef = useRef<HTMLDialogElement>(null);
  const filterDialogRef = useRef<HTMLDialogElement>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const cancelDialogRef = useRef<HTMLDialogElement>(null);

  const detailTitleId = useId();
  const filterTitleId = useId();
  const deleteTitleId = useId();
  const cancelTitleId = useId();

  const notify = (msg: string) => {
    setErrorMessage(null);
    setStatusMessage(msg);
  };

  const fetchList = useCallback(
    async (opts?: { q?: string; status?: StatusFilter }) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "100" });
        const qVal = opts?.q ?? query;
        const stVal = opts?.status ?? statusFilter;
        if (qVal.trim()) params.set("q", qVal.trim());
        if (stVal !== "all") params.set("status", stVal);
        const res = await fetch(`/api/quotes?${params.toString()}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          quotes: SerializedQuoteSummary[];
          summary: SummaryCounts;
          settings: QuoteSettings;
        };
        setQuotes(data.quotes ?? []);
        if (data.summary) setSummary(data.summary);
        if (data.settings) setSettings(data.settings);
      } finally {
        setLoading(false);
      }
    },
    [query, statusFilter]
  );

  // Debounce de búsqueda/filtro
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchList();
    }, 180);
    return () => clearTimeout(timer);
  }, [query, statusFilter, fetchList]);

  useEvents({
    onQuoteUpdated: () => {
      void fetchList();
      if (detailQuote) {
        void openDetail(detailQuote.id, { silent: true });
      }
    },
  });

  // Control de diálogos nativos
  useEffect(() => {
    const d = detailDialogRef.current;
    if (!d) return;
    if (detailQuote && !editorOpen && !deleteTarget && !cancelTarget) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [detailQuote, editorOpen, deleteTarget, cancelTarget]);

  useEffect(() => {
    const d = filterDialogRef.current;
    if (!d) return;
    if (mobileFilterOpen) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [mobileFilterOpen]);

  useEffect(() => {
    const d = deleteDialogRef.current;
    if (!d) return;
    if (deleteTarget) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [deleteTarget]);

  useEffect(() => {
    const d = cancelDialogRef.current;
    if (!d) return;
    if (cancelTarget) {
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
  }, [cancelTarget]);

  const formatMoney = (cents: number, curr = currency) =>
    formatMoneyCents(cents, curr, intlLocale) ?? "0";

  async function openDetail(id: string, opts?: { silent?: boolean }) {
    if (!opts?.silent) setLoadingDetail(true);
    try {
      const res = await fetch(`/api/quotes/${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { quote: SerializedQuoteDetail };
      setDetailQuote(data.quote);
    } finally {
      if (!opts?.silent) setLoadingDetail(false);
    }
  }

  async function openEditDraft(id: string) {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/quotes/${encodeURIComponent(id)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { quote: SerializedQuoteDetail };
      if (data.quote.status !== "draft") {
        setDetailQuote(data.quote);
        return;
      }
      setDetailQuote(null);
      setEditingQuote(data.quote);
      setEditorOpen(true);
    } finally {
      setLoadingDetail(false);
    }
  }

  async function runStatusAction(
    id: string,
    action: "issue" | "mark_sent" | "accept" | "reject" | "cancel",
    extra?: { reason?: string }
  ) {
    setBusyAction(`${id}:${action}`);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/quotes/${encodeURIComponent(id)}/status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, reason: extra?.reason || null }),
      });
      const data = (await res.json().catch(() => null)) as
        | { quote?: SerializedQuoteDetail; error?: { message?: string } }
        | null;
      if (!res.ok || !data?.quote) {
        setErrorMessage(
          data?.error?.message ?? "No se pudo actualizar el estado."
        );
        return;
      }
      if (detailQuote?.id === id) setDetailQuote(data.quote);
      setCancelTarget(null);
      setCancelReason("");
      notify(
        action === "issue"
          ? `Cotización ${data.quote.number} emitida y lista para compartir.`
          : action === "mark_sent"
            ? `Cotización ${data.quote.number} marcada como enviada.`
            : action === "cancel"
              ? `Cotización ${data.quote.number} anulada.`
              : `Estado de ${data.quote.number} actualizado a ${quoteStatusLabel(data.quote.effectiveStatus)}.`
      );
      void fetchList();
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDuplicate(id: string) {
    setBusyAction(`${id}:duplicate`);
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/quotes/${encodeURIComponent(id)}/duplicate`,
        { method: "POST" }
      );
      const data = (await res.json().catch(() => null)) as
        | { quote?: SerializedQuoteDetail; error?: { message?: string } }
        | null;
      if (!res.ok || !data?.quote) {
        setErrorMessage(
          data?.error?.message ?? "No se pudo duplicar la cotización."
        );
        return;
      }
      setDetailQuote(null);
      setEditingQuote(data.quote);
      setEditorOpen(true);
      notify(`Se creó el borrador ${data.quote.number}.`);
      void fetchList();
    } finally {
      setBusyAction(null);
    }
  }

  async function confirmDeleteDraft() {
    if (!deleteTarget) return;
    setBusyAction(`${deleteTarget.id}:delete`);
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/quotes/${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" }
      );
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: { message?: string } }
        | null;
      if (!res.ok) {
        setErrorMessage(
          data?.error?.message ?? "No se pudo eliminar el borrador."
        );
        return;
      }
      if (detailQuote?.id === deleteTarget.id) setDetailQuote(null);
      notify(`Borrador ${deleteTarget.number} eliminado.`);
      setDeleteTarget(null);
      void fetchList();
    } finally {
      setBusyAction(null);
    }
  }

  async function copyPublicLink(quote: SerializedQuoteSummary) {
    if (!quote.publicUrl) return;
    try {
      await navigator.clipboard.writeText(quote.publicUrl);
      setCopiedId(quote.id);
      notify(`Enlace privado de ${quote.number} copiado al portapapeles.`);
      setTimeout(
        () => setCopiedId((curr) => (curr === quote.id ? null : curr)),
        2000
      );
    } catch {
      setErrorMessage("No se pudo copiar el enlace al portapapeles.");
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const days = Number(validityInput);
      const res = await fetch("/api/quotes/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prefix: prefixInput.trim().toUpperCase(),
          defaultValidityDays: Number.isFinite(days) ? Math.trunc(days) : 15,
          defaultNotes: defaultNotesInput.trim() || null,
          defaultTerms: defaultTermsInput.trim() || null,
          aiQuotesEnabled: aiQuotesInput,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { settings?: QuoteSettings; error?: { message?: string } }
        | null;
      if (!res.ok || !data?.settings) {
        setErrorMessage(
          data?.error?.message ?? "No se pudo guardar la configuración."
        );
        return;
      }
      setSettings(data.settings);
      setPrefixInput(data.settings.prefix);
      setValidityInput(String(data.settings.defaultValidityDays));
      setDefaultNotesInput(data.settings.defaultNotes ?? "");
      setDefaultTermsInput(data.settings.defaultTerms ?? "");
      setAiQuotesInput(data.settings.aiQuotesEnabled);
      notify("Configuración de cotizaciones guardada.");
    } finally {
      setSavingSettings(false);
    }
  }

  const activeFiltersCount = statusFilter === "all" ? 0 : 1;

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-subtle">
      <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
        {/* Cabecera limpia y responsiva */}
        <header className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Cotizaciones
              </h1>
              <p className="mt-0.5 text-sm text-text-2">
                Crea propuestas formales, comparte enlaces privados o PDF y haz seguimiento de aceptación.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                onClick={() => {
                  setEditingQuote(null);
                  setEditorOpen(true);
                }}
                className="min-h-11 w-full sm:min-h-9 sm:w-auto"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Nueva cotización
              </Button>
            </div>
          </div>

          {puedeConfigurar && (
            <div
              role="tablist"
              aria-label="Secciones de cotizaciones"
              className="flex gap-1 border-b border-border"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "list"}
                onClick={() => setTab("list")}
                className={cn(
                  "inline-flex min-h-10 items-center gap-2 border-b-2 px-3.5 text-sm font-medium transition-colors",
                  tab === "list"
                    ? "border-brand text-brand-text"
                    : "border-transparent text-text-2 hover:text-foreground"
                )}
              >
                <FileText className="h-4 w-4" aria-hidden />
                Listado ({summary.total})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "settings"}
                onClick={() => setTab("settings")}
                className={cn(
                  "inline-flex min-h-10 items-center gap-2 border-b-2 px-3.5 text-sm font-medium transition-colors",
                  tab === "settings"
                    ? "border-brand text-brand-text"
                    : "border-transparent text-text-2 hover:text-foreground"
                )}
              >
                <Settings2 className="h-4 w-4" aria-hidden />
                Configuración
              </button>
            </div>
          )}
        </header>

        {/* Mensajes accesibles */}
        <div aria-live="polite" className="space-y-2">
          {statusMessage && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-xl border border-success-soft bg-success-tint px-4 py-2.5 text-sm text-success-text"
            >
              <span>{statusMessage}</span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                aria-label="Cerrar aviso"
                className="rounded p-1 hover:bg-secondary"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          )}
          {errorMessage && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-xl border border-danger-soft bg-danger-tint px-4 py-2.5 text-sm text-danger-text"
            >
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Cerrar error"
                className="rounded p-1 hover:bg-secondary"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>
          )}
        </div>

        {tab === "settings" && puedeConfigurar ? (
          <section className="max-w-2xl rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
            <h2 className="text-base font-semibold text-foreground">
              Configuración comercial de cotizaciones
            </h2>
            <p className="mt-1 text-sm text-text-2">
              Los cambios aplican a nuevas cotizaciones sin alterar las que ya fueron emitidas.
            </p>

            <form onSubmit={(e) => void saveSettings(e)} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="qs-prefix"
                    className="block text-sm font-medium text-foreground"
                  >
                    Prefijo de numeración
                  </label>
                  <Input
                    id="qs-prefix"
                    value={prefixInput}
                    maxLength={MAX_QUOTE_PREFIX_LEN}
                    onChange={(e) =>
                      setPrefixInput(
                        e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "")
                      )
                    }
                    placeholder="COT"
                    className="font-mono text-base sm:text-sm"
                  />
                  <p className="text-xs text-text-3">
                    Ejemplo: {prefixInput || "COT"}-0001 («TEST» está reservado al Laboratorio).
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="qs-validity"
                    className="block text-sm font-medium text-foreground"
                  >
                    Vigencia predeterminada (días)
                  </label>
                  <Input
                    id="qs-validity"
                    type="number"
                    min={MIN_QUOTE_VALIDITY_DAYS}
                    max={MAX_QUOTE_VALIDITY_DAYS}
                    value={validityInput}
                    onChange={(e) => setValidityInput(e.target.value)}
                    className="text-base tabular-nums sm:text-sm"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="qs-notes"
                  className="block text-sm font-medium text-foreground"
                >
                  Observaciones predeterminadas
                </label>
                <Textarea
                  id="qs-notes"
                  rows={3}
                  maxLength={MAX_QUOTE_NOTES_LEN}
                  value={defaultNotesInput}
                  onChange={(e) => setDefaultNotesInput(e.target.value)}
                  placeholder="Opcional: nota que se precargará en las nuevas cotizaciones."
                  className="text-base sm:text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="qs-terms"
                  className="block text-sm font-medium text-foreground"
                >
                  Condiciones comerciales predeterminadas
                </label>
                <Textarea
                  id="qs-terms"
                  rows={4}
                  maxLength={MAX_QUOTE_TERMS_LEN}
                  value={defaultTermsInput}
                  onChange={(e) => setDefaultTermsInput(e.target.value)}
                  placeholder="Ej. Precios en COP. Validez sujeta a la fecha indicada."
                  className="text-base sm:text-sm"
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-subtle px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    Cotizaciones asistidas por Nea Agent
                  </p>
                  <p className="text-xs text-text-3">
                    Permite que el agente genere cotizaciones oficiales desde tu catálogo publicado (requiere Fase 2 activa).
                  </p>
                </div>
                <Switch
                  checked={aiQuotesInput}
                  label="Cotizaciones asistidas por Nea Agent"
                  onCheckedChange={setAiQuotesInput}
                />
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  type="submit"
                  disabled={savingSettings}
                  className="min-h-11 sm:min-h-9"
                >
                  {savingSettings ? "Guardando…" : "Guardar configuración"}
                </Button>
              </div>
            </form>
          </section>
        ) : (
          <>
            {/* Barra compacta de resumen (sin carditis excesiva) */}
            <section
              aria-label="Resumen de cotizaciones"
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
            >
              <div className="rounded-xl border border-border bg-card px-4 py-3">
                <p className="text-xs font-medium text-text-3">Pendientes</p>
                <p className="mt-0.5 text-xl font-bold text-foreground tabular-nums">
                  {summary.issued + summary.sent}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card px-4 py-3">
                <p className="text-xs font-medium text-text-3">Aceptadas</p>
                <p className="mt-0.5 text-xl font-bold text-success-text tabular-nums">
                  {summary.accepted}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card px-4 py-3">
                <p className="text-xs font-medium text-text-3">Borradores</p>
                <p className="mt-0.5 text-xl font-bold text-foreground tabular-nums">
                  {summary.draft}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card px-4 py-3">
                <p className="text-xs font-medium text-text-3">
                  Vencidas / Anuladas
                </p>
                <p className="mt-0.5 text-xl font-bold text-text-2 tabular-nums">
                  {summary.expired + summary.cancelled}
                </p>
              </div>
            </section>

            {/* Filtros: móvil (búsqueda + botón Filtros) y escritorio (píldoras de estado) */}
            <section aria-label="Filtros de cotizaciones" className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                    aria-hidden
                  />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar por número, contacto o asunto…"
                    aria-label="Buscar cotizaciones"
                    className="min-h-11 bg-card pl-9 text-base sm:min-h-9 sm:text-sm"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setMobileFilterOpen(true)}
                  className="min-h-11 shrink-0 sm:hidden"
                >
                  <SlidersHorizontal className="h-4 w-4" aria-hidden />
                  Filtros
                  {activeFiltersCount > 0 && (
                    <span className="ml-1 rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold text-brand-fg">
                      {activeFiltersCount}
                    </span>
                  )}
                </Button>
              </div>

              <div className="hidden flex-wrap gap-1.5 sm:flex">
                {STATUS_FILTER_OPTIONS.map((opt) => {
                  const count =
                    opt.value === "all" ? summary.total : summary[opt.value];
                  const active = statusFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(opt.value)}
                      className={cn(
                        "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
                        active
                          ? "border-brand bg-brand text-brand-fg"
                          : "border-border bg-card text-text-2 hover:bg-secondary hover:text-foreground"
                      )}
                    >
                      {opt.label}
                      <span className="tabular-nums opacity-80">({count})</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Listado responsivo: tabla semántica en escritorio, tarjetas compactas en móvil */}
            {quotes.length === 0 ? (
              <section className="rounded-2xl border border-dashed border-border-strong bg-card px-6 py-12 text-center">
                <FileText
                  className="mx-auto h-9 w-9 text-text-3"
                  strokeWidth={1.5}
                  aria-hidden
                />
                <h2 className="mt-3 text-base font-semibold text-foreground">
                  {query || statusFilter !== "all"
                    ? "No encontramos cotizaciones con esos filtros"
                    : "Aún no tienes cotizaciones"}
                </h2>
                <p className="mt-1 text-sm text-text-2">
                  {query || statusFilter !== "all"
                    ? "Prueba limpiando la búsqueda o eligiendo otro estado."
                    : "Crea tu primera cotización seleccionando productos del catálogo o agregando conceptos manuales."}
                </p>
                {!query && statusFilter === "all" && (
                  <Button
                    type="button"
                    className="mt-4 min-h-10"
                    onClick={() => {
                      setEditingQuote(null);
                      setEditorOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                    Crear primera cotización
                  </Button>
                )}
              </section>
            ) : (
              <div>
                {/* Tarjetas compactas en móvil (< md) */}
                <ul className="space-y-2.5 md:hidden">
                  {quotes.map((q) => (
                    <li
                      key={q.id}
                      className="rounded-xl border border-border bg-card p-4 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void openDetail(q.id)}
                          className="min-w-0 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold text-foreground">
                              {q.number}
                            </span>
                            <QuoteStatusBadge status={q.effectiveStatus} />
                          </div>
                          <p className="mt-1 truncate text-sm font-medium text-foreground">
                            {q.contactNameSnapshot}
                          </p>
                          {q.title && (
                            <p className="truncate text-xs text-text-3">
                              {q.title}
                            </p>
                          )}
                        </button>
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-bold text-foreground tabular-nums">
                            {formatMoney(q.totalCents, q.currency)}
                          </p>
                          <p className="text-[11px] text-text-3">
                            Vig. {formatQuoteDate(q.validUntil, intlLocale)}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void openDetail(q.id)}
                          className="min-h-9 flex-1"
                        >
                          Ver detalle
                        </Button>
                        {q.status === "draft" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => void openEditDraft(q.id)}
                            className="min-h-9"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            Editar
                          </Button>
                        ) : q.publicUrl ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => void copyPublicLink(q)}
                            className="min-h-9"
                          >
                            {copiedId === q.id ? (
                              <Check className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden />
                            )}
                            Enlace
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Tabla semántica en tablet y escritorio (>= md) */}
                <div
                  role="region"
                  aria-label="Tabla de cotizaciones"
                  tabIndex={0}
                  className="hidden overflow-x-auto rounded-2xl border border-border bg-card shadow-sm md:block"
                >
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-border bg-subtle text-xs font-semibold uppercase tracking-wider text-text-3">
                        <th scope="col" className="px-4 py-3">
                          Número
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Contacto
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Estado
                        </th>
                        <th scope="col" className="px-4 py-3 text-right">
                          Total
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Vigencia
                        </th>
                        <th scope="col" className="px-4 py-3 text-right">
                          Acciones
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {quotes.map((q) => (
                        <tr
                          key={q.id}
                          className="transition-colors hover:bg-subtle"
                        >
                          <td className="px-4 py-3.5 align-middle">
                            <button
                              type="button"
                              onClick={() => void openDetail(q.id)}
                              className="font-mono font-semibold text-foreground hover:text-brand-text hover:underline"
                            >
                              {q.number}
                            </button>
                            {q.title && (
                              <p className="max-w-[200px] truncate text-xs text-text-3">
                                {q.title}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-middle">
                            <p className="font-medium text-foreground">
                              {q.contactNameSnapshot}
                            </p>
                            {q.contactPhoneSnapshot && (
                              <p className="text-xs text-text-3">
                                {q.contactPhoneSnapshot}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-middle">
                            <QuoteStatusBadge status={q.effectiveStatus} />
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle font-semibold text-foreground tabular-nums">
                            {formatMoney(q.totalCents, q.currency)}
                          </td>
                          <td className="px-4 py-3.5 align-middle text-xs text-text-2">
                            {formatQuoteDate(q.validUntil, intlLocale)}
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle">
                            <div className="inline-flex items-center justify-end gap-1">
                              {q.status === "draft" && (
                                <button
                                  type="button"
                                  title="Editar borrador"
                                  aria-label={`Editar ${q.number}`}
                                  onClick={() => void openEditDraft(q.id)}
                                  className="rounded-lg p-2 text-text-2 hover:bg-secondary hover:text-foreground"
                                >
                                  <Pencil className="h-4 w-4" aria-hidden />
                                </button>
                              )}
                              {q.publicUrl && (
                                <button
                                  type="button"
                                  title="Copiar enlace privado"
                                  aria-label={`Copiar enlace de ${q.number}`}
                                  onClick={() => void copyPublicLink(q)}
                                  className="rounded-lg p-2 text-text-2 hover:bg-secondary hover:text-foreground"
                                >
                                  {copiedId === q.id ? (
                                    <Check
                                      className="h-4 w-4 text-success-text"
                                      aria-hidden
                                    />
                                  ) : (
                                    <Copy className="h-4 w-4" aria-hidden />
                                  )}
                                </button>
                              )}
                              <a
                                href={`/api/quotes/${encodeURIComponent(q.id)}/pdf?download=1`}
                                title="Descargar PDF"
                                aria-label={`Descargar PDF de ${q.number}`}
                                className="rounded-lg p-2 text-text-2 hover:bg-secondary hover:text-foreground"
                              >
                                <Download className="h-4 w-4" aria-hidden />
                              </a>
                              <button
                                type="button"
                                title="Duplicar como borrador"
                                aria-label={`Duplicar ${q.number}`}
                                onClick={() => void handleDuplicate(q.id)}
                                className="rounded-lg p-2 text-text-2 hover:bg-secondary hover:text-foreground"
                              >
                                <CopyPlus className="h-4 w-4" aria-hidden />
                              </button>
                              <button
                                type="button"
                                onClick={() => void openDetail(q.id)}
                                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-text hover:bg-brand-tint"
                              >
                                Detalle
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {(loading || loadingDetail) && (
              <p className="text-center text-xs text-text-3">Actualizando…</p>
            )}
          </>
        )}
      </div>

      {/* Editor de creación/edición de borrador */}
      <QuoteEditorDialog
        open={editorOpen}
        onClose={() => {
          setEditorOpen(false);
          setEditingQuote(null);
        }}
        onSaved={(saved) => {
          notify(
            editingQuote
              ? `Borrador ${saved.number} actualizado.`
              : saved.status === "issued"
                ? `Cotización ${saved.number} emitida y lista para compartir.`
                : `Borrador ${saved.number} creado.`
          );
          void fetchList();
          if (saved.status !== "draft") {
            setDetailQuote(saved);
          }
        }}
        currency={currency}
        intlLocale={intlLocale}
        defaultSettings={settings}
        editingQuote={editingQuote}
      />

      {/* Modal nativo de filtros en móvil */}
      <dialog
        ref={filterDialogRef}
        aria-labelledby={filterTitleId}
        onCancel={(e) => {
          e.preventDefault();
          setMobileFilterOpen(false);
        }}
        onClick={(e) => {
          if (e.target === filterDialogRef.current) setMobileFilterOpen(false);
        }}
        className="m-auto w-[min(400px,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl overscroll-contain backdrop:bg-black/50 backdrop:overscroll-contain"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 id={filterTitleId} className="text-base font-semibold">
              Filtrar por estado
            </h2>
            <button
              type="button"
              onClick={() => setMobileFilterOpen(false)}
              aria-label="Cerrar filtros"
              className="rounded-lg p-1.5 text-text-3 hover:bg-secondary"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {STATUS_FILTER_OPTIONS.map((opt) => {
              const active = statusFilter === opt.value;
              const count =
                opt.value === "all" ? summary.total : summary[opt.value];
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setStatusFilter(opt.value);
                    setMobileFilterOpen(false);
                  }}
                  className={cn(
                    "min-h-11 rounded-xl border px-3 text-left text-sm font-medium",
                    active
                      ? "border-brand bg-brand text-brand-fg"
                      : "border-border bg-subtle text-foreground"
                  )}
                >
                  {opt.label} ({count})
                </button>
              );
            })}
          </div>
        </div>
      </dialog>

      {/* Modal de detalle de cotización */}
      <dialog
        ref={detailDialogRef}
        aria-labelledby={detailTitleId}
        onCancel={(e) => {
          e.preventDefault();
          setDetailQuote(null);
        }}
        onClick={(e) => {
          if (e.target === detailDialogRef.current) setDetailQuote(null);
        }}
        className="m-auto max-h-[min(90dvh,800px)] w-[min(680px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-border bg-card p-0 text-foreground shadow-2xl overscroll-contain backdrop:bg-black/50 backdrop:overscroll-contain"
      >
        {detailQuote && (
          <div className="flex max-h-[min(90dvh,800px)] flex-col">
            <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id={detailTitleId}
                    className="font-mono text-lg font-bold text-foreground"
                  >
                    {detailQuote.number}
                  </h2>
                  <QuoteStatusBadge status={detailQuote.effectiveStatus} />
                </div>
                <p className="text-sm text-text-2">
                  {detailQuote.contactNameSnapshot}
                  {detailQuote.contactPhoneSnapshot
                    ? ` · ${detailQuote.contactPhoneSnapshot}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailQuote(null)}
                aria-label="Cerrar detalle"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-3 hover:bg-secondary hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {detailQuote.title && (
                <p className="text-sm font-medium text-foreground">
                  {detailQuote.title}
                </p>
              )}

              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-subtle p-3.5 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-text-3">Emisión</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {formatQuoteDate(
                      detailQuote.issuedAt ?? detailQuote.createdAt,
                      intlLocale
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-3">Vigencia</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {formatQuoteDate(detailQuote.validUntil, intlLocale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-3">Envío confirmado</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {formatQuoteDateTime(detailQuote.sentAt, intlLocale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-3">Vista por cliente</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {formatQuoteDateTime(detailQuote.viewedAt, intlLocale)}
                  </dd>
                </div>
              </dl>

              {detailQuote.respondedAt && (
                <div className="rounded-xl border border-border bg-subtle px-3.5 py-2.5 text-xs text-text-2">
                  <strong className="text-foreground">
                    Respuesta registrada el{" "}
                    {formatQuoteDateTime(detailQuote.respondedAt, intlLocale)}
                  </strong>
                  {detailQuote.clientResponseNote && (
                    <p className="mt-1">«{detailQuote.clientResponseNote}»</p>
                  )}
                </div>
              )}

              {detailQuote.status === "cancelled" && (
                <div className="rounded-xl border border-border-strong bg-subtle px-3.5 py-2.5 text-xs text-text-2">
                  <strong className="text-foreground">
                    Anulada el{" "}
                    {formatQuoteDateTime(detailQuote.cancelledAt, intlLocale)}
                  </strong>
                  {detailQuote.cancelReason && (
                    <p className="mt-1">Motivo: {detailQuote.cancelReason}</p>
                  )}
                </div>
              )}

              {/* Tabla de conceptos */}
              <div className="overflow-hidden rounded-xl border border-border">
                <div className="overflow-x-auto">
                <table className="w-full min-w-[460px] border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-border bg-subtle text-[11px] uppercase tracking-wider text-text-3">
                      <th scope="col" className="px-3.5 py-2.5">
                        Concepto
                      </th>
                      <th scope="col" className="px-2.5 py-2.5 text-right">
                        Cant.
                      </th>
                      <th scope="col" className="px-2.5 py-2.5 text-right">
                        Unitario
                      </th>
                      <th scope="col" className="px-3.5 py-2.5 text-right">
                        Importe
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {detailQuote.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3.5 py-2.5">
                          <p className="font-medium text-foreground">
                            {item.name}
                          </p>
                          {item.description && (
                            <p className="text-xs text-text-3">
                              {item.description}
                            </p>
                          )}
                        </td>
                        <td className="px-2.5 py-2.5 text-right tabular-nums">
                          {item.quantity}
                        </td>
                        <td className="px-2.5 py-2.5 text-right text-text-2 tabular-nums">
                          {formatMoney(
                            item.unitPriceCents,
                            detailQuote.currency
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums">
                          {formatMoney(
                            item.lineTotalCents,
                            detailQuote.currency
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>

                <div className="border-t border-border bg-subtle px-4 py-3">
                  <dl className="ml-auto max-w-xs space-y-1 text-sm">
                    <div className="flex justify-between text-text-2">
                      <dt>Subtotal</dt>
                      <dd className="tabular-nums">
                        {formatMoney(
                          detailQuote.subtotalCents,
                          detailQuote.currency
                        )}
                      </dd>
                    </div>
                    {detailQuote.discountCents > 0 && (
                      <div className="flex justify-between text-success-text">
                        <dt>Descuento</dt>
                        <dd className="tabular-nums">
                          −{" "}
                          {formatMoney(
                            detailQuote.discountCents,
                            detailQuote.currency
                          )}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold text-foreground">
                      <dt>Total ({detailQuote.currency})</dt>
                      <dd className="tabular-nums text-brand-text">
                        {formatMoney(
                          detailQuote.totalCents,
                          detailQuote.currency
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {(detailQuote.notes || detailQuote.terms) && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {detailQuote.notes && (
                    <div className="rounded-xl border border-border bg-subtle p-3 text-xs">
                      <p className="font-semibold text-text-3 uppercase">
                        Observaciones
                      </p>
                      <p className="mt-1 whitespace-pre-line text-text-2">
                        {detailQuote.notes}
                      </p>
                    </div>
                  )}
                  {detailQuote.terms && (
                    <div className="rounded-xl border border-border bg-subtle p-3 text-xs">
                      <p className="font-semibold text-text-3 uppercase">
                        Condiciones comerciales
                      </p>
                      <p className="mt-1 whitespace-pre-line text-text-2">
                        {detailQuote.terms}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Acciones según estado */}
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-subtle px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/quotes/${encodeURIComponent(detailQuote.id)}/pdf?download=1`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-secondary"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden />
                  Descargar PDF
                </a>

                {detailQuote.publicUrl && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void copyPublicLink(detailQuote)}
                    >
                      {copiedId === detailQuote.id ? (
                        <Check className="h-3.5 w-3.5" aria-hidden />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Copiar enlace
                    </Button>
                    <a
                      href={detailQuote.publicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-brand-text hover:bg-brand-tint"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      Abrir
                    </a>
                  </>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleDuplicate(detailQuote.id)}
                >
                  <CopyPlus className="h-3.5 w-3.5" aria-hidden />
                  Duplicar
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {detailQuote.status === "draft" && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void openEditDraft(detailQuote.id)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      Editar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-danger-text hover:bg-danger-tint"
                      onClick={() => setDeleteTarget(detailQuote)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Eliminar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        void runStatusAction(detailQuote.id, "issue")
                      }
                    >
                      Emitir cotización
                    </Button>
                  </>
                )}

                {detailQuote.effectiveStatus === "issued" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={Boolean(busyAction)}
                    onClick={() =>
                      void runStatusAction(detailQuote.id, "mark_sent")
                    }
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden />
                    Marcar enviada
                  </Button>
                )}

                {(detailQuote.effectiveStatus === "issued" ||
                  detailQuote.effectiveStatus === "sent") && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        void runStatusAction(detailQuote.id, "accept")
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                      Aceptar
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busyAction)}
                      onClick={() =>
                        void runStatusAction(detailQuote.id, "reject")
                      }
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden />
                      Rechazar
                    </Button>
                  </>
                )}

                {(detailQuote.status === "issued" ||
                  detailQuote.status === "sent") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-danger-text hover:bg-danger-tint"
                    disabled={Boolean(busyAction)}
                    onClick={() => {
                      setCancelReason("");
                      setCancelTarget(detailQuote);
                    }}
                  >
                    <Ban className="h-3.5 w-3.5" aria-hidden />
                    Anular
                  </Button>
                )}
              </div>
            </footer>
          </div>
        )}
      </dialog>

      {/* Confirmación destructiva: eliminar borrador (autofocus en Cancelar) */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby={deleteTitleId}
        onCancel={(e) => {
          e.preventDefault();
          if (!busyAction) setDeleteTarget(null);
        }}
        onClick={(e) => {
          if (e.target === deleteDialogRef.current && !busyAction) {
            setDeleteTarget(null);
          }
        }}
        className="m-auto w-[min(420px,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl overscroll-contain backdrop:bg-black/50 backdrop:overscroll-contain"
      >
        <div className="space-y-4">
          <h3 id={deleteTitleId} className="text-base font-semibold">
            ¿Eliminar borrador {deleteTarget?.number}?
          </h3>
          <p className="text-sm text-text-2">
            Esta acción eliminará el borrador de forma permanente.
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              autoFocus
              disabled={Boolean(busyAction)}
              onClick={() => setDeleteTarget(null)}
              className="min-h-11 sm:min-h-9"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={Boolean(busyAction)}
              onClick={() => void confirmDeleteDraft()}
              className="min-h-11 sm:min-h-9"
            >
              Eliminar borrador
            </Button>
          </div>
        </div>
      </dialog>

      {/* Confirmación destructiva: anular cotización emitida (autofocus en Conservar) */}
      <dialog
        ref={cancelDialogRef}
        aria-labelledby={cancelTitleId}
        onCancel={(e) => {
          e.preventDefault();
          if (!busyAction) setCancelTarget(null);
        }}
        onClick={(e) => {
          if (e.target === cancelDialogRef.current && !busyAction) {
            setCancelTarget(null);
          }
        }}
        className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-5 text-foreground shadow-2xl overscroll-contain backdrop:bg-black/50 backdrop:overscroll-contain"
      >
        <div className="space-y-4">
          <div>
            <h3 id={cancelTitleId} className="text-base font-semibold">
              ¿Anular cotización {cancelTarget?.number}?
            </h3>
            <p className="mt-1 text-sm text-text-2">
              El enlace privado dejará de aceptar respuestas y la cotización quedará marcada como anulada. Si necesitas corregirla, podrás duplicarla como nuevo borrador.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="quote-cancel-reason"
              className="block text-sm font-medium text-foreground"
            >
              Motivo (opcional)
            </label>
            <Textarea
              id="quote-cancel-reason"
              rows={2}
              maxLength={MAX_QUOTE_CANCEL_REASON_LEN}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Ej. Actualización de cantidades solicitada por el cliente"
              className="text-base sm:text-sm"
            />
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              autoFocus
              disabled={Boolean(busyAction)}
              onClick={() => setCancelTarget(null)}
              className="min-h-11 sm:min-h-9"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={Boolean(busyAction)}
              onClick={() =>
                cancelTarget &&
                void runStatusAction(cancelTarget.id, "cancel", {
                  reason: cancelReason,
                })
              }
              className="min-h-11 sm:min-h-9"
            >
              Anular cotización
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
