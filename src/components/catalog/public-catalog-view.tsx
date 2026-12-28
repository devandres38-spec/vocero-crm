"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  MessageCircle,
  Package,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DIALOG_LIGHT_DISMISS_ATTRS,
  isDialogBackdropClick,
} from "@/components/catalog/dialog-helpers";
import {
  UNCATEGORIZED_FILTER,
  buildWhatsAppCatalogLink,
  type CatalogKind,
} from "@/lib/catalog";
import type {
  PublicCatalogCategory,
  PublicCatalogItem,
} from "@/server/catalog/store";
import { cn } from "@/lib/utils";

type PublicCatalogViewProps = {
  slug: string;
  businessName: string;
  whatsappPhone: string | null;
  categories: PublicCatalogCategory[];
  hasUncategorized: boolean;
  items: PublicCatalogItem[];
  hasBanner?: boolean;
  initialQuery?: string;
  initialCategory?: string;
};

type PublicSection = {
  key: string;
  label: string;
  items: PublicCatalogItem[];
};

function resolveInitialCategory(
  raw: string | undefined,
  categories: PublicCatalogCategory[],
  hasUncategorized: boolean
): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "";
  if (trimmed === UNCATEGORIZED_FILTER && hasUncategorized) {
    return UNCATEGORIZED_FILTER;
  }
  const byId = categories.find((c) => c.id === trimmed);
  if (byId) return byId.id;
  const byName = categories.find(
    (c) => c.name.toLowerCase() === trimmed.toLowerCase()
  );
  return byName?.id ?? "";
}

export function PublicCatalogView({
  slug,
  businessName,
  whatsappPhone,
  categories,
  hasUncategorized,
  items,
  hasBanner = false,
  initialQuery = "",
  initialCategory,
}: PublicCatalogViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedCategory, setSelectedCategory] = useState(() =>
    resolveInitialCategory(initialCategory, categories, hasUncategorized)
  );
  const [selectedKind, setSelectedKind] = useState<"" | CatalogKind>("");

  const filtersDialogRef = useRef<HTMLDialogElement>(null);
  const filtersTitleId = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const el = filtersDialogRef.current;
    if (!el) return;
    if (filtersOpen) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [filtersOpen]);

  const hasBothKinds = useMemo(() => {
    let hasProduct = false;
    let hasService = false;
    for (const item of items) {
      if (item.kind === "product") hasProduct = true;
      if (item.kind === "service") hasService = true;
      if (hasProduct && hasService) return true;
    }
    return false;
  }, [items]);

  const filteredItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedKind && item.kind !== selectedKind) return false;
      if (selectedCategory === UNCATEGORIZED_FILTER) {
        if (item.categoryId !== null) return false;
      } else if (selectedCategory && item.categoryId !== selectedCategory) {
        return false;
      }
      if (needle) {
        const hay =
          `${item.name} ${item.description ?? ""} ${item.categoryName ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [items, query, selectedCategory, selectedKind]);

  // Agrupación en el orden de categorías configurado; omite categorías vacías y deja Sin categoría al final
  const sections = useMemo<PublicSection[]>(() => {
    const byCat = new Map<string, PublicCatalogItem[]>();
    const uncategorized: PublicCatalogItem[] = [];
    for (const item of filteredItems) {
      if (!item.categoryId) {
        uncategorized.push(item);
      } else {
        const list = byCat.get(item.categoryId) ?? [];
        list.push(item);
        byCat.set(item.categoryId, list);
      }
    }

    const result: PublicSection[] = [];
    for (const cat of categories) {
      const catItems = byCat.get(cat.id);
      if (catItems && catItems.length > 0) {
        result.push({ key: cat.id, label: cat.name, items: catItems });
      }
    }
    if (uncategorized.length > 0) {
      result.push({
        key: UNCATEGORIZED_FILTER,
        label: categories.length > 0 ? "Otros" : "Catálogo",
        items: uncategorized,
      });
    }
    return result;
  }, [filteredItems, categories]);

  function syncUrl(nextQuery: string, nextCategory: string) {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (nextQuery.trim()) params.set("q", nextQuery.trim());
    if (nextCategory) params.set("categoria", nextCategory);
    const qs = params.toString();
    const nextUrl = qs
      ? `${window.location.pathname}?${qs}`
      : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
  }

  function clearFilters() {
    setQuery("");
    setSelectedCategory("");
    setSelectedKind("");
    syncUrl("", "");
  }

  const showCategoryChips = categories.length > 0;
  const showUncategorizedChip = showCategoryChips && hasUncategorized;
  const hasFilterControls = showCategoryChips || hasBothKinds;
  const activeFilterCount =
    (selectedCategory ? 1 : 0) + (selectedKind ? 1 : 0);

  if (items.length === 0) {
    const fallbackWa = buildWhatsAppCatalogLink(
      whatsappPhone,
      `Hola ${businessName}, quisiera consultar por sus productos y servicios.`
    );
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-14 text-center">
        <Package
          className="mx-auto h-9 w-9 text-text-3"
          strokeWidth={1.5}
          aria-hidden
        />
        <h2 className="mt-3 font-serif text-2xl text-foreground">
          Catálogo en preparación
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-text-2 [text-wrap:pretty]">
          {businessName} aún no ha publicado referencias en esta vitrina.
        </p>
        {fallbackWa && (
          <a
            href={fallbackWa}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              buttonVariants({ variant: "default" }),
              "mt-5 min-h-11 sm:min-h-9"
            )}
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            Consultar por WhatsApp
          </a>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="space-y-6">
        <section aria-label="Buscar y filtrar catálogo" className="space-y-3">
          {/* Móvil: solo búsqueda + botón Filtros */}
          <div className="flex items-center gap-2 sm:hidden">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                aria-hidden
              />
              <input
                type="search"
                aria-label="Buscar productos y servicios"
                value={query}
                onChange={(e) => {
                  const v = e.target.value;
                  setQuery(v);
                  syncUrl(v, selectedCategory);
                }}
                placeholder="Buscar en el catálogo…"
                className="min-h-11 w-full rounded-lg border border-border-strong bg-card py-2 pl-9 pr-3 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            {hasFilterControls && (
              <Button
                type="button"
                variant="outline"
                className="min-h-11 shrink-0 rounded-lg bg-card"
                onClick={() => setFiltersOpen(true)}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden />
                Filtros
                {activeFilterCount > 0 && (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-sm font-bold tabular-nums text-brand-fg">
                    {activeFilterCount}
                  </span>
                )}
              </Button>
            )}
          </div>

          {/* Escritorio/tablet: barra compacta expandida */}
          <div className="hidden space-y-3 sm:block">
            <div className="flex items-center gap-3">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                  aria-hidden
                />
                <input
                  type="search"
                  aria-label="Buscar productos y servicios"
                  value={query}
                  onChange={(e) => {
                    const v = e.target.value;
                    setQuery(v);
                    syncUrl(v, selectedCategory);
                  }}
                  placeholder="Buscar productos o servicios…"
                  className="min-h-10 w-full rounded-lg border border-border-strong bg-card py-2 pl-10 pr-4 text-sm text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              {hasBothKinds && (
                <div
                  role="group"
                  aria-label="Filtrar por tipo"
                  className="inline-flex rounded-lg border border-border-strong bg-secondary p-0.5"
                >
                  {(
                    [
                      { value: "", label: "Todos" },
                      { value: "product", label: "Productos" },
                      { value: "service", label: "Servicios" },
                    ] as const
                  ).map((opt) => {
                    const active = selectedKind === opt.value;
                    return (
                      <button
                        key={opt.value || "all"}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedKind(opt.value)}
                        className={cn(
                          "min-h-8 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "bg-card text-foreground shadow-sm"
                            : "text-text-2 hover:text-foreground"
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {showCategoryChips && (
              <div
                role="group"
                aria-label="Categorías del catálogo"
                className="flex flex-wrap items-center gap-2"
              >
                <button
                  type="button"
                  aria-pressed={selectedCategory === ""}
                  onClick={() => {
                    setSelectedCategory("");
                    syncUrl(query, "");
                  }}
                  className={cn(
                    "min-h-9 rounded-lg border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selectedCategory === ""
                      ? "border-transparent bg-brand text-brand-fg"
                      : "border-border-strong bg-card text-text-2 hover:border-foreground hover:text-foreground"
                  )}
                >
                  Todos
                </button>

                {categories.map((cat) => {
                  const active = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedCategory(cat.id);
                        syncUrl(query, cat.id);
                      }}
                      className={cn(
                        "min-h-9 rounded-lg border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? "border-transparent bg-brand text-brand-fg"
                          : "border-border-strong bg-card text-text-2 hover:border-foreground hover:text-foreground"
                      )}
                    >
                      {cat.name}
                    </button>
                  );
                })}

                {showUncategorizedChip && (
                  <button
                    type="button"
                    aria-pressed={selectedCategory === UNCATEGORIZED_FILTER}
                    onClick={() => {
                      setSelectedCategory(UNCATEGORIZED_FILTER);
                      syncUrl(query, UNCATEGORIZED_FILTER);
                    }}
                    className={cn(
                      "min-h-9 rounded-lg border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selectedCategory === UNCATEGORIZED_FILTER
                        ? "border-transparent bg-brand text-brand-fg"
                        : "border-border-strong bg-card text-text-2 hover:border-foreground hover:text-foreground"
                    )}
                  >
                    Otros
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {filteredItems.length === 0 ? (
          <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
            <p className="text-sm font-medium text-foreground">
              No encontramos resultados para esa búsqueda.
            </p>
            <Button
              type="button"
              variant="outline"
              className="mt-4 min-h-11 sm:min-h-9"
              onClick={clearFilters}
            >
              Ver todo el catálogo
            </Button>
          </div>
        ) : (
          <div className="space-y-8">
            {sections.map((section, sectionIdx) => (
              <section
                key={section.key}
                aria-label={section.label}
                className="space-y-3.5"
              >
                <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2">
                  <h2 className="font-serif text-xl tracking-tight text-foreground [text-wrap:balance] sm:text-2xl">
                    {section.label}
                  </h2>
                  <span className="text-sm tabular-nums text-text-3">
                    {section.items.length}
                  </span>
                </div>

                {/* Cuadrícula adaptable: 1 col (<360px), 2 cols (móvil), 3 cols (tablet), 4 cols (escritorio) */}
                <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-5">
                  {section.items.map((item, idx) => {
                    const cover = item.images[0];
                    const itemHref = `/catalogo/${encodeURIComponent(slug)}/${encodeURIComponent(item.id)}`;
                    const isPriorityLcp =
                      !hasBanner && sectionIdx === 0 && idx < 2;

                    return (
                      <Link
                        key={item.id}
                        href={itemHref}
                        className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        <article className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card transition-[border-color,box-shadow] duration-200 group-hover:border-border-strong group-hover:shadow-sm">
                          <div className="aspect-[4/3] w-full overflow-hidden border-b border-border bg-secondary">
                            {cover ? (
                              <img
                                src={cover.url}
                                alt={cover.alt || item.name}
                                fetchPriority={isPriorityLcp ? "high" : "auto"}
                                loading={isPriorityLcp ? "eager" : "lazy"}
                                decoding="async"
                                className="h-full w-full object-cover transition-opacity duration-200 group-hover:opacity-95"
                              />
                            ) : (
                              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-text-3">
                                {item.kind === "service" ? (
                                  <Briefcase
                                    className="h-7 w-7"
                                    strokeWidth={1.4}
                                    aria-hidden
                                  />
                                ) : (
                                  <Package
                                    className="h-7 w-7"
                                    strokeWidth={1.4}
                                    aria-hidden
                                  />
                                )}
                                <span className="text-sm text-text-3">
                                  {item.kind === "service"
                                    ? "Servicio"
                                    : "Producto"}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-1 flex-col justify-between gap-1.5 p-3 sm:p-3.5">
                            <h3 className="line-clamp-2 break-words text-sm font-semibold leading-snug text-foreground [text-wrap:balance] sm:text-[15px]">
                              {item.name}
                            </h3>
                            <p className="text-sm font-bold tabular-nums text-brand-ink sm:text-base">
                              {item.priceFormatted ?? "Precio a consultar"}
                            </p>
                          </div>
                        </article>
                      </Link>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Modal móvil de filtros (fuera de cualquier contenedor `space-y-*`) */}
      <dialog
        ref={filtersDialogRef}
        {...DIALOG_LIGHT_DISMISS_ATTRS}
        aria-labelledby={filtersTitleId}
        onCancel={(e) => {
          e.preventDefault();
          setFiltersOpen(false);
        }}
        onClose={() => {
          if (filtersOpen) setFiltersOpen(false);
        }}
        onClick={(e) => {
          if (isDialogBackdropClick(filtersDialogRef.current, e)) {
            setFiltersOpen(false);
          }
        }}
        className="inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-xl border border-border-strong bg-card p-0 text-foreground shadow-xl backdrop:bg-overlay"
      >
        {filtersOpen && (
          <div className="flex max-h-[calc(85dvh-2px)] flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2
                id={filtersTitleId}
                className="font-serif text-xl text-foreground"
              >
                Filtrar catálogo
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 shrink-0"
                aria-label="Cerrar filtros"
                onClick={() => setFiltersOpen(false)}
              >
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {hasBothKinds && (
                <div className="space-y-2">
                  <span className="block text-sm font-semibold text-foreground">
                    Tipo
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { value: "", label: "Todos" },
                        { value: "product", label: "Productos" },
                        { value: "service", label: "Servicios" },
                      ] as const
                    ).map((opt) => {
                      const active = selectedKind === opt.value;
                      return (
                        <button
                          key={opt.value || "all"}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedKind(opt.value)}
                          className={cn(
                            "min-h-11 rounded-lg border px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "border-transparent bg-brand text-brand-fg"
                              : "border-border-strong bg-subtle text-text-2"
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {showCategoryChips && (
                <div className="space-y-2">
                  <span className="block text-sm font-semibold text-foreground">
                    Categoría
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-pressed={selectedCategory === ""}
                      onClick={() => {
                        setSelectedCategory("");
                        syncUrl(query, "");
                      }}
                      className={cn(
                        "min-h-10 rounded-lg border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selectedCategory === ""
                          ? "border-transparent bg-brand text-brand-fg"
                          : "border-border-strong bg-subtle text-text-2"
                      )}
                    >
                      Todos
                    </button>

                    {categories.map((cat) => {
                      const active = selectedCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setSelectedCategory(cat.id);
                            syncUrl(query, cat.id);
                          }}
                          className={cn(
                            "min-h-10 rounded-lg border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "border-transparent bg-brand text-brand-fg"
                              : "border-border-strong bg-subtle text-text-2"
                          )}
                        >
                          {cat.name}
                        </button>
                      );
                    })}

                    {showUncategorizedChip && (
                      <button
                        type="button"
                        aria-pressed={selectedCategory === UNCATEGORIZED_FILTER}
                        onClick={() => {
                          setSelectedCategory(UNCATEGORIZED_FILTER);
                          syncUrl(query, UNCATEGORIZED_FILTER);
                        }}
                        className={cn(
                          "min-h-10 rounded-lg border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selectedCategory === UNCATEGORIZED_FILTER
                            ? "border-transparent bg-brand text-brand-fg"
                            : "border-border-strong bg-subtle text-text-2"
                        )}
                      >
                        Otros
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-5 py-3.5">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 rounded-lg"
                disabled={activeFilterCount === 0 && !query.trim()}
                onClick={clearFilters}
              >
                Limpiar
              </Button>
              <Button
                type="button"
                className="min-h-11 flex-1 rounded-lg"
                onClick={() => setFiltersOpen(false)}
              >
                Ver {filteredItems.length}{" "}
                {filteredItems.length === 1 ? "resultado" : "resultados"}
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
