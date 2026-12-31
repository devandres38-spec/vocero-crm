"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Briefcase,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Package,
  RotateCcw,
  Search,
  Send,
  X,
} from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DIALOG_LIGHT_DISMISS_ATTRS,
  isDialogBackdropClick,
} from "@/components/catalog/dialog-helpers";
import type { CategoryDto } from "@/components/catalog/categories-dialog";
import { UNCATEGORIZED_FILTER } from "@/lib/catalog";
import {
  CHANNEL_SHARE_RULES,
  MAX_WHATSAPP_CAPTION_CHARS,
  buildCatalogPdfFilename,
  buildCatalogShareUrl,
  formatCatalogItemShareText,
  formatCatalogPdfCaption,
  formatCatalogWebLinkShareText,
  truncateForChannel,
  utf8ByteLength,
} from "@/lib/catalog-share";
import { CHANNEL_LABEL, type Channel } from "@/lib/channels";
import { formatMoneyCents } from "@/lib/money";
import type { CatalogItemRecord } from "@/server/catalog/store";
import { cn } from "@/lib/utils";

export type CatalogShareMeta = {
  slug: string;
  publicUrl: string;
  title: string;
  accent: string;
  currency: string;
  intlLocale: string;
  whatsappConnected: boolean;
  published: boolean;
};

export type CatalogShareData = {
  items: CatalogItemRecord[];
  categories: CategoryDto[];
  meta: CatalogShareMeta;
};

export type CatalogShareDialogProps = {
  open: boolean;
  mode: "inbox" | "catalog";
  onClose: () => void;
  /** Si el padre ya tiene el catálogo cargado (p. ej. `/catalog`), evita un fetch extra. */
  initialData?: CatalogShareData;
  /** Canal de la conversación (requerido en `mode="inbox"`). */
  channel?: Channel;
  /** Si el canal admite envío de imágenes y documentos PDF (`conversation.composer.media`). */
  supportsMedia?: boolean;
  /** Envía un mensaje de texto por el canal actual; devuelve error o `null`. */
  onSendText?: (text: string) => Promise<string | null>;
  /** Envía un archivo (imagen o PDF) con pie opcional; devuelve error o `null`. */
  onSendMedia?: (file: File, caption: string) => Promise<string | null>;
  /** Inserta texto y/o archivo en el compositor sin enviar todavía. */
  onInsertDraft?: (draft: { text: string; file?: File | null }) => void;
  /** Idioma opcional (por defecto toma el locale activo de `useI18n`). */
  locale?: "es" | "pt-BR";
};

type ShareTab = "item" | "link" | "pdf";
type ShareScope = "all" | "categories";

const INITIAL_VISIBLE_ITEMS = 8;

function extractBaseUrl(publicUrl: string): string {
  try {
    return new URL(publicUrl).origin;
  } catch {
    return typeof window !== "undefined" ? window.location.origin : "";
  }
}

function imageExtForMime(mime: string): string {
  if (mime === "image/png") return "png";
  return "jpg";
}

function buildSafeImageFilename(itemName: string, mime: string): string {
  const base =
    itemName
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "producto";
  return `${base}.${imageExtForMime(mime)}`;
}

/**
 * Meta WhatsApp Cloud API acepta JPEG/PNG para `type: "image"`, pero rechaza
 * `image/webp` (reservado a stickers). Convertimos WebP a JPEG limpio en el
 * navegador antes de enviarlo por `/messages/media`.
 */
async function convertWebpBlobToJpeg(blob: Blob): Promise<Blob> {
  if (
    blob.type !== "image/webp" ||
    typeof document === "undefined" ||
    typeof createImageBitmap !== "function"
  ) {
    return blob;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return blob;
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9)
    );
    return jpegBlob ?? blob;
  } catch {
    return blob;
  }
}

function getDialogCopy(locale: "es" | "pt-BR") {
  if (locale === "pt-BR") {
    return {
      closeDialog: "Fechar janela",
      inboxSubtitleMedia:
        "Envie um item, um link filtrado ou um PDF editorial nesta conversa.",
      inboxSubtitleTextOnly: (ch: string) =>
        `${ch} aceita texto e links web; você também pode baixar o PDF.`,
      catalogSubtitle:
        "Copie links completos ou por categorias e baixe o catálogo em PDF.",
      tabsLabel: "Formato para compartilhar",
      tabItem: "Item",
      tabLink: "Link web",
      tabPdf: "PDF",
      loading: "Carregando catálogo…",
      retry: "Tentar novamente",
      loadError: "Não foi possível carregar o catálogo.",
      networkLoadError:
        "Não foi possível conectar ao servidor para ler o catálogo.",
      emptyTitle: "Nenhum item visível no catálogo",
      emptyBody:
        "Publique ao menos um produto ou serviço visível para compartilhar ou gerar um PDF.",
      searchLabel: "Buscar produto ou serviço",
      searchPlaceholder: "Buscar por nome ou descrição…",
      categoryFilterLabel: "Filtrar itens por categoria",
      allCategories: "Todas as categorias",
      noSearchMatches: "Nenhum produto ou serviço corresponde a esse filtro.",
      itemsGroupLabel: "Itens visíveis do catálogo",
      priceOnRequest: "Preço sob consulta",
      others: "Outros",
      uncategorized: "Sem categoria",
      showAllItems: (n: number) => `Mostrar todos (${n})`,
      showFewerItems: "Mostrar menos",
      previewTitle: "Pré-visualização da mensagem",
      previewWithImage: "Será enviado com a imagem de capa e esta legenda.",
      previewTextOnly: "Será enviado como mensagem de texto.",
      includeCoverImage: "Incluir imagem de capa",
      noMediaOnChannel: (ch: string) =>
        `${ch} não aceita anexos: o item será enviado em texto simples.`,
      draftNoLinkHint:
        "O catálogo está em rascunho: o link web foi omitido para evitar links quebrados.",
      messageLabel: "Mensagem",
      restore: "Restaurar",
      unpublishedTitle: "O catálogo web não está publicado",
      unpublishedBodyPrefix: "Ative a publicação em ",
      unpublishedBodyPath: "Catálogo → Aparência",
      unpublishedBodySuffix:
        " antes de compartilhar o link web, ou compartilhe o catálogo em PDF na aba seguinte.",
      scopeTitle: "Conteúdo a incluir",
      scopeGroupLabel: "Escopo do catálogo",
      scopeAll: "Catálogo completo",
      scopeCategories: "Por categorias",
      scopeSelectedCount: (n: number) => `${n} sel.`,
      scopeAvailableCount: (n: number) => `${n} disp.`,
      pickCategoriesHint: "Escolha uma ou mais categorias na ordem configurada:",
      pickAtLeastOne: "Selecione ao menos uma categoria para continuar.",
      shareUrlLabel: "Link compartilhável",
      copied: "Copiado",
      copy: "Copiar",
      copyLink: "Copiar link",
      linkCopied: "Link copiado",
      linkCopiedStatus: "Link do catálogo copiado para a área de transferência.",
      copyError: "Não foi possível copiar o link automaticamente.",
      willShowItems: (n: number) =>
        n === 1 ? "Exibirá 1 item visível." : `Exibirá ${n} itens visíveis.`,
      clientMessageLabel: "Mensagem para o cliente",
      pdfRefs: (n: number) => (n === 1 ? "1 item" : `${n} itens`),
      pdfEditorialSummary:
        "Layout editorial A4 com sua marca, categorias em ordem e preços atualizados.",
      pdfDraftSuffix: " Sem links web enquanto estiver em rascunho.",
      pdfLimitWarning:
        "O PDF incluirá os primeiros 100 itens visíveis para manter o arquivo leve.",
      pdfCaptionLabel: "Mensagem que acompanha o PDF (opcional)",
      pdfNoMediaOnChannel: (ch: string) =>
        `${ch} não permite enviar arquivos PDF no chat. Você pode baixá-lo ou compartilhar o link web na aba anterior.`,
      insertDraft: "Inserir na caixa",
      sending: "Enviando…",
      sendItem: "Enviar item",
      sendLink: "Enviar link",
      generating: "Gerando…",
      generatingPdf: "Gerando PDF…",
      generatingAndSending: "Gerando e enviando…",
      sendPdf: "Enviar PDF",
      openCatalog: "Abrir catálogo",
      close: "Fechar",
      pdfDownloadedStatus: (name: string) => `PDF «${name}» baixado.`,
      coverFetchError: "Não foi possível obter a imagem de capa do item.",
      pdfFetchError: "Não foi possível gerar o catálogo PDF.",
      limitWarningCaption: (cur: number, max: number) =>
        `Legenda limitada a ${max} caracteres (${cur}/${max}); o excedente será recortado com segurança.`,
      limitWarningBytes: (cur: number, max: number) =>
        `Limite do canal: ${cur}/${max} bytes; o excedente será recortado com segurança.`,
    };
  }
  return {
    closeDialog: "Cerrar diálogo",
    inboxSubtitleMedia:
      "Envía una ficha, un enlace filtrado o un PDF editorial en esta conversación.",
    inboxSubtitleTextOnly: (ch: string) =>
      `${ch} admite texto y enlaces web; también puedes descargar el PDF.`,
    catalogSubtitle:
      "Copia enlaces completos o por categorías y descarga el catálogo en PDF.",
    tabsLabel: "Formato para compartir",
    tabItem: "Ficha",
    tabLink: "Enlace web",
    tabPdf: "PDF",
    loading: "Cargando catálogo…",
    retry: "Reintentar",
    loadError: "No se pudo cargar el catálogo.",
    networkLoadError:
      "No se pudo conectar con el servidor para leer el catálogo.",
    emptyTitle: "No hay elementos visibles en el catálogo",
    emptyBody:
      "Publica al menos un producto o servicio visible para compartirlo o generar un PDF.",
    searchLabel: "Buscar producto o servicio",
    searchPlaceholder: "Buscar por nombre o descripción…",
    categoryFilterLabel: "Filtrar fichas por categoría",
    allCategories: "Todas las categorías",
    noSearchMatches: "No encontramos productos ni servicios con ese filtro.",
    itemsGroupLabel: "Elementos visibles del catálogo",
    priceOnRequest: "Precio a consultar",
    others: "Otros",
    uncategorized: "Sin categoría",
    showAllItems: (n: number) => `Mostrar todos (${n})`,
    showFewerItems: "Mostrar menos",
    previewTitle: "Vista previa del mensaje",
    previewWithImage: "Se enviará con la foto de portada y este pie.",
    previewTextOnly: "Se enviará como mensaje de texto.",
    includeCoverImage: "Incluir imagen de portada",
    noMediaOnChannel: (ch: string) =>
      `${ch} no admite adjuntos: se enviará la ficha en texto plano.`,
    draftNoLinkHint:
      "El catálogo está en borrador: se omitió el enlace web para evitar enlaces rotos.",
    messageLabel: "Mensaje",
    restore: "Restaurar",
    unpublishedTitle: "El catálogo web no está publicado",
    unpublishedBodyPrefix: "Activa la publicación en ",
    unpublishedBodyPath: "Catálogo → Apariencia",
    unpublishedBodySuffix:
      " antes de compartir el enlace web, o comparte el catálogo en PDF desde la pestaña siguiente.",
    scopeTitle: "Contenido a incluir",
    scopeGroupLabel: "Alcance del catálogo",
    scopeAll: "Catálogo completo",
    scopeCategories: "Por categorías",
    scopeSelectedCount: (n: number) => `${n} sel.`,
    scopeAvailableCount: (n: number) => `${n} disp.`,
    pickCategoriesHint:
      "Elige una o varias categorías en su orden configurado:",
    pickAtLeastOne: "Selecciona al menos una categoría para continuar.",
    shareUrlLabel: "Enlace compartible",
    copied: "Copiado",
    copy: "Copiar",
    copyLink: "Copiar enlace",
    linkCopied: "Enlace copiado",
    linkCopiedStatus: "Enlace del catálogo copiado al portapapeles.",
    copyError: "No se pudo copiar automáticamente el enlace.",
    willShowItems: (n: number) =>
      n === 1
        ? "Mostrará 1 referencia visible."
        : `Mostrará ${n} referencias visibles.`,
    clientMessageLabel: "Mensaje para el cliente",
    pdfRefs: (n: number) => (n === 1 ? "1 referencia" : `${n} referencias`),
    pdfEditorialSummary:
      "Diseño editorial A4 con tu marca, categorías en orden y precios actualizados.",
    pdfDraftSuffix: " Sin enlaces web mientras siga en borrador.",
    pdfLimitWarning:
      "El PDF incluirá las primeras 100 referencias visibles para mantener un archivo liviano.",
    pdfCaptionLabel: "Mensaje que acompaña al PDF (opcional)",
    pdfNoMediaOnChannel: (ch: string) =>
      `${ch} no permite enviar archivos PDF por el chat. Puedes descargarlo en tu equipo o compartir el enlace web desde la pestaña anterior.`,
    insertDraft: "Insertar en la caja",
    sending: "Enviando…",
    sendItem: "Enviar ficha",
    sendLink: "Enviar enlace",
    generating: "Generando…",
    generatingPdf: "Generando PDF…",
    generatingAndSending: "Generando y enviando…",
    sendPdf: "Enviar PDF",
    openCatalog: "Abrir catálogo",
    close: "Cerrar",
    pdfDownloadedStatus: (name: string) => `PDF «${name}» descargado.`,
    coverFetchError: "No se pudo obtener la imagen de portada del producto.",
    pdfFetchError: "No se pudo generar el catálogo PDF.",
    limitWarningCaption: (cur: number, max: number) =>
      `El pie de foto admite hasta ${max} caracteres (${cur}/${max}); el excedente se recortará de forma segura.`,
    limitWarningBytes: (cur: number, max: number) =>
      `Límite del canal: ${cur}/${max} bytes; el excedente se recortará de forma segura.`,
  };
}

export function CatalogShareDialog({
  open,
  mode,
  onClose,
  initialData,
  channel = "whatsapp",
  supportsMedia = true,
  onSendText,
  onSendMedia,
  onInsertDraft,
  locale: localeProp,
}: CatalogShareDialogProps) {
  const { t: tr } = useI18n();
  const locale = localeProp ?? tr.locale;
  const copy = useMemo(() => getDialogCopy(locale), [locale]);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const itemTextId = `${idPrefix}-item-text`;
  const urlPreviewId = `${idPrefix}-url-preview`;
  const linkMessageId = `${idPrefix}-link-message`;
  const pdfCaptionId = `${idPrefix}-pdf-caption`;
  const defaultTab: ShareTab = mode === "inbox" ? "item" : "link";

  const [activeTab, setActiveTab] = useState<ShareTab>(defaultTab);
  const [fetchedData, setFetchedData] = useState<CatalogShareData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Pestaña Ficha (inbox)
  const [searchQuery, setSearchQuery] = useState("");
  const [itemCategoryFilter, setItemCategoryFilter] = useState("");
  const [showAllItems, setShowAllItems] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [includeImage, setIncludeImage] = useState(true);
  const [customItemText, setCustomItemText] = useState<string | null>(null);

  // Pestañas Enlace web y PDF
  const [scope, setScope] = useState<ShareScope>("all");
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [customLinkText, setCustomLinkText] = useState<string | null>(null);
  const [customPdfCaption, setCustomPdfCaption] = useState<string | null>(null);

  // Estados de acción
  const [busyAction, setBusyAction] = useState<
    null | "send" | "insert" | "download"
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  // Carga bajo demanda solo cuando se abre desde Bandeja sin `initialData`
  useEffect(() => {
    if (!open || initialData) return;
    let active = true;
    const controller = new AbortController();

    fetch("/api/catalog?visible=visible", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok || !body) {
          setLoadError(body?.error?.message ?? copy.loadError);
          return;
        }
        setFetchedData({
          items: (body.items ?? []) as CatalogItemRecord[],
          categories: (body.categories ?? []) as CategoryDto[],
          meta: body.meta as CatalogShareMeta,
        });
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setLoadError(copy.networkLoadError);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [open, initialData, reloadNonce, copy]);

  const data = initialData ?? fetchedData;
  const loading = open && !data && !loadError;

  const visibleItems = useMemo(
    () => (data?.items ?? []).filter((item) => item.visible),
    [data]
  );

  // Categorías con al menos 1 ítem visible, en su orden configurado
  const visibleCategoryOptions = useMemo(() => {
    if (!data) return [];
    const counts = new Map<string, number>();
    let uncategorizedCount = 0;
    for (const item of visibleItems) {
      if (!item.categoryId) {
        uncategorizedCount++;
      } else {
        counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
      }
    }

    const opts: { id: string; name: string; count: number }[] = [];
    for (const cat of data.categories) {
      const count = counts.get(cat.id) ?? 0;
      if (count > 0) {
        opts.push({ id: cat.id, name: cat.name, count });
      }
    }
    if (uncategorizedCount > 0) {
      opts.push({
        id: UNCATEGORIZED_FILTER,
        name: data.categories.length > 0 ? copy.others : copy.uncategorized,
        count: uncategorizedCount,
      });
    }
    return opts;
  }, [data, visibleItems, copy]);

  const filteredItems = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return visibleItems.filter((item) => {
      if (itemCategoryFilter === UNCATEGORIZED_FILTER) {
        if (item.categoryId !== null) return false;
      } else if (itemCategoryFilter && item.categoryId !== itemCategoryFilter) {
        return false;
      }
      if (needle) {
        const hay =
          `${item.name} ${item.description ?? ""} ${item.categoryName ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [visibleItems, searchQuery, itemCategoryFilter]);

  const displayedItems = useMemo(
    () =>
      showAllItems || searchQuery.trim().length > 0
        ? filteredItems
        : filteredItems.slice(0, INITIAL_VISIBLE_ITEMS),
    [filteredItems, showAllItems, searchQuery]
  );

  const activeItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    if (selectedItemId) {
      const found = filteredItems.find((i) => i.id === selectedItemId);
      if (found) return found;
    }
    return filteredItems[0] ?? null;
  }, [filteredItems, selectedItemId]);

  // Orden siempre alineado con `visibleCategoryOptions` (orden configurado del catálogo)
  const effectiveSelectedCategoryIds = useMemo(() => {
    const selectedSet = new Set(selectedCategoryIds);
    return visibleCategoryOptions
      .filter((c) => selectedSet.has(c.id))
      .map((c) => c.id);
  }, [selectedCategoryIds, visibleCategoryOptions]);

  const selectedCategoryNames = useMemo(() => {
    if (scope === "all") return [];
    const set = new Set(effectiveSelectedCategoryIds);
    return visibleCategoryOptions
      .filter((c) => set.has(c.id))
      .map((c) => c.name);
  }, [scope, effectiveSelectedCategoryIds, visibleCategoryOptions]);

  const matchingScopeItemsCount = useMemo(() => {
    if (scope === "all") return visibleItems.length;
    if (effectiveSelectedCategoryIds.length === 0) return 0;
    const set = new Set(effectiveSelectedCategoryIds);
    return visibleItems.filter((item) =>
      set.has(item.categoryId ?? UNCATEGORIZED_FILTER)
    ).length;
  }, [scope, effectiveSelectedCategoryIds, visibleItems]);

  const baseUrl = useMemo(
    () => (data ? extractBaseUrl(data.meta.publicUrl) : ""),
    [data]
  );

  const shareUrl = useMemo(() => {
    if (!data) return "";
    return buildCatalogShareUrl(baseUrl, data.meta.slug, {
      categoryIds:
        scope === "categories" ? effectiveSelectedCategoryIds : undefined,
    });
  }, [data, baseUrl, scope, effectiveSelectedCategoryIds]);

  const pdfFilename = useMemo(() => {
    if (!data) return "catalogo.pdf";
    return buildCatalogPdfFilename(
      data.meta.slug,
      scope === "categories" ? selectedCategoryNames : undefined
    );
  }, [data, scope, selectedCategoryNames]);

  const activeItemPriceFormatted = useMemo(() => {
    if (!activeItem || !data) return null;
    return formatMoneyCents(
      activeItem.priceCents,
      activeItem.currency ?? data.meta.currency,
      data.meta.intlLocale
    );
  }, [activeItem, data]);

  const activeItemCover = activeItem?.images[0] ?? null;
  const willAttachItemImage = Boolean(
    supportsMedia && includeImage && activeItemCover
  );

  const computedItemText = useMemo(() => {
    if (!activeItem || !data) return "";
    return formatCatalogItemShareText({
      item: {
        id: activeItem.id,
        name: activeItem.name,
        description: activeItem.description,
        priceFormatted: activeItemPriceFormatted,
      },
      slug: data.meta.slug,
      baseUrl,
      published: data.meta.published,
      channel,
      forCaption: willAttachItemImage,
      locale,
    });
  }, [
    activeItem,
    data,
    activeItemPriceFormatted,
    baseUrl,
    channel,
    willAttachItemImage,
    locale,
  ]);

  const itemMessageText = customItemText ?? computedItemText;

  const computedLinkText = useMemo(() => {
    if (!data || !shareUrl) return "";
    return formatCatalogWebLinkShareText({
      title: data.meta.title,
      url: shareUrl,
      categoryNames: scope === "categories" ? selectedCategoryNames : undefined,
      channel,
      locale,
    });
  }, [data, shareUrl, scope, selectedCategoryNames, channel, locale]);

  const linkMessageText = customLinkText ?? computedLinkText;

  const computedPdfCaption = useMemo(() => {
    if (!data) return "";
    return formatCatalogPdfCaption({
      title: data.meta.title,
      categoryNames: scope === "categories" ? selectedCategoryNames : undefined,
      locale,
    });
  }, [data, scope, selectedCategoryNames, locale]);

  const pdfCaptionText = customPdfCaption ?? computedPdfCaption;

  const closeAndReset = useCallback(() => {
    setBusyAction(null);
    setActionError(null);
    setLoadError(null);
    setCopiedLink(false);
    setActiveTab(defaultTab);
    setSearchQuery("");
    setItemCategoryFilter("");
    setShowAllItems(false);
    setCustomItemText(null);
    setCustomLinkText(null);
    setCustomPdfCaption(null);
    onClose();
  }, [defaultTab, onClose]);

  const safeClose = useCallback(() => {
    if (busyAction !== null) return;
    closeAndReset();
  }, [busyAction, closeAndReset]);

  function toggleCategoryId(catId: string) {
    setActionError(null);
    setCustomLinkText(null);
    setCustomPdfCaption(null);
    setSelectedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  }

  function handleScopeChange(nextScope: ShareScope) {
    setScope(nextScope);
    setActionError(null);
    setCustomLinkText(null);
    setCustomPdfCaption(null);
    if (
      nextScope === "categories" &&
      effectiveSelectedCategoryIds.length === 0 &&
      visibleCategoryOptions[0]
    ) {
      setSelectedCategoryIds([visibleCategoryOptions[0].id]);
    }
  }

  async function fetchItemCoverAsFile(): Promise<File | null> {
    if (!activeItem || !activeItemCover) return null;
    const res = await fetch(activeItemCover.url, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(copy.coverFetchError);
    }
    const rawBlob = await res.blob();
    const typedBlob =
      rawBlob.type || !activeItemCover.mimeType
        ? rawBlob
        : new Blob([rawBlob], { type: activeItemCover.mimeType });
    const uploadBlob = await convertWebpBlobToJpeg(typedBlob);
    const finalMime = uploadBlob.type || "image/jpeg";
    return new File(
      [uploadBlob],
      buildSafeImageFilename(activeItem.name, finalMime),
      { type: finalMime }
    );
  }

  async function fetchGeneratedPdfFile(downloadParam = false): Promise<File> {
    const params = new URLSearchParams();
    if (scope === "categories" && effectiveSelectedCategoryIds.length > 0) {
      params.set("categoryIds", effectiveSelectedCategoryIds.join(","));
    }
    if (downloadParam) params.set("download", "1");
    const qs = params.toString();
    const res = await fetch(`/api/catalog/pdf${qs ? `?${qs}` : ""}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      throw new Error(errBody?.error?.message ?? copy.pdfFetchError);
    }
    const blob = await res.blob();
    const disp = res.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disp);
    const filename = match?.[1] || pdfFilename;
    return new File([blob], filename, { type: "application/pdf" });
  }

  async function handleCopyShareUrl() {
    if (!shareUrl || !data?.meta.published) return;
    setActionError(null);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setStatusMessage(copy.linkCopiedStatus);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      setActionError(copy.copyError);
    }
  }

  async function handleDownloadPdf() {
    if (matchingScopeItemsCount === 0) return;
    setBusyAction("download");
    setActionError(null);
    try {
      const pdfFile = await fetchGeneratedPdfFile(true);
      const blobUrl = URL.createObjectURL(pdfFile);
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = pdfFile.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      setStatusMessage(copy.pdfDownloadedStatus(pdfFile.name));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : copy.pdfFetchError
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleInboxSendItem() {
    if (!activeItem) return;
    const trimmed = itemMessageText.trim();
    if (!trimmed && !willAttachItemImage) return;
    setBusyAction("send");
    setActionError(null);
    try {
      if (willAttachItemImage && onSendMedia) {
        const file = await fetchItemCoverAsFile();
        if (!file) throw new Error(copy.coverFetchError);
        const safeCaption = truncateForChannel(
          trimmed,
          channel,
          MAX_WHATSAPP_CAPTION_CHARS
        );
        const err = await onSendMedia(file, safeCaption);
        if (err) {
          setActionError(err);
          setBusyAction(null);
          return;
        }
      } else if (onSendText) {
        const safeText = truncateForChannel(trimmed, channel);
        const err = await onSendText(safeText);
        if (err) {
          setActionError(err);
          setBusyAction(null);
          return;
        }
      }
      closeAndReset();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : copy.loadError);
      setBusyAction(null);
    }
  }

  async function handleInboxInsertItem() {
    if (!activeItem || !onInsertDraft) return;
    setBusyAction("insert");
    setActionError(null);
    try {
      const file = willAttachItemImage ? await fetchItemCoverAsFile() : null;
      const safeText = willAttachItemImage
        ? truncateForChannel(
            itemMessageText.trim(),
            channel,
            MAX_WHATSAPP_CAPTION_CHARS
          )
        : truncateForChannel(itemMessageText.trim(), channel);
      onInsertDraft({ text: safeText, file });
      closeAndReset();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : copy.coverFetchError);
      setBusyAction(null);
    }
  }

  async function handleInboxSendLink() {
    if (!data?.meta.published || !onSendText) return;
    const msg = truncateForChannel(linkMessageText.trim(), channel);
    if (!msg) return;
    setBusyAction("send");
    setActionError(null);
    try {
      const err = await onSendText(msg);
      if (err) {
        setActionError(err);
        setBusyAction(null);
        return;
      }
      closeAndReset();
    } catch {
      setActionError(copy.loadError);
      setBusyAction(null);
    }
  }

  function handleInboxInsertLink() {
    if (!data?.meta.published || !onInsertDraft) return;
    const msg = truncateForChannel(linkMessageText.trim(), channel);
    onInsertDraft({ text: msg, file: null });
    closeAndReset();
  }

  async function handleInboxSendPdf() {
    if (!supportsMedia || !onSendMedia || matchingScopeItemsCount === 0) return;
    setBusyAction("send");
    setActionError(null);
    try {
      const pdfFile = await fetchGeneratedPdfFile(false);
      const safeCaption = truncateForChannel(
        pdfCaptionText.trim(),
        channel,
        MAX_WHATSAPP_CAPTION_CHARS
      );
      const err = await onSendMedia(pdfFile, safeCaption);
      if (err) {
        setActionError(err);
        setBusyAction(null);
        return;
      }
      closeAndReset();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : copy.pdfFetchError);
      setBusyAction(null);
    }
  }

  async function handleInboxInsertPdf() {
    if (!supportsMedia || !onInsertDraft || matchingScopeItemsCount === 0) return;
    setBusyAction("insert");
    setActionError(null);
    try {
      const pdfFile = await fetchGeneratedPdfFile(false);
      const safeCaption = truncateForChannel(
        pdfCaptionText.trim(),
        channel,
        MAX_WHATSAPP_CAPTION_CHARS
      );
      onInsertDraft({ text: safeCaption, file: pdfFile });
      closeAndReset();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : copy.pdfFetchError);
      setBusyAction(null);
    }
  }

  const tabs: { id: ShareTab; label: string; icon: typeof Package }[] =
    mode === "inbox"
      ? [
          { id: "item", label: copy.tabItem, icon: Package },
          { id: "link", label: copy.tabLink, icon: Link2 },
          { id: "pdf", label: copy.tabPdf, icon: FileText },
        ]
      : [
          { id: "link", label: copy.tabLink, icon: Link2 },
          { id: "pdf", label: copy.tabPdf, icon: FileText },
        ];

  const resolvedTab: ShareTab =
    mode === "catalog" && activeTab === "item" ? "link" : activeTab;

  const isScopeSelectionEmpty =
    scope === "categories" && effectiveSelectedCategoryIds.length === 0;
  const channelLabel = CHANNEL_LABEL[channel];
  const channelRules = CHANNEL_SHARE_RULES[channel];
  const isBusy = busyAction !== null;

  // Aviso proactivo si el operador edita manualmente por encima del límite
  const itemTextCodePoints = [...itemMessageText.trim()].length;
  const itemTextBytes = utf8ByteLength(itemMessageText.trim());
  const itemLimitNotice = willAttachItemImage
    ? itemTextCodePoints > MAX_WHATSAPP_CAPTION_CHARS
      ? copy.limitWarningCaption(itemTextCodePoints, MAX_WHATSAPP_CAPTION_CHARS)
      : null
    : channelRules.maxTextBytes !== null &&
        itemTextBytes > channelRules.maxTextBytes
      ? copy.limitWarningBytes(itemTextBytes, channelRules.maxTextBytes)
      : null;

  const activeTabId = `${idPrefix}-tab-${resolvedTab}`;
  const activePanelId = `${idPrefix}-panel-${resolvedTab}`;

  function handleTabListKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const idx = tabs.findIndex((t) => t.id === resolvedTab);
    if (idx < 0) return;
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft")
      nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const target = tabs[nextIdx];
    if (!target) return;
    setActiveTab(target.id);
    setActionError(null);
    const btn = document.getElementById(`${idPrefix}-tab-${target.id}`);
    btn?.focus();
  }

  function handleItemRadioKeyDown(
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) {
    if (displayedItems.length <= 1) return;
    let nextIdx = -1;
    if (e.key === "ArrowDown") nextIdx = (idx + 1) % displayedItems.length;
    else if (e.key === "ArrowUp")
      nextIdx = (idx - 1 + displayedItems.length) % displayedItems.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = displayedItems.length - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const nextItem = displayedItems[nextIdx];
    if (!nextItem) return;
    setSelectedItemId(nextItem.id);
    setCustomItemText(null);
    setActionError(null);
    const el = document.getElementById(`${idPrefix}-item-opt-${nextItem.id}`);
    el?.focus();
  }

  return (
    <dialog
      ref={dialogRef}
      {...DIALOG_LIGHT_DISMISS_ATTRS}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        safeClose();
      }}
      onClose={() => {
        if (open) safeClose();
      }}
      onClick={(e) => {
        if (isDialogBackdropClick(dialogRef.current, e)) {
          safeClose();
        }
      }}
      className="inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-hidden rounded-xl border border-border-strong bg-card p-0 text-foreground shadow-xl backdrop:bg-overlay"
    >
      {open && (
        <div className="flex max-h-[calc(88dvh-2px)] flex-col overflow-hidden">
          <p className="sr-only" aria-live="polite">
            {statusMessage}
          </p>

          {/* Cabecera fija + pestañas subrayadas en una sola fila (WAI-ARIA Tabs) */}
          <div className="shrink-0 border-b border-border px-5 pt-4">
            <div className="flex items-start justify-between gap-3 pb-3">
              <div className="min-w-0">
                <h2
                  id={titleId}
                  className="text-lg font-bold tracking-tight text-foreground"
                >
                  {mode === "inbox"
                    ? tr("catalog.shareTitle")
                    : tr("catalog.shareDialogTitle")}
                </h2>
                <p className="mt-0.5 text-sm text-text-2">
                  {mode === "inbox"
                    ? supportsMedia
                      ? copy.inboxSubtitleMedia
                      : copy.inboxSubtitleTextOnly(channelLabel)
                    : copy.catalogSubtitle}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
                aria-label={copy.closeDialog}
                disabled={isBusy}
                onClick={safeClose}
              >
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>

            <div
              role="tablist"
              aria-label={copy.tabsLabel}
              onKeyDown={handleTabListKeyDown}
              className="flex flex-nowrap gap-5 overflow-x-auto"
            >
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const selected = resolvedTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`${idPrefix}-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    aria-controls={`${idPrefix}-panel-${tab.id}`}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setActionError(null);
                    }}
                    className={cn(
                      "relative inline-flex min-h-11 flex-none items-center gap-2 whitespace-nowrap px-1 pb-2.5 text-sm font-semibold transition-colors after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-10",
                      selected
                        ? "text-foreground after:border-brand"
                        : "text-text-2 after:border-transparent hover:text-foreground"
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cuerpo único desplazable (sin contenedores de scroll anidados) */}
          <div
            id={activePanelId}
            role="tabpanel"
            aria-labelledby={activeTabId}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4"
          >
            {loading && (
              <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-center text-sm text-text-2">
                <Loader2
                  className="h-5 w-5 text-text-3 motion-safe:animate-spin"
                  aria-hidden
                />
                <span>{copy.loading}</span>
              </div>
            )}

            {!loading && loadError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3.5 text-sm text-destructive"
              >
                <span className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
                  {loadError}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-9"
                  onClick={() => {
                    setLoadError(null);
                    setReloadNonce((n) => n + 1);
                  }}
                >
                  {copy.retry}
                </Button>
              </div>
            )}

            {!loading && !loadError && data && visibleItems.length === 0 && (
              <div className="rounded-lg border border-border bg-subtle px-5 py-10 text-center">
                <Package
                  className="mx-auto h-8 w-8 text-text-3"
                  strokeWidth={1.5}
                  aria-hidden
                />
                <p className="mt-2.5 text-sm font-semibold text-foreground">
                  {copy.emptyTitle}
                </p>
                <p className="mt-1 text-sm text-text-2">{copy.emptyBody}</p>
              </div>
            )}

            {/* ── Pestaña 1: Ficha individual (solo Bandeja) ──────────────── */}
            {!loading &&
              !loadError &&
              data &&
              visibleItems.length > 0 &&
              resolvedTab === "item" && (
                <div className="space-y-4">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative min-w-0 flex-1">
                      <Search
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-3"
                        aria-hidden
                      />
                      <input
                        type="search"
                        aria-label={copy.searchLabel}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={copy.searchPlaceholder}
                        className="min-h-11 w-full rounded-md border border-border-strong bg-background py-2 pl-9 pr-3 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                      />
                    </div>
                    {visibleCategoryOptions.length > 0 && (
                      <select
                        aria-label={copy.categoryFilterLabel}
                        value={itemCategoryFilter}
                        onChange={(e) => setItemCategoryFilter(e.target.value)}
                        className="min-h-11 rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:w-48 sm:text-sm"
                      >
                        <option value="">{copy.allCategories}</option>
                        {visibleCategoryOptions.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name} ({cat.count})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {filteredItems.length === 0 ? (
                    <div className="rounded-lg border border-border bg-subtle px-4 py-8 text-center text-sm text-text-2">
                      {copy.noSearchMatches}
                    </div>
                  ) : (
                    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
                      {/* Lista accesible con roving tabindex (sin scroll anidado) */}
                      <div className="space-y-2">
                        <div
                          role="radiogroup"
                          aria-label={copy.itemsGroupLabel}
                          className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-subtle"
                        >
                          {displayedItems.map((item, idx) => {
                            const selected = activeItem?.id === item.id;
                            const cover = item.images[0];
                            const formattedPrice = formatMoneyCents(
                              item.priceCents,
                              item.currency ?? data.meta.currency,
                              data.meta.intlLocale
                            );
                            return (
                              <button
                                key={item.id}
                                id={`${idPrefix}-item-opt-${item.id}`}
                                type="button"
                                role="radio"
                                tabIndex={selected ? 0 : -1}
                                aria-checked={selected}
                                onKeyDown={(e) => handleItemRadioKeyDown(e, idx)}
                                onClick={() => {
                                  setSelectedItemId(item.id);
                                  setCustomItemText(null);
                                  setActionError(null);
                                }}
                                className={cn(
                                  "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                  selected
                                    ? "bg-brand-tint text-foreground"
                                    : "bg-card text-foreground hover:bg-secondary"
                                )}
                              >
                                <div className="flex h-11 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-secondary">
                                  {cover ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={cover.url}
                                      alt=""
                                      className="h-full w-full object-cover"
                                    />
                                  ) : item.kind === "service" ? (
                                    <Briefcase
                                      className="h-4 w-4 text-text-3"
                                      aria-hidden
                                    />
                                  ) : (
                                    <Package
                                      className="h-4 w-4 text-text-3"
                                      aria-hidden
                                    />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-semibold text-foreground">
                                    {item.name}
                                  </p>
                                  <p className="mt-0.5 flex items-center gap-2 text-sm tabular-nums text-text-2">
                                    <span className="font-semibold text-brand-text">
                                      {formattedPrice ?? copy.priceOnRequest}
                                    </span>
                                    {item.categoryName && (
                                      <span className="truncate text-text-3">
                                        · {item.categoryName}
                                      </span>
                                    )}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>

                        {filteredItems.length > INITIAL_VISIBLE_ITEMS &&
                          searchQuery.trim().length === 0 && (
                            <button
                              type="button"
                              onClick={() => setShowAllItems((v) => !v)}
                              className="w-full rounded-md border border-border-strong bg-background px-3 py-1.5 text-sm font-medium text-text-2 transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {showAllItems
                                ? copy.showFewerItems
                                : copy.showAllItems(filteredItems.length)}
                            </button>
                          )}
                      </div>

                      {/* Vista previa y personalización de ficha */}
                      {activeItem && (
                        <div className="flex flex-col gap-3 rounded-lg border border-border bg-subtle p-3.5 md:sticky md:top-0">
                          <div className="flex items-start gap-3">
                            {activeItemCover && (
                              <div className="h-14 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-secondary">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={activeItemCover.url}
                                  alt={activeItemCover.alt || activeItem.name}
                                  className="h-full w-full object-cover"
                                />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-foreground">
                                {copy.previewTitle}
                              </p>
                              <p className="text-sm text-text-2">
                                {willAttachItemImage
                                  ? copy.previewWithImage
                                  : copy.previewTextOnly}
                              </p>
                            </div>
                          </div>

                          {activeItemCover && supportsMedia && (
                            <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-foreground">
                              <input
                                type="checkbox"
                                checked={includeImage}
                                onChange={(e) => {
                                  setIncludeImage(e.target.checked);
                                  setCustomItemText(null);
                                }}
                                className="h-4 w-4 rounded border-border-strong accent-brand"
                              />
                              <ImageIcon
                                className="h-4 w-4 shrink-0 text-text-2"
                                aria-hidden
                              />
                              <span>{copy.includeCoverImage}</span>
                            </label>
                          )}

                          {activeItemCover && !supportsMedia && (
                            <p className="rounded-md border border-border bg-card px-3 py-2 text-sm text-text-2">
                              {copy.noMediaOnChannel(channelLabel)}
                            </p>
                          )}

                          {!data.meta.published && (
                            <p className="rounded-md border border-warning-soft bg-warning-tint px-3 py-2 text-sm text-warning-text">
                              {copy.draftNoLinkHint}
                            </p>
                          )}

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={itemTextId}
                                className="text-sm font-medium text-foreground"
                              >
                                {copy.messageLabel}
                              </label>
                              {customItemText !== null && (
                                <button
                                  type="button"
                                  onClick={() => setCustomItemText(null)}
                                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <RotateCcw
                                    className="h-3.5 w-3.5"
                                    aria-hidden
                                  />
                                  {copy.restore}
                                </button>
                              )}
                            </div>
                            <textarea
                              id={itemTextId}
                              rows={5}
                              value={itemMessageText}
                              onChange={(e) =>
                                setCustomItemText(e.target.value)
                              }
                              className="w-full resize-y rounded-md border border-border-strong bg-background px-3 py-2 text-base leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                            />
                            {itemLimitNotice && (
                              <p className="text-sm text-warning-text">
                                {itemLimitNotice}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

            {/* ── Pestañas 2 y 3: Enlace web y PDF (selector común de alcance) ── */}
            {!loading &&
              !loadError &&
              data &&
              visibleItems.length > 0 &&
              (resolvedTab === "link" || resolvedTab === "pdf") && (
                <div className="space-y-4">
                  {resolvedTab === "link" && !data.meta.published && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-lg border border-warning-soft bg-warning-tint p-3.5 text-sm text-warning-text"
                    >
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0"
                        aria-hidden
                      />
                      <div>
                        <p className="font-semibold">{copy.unpublishedTitle}</p>
                        <p className="mt-0.5">
                          {copy.unpublishedBodyPrefix}
                          <strong>{copy.unpublishedBodyPath}</strong>
                          {copy.unpublishedBodySuffix}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Alcance: Completo vs Categorías seleccionadas */}
                  <div className="space-y-2.5">
                    <span className="block text-sm font-semibold text-foreground">
                      {copy.scopeTitle}
                    </span>
                    <div
                      role="group"
                      aria-label={copy.scopeGroupLabel}
                      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                    >
                      <button
                        type="button"
                        aria-pressed={scope === "all"}
                        onClick={() => handleScopeChange("all")}
                        className={cn(
                          "flex min-h-11 items-center justify-between rounded-lg border px-3.5 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          scope === "all"
                            ? "border-brand bg-brand-tint text-brand-text"
                            : "border-border-strong bg-background text-foreground hover:bg-secondary"
                        )}
                      >
                        <span>{copy.scopeAll}</span>
                        <span className="tabular-nums text-text-2">
                          {visibleItems.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={scope === "categories"}
                        disabled={visibleCategoryOptions.length === 0}
                        onClick={() => handleScopeChange("categories")}
                        className={cn(
                          "flex min-h-11 items-center justify-between rounded-lg border px-3.5 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                          scope === "categories"
                            ? "border-brand bg-brand-tint text-brand-text"
                            : "border-border-strong bg-background text-foreground hover:bg-secondary"
                        )}
                      >
                        <span>{copy.scopeCategories}</span>
                        <span className="tabular-nums text-text-2">
                          {scope === "categories"
                            ? copy.scopeSelectedCount(
                                effectiveSelectedCategoryIds.length
                              )
                            : copy.scopeAvailableCount(
                                visibleCategoryOptions.length
                              )}
                        </span>
                      </button>
                    </div>

                    {scope === "categories" && (
                      <div className="rounded-lg border border-border bg-subtle p-3">
                        <p className="mb-2 text-sm text-text-2">
                          {copy.pickCategoriesHint}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {visibleCategoryOptions.map((cat) => {
                            const checked =
                              effectiveSelectedCategoryIds.includes(cat.id);
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                aria-pressed={checked}
                                onClick={() => toggleCategoryId(cat.id)}
                                className={cn(
                                  "inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9",
                                  checked
                                    ? "border-transparent bg-brand text-brand-fg"
                                    : "border-border-strong bg-card text-foreground hover:bg-secondary"
                                )}
                              >
                                {checked && (
                                  <Check className="h-3.5 w-3.5" aria-hidden />
                                )}
                                <span>{cat.name}</span>
                                <span
                                  className={cn(
                                    "tabular-nums",
                                    checked ? "opacity-90" : "text-text-3"
                                  )}
                                >
                                  ({cat.count})
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {isScopeSelectionEmpty && (
                          <p className="mt-2 text-sm text-destructive">
                            {copy.pickAtLeastOne}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Detalle específico de Enlace web */}
                  {resolvedTab === "link" && (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={urlPreviewId}
                          className="block text-sm font-medium text-foreground"
                        >
                          {copy.shareUrlLabel}
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id={urlPreviewId}
                            type="text"
                            readOnly
                            value={shareUrl}
                            onFocus={(e) => e.currentTarget.select()}
                            className="min-h-11 min-w-0 flex-1 rounded-md border border-border-strong bg-subtle px-3 py-2 font-mono text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                          />
                          {mode === "inbox" && (
                            <Button
                              type="button"
                              variant="outline"
                              className="min-h-11 shrink-0 sm:min-h-9"
                              disabled={
                                isScopeSelectionEmpty || !data.meta.published
                              }
                              onClick={() => void handleCopyShareUrl()}
                            >
                              {copiedLink ? (
                                <Check
                                  className="h-4 w-4 text-success-text"
                                  aria-hidden
                                />
                              ) : (
                                <Copy className="h-4 w-4" aria-hidden />
                              )}
                              {copiedLink ? copy.copied : copy.copy}
                            </Button>
                          )}
                        </div>
                        <p className="text-sm tabular-nums text-text-2">
                          {copy.willShowItems(matchingScopeItemsCount)}
                        </p>
                      </div>

                      {mode === "inbox" && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={linkMessageId}
                              className="text-sm font-medium text-foreground"
                            >
                              {copy.clientMessageLabel}
                            </label>
                            {customLinkText !== null && (
                              <button
                                type="button"
                                onClick={() => setCustomLinkText(null)}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <RotateCcw
                                  className="h-3.5 w-3.5"
                                  aria-hidden
                                />
                                {copy.restore}
                              </button>
                            )}
                          </div>
                          <textarea
                            id={linkMessageId}
                            rows={3}
                            value={linkMessageText}
                            onChange={(e) => setCustomLinkText(e.target.value)}
                            className="w-full resize-y rounded-md border border-border-strong bg-background px-3 py-2 text-base leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Detalle específico de PDF */}
                  {resolvedTab === "pdf" && (
                    <div className="space-y-3">
                      <div className="overflow-hidden rounded-lg border border-border bg-subtle">
                        <div
                          className="h-1.5 w-full"
                          style={{ backgroundColor: data.meta.accent }}
                        />
                        <div className="flex items-start gap-3.5 p-4">
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-brand-text">
                            <FileText className="h-5 w-5" aria-hidden />
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {pdfFilename}
                            </p>
                            <p className="text-sm text-text-2">
                              {data.meta.title} ·{" "}
                              <span className="font-medium tabular-nums text-foreground">
                                {copy.pdfRefs(matchingScopeItemsCount)}
                              </span>
                            </p>
                            <p className="text-sm text-text-3">
                              {copy.pdfEditorialSummary}
                              {!data.meta.published ? copy.pdfDraftSuffix : ""}
                            </p>
                            {matchingScopeItemsCount > 100 && (
                              <p className="text-sm text-warning-text">
                                {copy.pdfLimitWarning}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {mode === "inbox" && supportsMedia && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor={pdfCaptionId}
                              className="text-sm font-medium text-foreground"
                            >
                              {copy.pdfCaptionLabel}
                            </label>
                            {customPdfCaption !== null && (
                              <button
                                type="button"
                                onClick={() => setCustomPdfCaption(null)}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-sm font-medium text-brand-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                <RotateCcw
                                  className="h-3.5 w-3.5"
                                  aria-hidden
                                />
                                {copy.restore}
                              </button>
                            )}
                          </div>
                          <input
                            id={pdfCaptionId}
                            type="text"
                            value={pdfCaptionText}
                            onChange={(e) =>
                              setCustomPdfCaption(e.target.value)
                            }
                            maxLength={MAX_WHATSAPP_CAPTION_CHARS}
                            className="min-h-11 w-full rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                          />
                        </div>
                      )}

                      {mode === "inbox" && !supportsMedia && (
                        <p className="rounded-lg border border-border bg-subtle px-3.5 py-2.5 text-sm text-text-2">
                          {copy.pdfNoMediaOnChannel(channelLabel)}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

            {actionError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>{actionError}</span>
              </div>
            )}
          </div>

          {/* Pie fijo con acciones contextuales */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3.5">
            {mode === "inbox" && resolvedTab === "item" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  disabled={isBusy || !activeItem || !onInsertDraft}
                  onClick={() => void handleInboxInsertItem()}
                >
                  {busyAction === "insert" ? (
                    <Loader2
                      className="h-4 w-4 motion-safe:animate-spin"
                      aria-hidden
                    />
                  ) : null}
                  {copy.insertDraft}
                </Button>
                <Button
                  type="button"
                  className="min-h-11 sm:min-h-9"
                  disabled={
                    isBusy ||
                    !activeItem ||
                    (!itemMessageText.trim() && !willAttachItemImage)
                  }
                  onClick={() => void handleInboxSendItem()}
                >
                  {busyAction === "send" ? (
                    <Loader2
                      className="h-4 w-4 motion-safe:animate-spin"
                      aria-hidden
                    />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden />
                  )}
                  {busyAction === "send" ? copy.sending : copy.sendItem}
                </Button>
              </>
            )}

            {mode === "inbox" && resolvedTab === "link" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  disabled={
                    isBusy ||
                    !data?.meta.published ||
                    isScopeSelectionEmpty ||
                    !onInsertDraft
                  }
                  onClick={handleInboxInsertLink}
                >
                  {copy.insertDraft}
                </Button>
                <Button
                  type="button"
                  className="min-h-11 sm:min-h-9"
                  disabled={
                    isBusy ||
                    !data?.meta.published ||
                    isScopeSelectionEmpty ||
                    !linkMessageText.trim()
                  }
                  onClick={() => void handleInboxSendLink()}
                >
                  {busyAction === "send" ? (
                    <Loader2
                      className="h-4 w-4 motion-safe:animate-spin"
                      aria-hidden
                    />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden />
                  )}
                  {busyAction === "send" ? copy.sending : copy.sendLink}
                </Button>
              </>
            )}

            {mode === "inbox" && resolvedTab === "pdf" && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 sm:min-h-9"
                    disabled={isBusy || matchingScopeItemsCount === 0}
                    onClick={() => void handleDownloadPdf()}
                  >
                    {busyAction === "download" ? (
                      <Loader2
                        className="h-4 w-4 motion-safe:animate-spin"
                        aria-hidden
                      />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden />
                    )}
                    {busyAction === "download"
                      ? copy.generating
                      : tr("catalog.downloadPdf")}
                  </Button>
                  {supportsMedia && onInsertDraft && (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 sm:min-h-9"
                      disabled={isBusy || matchingScopeItemsCount === 0}
                      onClick={() => void handleInboxInsertPdf()}
                    >
                      {busyAction === "insert" ? (
                        <Loader2
                          className="h-4 w-4 motion-safe:animate-spin"
                          aria-hidden
                        />
                      ) : null}
                      {copy.insertDraft}
                    </Button>
                  )}
                </div>
                {supportsMedia && (
                  <Button
                    type="button"
                    className="min-h-11 sm:min-h-9"
                    disabled={isBusy || matchingScopeItemsCount === 0}
                    onClick={() => void handleInboxSendPdf()}
                  >
                    {busyAction === "send" ? (
                      <Loader2
                        className="h-4 w-4 motion-safe:animate-spin"
                        aria-hidden
                      />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden />
                    )}
                    {busyAction === "send"
                      ? copy.generatingAndSending
                      : copy.sendPdf}
                  </Button>
                )}
              </>
            )}

            {mode === "catalog" && resolvedTab === "link" && (
              <>
                {data?.meta.published && !isScopeSelectionEmpty ? (
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      buttonVariants({ variant: "outline" }),
                      "min-h-11 sm:min-h-9"
                    )}
                  >
                    <ExternalLink className="h-4 w-4" aria-hidden />
                    {copy.openCatalog}
                  </a>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 sm:min-h-9"
                    onClick={safeClose}
                  >
                    {copy.close}
                  </Button>
                )}
                <Button
                  type="button"
                  className="min-h-11 sm:min-h-9"
                  disabled={
                    isScopeSelectionEmpty ||
                    !shareUrl ||
                    !data?.meta.published
                  }
                  onClick={() => void handleCopyShareUrl()}
                >
                  {copiedLink ? (
                    <Check className="h-4 w-4" aria-hidden />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden />
                  )}
                  {copiedLink ? copy.linkCopied : copy.copyLink}
                </Button>
              </>
            )}

            {mode === "catalog" && resolvedTab === "pdf" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  disabled={isBusy}
                  onClick={safeClose}
                >
                  {copy.close}
                </Button>
                <Button
                  type="button"
                  className="min-h-11 sm:min-h-9"
                  disabled={isBusy || matchingScopeItemsCount === 0}
                  onClick={() => void handleDownloadPdf()}
                >
                  {busyAction === "download" ? (
                    <Loader2
                      className="h-4 w-4 motion-safe:animate-spin"
                      aria-hidden
                    />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden />
                  )}
                  {busyAction === "download"
                    ? copy.generatingPdf
                    : tr("catalog.downloadPdf")}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
