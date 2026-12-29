"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Package, Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatMoneyCents, parseMoneyToCents, ZERO_DECIMAL_CURRENCIES } from "@/lib/money";
import {
  MAX_ITEM_QUANTITY,
  MAX_QUOTE_ITEMS,
  MAX_QUOTE_MONEY_CENTS,
  MAX_QUOTE_NOTES_LEN,
  MAX_QUOTE_TERMS_LEN,
  MAX_QUOTE_TITLE_LEN,
  QuoteDomainError,
  calculateQuoteTotals,
  type QuoteItemKind,
  type QuoteSettings,
} from "@/lib/quotes";
import type { SerializedQuoteDetail } from "@/components/quotes/quote-status-badge";

type ContactOption = {
  id: string;
  name: string;
  phone: string | null;
};

type CatalogOption = {
  id: string;
  kind: "product" | "service";
  name: string;
  description: string | null;
  priceCents: number | null;
  currency: string | null;
  visible: boolean;
};

type EditorLine = {
  localId: string;
  catalogItemId: string | null;
  kind: QuoteItemKind;
  name: string;
  description: string;
  quantity: string;
  unitPriceText: string;
};

function centsToInputText(cents: number, currency: string): string {
  const zeroDec = ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase());
  const value = cents / 100;
  if (zeroDec && cents % 100 === 0) return String(Math.trunc(value));
  return value.toFixed(2);
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

let lineCounter = 0;
function nextLocalId(): string {
  lineCounter += 1;
  return `ql_${lineCounter}`;
}

export function QuoteEditorDialog(props: {
  open: boolean;
  onClose: () => void;
  onSaved: (quote: SerializedQuoteDetail) => void;
  currency: string;
  intlLocale: string;
  defaultSettings: QuoteSettings;
  editingQuote?: SerializedQuoteDetail | null;
  lockedContact?: ContactOption | null;
  lockedConversationId?: string | null;
}) {
  if (!props.open) return null;
  return (
    <QuoteEditorDialogContent
      key={props.editingQuote?.id ?? props.lockedContact?.id ?? "new"}
      onClose={props.onClose}
      onSaved={props.onSaved}
      currency={props.currency}
      intlLocale={props.intlLocale}
      defaultSettings={props.defaultSettings}
      editingQuote={props.editingQuote ?? null}
      lockedContact={props.lockedContact ?? null}
      lockedConversationId={props.lockedConversationId ?? null}
    />
  );
}

function QuoteEditorDialogContent({
  onClose,
  onSaved,
  currency,
  intlLocale,
  defaultSettings,
  editingQuote,
  lockedContact,
  lockedConversationId,
}: {
  onClose: () => void;
  onSaved: (quote: SerializedQuoteDetail) => void;
  currency: string;
  intlLocale: string;
  defaultSettings: QuoteSettings;
  editingQuote: SerializedQuoteDetail | null;
  lockedContact: ContactOption | null;
  lockedConversationId: string | null;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const isEditing = Boolean(editingQuote);

  const [contactId, setContactId] = useState(
    () => editingQuote?.contactId ?? lockedContact?.id ?? ""
  );
  const [selectedContact, setSelectedContact] = useState<ContactOption | null>(
    () =>
      editingQuote?.contactId
        ? {
            id: editingQuote.contactId,
            name: editingQuote.contactNameSnapshot,
            phone: editingQuote.contactPhoneSnapshot,
          }
        : lockedContact
  );
  const [contactQuery, setContactQuery] = useState("");
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [contactsLoaded, setContactsLoaded] = useState(Boolean(lockedContact));

  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogItems, setCatalogItems] = useState<CatalogOption[]>([]);
  const [catalogPickerOpen, setCatalogPickerOpen] = useState(false);

  const [title, setTitle] = useState(() => editingQuote?.title ?? "");
  const [validUntilDate, setValidUntilDate] = useState(() =>
    editingQuote
      ? editingQuote.validUntil
        ? editingQuote.validUntil.slice(0, 10)
        : ""
      : addDaysIso(defaultSettings.defaultValidityDays)
  );
  const [discountText, setDiscountText] = useState(() =>
    editingQuote && editingQuote.discountCents > 0
      ? centsToInputText(editingQuote.discountCents, editingQuote.currency)
      : ""
  );
  const [notes, setNotes] = useState(
    () => editingQuote?.notes ?? defaultSettings.defaultNotes ?? ""
  );
  const [terms, setTerms] = useState(
    () => editingQuote?.terms ?? defaultSettings.defaultTerms ?? ""
  );
  const [lines, setLines] = useState<EditorLine[]>(() =>
    editingQuote
      ? editingQuote.items.map((item) => ({
          localId: nextLocalId(),
          catalogItemId: item.catalogItemId,
          kind: item.kind,
          name: item.name,
          description: item.description ?? "",
          quantity: String(item.quantity),
          unitPriceText: centsToInputText(
            item.unitPriceCents,
            editingQuote.currency
          ),
        }))
      : [
          {
            localId: nextLocalId(),
            catalogItemId: null,
            kind: "custom",
            name: "",
            description: "",
            quantity: "1",
            unitPriceText: "",
          },
        ]
  );

  const [submittedOnce, setSubmittedOnce] = useState(false);
  const [submitting, setSubmitting] = useState<"draft" | "issue" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  // Carga catálogo visible del tenant al abrir el editor
  useEffect(() => {
    let cancelled = false;
    fetch("/api/catalog?visible=visible")
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d: { items?: CatalogOption[] }) => {
        if (!cancelled) setCatalogItems(d.items ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Busca contactos cuando no hay contacto fijado
  useEffect(() => {
    if (lockedContact) return;
    const ctrl = new AbortController();
    const params = new URLSearchParams({ limit: "20" });
    if (contactQuery.trim()) params.set("q", contactQuery.trim());
    fetch(`/api/contacts?${params.toString()}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { contacts: [] }))
      .then((d: { contacts?: ContactOption[] }) => {
        setContacts(d.contacts ?? []);
        setContactsLoaded(true);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [lockedContact, contactQuery]);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return catalogItems.filter((item) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [catalogItems, catalogQuery]);

  const activeCurrency = editingQuote?.currency ?? currency;

  const liveCalculation = useMemo(() => {
    const parsedLines = lines.map((line) => {
      const qty = Number(line.quantity);
      const priceCents = parseMoneyToCents(line.unitPriceText);
      return {
        quantity: Number.isInteger(qty) && qty >= 1 ? qty : 0,
        unitPriceCents: priceCents !== null && priceCents >= 0 ? priceCents : -1,
      };
    });
    const discountParsed = discountText.trim()
      ? parseMoneyToCents(discountText)
      : 0;
    if (
      parsedLines.length === 0 ||
      parsedLines.some((l) => l.quantity < 1 || l.unitPriceCents < 0) ||
      discountParsed === null ||
      discountParsed < 0
    ) {
      return { ok: false as const, error: null as string | null };
    }
    try {
      const totals = calculateQuoteTotals(parsedLines, discountParsed);
      return { ok: true as const, totals };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof QuoteDomainError ? err.message : null,
      };
    }
  }, [lines, discountText]);

  const formatMoney = (cents: number) =>
    formatMoneyCents(cents, activeCurrency, intlLocale) ?? "0";

  function addCatalogLine(item: CatalogOption) {
    if (lines.length >= MAX_QUOTE_ITEMS) return;
    setLines((prev) => {
      const next: EditorLine = {
        localId: nextLocalId(),
        catalogItemId: item.id,
        kind: item.kind,
        name: item.name,
        description: item.description ?? "",
        quantity: "1",
        unitPriceText:
          item.priceCents !== null
            ? centsToInputText(item.priceCents, activeCurrency)
            : "",
      };
      // Si solo había una fila vacía inicial, la reemplaza limpiamente
      if (
        prev.length === 1 &&
        !prev[0]!.name.trim() &&
        !prev[0]!.unitPriceText.trim() &&
        !prev[0]!.catalogItemId
      ) {
        return [next];
      }
      return [...prev, next];
    });
    setCatalogPickerOpen(false);
    setCatalogQuery("");
  }

  function addManualLine() {
    if (lines.length >= MAX_QUOTE_ITEMS) return;
    setLines((prev) => [
      ...prev,
      {
        localId: nextLocalId(),
        catalogItemId: null,
        kind: "custom",
        name: "",
        description: "",
        quantity: "1",
        unitPriceText: "",
      },
    ]);
  }

  function updateLine(localId: string, patch: Partial<EditorLine>) {
    setLines((prev) =>
      prev.map((l) => (l.localId === localId ? { ...l, ...patch } : l))
    );
  }

  function removeLine(localId: string) {
    setLines((prev) => prev.filter((l) => l.localId !== localId));
  }

  async function handleSubmit(issueNow: boolean) {
    setSubmittedOnce(true);
    setError(null);

    if (!contactId) {
      setError("Selecciona el contacto para esta cotización.");
      return;
    }
    if (lines.length === 0) {
      setError("Agrega al menos un concepto a la cotización.");
      return;
    }

    const payloadItems: Array<{
      catalogItemId: string | null;
      kind: QuoteItemKind;
      name: string;
      description: string | null;
      quantity: number;
      unitPriceCents: number;
    }> = [];

    for (const line of lines) {
      const name = line.name.trim();
      const qty = Number(line.quantity);
      const priceCents = parseMoneyToCents(line.unitPriceText);
      if (!name) {
        setError("Todos los conceptos deben tener un nombre.");
        return;
      }
      if (!Number.isInteger(qty) || qty < 1 || qty > MAX_ITEM_QUANTITY) {
        setError(`Revisa la cantidad de «${name}» (entero entre 1 y ${MAX_ITEM_QUANTITY}).`);
        return;
      }
      if (priceCents === null || priceCents < 0) {
        setError(`Ingresa un precio unitario válido para «${name}».`);
        return;
      }
      payloadItems.push({
        catalogItemId: line.catalogItemId,
        kind: line.kind,
        name,
        description: line.description.trim() || null,
        quantity: qty,
        unitPriceCents: priceCents,
      });
    }

    const discountCents = discountText.trim()
      ? parseMoneyToCents(discountText)
      : 0;
    if (discountCents === null || discountCents < 0) {
      setError("Ingresa un monto válido para el descuento global.");
      return;
    }

    try {
      calculateQuoteTotals(payloadItems, discountCents);
    } catch (err) {
      setError(
        err instanceof QuoteDomainError
          ? err.message
          : "Los importes de la cotización no son válidos."
      );
      return;
    }

    setSubmitting(issueNow ? "issue" : "draft");
    try {
      const url = isEditing
        ? `/api/quotes/${encodeURIComponent(editingQuote!.id)}`
        : "/api/quotes";
      const method = isEditing ? "PATCH" : "POST";

      const nextConversationId =
        lockedConversationId ??
        (editingQuote
          ? contactId === editingQuote.contactId
            ? editingQuote.conversationId
            : null
          : undefined);

      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contactId,
          conversationId: nextConversationId,
          title: title.trim() || null,
          discountCents,
          validUntil: validUntilDate || null,
          notes: notes.trim() || null,
          terms: terms.trim() || null,
          items: payloadItems,
          ...(isEditing ? {} : { issueNow }),
        }),
      });

      const data = (await res.json().catch(() => null)) as
        | { quote?: SerializedQuoteDetail; error?: { message?: string } }
        | null;

      if (!res.ok || !data?.quote) {
        setError(
          data?.error?.message ?? "No se pudo guardar la cotización."
        );
        setSubmitting(null);
        return;
      }

      onSaved(data.quote);
      onClose();
    } catch {
      setError("No se pudo conectar con el servidor. Intenta de nuevo.");
    } finally {
      setSubmitting(null);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!submitting) onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !submitting) onClose();
      }}
      className="m-auto max-h-[min(90dvh,820px)] w-[min(780px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-border bg-card p-0 text-foreground shadow-2xl overscroll-contain backdrop:bg-black/50 backdrop:overscroll-contain"
    >
      <div className="flex max-h-[min(90dvh,820px)] flex-col">
        {/* Cabecera fija */}
        <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-foreground">
              {isEditing
                ? `Editar borrador ${editingQuote!.number}`
                : "Nueva cotización"}
            </h2>
            <p className="text-xs text-text-3">
              Moneda del negocio: {activeCurrency}. Los totales se calculan con exactitud en el servidor.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !submitting && onClose()}
            aria-label="Cerrar editor de cotización"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-text-3 transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        {/* Cuerpo con único scroll interno */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit(false);
          }}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {/* Contacto + Asunto + Vigencia */}
            <fieldset className="space-y-3">
              <legend className="text-xs font-semibold uppercase tracking-wider text-text-3">
                Datos generales
              </legend>

              {lockedContact ? (
                <div className="rounded-lg border border-border bg-subtle px-3.5 py-2.5 text-sm">
                  <span className="text-xs text-text-3">Cliente: </span>
                  <span className="font-semibold text-foreground">
                    {lockedContact.name}
                  </span>
                  {lockedContact.phone && (
                    <span className="ml-2 text-xs text-text-3">
                      ({lockedContact.phone})
                    </span>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label
                    htmlFor="quote-contact-search"
                    className="block text-sm font-medium text-foreground"
                  >
                    Contacto <span className="text-danger-text">*</span>
                  </label>
                  {selectedContact ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-subtle px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">
                          {selectedContact.name}
                        </p>
                        {selectedContact.phone && (
                          <p className="text-xs text-text-3">
                            {selectedContact.phone}
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setSelectedContact(null);
                          setContactId("");
                        }}
                      >
                        Cambiar
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                          aria-hidden
                        />
                        <Input
                          id="quote-contact-search"
                          value={contactQuery}
                          onChange={(e) => setContactQuery(e.target.value)}
                          placeholder="Buscar contacto por nombre o teléfono…"
                          aria-invalid={submittedOnce && !contactId}
                          className="pl-9 text-base sm:text-sm"
                        />
                      </div>
                      <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-background divide-y divide-border">
                        {!contactsLoaded ? (
                          <p className="px-3 py-2 text-xs text-text-3">
                            Buscando contactos…
                          </p>
                        ) : contacts.length === 0 ? (
                          <p className="px-3 py-2 text-xs text-text-3">
                            No se encontraron contactos.
                          </p>
                        ) : (
                          contacts.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedContact(c);
                                setContactId(c.id);
                              }}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none"
                            >
                              <span className="truncate font-medium text-foreground">
                                {c.name}
                              </span>
                              <span className="shrink-0 text-xs text-text-3">
                                {c.phone ?? ""}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="quote-title-input"
                    className="block text-sm font-medium text-foreground"
                  >
                    Asunto (opcional)
                  </label>
                  <Input
                    id="quote-title-input"
                    value={title}
                    maxLength={MAX_QUOTE_TITLE_LEN}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ej. Plan facial trimestral"
                    className="text-base sm:text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="quote-valid-until"
                    className="block text-sm font-medium text-foreground"
                  >
                    Vigente hasta
                  </label>
                  <Input
                    id="quote-valid-until"
                    type="date"
                    value={validUntilDate}
                    onChange={(e) => setValidUntilDate(e.target.value)}
                    className="text-base sm:text-sm"
                  />
                </div>
              </div>
            </fieldset>

            {/* Conceptos */}
            <fieldset className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <legend className="text-xs font-semibold uppercase tracking-wider text-text-3">
                  Conceptos ({lines.length}/{MAX_QUOTE_ITEMS})
                </legend>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={lines.length >= MAX_QUOTE_ITEMS}
                    onClick={() => setCatalogPickerOpen((v) => !v)}
                    className="min-h-9"
                  >
                    <Package className="h-3.5 w-3.5" aria-hidden />
                    Del catálogo
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={lines.length >= MAX_QUOTE_ITEMS}
                    onClick={addManualLine}
                    className="min-h-9"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Concepto manual
                  </Button>
                </div>
              </div>

              {catalogPickerOpen && (
                <div className="space-y-2 rounded-xl border border-brand-soft bg-brand-tint p-3">
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                      aria-hidden
                    />
                    <Input
                      value={catalogQuery}
                      onChange={(e) => setCatalogQuery(e.target.value)}
                      placeholder="Buscar producto o servicio del catálogo…"
                      className="bg-background pl-9 text-base sm:text-sm"
                    />
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-border bg-background divide-y divide-border">
                    {filteredCatalog.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-text-3">
                        No hay elementos visibles que coincidan.
                      </p>
                    ) : (
                      filteredCatalog.slice(0, 25).map((item) => {
                        const incompatible =
                          item.currency &&
                          item.currency.toUpperCase() !==
                            activeCurrency.toUpperCase();
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={Boolean(incompatible)}
                            onClick={() => addCatalogLine(item)}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-secondary disabled:opacity-50"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium text-foreground">
                                {item.name}
                              </span>
                              <span className="block text-xs text-text-3">
                                {item.kind === "service"
                                  ? "Servicio"
                                  : "Producto"}
                                {incompatible
                                  ? ` · Moneda distinta (${item.currency})`
                                  : ""}
                              </span>
                            </span>
                            <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">
                              {item.priceCents !== null
                                ? formatMoney(item.priceCents)
                                : "Definir precio"}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {lines.map((line, idx) => {
                  const qty = Number(line.quantity);
                  const price = parseMoneyToCents(line.unitPriceText);
                  const rawLineTotal =
                    Number.isInteger(qty) &&
                    qty >= 1 &&
                    price !== null &&
                    price >= 0
                      ? BigInt(qty) * BigInt(price)
                      : null;
                  const lineTotal =
                    rawLineTotal !== null &&
                    rawLineTotal <= BigInt(MAX_QUOTE_MONEY_CENTS)
                      ? Number(rawLineTotal)
                      : null;

                  return (
                    <div
                      key={line.localId}
                      className="rounded-xl border border-border bg-subtle p-3 space-y-2.5"
                    >
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                        <div className="sm:col-span-6 space-y-1">
                          <label
                            htmlFor={`q-name-${line.localId}`}
                            className="block text-xs font-medium text-text-2"
                          >
                            Concepto #{idx + 1}
                            {line.catalogItemId && (
                              <span className="ml-1.5 rounded bg-brand-tint px-1.5 py-0.5 text-[10px] font-semibold text-brand-ink">
                                Catálogo
                              </span>
                            )}
                          </label>
                          <Input
                            id={`q-name-${line.localId}`}
                            value={line.name}
                            maxLength={160}
                            onChange={(e) =>
                              updateLine(line.localId, { name: e.target.value })
                            }
                            placeholder="Nombre del producto o servicio"
                            aria-invalid={submittedOnce && !line.name.trim()}
                            className="bg-background text-base sm:text-sm"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2 sm:col-span-5">
                          <div className="space-y-1">
                            <label
                              htmlFor={`q-qty-${line.localId}`}
                              className="block text-xs font-medium text-text-2"
                            >
                              Cantidad
                            </label>
                            <Input
                              id={`q-qty-${line.localId}`}
                              inputMode="numeric"
                              value={line.quantity}
                              onChange={(e) =>
                                updateLine(line.localId, {
                                  quantity: e.target.value.replace(/[^\d]/g, ""),
                                })
                              }
                              aria-invalid={
                                submittedOnce &&
                                (!Number.isInteger(qty) || qty < 1)
                              }
                              className="bg-background text-right text-base tabular-nums sm:text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label
                              htmlFor={`q-price-${line.localId}`}
                              className="block text-xs font-medium text-text-2"
                            >
                              Precio ({activeCurrency})
                            </label>
                            <Input
                              id={`q-price-${line.localId}`}
                              inputMode="decimal"
                              value={line.unitPriceText}
                              onChange={(e) =>
                                updateLine(line.localId, {
                                  unitPriceText: e.target.value,
                                })
                              }
                              placeholder="0"
                              aria-invalid={
                                submittedOnce && (price === null || price < 0)
                              }
                              className="bg-background text-right text-base tabular-nums sm:text-sm"
                            />
                          </div>
                        </div>

                        <div className="flex items-end justify-between sm:col-span-1 sm:justify-end">
                          <span className="text-xs font-semibold text-foreground tabular-nums sm:hidden">
                            {lineTotal !== null ? formatMoney(lineTotal) : "—"}
                          </span>
                          <button
                            type="button"
                            disabled={lines.length === 1}
                            onClick={() => removeLine(line.localId)}
                            aria-label={`Quitar concepto ${idx + 1}`}
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-text-3 transition-colors hover:bg-danger-tint hover:text-danger-text disabled:opacity-30"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Input
                          value={line.description}
                          maxLength={500}
                          onChange={(e) =>
                            updateLine(line.localId, {
                              description: e.target.value,
                            })
                          }
                          placeholder="Descripción breve (opcional)"
                          aria-label={`Descripción del concepto ${idx + 1}`}
                          className="h-8 flex-1 bg-background text-xs"
                        />
                        <span className="hidden text-xs font-semibold text-text-2 tabular-nums sm:inline">
                          Importe:{" "}
                          <strong className="text-foreground">
                            {lineTotal !== null ? formatMoney(lineTotal) : "—"}
                          </strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Descuento global simplificado y resumen en vivo */}
              <div className="rounded-xl border border-border bg-subtle p-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-end">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="quote-discount-input"
                      className="block text-sm font-medium text-foreground"
                    >
                      Descuento global ({activeCurrency}, opcional)
                    </label>
                    <Input
                      id="quote-discount-input"
                      inputMode="decimal"
                      value={discountText}
                      onChange={(e) => setDiscountText(e.target.value)}
                      placeholder="0"
                      className="bg-background text-base tabular-nums sm:text-sm"
                    />
                  </div>

                  <dl className="space-y-1.5 text-sm">
                    <div className="flex items-center justify-between text-text-2">
                      <dt>Subtotal</dt>
                      <dd className="tabular-nums">
                        {liveCalculation.ok
                          ? formatMoney(liveCalculation.totals.subtotalCents)
                          : "—"}
                      </dd>
                    </div>
                    {liveCalculation.ok &&
                      liveCalculation.totals.discountCents > 0 && (
                        <div className="flex items-center justify-between text-success-text">
                          <dt>Descuento</dt>
                          <dd className="tabular-nums">
                            − {formatMoney(liveCalculation.totals.discountCents)}
                          </dd>
                        </div>
                      )}
                    <div className="flex items-center justify-between border-t border-border pt-1.5 text-base font-bold text-foreground">
                      <dt>Total ({activeCurrency})</dt>
                      <dd className="tabular-nums text-brand-text">
                        {liveCalculation.ok
                          ? formatMoney(liveCalculation.totals.totalCents)
                          : "—"}
                      </dd>
                    </div>
                  </dl>
                </div>
                {!liveCalculation.ok && liveCalculation.error && (
                  <p role="alert" className="mt-2 text-xs text-danger-text">
                    {liveCalculation.error}
                  </p>
                )}
              </div>
            </fieldset>

            {/* Observaciones y Condiciones */}
            <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <legend className="sr-only">Observaciones y condiciones</legend>
              <div className="space-y-1.5">
                <label
                  htmlFor="quote-notes-input"
                  className="block text-sm font-medium text-foreground"
                >
                  Observaciones (opcional)
                </label>
                <Textarea
                  id="quote-notes-input"
                  rows={3}
                  maxLength={MAX_QUOTE_NOTES_LEN}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Notas visibles para el cliente…"
                  className="text-base sm:text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="quote-terms-input"
                  className="block text-sm font-medium text-foreground"
                >
                  Condiciones comerciales
                </label>
                <Textarea
                  id="quote-terms-input"
                  rows={3}
                  maxLength={MAX_QUOTE_TERMS_LEN}
                  value={terms}
                  onChange={(e) => setTerms(e.target.value)}
                  placeholder="Forma de pago, tiempos de entrega, vigencia…"
                  className="text-base sm:text-sm"
                />
              </div>
            </fieldset>

            {error && (
              <p
                role="alert"
                className="rounded-lg border border-danger-soft bg-danger-tint px-3.5 py-2.5 text-sm text-danger-text"
              >
                {error}
              </p>
            )}
          </div>

          {/* Pie fijo */}
          <footer className="flex flex-col-reverse gap-2 border-t border-border bg-subtle px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={Boolean(submitting)}
              onClick={onClose}
              className="min-h-11 sm:min-h-9"
            >
              Cancelar
            </Button>
            {isEditing ? (
              <Button
                type="submit"
                disabled={Boolean(submitting)}
                className="min-h-11 sm:min-h-9"
              >
                {submitting ? "Guardando…" : "Guardar cambios"}
              </Button>
            ) : (
              <>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={Boolean(submitting)}
                  className="min-h-11 sm:min-h-9"
                >
                  {submitting === "draft" ? "Guardando…" : "Guardar borrador"}
                </Button>
                <Button
                  type="button"
                  disabled={Boolean(submitting)}
                  onClick={() => void handleSubmit(true)}
                  className="min-h-11 sm:min-h-9"
                >
                  {submitting === "issue" ? "Emitiendo…" : "Emitir cotización"}
                </Button>
              </>
            )}
          </footer>
        </form>
      </div>
    </dialog>
  );
}
