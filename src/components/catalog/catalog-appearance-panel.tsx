"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertCircle,
  Briefcase,
  Check,
  ImagePlus,
  MessageCircle,
  Monitor,
  Moon,
  Package,
  RotateCcw,
  Smartphone,
  Sun,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { publicCatalogBrandStyle } from "@/components/catalog/public-brand";
import { ACCENT_PRESETS, isValidHex } from "@/lib/branding";
import {
  MAX_CATALOG_BANNER_BYTES,
  MAX_CATALOG_LOGO_BYTES,
  type CatalogBrandSlot,
} from "@/lib/catalog";
import { formatMoneyCents } from "@/lib/money";
import type {
  CatalogAppearancePayload,
  CatalogItemRecord,
} from "@/server/catalog/store";
import { cn } from "@/lib/utils";

type CatalogAppearancePanelProps = {
  initialData: CatalogAppearancePayload;
  items: CatalogItemRecord[];
  currency: string;
  intlLocale: string;
  onUpdated: (next: CatalogAppearancePayload) => void;
};

const PRESET_ENTRIES = Object.entries(ACCENT_PRESETS);

export function CatalogAppearancePanel({
  initialData,
  items,
  currency,
  intlLocale,
  onUpdated,
}: CatalogAppearancePanelProps) {
  const [data, setData] = useState<CatalogAppearancePayload>(initialData);
  const [published, setPublished] = useState(initialData.appearance.published);
  const [title, setTitle] = useState(initialData.appearance.title ?? "");
  const [description, setDescription] = useState(
    initialData.appearance.description ?? ""
  );
  const [accent, setAccent] = useState(initialData.appearance.accent ?? "");
  const [previewDevice, setPreviewDevice] = useState<"mobile" | "desktop">(
    "mobile"
  );
  const [previewTheme, setPreviewTheme] = useState<"light" | "dark">("light");
  const [saving, setSaving] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<CatalogBrandSlot | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string>("");

  const effectiveTitle = title.trim() || data.defaults.name;
  const effectiveDescription = description.trim() || null;
  const effectiveAccent = isValidHex(accent.trim())
    ? accent.trim().toLowerCase()
    : data.defaults.accent;

  const previewItems = useMemo(
    () => items.filter((item) => item.visible).slice(0, 4),
    [items]
  );

  const previewCategories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of items) {
      if (!item.visible || !item.categoryName) continue;
      if (!seen.has(item.categoryName)) {
        seen.add(item.categoryName);
        list.push(item.categoryName);
      }
      if (list.length >= 4) break;
    }
    return list;
  }, [items]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSavedNotice("");

    const cleanAccent = accent.trim();
    if (cleanAccent && !isValidHex(cleanAccent)) {
      setError("El color de acento debe tener formato hexadecimal (#RRGGBB).");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/catalog/appearance", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          published,
          title: title.trim() || null,
          description: description.trim() || null,
          accent: cleanAccent ? cleanAccent.toLowerCase() : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(
          json.error?.message ?? "No se pudo guardar la apariencia del catálogo."
        );
        return;
      }
      const updated = json as CatalogAppearancePayload;
      setData(updated);
      setPublished(updated.appearance.published);
      setTitle(updated.appearance.title ?? "");
      setDescription(updated.appearance.description ?? "");
      setAccent(updated.appearance.accent ?? "");
      onUpdated(updated);
      setSavedNotice("Apariencia del catálogo guardada.");
    } catch {
      setError("Error de conexión al guardar la apariencia.");
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadBrandAsset(
    slot: CatalogBrandSlot,
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setError(null);
    setSavedNotice("");

    const maxBytes =
      slot === "logo" ? MAX_CATALOG_LOGO_BYTES : MAX_CATALOG_BANNER_BYTES;
    if (file.size > maxBytes) {
      const mb = Math.round(maxBytes / (1024 * 1024));
      setError(
        slot === "logo"
          ? `El logotipo supera el máximo permitido de ${mb} MB.`
          : `El banner supera el máximo permitido de ${mb} MB.`
      );
      return;
    }

    setUploadingSlot(slot);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/catalog/appearance/media/${slot}`, {
        method: "PUT",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error?.message ?? "No se pudo subir la imagen.");
        return;
      }
      const updated = json as CatalogAppearancePayload;
      setData(updated);
      onUpdated(updated);
      setSavedNotice(
        slot === "logo" ? "Logotipo actualizado." : "Banner actualizado."
      );
    } catch {
      setError("Error de conexión al subir la imagen.");
    } finally {
      setUploadingSlot(null);
    }
  }

  async function handleRemoveBrandAsset(slot: CatalogBrandSlot) {
    setError(null);
    setSavedNotice("");
    setUploadingSlot(slot);
    try {
      const res = await fetch(`/api/catalog/appearance/media/${slot}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error?.message ?? "No se pudo quitar la imagen.");
        return;
      }
      const updated = json as CatalogAppearancePayload;
      setData(updated);
      onUpdated(updated);
      setSavedNotice(
        slot === "logo" ? "Logotipo restablecido al monograma." : "Banner eliminado."
      );
    } catch {
      setError("Error de conexión al quitar la imagen.");
    } finally {
      setUploadingSlot(null);
    }
  }

  const monogramInitial = (effectiveTitle[0] || "C").toUpperCase();

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      <form
        onSubmit={(e) => void handleSave(e)}
        className="space-y-5 rounded-xl border border-border bg-card p-5 xl:col-span-5"
      >
        <div className="space-y-1">
          <h2 className="text-base font-bold text-foreground">
            Apariencia del catálogo público
          </h2>
          <p className="text-sm text-text-2">
            Personaliza cómo ven tu vitrina los clientes. Los campos vacíos
            heredan la marca de tu organización.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-danger-soft bg-danger-tint px-3 py-2 text-sm text-danger-text"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        <p className="sr-only" aria-live="polite">
          {savedNotice}
        </p>

        {/* Estado de publicación */}
        <div className="space-y-2 rounded-lg border border-border bg-subtle p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground">
              Estado de publicación
            </span>
            <Badge variant={published ? "success" : "warning"}>
              {published ? "Publicado" : "No publicado"}
            </Badge>
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-text-2">
            <input
              type="checkbox"
              checked={published}
              onChange={(e) => setPublished(e.target.checked)}
              className="h-4 w-4 rounded border-border-strong accent-brand"
            />
            <span>
              Habilitar catálogo público y enlaces consultables por el agente
            </span>
          </label>
        </div>

        {/* Título y descripción */}
        <div className="space-y-1.5">
          <label
            htmlFor="catalog-app-title"
            className="block text-sm font-medium text-foreground"
          >
            Título del catálogo
          </label>
          <input
            id="catalog-app-title"
            type="text"
            maxLength={80}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={`Por defecto: ${data.defaults.name}`}
            className="min-h-11 w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="catalog-app-desc"
            className="block text-sm font-medium text-foreground"
          >
            Descripción breve
          </label>
          <textarea
            id="catalog-app-desc"
            rows={2}
            maxLength={240}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Opcional — ej. Productos y tratamientos con asesoría directa por WhatsApp"
            className="w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
          />
        </div>

        {/* Color de acento */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-foreground">
              Color de acento
            </span>
            {accent && (
              <button
                type="button"
                onClick={() => setAccent("")}
                className="inline-flex items-center gap-1 text-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                Usar color de marca
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {PRESET_ENTRIES.map(([hex, preset]) => {
              const selected = effectiveAccent === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Acento ${preset.label}`}
                  aria-pressed={selected}
                  onClick={() => setAccent(hex)}
                  style={{ backgroundColor: hex }}
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-full border-2 text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                    selected ? "border-foreground" : "border-transparent"
                  )}
                >
                  {selected && <Check className="h-4 w-4" aria-hidden />}
                </button>
              );
            })}

            <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-border-strong bg-background px-2.5 text-sm text-foreground">
              <span className="sr-only">Elegir color personalizado</span>
              <input
                type="color"
                value={effectiveAccent}
                onChange={(e) => setAccent(e.target.value.toLowerCase())}
                className="h-5 w-5 cursor-pointer border-0 bg-transparent p-0"
              />
              <span className="font-mono text-sm uppercase tabular-nums">
                {effectiveAccent}
              </span>
            </label>
          </div>
        </div>

        {/* Logotipo y Banner */}
        <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-2">
          <div className="space-y-2">
            <span className="block text-sm font-medium text-foreground">
              Logotipo (máx. 2 MB)
            </span>
            <div className="flex items-center gap-2.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-subtle">
                {data.logoUrl ? (
                  <img
                    src={data.logoUrl}
                    alt="Logotipo del catálogo"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span
                    style={{ backgroundColor: effectiveAccent }}
                    className="flex h-full w-full items-center justify-center font-serif text-lg font-semibold text-white"
                  >
                    {monogramInitial}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <label
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "min-h-9 cursor-pointer",
                    uploadingSlot === "logo" && "pointer-events-none opacity-50"
                  )}
                >
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                  {uploadingSlot === "logo" ? "Subiendo…" : "Subir"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={uploadingSlot !== null}
                    onChange={(e) => void handleUploadBrandAsset("logo", e)}
                  />
                </label>
                {data.logoUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="min-h-9 min-w-9 text-danger-text hover:bg-danger-tint"
                    aria-label="Quitar logotipo"
                    disabled={uploadingSlot !== null}
                    onClick={() => void handleRemoveBrandAsset("logo")}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-sm font-medium text-foreground">
              Banner opcional (máx. 5 MB)
            </span>
            <div className="flex items-center gap-2.5">
              <div className="flex h-12 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-subtle text-text-3">
                {data.bannerUrl ? (
                  <img
                    src={data.bannerUrl}
                    alt="Banner del catálogo"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-sm">Sin</span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <label
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "min-h-9 cursor-pointer",
                    uploadingSlot === "banner" &&
                      "pointer-events-none opacity-50"
                  )}
                >
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                  {uploadingSlot === "banner" ? "Subiendo…" : "Subir"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={uploadingSlot !== null}
                    onChange={(e) => void handleUploadBrandAsset("banner", e)}
                  />
                </label>
                {data.bannerUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="min-h-9 min-w-9 text-danger-text hover:bg-danger-tint"
                    aria-label="Quitar banner"
                    disabled={uploadingSlot !== null}
                    onClick={() => void handleRemoveBrandAsset("banner")}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* WhatsApp heredado */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-subtle px-3.5 py-2.5 text-sm">
          <div className="min-w-0">
            <span className="font-medium text-foreground">
              WhatsApp de contacto:{" "}
            </span>
            <span className="text-text-2">
              {data.defaults.whatsappPhone ?? "Sin número conectado"}
            </span>
          </div>
          <Link
            href="/settings/whatsapp"
            className="font-medium text-brand-text hover:underline"
          >
            Configurar
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          {savedNotice ? (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-success-text">
              <Check className="h-4 w-4" aria-hidden />
              {savedNotice}
            </span>
          ) : (
            <span />
          )}
          <Button
            type="submit"
            className="min-h-11 sm:min-h-9"
            disabled={saving || uploadingSlot !== null}
          >
            {saving ? "Guardando…" : "Guardar apariencia"}
          </Button>
        </div>
      </form>

      {/* Vista previa responsiva en vivo */}
      <section
        aria-label="Vista previa responsiva del catálogo público"
        className="flex flex-col space-y-3 rounded-xl border border-border bg-card p-5 xl:col-span-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-foreground">
              Vista previa en vivo
            </h2>
            <p className="text-sm text-text-2">
              Dirección «Vitrina Editorial Cálida» con tus elementos reales.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Tema de vista previa"
              className="inline-flex rounded-full border border-border-strong bg-subtle p-0.5"
            >
              <button
                type="button"
                aria-label="Vista previa en modo claro"
                aria-pressed={previewTheme === "light"}
                onClick={() => setPreviewTheme("light")}
                className={cn(
                  "inline-flex min-h-9 items-center justify-center rounded-full px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  previewTheme === "light"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-text-2 hover:text-foreground"
                )}
              >
                <Sun className="h-3.5 w-3.5" aria-hidden />
              </button>
              <button
                type="button"
                aria-label="Vista previa en modo oscuro"
                aria-pressed={previewTheme === "dark"}
                onClick={() => setPreviewTheme("dark")}
                className={cn(
                  "inline-flex min-h-9 items-center justify-center rounded-full px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  previewTheme === "dark"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-text-2 hover:text-foreground"
                )}
              >
                <Moon className="h-3.5 w-3.5" aria-hidden />
              </button>
            </div>

            <div
              role="group"
              aria-label="Tamaño de vista previa"
              className="inline-flex rounded-full border border-border-strong bg-subtle p-0.5"
            >
              <button
                type="button"
                aria-pressed={previewDevice === "mobile"}
                onClick={() => setPreviewDevice("mobile")}
                className={cn(
                  "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  previewDevice === "mobile"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-text-2 hover:text-foreground"
                )}
              >
                <Smartphone className="h-3.5 w-3.5" aria-hidden />
                Móvil
              </button>
              <button
                type="button"
                aria-pressed={previewDevice === "desktop"}
                onClick={() => setPreviewDevice("desktop")}
                className={cn(
                  "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  previewDevice === "desktop"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-text-2 hover:text-foreground"
                )}
              >
                <Monitor className="h-3.5 w-3.5" aria-hidden />
                Escritorio
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-1 items-start justify-center rounded-lg border border-border bg-subtle p-3 sm:p-4">
          <div
            data-catalog-brand
            data-catalog-theme={previewTheme}
            style={publicCatalogBrandStyle(effectiveAccent)}
            className={cn(
              "w-full overflow-hidden rounded-xl border border-border bg-subtle text-foreground shadow-sm transition-[max-width] duration-200",
              previewDevice === "mobile" ? "max-w-[375px]" : "max-w-full"
            )}
          >
            {/* Cabecera compacta de vista previa */}
            <div className="border-b border-border bg-card px-4 py-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand text-brand-fg">
                    {data.logoUrl ? (
                      <img
                        src={data.logoUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="font-serif text-lg font-medium leading-none">
                        {monogramInitial}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-serif text-xl leading-tight text-foreground">
                      {effectiveTitle}
                    </p>
                    {effectiveDescription && (
                      <p className="line-clamp-1 text-sm text-text-2">
                        {effectiveDescription}
                      </p>
                    )}
                  </div>
                </div>
                {data.defaults.whatsappPhone && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-2.5 py-1 text-sm font-medium text-brand-fg">
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden />
                    {previewDevice === "desktop" ? "WhatsApp" : null}
                  </span>
                )}
              </div>
              {!published && (
                <p className="mt-2 rounded-md border border-warning-soft bg-warning-tint px-2.5 py-1 text-sm font-medium text-warning-text">
                  Catálogo en borrador — no visible públicamente
                </p>
              )}
            </div>

            <div className="space-y-4 p-4">
              {data.bannerUrl && (
                <div className="overflow-hidden rounded-lg border border-border bg-secondary">
                  <img
                    src={data.bannerUrl}
                    alt=""
                    className={cn(
                      "w-full object-cover",
                      previewDevice === "mobile" ? "h-24" : "h-32"
                    )}
                  />
                </div>
              )}

              {previewCategories.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  <span className="rounded-full bg-brand px-2.5 py-1 text-sm font-medium text-brand-fg">
                    Todos
                  </span>
                  {previewCategories.map((cat) => (
                    <span
                      key={cat}
                      className="rounded-full border border-border-strong bg-card px-2.5 py-1 text-sm text-text-2"
                    >
                      {cat}
                    </span>
                  ))}
                </div>
              )}

              {previewItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-strong bg-card px-4 py-8 text-center text-sm text-text-2">
                  Agrega elementos visibles para previsualizar tu vitrina aquí.
                </div>
              ) : (
                <div
                  className={cn(
                    "grid gap-3",
                    previewDevice === "mobile" ? "grid-cols-2" : "grid-cols-3"
                  )}
                >
                  {previewItems.map((item) => {
                    const cover = item.images[0];
                    const price =
                      formatMoneyCents(
                        item.priceCents,
                        item.currency ?? currency,
                        intlLocale
                      ) ?? "Precio a consultar";
                    return (
                      <div
                        key={item.id}
                        className="overflow-hidden rounded-lg border border-border bg-card"
                      >
                        <div className="aspect-[4/3] w-full overflow-hidden border-b border-border bg-secondary">
                          {cover ? (
                            <img
                              src={cover.url}
                              alt=""
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-text-3">
                              {item.kind === "service" ? (
                                <Briefcase
                                  className="h-6 w-6"
                                  strokeWidth={1.5}
                                  aria-hidden
                                />
                              ) : (
                                <Package
                                  className="h-6 w-6"
                                  strokeWidth={1.5}
                                  aria-hidden
                                />
                              )}
                            </div>
                          )}
                        </div>
                        <div className="space-y-0.5 p-2.5">
                          <p className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
                            {item.name}
                          </p>
                          <p className="text-sm font-bold tabular-nums text-brand-ink">
                            {price}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
