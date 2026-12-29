"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Briefcase,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileDown,
  FolderCog,
  ImagePlus,
  MoreHorizontal,
  Package,
  Palette,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  CategoriesDialog,
  type CategoryDto,
} from "@/components/catalog/categories-dialog";
import { CatalogAppearancePanel } from "@/components/catalog/catalog-appearance-panel";
import { CatalogShareDialog } from "@/components/catalog/catalog-share-dialog";
import {
  DIALOG_LIGHT_DISMISS_ATTRS,
  isDialogBackdropClick,
} from "@/components/catalog/dialog-helpers";
import {
  MAX_CATALOG_IMAGE_BYTES,
  MAX_CATALOG_IMAGES,
  UNCATEGORIZED_FILTER,
  type CatalogKind,
} from "@/lib/catalog";
import { formatMoneyCents, parseMoneyToCents } from "@/lib/money";
import type {
  CatalogAppearancePayload,
  CatalogItemRecord,
} from "@/server/catalog/store";
import { cn } from "@/lib/utils";

type CatalogMetaDto = {
  slug: string;
  publicUrl: string;
  title: string;
  accent: string;
  currency: string;
  intlLocale: string;
  whatsappConnected: boolean;
  published: boolean;
};

type CatalogClientProps = {
  puedeConfigurar: boolean;
  initialItems: CatalogItemRecord[];
  initialCategories: CategoryDto[];
  initialMeta: CatalogMetaDto;
  initialAppearance: CatalogAppearancePayload;
};

type PendingFile = {
  file: File;
  previewUrl: string;
};

type ItemSection = {
  key: string;
  categoryId: string | null;
  label: string;
  items: CatalogItemRecord[];
};

function centsToInputValue(cents: number | null): string {
  if (cents === null) return "";
  if (cents % 100 === 0) return String(cents / 100);
  return (cents / 100).toFixed(2);
}

export function CatalogClient({
  puedeConfigurar,
  initialItems,
  initialCategories,
  initialMeta,
  initialAppearance,
}: CatalogClientProps) {
  const { t: tr } = useI18n();
  const [activeTab, setActiveTab] = useState<"items" | "appearance">("items");
  const [items, setItems] = useState<CatalogItemRecord[]>(initialItems);
  const [categories, setCategories] =
    useState<CategoryDto[]>(initialCategories);
  const [meta, setMeta] = useState<CatalogMetaDto>(initialMeta);
  const [appearance, setAppearance] =
    useState<CatalogAppearancePayload>(initialAppearance);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [selectedKind, setSelectedKind] = useState<"" | CatalogKind>("");
  const [selectedVisible, setSelectedVisible] = useState<
    "all" | "visible" | "hidden"
  >("all");

  const [copiedLink, setCopiedLink] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [reorderingItemId, setReorderingItemId] = useState<string | null>(null);

  // Menú compacto de acciones secundarias en móvil
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Modal de filtros móvil
  const filtersDialogRef = useRef<HTMLDialogElement>(null);
  const filtersTitleId = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Diálogo de creación / edición de producto o servicio
  const formDialogRef = useRef<HTMLDialogElement>(null);
  const formTitleId = useId();
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CatalogItemRecord | null>(
    null
  );
  const [formKind, setFormKind] = useState<CatalogKind>("product");
  const [formName, setFormName] = useState("");
  const [formCategoryId, setFormCategoryId] = useState("");
  const [formPrice, setFormPrice] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formVisible, setFormVisible] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);

  // Diálogo de borrado de elemento
  const [deleteTarget, setDeleteTarget] = useState<CatalogItemRecord | null>(
    null
  );
  const [deletingItem, setDeletingItem] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch("/api/catalog", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data.error?.message ?? "No se pudo cargar el catálogo.");
        return;
      }
      setItems(data.items as CatalogItemRecord[]);
      setCategories(data.categories as CategoryDto[]);
      if (data.meta) setMeta(data.meta as CatalogMetaDto);
    } catch {
      setLoadError(
        "No se pudo conectar con el servidor para cargar el catálogo."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const el = formDialogRef.current;
    if (!el) return;
    if (formOpen) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [formOpen]);

  useEffect(() => {
    const el = filtersDialogRef.current;
    if (!el) return;
    if (filtersOpen) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [filtersOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!mobileMenuRef.current?.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
        mobileMenuBtnRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileMenuOpen]);

  const clearPendingFiles = useCallback(() => {
    setPendingFiles((prev) => {
      for (const p of prev) URL.revokeObjectURL(p.previewUrl);
      return [];
    });
  }, []);

  useEffect(() => {
    return () => {
      for (const p of pendingFiles) URL.revokeObjectURL(p.previewUrl);
    };
  }, [pendingFiles]);

  const uncategorizedCount = useMemo(
    () => items.filter((item) => item.categoryId === null).length,
    [items]
  );

  const filteredItems = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedKind && item.kind !== selectedKind) return false;
      if (selectedVisible === "visible" && !item.visible) return false;
      if (selectedVisible === "hidden" && item.visible) return false;
      if (selectedCategoryId === UNCATEGORIZED_FILTER) {
        if (item.categoryId !== null) return false;
      } else if (selectedCategoryId && item.categoryId !== selectedCategoryId) {
        return false;
      }
      if (needle) {
        const hay =
          `${item.name} ${item.description ?? ""} ${item.categoryName ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [items, query, selectedCategoryId, selectedKind, selectedVisible]);

  // Agrupación en el orden de categorías configurado + sin categoría al final
  const groupedSections = useMemo<ItemSection[]>(() => {
    const byCat = new Map<string, CatalogItemRecord[]>();
    const uncategorized: CatalogItemRecord[] = [];
    for (const item of filteredItems) {
      if (!item.categoryId) {
        uncategorized.push(item);
      } else {
        const list = byCat.get(item.categoryId) ?? [];
        list.push(item);
        byCat.set(item.categoryId, list);
      }
    }
    const sections: ItemSection[] = [];
    for (const cat of categories) {
      const catItems = byCat.get(cat.id);
      if (catItems && catItems.length > 0) {
        sections.push({
          key: cat.id,
          categoryId: cat.id,
          label: cat.name,
          items: catItems,
        });
      }
    }
    if (uncategorized.length > 0) {
      sections.push({
        key: UNCATEGORIZED_FILTER,
        categoryId: null,
        label: "Sin categoría",
        items: uncategorized,
      });
    }
    return sections;
  }, [filteredItems, categories]);

  const activeFilterCount =
    (selectedKind ? 1 : 0) +
    (selectedVisible !== "all" ? 1 : 0) +
    (selectedCategoryId ? 1 : 0);

  const hasActiveFilters = Boolean(query.trim()) || activeFilterCount > 0;
  // Reordenamiento de ítems dentro de categoría solo cuando la categoría no está recortada por búsqueda/tipo/visibilidad
  const canReorderItems =
    puedeConfigurar &&
    !query.trim() &&
    !selectedKind &&
    selectedVisible === "all";

  function clearAllFilters() {
    setQuery("");
    setSelectedCategoryId("");
    setSelectedKind("");
    setSelectedVisible("all");
  }

  function openCreateDialog() {
    clearPendingFiles();
    setEditingItem(null);
    setFormKind("product");
    setFormName("");
    setFormCategoryId(
      selectedCategoryId && selectedCategoryId !== UNCATEGORIZED_FILTER
        ? selectedCategoryId
        : ""
    );
    setFormPrice("");
    setFormDescription("");
    setFormVisible(true);
    setFormError(null);
    setFormOpen(true);
  }

  function openEditDialog(item: CatalogItemRecord) {
    clearPendingFiles();
    setEditingItem(item);
    setFormKind(item.kind);
    setFormName(item.name);
    setFormCategoryId(item.categoryId ?? "");
    setFormPrice(centsToInputValue(item.priceCents));
    setFormDescription(item.description ?? "");
    setFormVisible(item.visible);
    setFormError(null);
    setFormOpen(true);
  }

  function closeFormDialog() {
    if (savingForm || uploadingImage) return;
    clearPendingFiles();
    setFormOpen(false);
    setEditingItem(null);
    setFormError(null);
  }

  async function handleCopyPublicUrl() {
    try {
      await navigator.clipboard.writeText(meta.publicUrl);
      setCopiedLink(true);
      setStatusMessage("Enlace del catálogo público copiado al portapapeles.");
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      setStatusMessage("No se pudo copiar automáticamente el enlace.");
    }
  }

  async function handleMoveItemInSection(
    section: ItemSection,
    index: number,
    direction: -1 | 1
  ) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= section.items.length) return;

    const swapped = [...section.items];
    const [moved] = swapped.splice(index, 1);
    if (!moved) return;
    swapped.splice(targetIdx, 0, moved);

    setReorderingItemId(moved.id);
    setLoadError(null);
    try {
      const res = await fetch("/api/catalog/reorder", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          categoryId: section.categoryId,
          orderedIds: swapped.map((i) => i.id),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoadError(
          data.error?.message ?? "No se pudo reordenar el elemento."
        );
        return;
      }
      setItems(data.items as CatalogItemRecord[]);
      setStatusMessage(
        `«${moved.name}» movido a la posición ${targetIdx + 1} en ${section.label}.`
      );
    } catch {
      setLoadError("Error de conexión al guardar el nuevo orden.");
    } finally {
      setReorderingItemId(null);
    }
  }

  async function uploadSingleImage(
    itemId: string,
    file: File
  ): Promise<string | null> {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/catalog/${itemId}/images`, {
      method: "POST",
      body: fd,
    });
    const data = await res.json();
    if (!res.ok) {
      return data.error?.message ?? "No se pudo subir la imagen.";
    }
    return null;
  }

  async function handleFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const files = Array.from(list);
    e.target.value = "";
    setFormError(null);

    const existingCount = editingItem
      ? editingItem.images.length
      : pendingFiles.length;
    const remaining = MAX_CATALOG_IMAGES - existingCount;
    if (remaining <= 0) {
      setFormError(`Máximo ${MAX_CATALOG_IMAGES} imágenes por elemento.`);
      return;
    }

    const accepted: File[] = [];
    for (const file of files.slice(0, remaining)) {
      if (file.size > MAX_CATALOG_IMAGE_BYTES) {
        setFormError("Cada imagen debe pesar máximo 5 MB.");
        continue;
      }
      accepted.push(file);
    }
    if (accepted.length === 0) return;

    if (!editingItem) {
      setPendingFiles((prev) => [
        ...prev,
        ...accepted.map((file) => ({
          file,
          previewUrl: URL.createObjectURL(file),
        })),
      ]);
      return;
    }

    setUploadingImage(true);
    try {
      for (const file of accepted) {
        const err = await uploadSingleImage(editingItem.id, file);
        if (err) {
          setFormError(err);
          break;
        }
      }
      const freshRes = await fetch(`/api/catalog/${editingItem.id}`, {
        cache: "no-store",
      });
      if (freshRes.ok) {
        const freshData = await freshRes.json();
        const freshItem = freshData.item as CatalogItemRecord;
        setEditingItem(freshItem);
        setItems((prev) =>
          prev.map((i) => (i.id === freshItem.id ? freshItem : i))
        );
      }
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleDeleteExistingImage(imageId: string) {
    if (!editingItem) return;
    setUploadingImage(true);
    setFormError(null);
    try {
      const res = await fetch(
        `/api/catalog/${editingItem.id}/images/${imageId}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const data = await res.json();
        setFormError(data.error?.message ?? "No se pudo eliminar la imagen.");
        return;
      }
      const nextImages = editingItem.images.filter((img) => img.id !== imageId);
      const updated = { ...editingItem, images: nextImages };
      setEditingItem(updated);
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    } finally {
      setUploadingImage(false);
    }
  }

  async function handleSubmitForm(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const trimmedName = formName.trim();
    if (!trimmedName) {
      setFormError("El nombre del producto o servicio es obligatorio.");
      return;
    }

    let priceCents: number | null = null;
    if (formPrice.trim() !== "") {
      const parsed = parseMoneyToCents(formPrice);
      if (parsed === null || parsed < 0) {
        setFormError("Ingresa un precio válido o déjalo vacío.");
        return;
      }
      priceCents = parsed;
    }

    setSavingForm(true);
    try {
      const payload = {
        kind: formKind,
        name: trimmedName,
        description: formDescription.trim() || null,
        categoryId: formCategoryId || null,
        priceCents,
        visible: formVisible,
      };

      const res = await fetch(
        editingItem ? `/api/catalog/${editingItem.id}` : "/api/catalog",
        {
          method: editingItem ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error?.message ?? "No se pudo guardar el elemento.");
        return;
      }

      const savedItem = data.item as CatalogItemRecord;

      if (!editingItem && pendingFiles.length > 0) {
        for (const pending of pendingFiles) {
          const uploadErr = await uploadSingleImage(savedItem.id, pending.file);
          if (uploadErr) {
            setFormError(
              `Elemento creado, pero falló una imagen: ${uploadErr}`
            );
            await loadCatalog();
            setEditingItem(savedItem);
            clearPendingFiles();
            return;
          }
        }
      }

      clearPendingFiles();
      setFormOpen(false);
      setEditingItem(null);
      await loadCatalog();
      setStatusMessage(
        editingItem
          ? `«${savedItem.name}» actualizado.`
          : `«${savedItem.name}» agregado al catálogo.`
      );
    } catch {
      setFormError("Error de conexión al guardar el elemento.");
    } finally {
      setSavingForm(false);
    }
  }

  async function handleToggleVisibility(item: CatalogItemRecord) {
    setTogglingId(item.id);
    try {
      const res = await fetch(`/api/catalog/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ visible: !item.visible }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const updated = data.item as CatalogItemRecord;
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setStatusMessage(
        updated.visible
          ? `«${updated.name}» ahora es visible en el catálogo público.`
          : `«${updated.name}» quedó oculto del catálogo público.`
      );
    } finally {
      setTogglingId(null);
    }
  }

  async function handleConfirmDeleteItem() {
    if (!deleteTarget) return;
    setDeletingItem(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/catalog/${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json();
        setDeleteError(
          data.error?.message ?? "No se pudo eliminar el elemento."
        );
        return;
      }
      const deletedName = deleteTarget.name;
      setDeleteTarget(null);
      await loadCatalog();
      setStatusMessage(`«${deletedName}» eliminado del catálogo.`);
    } catch {
      setDeleteError("Error de conexión al eliminar el elemento.");
    } finally {
      setDeletingItem(false);
    }
  }

  const formBusy = savingForm || uploadingImage;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <p className="sr-only" aria-live="polite">
          {statusMessage}
        </p>

        <header
          className={cn(
            "border-b border-border",
            puedeConfigurar ? "space-y-3 sm:space-y-4" : "pb-5"
          )}
        >
          {/* Fila superior compacta: en móvil agrupa acciones secundarias en «⋯» */}
          <div className="flex flex-col gap-2 sm:gap-4 xl:flex-row xl:items-end xl:justify-between">
            <div className="flex items-start justify-between gap-3 xl:block">
              <div className="min-w-0 max-w-xl space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
                    Catálogo
                  </h1>
                  {!meta.published && (
                    <Badge variant="warning">No publicado</Badge>
                  )}
                </div>
                <p className="hidden text-sm text-text-2 sm:block">
                  Gestiona productos, servicios, categorías y la apariencia de
                  tu catálogo público.
                </p>
              </div>

              {/* Acciones compactas únicamente en móvil (< sm) */}
              <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
                {puedeConfigurar && activeTab === "items" && (
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-11 px-3.5 text-sm"
                    onClick={openCreateDialog}
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                    Nuevo
                  </Button>
                )}

                <div ref={mobileMenuRef} className="relative">
                  <button
                    ref={mobileMenuBtnRef}
                    type="button"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "icon" }),
                      "min-h-11 min-w-11"
                    )}
                    aria-label="Más acciones"
                    aria-haspopup="menu"
                    aria-expanded={mobileMenuOpen}
                    onClick={() => setMobileMenuOpen((v) => !v)}
                  >
                    <MoreHorizontal className="h-5 w-5" aria-hidden />
                  </button>

                  {mobileMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Acciones del catálogo"
                      className="absolute right-0 top-full z-30 mt-1.5 min-w-52 rounded-xl border border-border-strong bg-popover p-1.5 text-popover-foreground shadow-lg"
                    >
                      {puedeConfigurar && activeTab === "items" && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            setCategoriesOpen(true);
                          }}
                          className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <FolderCog
                            className="h-4 w-4 shrink-0 text-text-2"
                            aria-hidden
                          />
                          Categorías
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          setShareOpen(true);
                        }}
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <FileDown
                          className="h-4 w-4 shrink-0 text-text-2"
                          aria-hidden
                        />
                        {tr("catalog.shareOrPdf")}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          void handleCopyPublicUrl();
                        }}
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {copiedLink ? (
                          <Check
                            className="h-4 w-4 shrink-0 text-success-text"
                            aria-hidden
                          />
                        ) : (
                          <Copy
                            className="h-4 w-4 shrink-0 text-text-2"
                            aria-hidden
                          />
                        )}
                        {copiedLink ? "Enlace copiado" : "Copiar enlace"}
                      </button>
                      {meta.published && (
                        <a
                          href={meta.publicUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          role="menuitem"
                          onClick={() => setMobileMenuOpen(false)}
                          className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <ExternalLink
                            className="h-4 w-4 shrink-0 text-text-2"
                            aria-hidden
                          />
                          Ver catálogo
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <p className="text-sm text-text-2 sm:hidden">
              Gestiona productos, servicios y apariencia.
            </p>

            {/* Barra expandida en tablet/escritorio (>= sm) */}
            <div className="hidden shrink-0 flex-wrap items-center gap-2 sm:flex">
              <Button
                type="button"
                variant="outline"
                className="min-h-9"
                onClick={() => setShareOpen(true)}
              >
                <FileDown className="h-4 w-4" aria-hidden />
                {tr("catalog.shareOrPdf")}
              </Button>

              <Button
                type="button"
                variant="outline"
                className="min-h-9"
                onClick={() => void handleCopyPublicUrl()}
              >
                {copiedLink ? (
                  <Check className="h-4 w-4 text-success-text" aria-hidden />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden />
                )}
                {copiedLink ? "Enlace copiado" : "Copiar enlace"}
              </Button>

              {meta.published && (
                <a
                  href={meta.publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-9"
                  )}
                >
                  <ExternalLink className="h-4 w-4" aria-hidden />
                  Ver catálogo
                </a>
              )}

              {puedeConfigurar && activeTab === "items" && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-9"
                    onClick={() => setCategoriesOpen(true)}
                  >
                    <FolderCog className="h-4 w-4" aria-hidden />
                    Categorías
                  </Button>
                  <Button
                    type="button"
                    className="min-h-9"
                    onClick={openCreateDialog}
                  >
                    <Plus className="h-4 w-4" aria-hidden />
                    Nuevo elemento
                  </Button>
                </>
              )}
            </div>
          </div>

          {puedeConfigurar && (
            <div
              role="tablist"
              aria-label="Secciones del catálogo"
              className="flex flex-nowrap gap-5 overflow-x-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "items"}
                onClick={() => setActiveTab("items")}
                className={cn(
                  "relative inline-flex min-h-11 flex-none items-center gap-2 whitespace-nowrap px-1 pb-2.5 text-sm font-semibold transition-colors after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-10",
                  activeTab === "items"
                    ? "text-foreground after:border-brand"
                    : "text-text-2 after:border-transparent hover:text-foreground"
                )}
              >
                <Package className="h-4 w-4" aria-hidden />
                Elementos
                <span className="tabular-nums text-text-3">
                  ({items.length})
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "appearance"}
                onClick={() => setActiveTab("appearance")}
                className={cn(
                  "relative inline-flex min-h-11 flex-none items-center gap-2 whitespace-nowrap px-1 pb-2.5 text-sm font-semibold transition-colors after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-10",
                  activeTab === "appearance"
                    ? "text-foreground after:border-brand"
                    : "text-text-2 after:border-transparent hover:text-foreground"
                )}
              >
                <Palette className="h-4 w-4" aria-hidden />
                <span className="sm:hidden">Apariencia</span>
                <span className="hidden sm:inline">
                  Apariencia del catálogo
                </span>
              </button>
            </div>
          )}
        </header>

        {activeTab === "appearance" && puedeConfigurar ? (
          <CatalogAppearancePanel
            initialData={appearance}
            items={items}
            currency={meta.currency}
            intlLocale={meta.intlLocale}
            onUpdated={(next) => {
              setAppearance(next);
              setMeta((prev) => ({
                ...prev,
                title: next.resolved.title,
                accent: next.resolved.accent,
                published: next.appearance.published,
              }));
            }}
          />
        ) : (
          <>
            <section aria-label="Filtros del catálogo" className="space-y-3">
              {/* Barra compacta en móvil: búsqueda + botón Filtros */}
              <div className="flex items-center gap-2 sm:hidden">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                    aria-hidden
                  />
                  <input
                    type="search"
                    aria-label="Buscar en el catálogo"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar en el catálogo…"
                    className="min-h-11 w-full rounded-md border border-border-strong bg-background py-2 pl-9 pr-3 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 shrink-0"
                  onClick={() => setFiltersOpen(true)}
                >
                  <SlidersHorizontal className="h-4 w-4" aria-hidden />
                  Filtros
                  {activeFilterCount > 0 && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-bold tabular-nums text-brand-fg">
                      {activeFilterCount}
                    </span>
                  )}
                </Button>
              </div>

              {/* Barra expandida en tablet/escritorio */}
              <div className="hidden space-y-3 sm:block">
                <div className="flex items-center gap-3">
                  <div className="relative min-w-0 flex-1">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                      aria-hidden
                    />
                    <input
                      type="search"
                      aria-label="Buscar en el catálogo"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Buscar por nombre, descripción o categoría…"
                      className="min-h-9 w-full rounded-md border border-border-strong bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </div>

                  <div
                    role="group"
                    aria-label="Filtrar por tipo"
                    className="inline-flex rounded-full border border-border-strong bg-subtle p-0.5"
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
                            "min-h-8 rounded-full px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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

                  <label className="sr-only" htmlFor="catalog-visibility-filter">
                    Filtrar por visibilidad
                  </label>
                  <select
                    id="catalog-visibility-filter"
                    value={selectedVisible}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (
                        val === "all" ||
                        val === "visible" ||
                        val === "hidden"
                      ) {
                        setSelectedVisible(val);
                      }
                    }}
                    className="min-h-9 rounded-md border border-border-strong bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="all">Visibilidad: todos</option>
                    <option value="visible">Solo visibles</option>
                    <option value="hidden">Solo ocultos</option>
                  </select>
                </div>

                {(categories.length > 0 || uncategorizedCount > 0) && (
                  <div
                    role="group"
                    aria-label="Filtrar por categoría"
                    className="flex flex-wrap items-center gap-2"
                  >
                    <button
                      type="button"
                      aria-pressed={selectedCategoryId === ""}
                      onClick={() => setSelectedCategoryId("")}
                      className={cn(
                        "min-h-8 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selectedCategoryId === ""
                          ? "border-transparent bg-brand text-brand-fg"
                          : "border-border-strong bg-card text-text-2 hover:text-foreground"
                      )}
                    >
                      Todas ({items.length})
                    </button>

                    {categories.map((cat) => {
                      const active = selectedCategoryId === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedCategoryId(cat.id)}
                          className={cn(
                            "min-h-8 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "border-transparent bg-brand text-brand-fg"
                              : "border-border-strong bg-card text-text-2 hover:text-foreground"
                          )}
                        >
                          {cat.name}{" "}
                          <span className="tabular-nums opacity-80">
                            ({cat.itemCount})
                          </span>
                        </button>
                      );
                    })}

                    {uncategorizedCount > 0 && (
                      <button
                        type="button"
                        aria-pressed={
                          selectedCategoryId === UNCATEGORIZED_FILTER
                        }
                        onClick={() =>
                          setSelectedCategoryId(UNCATEGORIZED_FILTER)
                        }
                        className={cn(
                          "min-h-8 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selectedCategoryId === UNCATEGORIZED_FILTER
                            ? "border-transparent bg-brand text-brand-fg"
                            : "border-border-strong bg-card text-text-2 hover:text-foreground"
                        )}
                      >
                        Sin categoría{" "}
                        <span className="tabular-nums opacity-80">
                          ({uncategorizedCount})
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>

            {loadError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-soft bg-danger-tint px-4 py-3 text-sm text-danger-text"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                  <span>{loadError}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    void loadCatalog();
                  }}
                >
                  Reintentar
                </Button>
              </div>
            )}

            {loading ? (
              <div
                aria-busy="true"
                aria-label="Cargando catálogo"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {[0, 1, 2].map((n) => (
                  <div
                    key={n}
                    className="overflow-hidden rounded-lg border border-border bg-card"
                  >
                    <div className="skeleton aspect-[4/3] bg-subtle motion-safe:animate-pulse" />
                    <div className="space-y-2.5 p-4">
                      <div className="skeleton h-4 w-24 rounded bg-subtle motion-safe:animate-pulse" />
                      <div className="skeleton h-5 w-3/4 rounded bg-subtle motion-safe:animate-pulse" />
                      <div className="skeleton h-4 w-1/3 rounded bg-subtle motion-safe:animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border-strong bg-subtle px-6 py-12 text-center">
                <Package
                  className="mx-auto h-10 w-10 text-text-3"
                  strokeWidth={1.6}
                  aria-hidden
                />
                <h2 className="mt-3 text-base font-bold text-foreground">
                  Tu catálogo aún está vacío
                </h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-text-2">
                  Agrega tus productos o servicios y organiza tus categorías
                  para compartir un catálogo público listo para WhatsApp.
                </p>
                {puedeConfigurar && (
                  <div className="mt-5 flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 sm:min-h-9"
                      onClick={() => setCategoriesOpen(true)}
                    >
                      <FolderCog className="h-4 w-4" aria-hidden />
                      Crear categorías
                    </Button>
                    <Button
                      type="button"
                      className="min-h-11 sm:min-h-9"
                      onClick={openCreateDialog}
                    >
                      <Plus className="h-4 w-4" aria-hidden />
                      Crear primer elemento
                    </Button>
                  </div>
                )}
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="rounded-lg border border-border bg-card px-6 py-10 text-center">
                <p className="text-sm font-medium text-foreground">
                  No hay elementos que coincidan con los filtros actuales.
                </p>
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-4 min-h-11 sm:min-h-9"
                    onClick={clearAllFilters}
                  >
                    Limpiar filtros
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-8">
                {groupedSections.map((section, sectionIdx) => (
                  <section
                    key={section.key}
                    aria-label={section.label}
                    className="space-y-3"
                  >
                    <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2">
                      <h2 className="text-base font-bold tracking-tight text-foreground">
                        {section.label}
                      </h2>
                      <span className="text-sm tabular-nums text-text-3">
                        {section.items.length === 1
                          ? "1 elemento"
                          : `${section.items.length} elementos`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {section.items.map((item, idx) => {
                        const cover = item.images[0];
                        const currency = item.currency ?? meta.currency;
                        const priceLabel =
                          formatMoneyCents(
                            item.priceCents,
                            currency,
                            meta.intlLocale
                          ) ?? "Precio a consultar";
                        const isPriorityLcp = sectionIdx === 0 && idx < 2;
                        const showOrderControls =
                          canReorderItems && section.items.length > 1;

                        return (
                          <article
                            key={item.id}
                            className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm"
                          >
                            <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-border bg-subtle">
                              {cover ? (
                                <img
                                  src={cover.url}
                                  alt={cover.alt || item.name}
                                  fetchPriority={
                                    isPriorityLcp ? "high" : "auto"
                                  }
                                  loading={isPriorityLcp ? "eager" : "lazy"}
                                  decoding="async"
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-text-3">
                                  {item.kind === "service" ? (
                                    <Briefcase
                                      className="h-10 w-10"
                                      strokeWidth={1.5}
                                      aria-hidden
                                    />
                                  ) : (
                                    <Package
                                      className="h-10 w-10"
                                      strokeWidth={1.5}
                                      aria-hidden
                                    />
                                  )}
                                </div>
                              )}

                              <div className="absolute left-2.5 top-2.5 flex flex-wrap gap-1.5">
                                {!item.visible && (
                                  <Badge variant="warning">Oculto</Badge>
                                )}
                                {item.images.length > 1 && (
                                  <Badge
                                    variant="secondary"
                                    className="tabular-nums"
                                  >
                                    {item.images.length} fotos
                                  </Badge>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-1 flex-col gap-2 p-4">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <Badge variant="secondary">
                                  {item.kind === "service"
                                    ? "Servicio"
                                    : "Producto"}
                                </Badge>
                                {showOrderControls && (
                                  <div className="flex items-center gap-0.5">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8"
                                      aria-label={`Mover «${item.name}» hacia arriba`}
                                      title="Mover antes"
                                      disabled={
                                        idx === 0 ||
                                        reorderingItemId !== null
                                      }
                                      onClick={() =>
                                        void handleMoveItemInSection(
                                          section,
                                          idx,
                                          -1
                                        )
                                      }
                                    >
                                      <ArrowUp
                                        className="h-3.5 w-3.5"
                                        aria-hidden
                                      />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8"
                                      aria-label={`Mover «${item.name}» hacia abajo`}
                                      title="Mover después"
                                      disabled={
                                        idx === section.items.length - 1 ||
                                        reorderingItemId !== null
                                      }
                                      onClick={() =>
                                        void handleMoveItemInSection(
                                          section,
                                          idx,
                                          1
                                        )
                                      }
                                    >
                                      <ArrowDown
                                        className="h-3.5 w-3.5"
                                        aria-hidden
                                      />
                                    </Button>
                                  </div>
                                )}
                              </div>

                              <div className="min-w-0 space-y-1">
                                <h3 className="line-clamp-2 break-words text-base font-bold leading-snug text-foreground">
                                  {item.name}
                                </h3>
                                <p className="text-base font-extrabold tabular-nums text-foreground">
                                  {priceLabel}
                                </p>
                              </div>

                              {item.description && (
                                <p className="line-clamp-2 break-words text-sm leading-relaxed text-text-2">
                                  {item.description}
                                </p>
                              )}

                              <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
                                {puedeConfigurar ? (
                                  <>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="min-h-10 flex-1 sm:min-h-8"
                                      onClick={() => openEditDialog(item)}
                                    >
                                      <Pencil
                                        className="h-3.5 w-3.5"
                                        aria-hidden
                                      />
                                      Editar
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8"
                                      aria-label={
                                        item.visible
                                          ? `Ocultar «${item.name}» del catálogo público`
                                          : `Mostrar «${item.name}» en el catálogo público`
                                      }
                                      title={
                                        item.visible ? "Ocultar" : "Mostrar"
                                      }
                                      disabled={togglingId === item.id}
                                      onClick={() =>
                                        void handleToggleVisibility(item)
                                      }
                                    >
                                      {item.visible ? (
                                        <EyeOff
                                          className="h-4 w-4"
                                          aria-hidden
                                        />
                                      ) : (
                                        <Eye
                                          className="h-4 w-4"
                                          aria-hidden
                                        />
                                      )}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="min-h-10 min-w-10 text-danger-text hover:bg-danger-tint sm:min-h-8 sm:min-w-8"
                                      aria-label={`Eliminar «${item.name}»`}
                                      title="Eliminar"
                                      onClick={() => {
                                        setDeleteError(null);
                                        setDeleteTarget(item);
                                      }}
                                    >
                                      <Trash2
                                        className="h-4 w-4"
                                        aria-hidden
                                      />
                                    </Button>
                                  </>
                                ) : item.visible && meta.published ? (
                                  <a
                                    href={`${meta.publicUrl}/${encodeURIComponent(item.id)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={cn(
                                      buttonVariants({
                                        variant: "outline",
                                        size: "sm",
                                      }),
                                      "min-h-10 w-full sm:min-h-8"
                                    )}
                                  >
                                    <ExternalLink
                                      className="h-3.5 w-3.5"
                                      aria-hidden
                                    />
                                    Ver ficha pública
                                  </a>
                                ) : (
                                  <span className="text-sm text-text-3">
                                    No visible en el catálogo público
                                  </span>
                                )}
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Todos los `<dialog>` viven fuera del contenedor `space-y-6` para
          conservar centrado vertical `margin: auto` sin sobrescrituras CSS. */}

      {/* Modal móvil de filtros */}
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
        className="inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-xl border border-border-strong bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-overlay"
      >
        {filtersOpen && (
          <div className="flex max-h-[calc(85dvh-2px)] flex-col overflow-hidden">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2
                id={filtersTitleId}
                className="text-base font-bold tracking-tight text-foreground"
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
                            : "border-border-strong bg-card text-text-2"
                        )}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="mobile-catalog-visibility"
                  className="block text-sm font-semibold text-foreground"
                >
                  Visibilidad
                </label>
                <select
                  id="mobile-catalog-visibility"
                  value={selectedVisible}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (
                      val === "all" ||
                      val === "visible" ||
                      val === "hidden"
                    ) {
                      setSelectedVisible(val);
                    }
                  }}
                  className="min-h-11 w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="all">Todos</option>
                  <option value="visible">Solo visibles</option>
                  <option value="hidden">Solo ocultos</option>
                </select>
              </div>

              {(categories.length > 0 || uncategorizedCount > 0) && (
                <div className="space-y-2">
                  <span className="block text-sm font-semibold text-foreground">
                    Categoría
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-pressed={selectedCategoryId === ""}
                      onClick={() => setSelectedCategoryId("")}
                      className={cn(
                        "min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selectedCategoryId === ""
                          ? "border-transparent bg-brand text-brand-fg"
                          : "border-border-strong bg-card text-text-2"
                      )}
                    >
                      Todas ({items.length})
                    </button>

                    {categories.map((cat) => {
                      const active = selectedCategoryId === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedCategoryId(cat.id)}
                          className={cn(
                            "min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "border-transparent bg-brand text-brand-fg"
                              : "border-border-strong bg-card text-text-2"
                          )}
                        >
                          {cat.name} ({cat.itemCount})
                        </button>
                      );
                    })}

                    {uncategorizedCount > 0 && (
                      <button
                        type="button"
                        aria-pressed={
                          selectedCategoryId === UNCATEGORIZED_FILTER
                        }
                        onClick={() =>
                          setSelectedCategoryId(UNCATEGORIZED_FILTER)
                        }
                        className={cn(
                          "min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selectedCategoryId === UNCATEGORIZED_FILTER
                            ? "border-transparent bg-brand text-brand-fg"
                            : "border-border-strong bg-card text-text-2"
                        )}
                      >
                        Sin categoría ({uncategorizedCount})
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
                className="min-h-11"
                disabled={!hasActiveFilters}
                onClick={clearAllFilters}
              >
                Limpiar
              </Button>
              <Button
                type="button"
                className="min-h-11 flex-1"
                onClick={() => setFiltersOpen(false)}
              >
                Ver {filteredItems.length}{" "}
                {filteredItems.length === 1 ? "resultado" : "resultados"}
              </Button>
            </div>
          </div>
        )}
      </dialog>

      {/* Diálogo nativo de creación / edición de producto o servicio */}
      <dialog
        ref={formDialogRef}
        {...(formBusy ? {} : DIALOG_LIGHT_DISMISS_ATTRS)}
        aria-labelledby={formTitleId}
        onCancel={(e) => {
          e.preventDefault();
          closeFormDialog();
        }}
        onClose={() => {
          if (formOpen && !formBusy) closeFormDialog();
        }}
        onClick={(e) => {
          if (isDialogBackdropClick(formDialogRef.current, e)) {
            closeFormDialog();
          }
        }}
        className="inset-0 m-auto max-h-[88dvh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-xl border border-border-strong bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-overlay"
      >
        {formOpen && (
          <form
            onSubmit={(e) => void handleSubmitForm(e)}
            className="flex max-h-[calc(88dvh-2px)] flex-col overflow-hidden"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2
                id={formTitleId}
                className="text-base font-bold tracking-tight text-foreground"
              >
                {editingItem
                  ? "Editar elemento del catálogo"
                  : "Nuevo elemento del catálogo"}
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
                aria-label="Cerrar formulario"
                onClick={closeFormDialog}
              >
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-danger-soft bg-danger-tint px-3 py-2 text-sm text-danger-text"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden
                  />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="catalog-item-kind"
                    className="block text-sm font-medium text-foreground"
                  >
                    Tipo
                  </label>
                  <select
                    id="catalog-item-kind"
                    value={formKind}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "product" || v === "service") setFormKind(v);
                    }}
                    className="min-h-11 w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                  >
                    <option value="product">Producto</option>
                    <option value="service">Servicio</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="catalog-item-category"
                    className="block text-sm font-medium text-foreground"
                  >
                    Categoría
                  </label>
                  <select
                    id="catalog-item-category"
                    value={formCategoryId}
                    onChange={(e) => setFormCategoryId(e.target.value)}
                    className="min-h-11 w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                  >
                    <option value="">Sin categoría</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="catalog-item-name"
                  className="block text-sm font-medium text-foreground"
                >
                  Nombre
                </label>
                <input
                  id="catalog-item-name"
                  type="text"
                  required
                  maxLength={120}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Ej. Limpieza facial profunda"
                  className="min-h-11 w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="catalog-item-price"
                  className="block text-sm font-medium text-foreground"
                >
                  Precio ({meta.currency})
                </label>
                <input
                  id="catalog-item-price"
                  type="text"
                  inputMode="decimal"
                  value={formPrice}
                  onChange={(e) => setFormPrice(e.target.value)}
                  placeholder="Opcional — déjalo vacío para «Precio a consultar»"
                  className="min-h-11 w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base tabular-nums text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="catalog-item-description"
                  className="block text-sm font-medium text-foreground"
                >
                  Descripción
                </label>
                <textarea
                  id="catalog-item-description"
                  rows={3}
                  maxLength={2000}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Características principales, duración o qué incluye…"
                  className="w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                />
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">
                    Imágenes (máx. {MAX_CATALOG_IMAGES}, JPEG/PNG/WebP hasta 5
                    MB)
                  </span>
                  <label
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "min-h-10 cursor-pointer sm:min-h-8",
                      (uploadingImage ||
                        (editingItem
                          ? editingItem.images.length
                          : pendingFiles.length) >= MAX_CATALOG_IMAGES) &&
                        "pointer-events-none opacity-50"
                    )}
                  >
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                    {uploadingImage ? "Subiendo…" : "Añadir fotos"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="sr-only"
                      disabled={uploadingImage}
                      onChange={(e) => void handleFilesSelected(e)}
                    />
                  </label>
                </div>

                {editingItem && editingItem.images.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {editingItem.images.map((img) => (
                      <div
                        key={img.id}
                        className="relative aspect-[4/3] overflow-hidden rounded-md border border-border bg-subtle"
                      >
                        <img
                          src={img.url}
                          alt={img.alt || editingItem.name}
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          aria-label="Eliminar imagen"
                          disabled={uploadingImage}
                          onClick={() => void handleDeleteExistingImage(img.id)}
                          className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-popover text-danger-text shadow-sm hover:bg-danger-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {!editingItem && pendingFiles.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {pendingFiles.map((pf, idx) => (
                      <div
                        key={pf.previewUrl}
                        className="relative aspect-[4/3] overflow-hidden rounded-md border border-border bg-subtle"
                      >
                        <img
                          src={pf.previewUrl}
                          alt={`Vista previa ${idx + 1}`}
                          className="h-full w-full object-cover"
                        />
                        <button
                          type="button"
                          aria-label="Quitar imagen seleccionada"
                          onClick={() => {
                            URL.revokeObjectURL(pf.previewUrl);
                            setPendingFiles((prev) =>
                              prev.filter((_, i) => i !== idx)
                            );
                          }}
                          className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-popover text-danger-text shadow-sm hover:bg-danger-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-md border border-border bg-subtle px-3 py-2.5 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={formVisible}
                  onChange={(e) => setFormVisible(e.target.checked)}
                  className="h-4 w-4 rounded border-border-strong accent-brand"
                />
                <span>Visible en el catálogo público y para el agente</span>
              </label>
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-border px-5 py-3.5 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                disabled={formBusy}
                onClick={closeFormDialog}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                className="min-h-11 sm:min-h-9"
                disabled={formBusy}
              >
                {savingForm
                  ? "Guardando…"
                  : editingItem
                    ? "Guardar cambios"
                    : "Crear elemento"}
              </Button>
            </div>
          </form>
        )}
      </dialog>

      <CatalogShareDialog
        open={shareOpen}
        mode="catalog"
        onClose={() => setShareOpen(false)}
        initialData={{ items, categories, meta }}
        locale={tr.locale}
      />

      <CategoriesDialog
        open={categoriesOpen}
        categories={categories}
        onClose={() => setCategoriesOpen(false)}
        onChanged={(nextCategories, refreshItems) => {
          setCategories(nextCategories);
          if (
            selectedCategoryId &&
            selectedCategoryId !== UNCATEGORIZED_FILTER &&
            !nextCategories.some((c) => c.id === selectedCategoryId)
          ) {
            setSelectedCategoryId("");
          }
          if (refreshItems) void loadCatalog();
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget
            ? `¿Eliminar «${deleteTarget.name}»?`
            : "Eliminar elemento"
        }
        description="El elemento y sus imágenes se eliminarán de forma permanente del catálogo."
        confirmLabel="Eliminar elemento"
        busy={deletingItem}
        error={deleteError}
        onConfirm={() => void handleConfirmDeleteItem()}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
      />
    </div>
  );
}
