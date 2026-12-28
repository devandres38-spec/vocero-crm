import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  publicCatalogBrandStyle,
  tenantMonogramIconDataUri,
} from "@/components/catalog/public-brand";
import {
  CopyItemLinkButton,
  PublicItemGallery,
} from "@/components/catalog/public-item-gallery";
import { CatalogThemeToggle } from "@/components/catalog/catalog-theme-toggle";
import { buildCatalogUrl, buildWhatsAppCatalogLink } from "@/lib/catalog";
import { getEnv } from "@/lib/env";
import { getPublicCatalogItemBySlug } from "@/server/catalog/store";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ slug: string; itemId: string }>;
};

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug, itemId } = await params;
  const data = await getPublicCatalogItemBySlug(slug, itemId);
  if (!data) {
    return { title: "Elemento no disponible" };
  }
  const { title, accent } = data.appearance;
  const icon = tenantMonogramIconDataUri(title, accent);
  const desc =
    data.item.description?.slice(0, 160) ||
    `${data.item.name} en el catálogo de ${title}.`;

  return {
    title: `${data.item.name} — ${title}`,
    description: desc,
    icons: { icon, apple: icon },
    openGraph: {
      title: `${data.item.name} — ${title}`,
      description: desc,
      type: "website",
    },
  };
}

export default async function PublicCatalogItemPage({ params }: PageProps) {
  const { slug, itemId } = await params;
  const data = await getPublicCatalogItemBySlug(slug, itemId);
  if (!data) notFound();

  const { appearance, item, whatsappPhone, logoUrl } = data;
  const initial = (appearance.title.trim()[0] || "C").toUpperCase();
  const catalogHref = `/catalogo/${encodeURIComponent(data.slug)}`;
  const itemUrl = buildCatalogUrl(getEnv().APP_BASE_URL, data.slug, item.id);
  const waText = item.priceFormatted
    ? `Hola ${appearance.title}, me interesa «${item.name}» (${item.priceFormatted}). ${itemUrl}`
    : `Hola ${appearance.title}, me interesa «${item.name}». ${itemUrl}`;
  const waLink = buildWhatsAppCatalogLink(whatsappPhone, waText);

  return (
    <div
      data-catalog-brand
      data-catalog-public-root
      data-catalog-theme="light"
      style={publicCatalogBrandStyle(appearance.accent)}
      className="min-h-[100dvh] scroll-pb-24 bg-subtle text-foreground"
    >
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
          <Link
            href={catalogHref}
            className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand text-brand-fg">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={appearance.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span
                  aria-hidden
                  className="font-serif text-lg font-medium leading-none"
                >
                  {initial}
                </span>
              )}
            </div>
            <span className="truncate font-serif text-xl text-foreground">
              {appearance.title}
            </span>
          </Link>

          <div className="flex shrink-0 items-center gap-2">
            <CatalogThemeToggle />
            <Link
              href={catalogHref}
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "min-h-10 shrink-0 rounded-lg sm:min-h-9"
              )}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Catálogo
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-28 pt-5 sm:px-6 sm:pb-12 sm:pt-8 lg:px-8">
        <div className="grid grid-cols-1 gap-6 rounded-xl border border-border bg-card p-4 sm:p-7 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-7">
            <PublicItemGallery
              itemName={item.name}
              kind={item.kind}
              images={item.images}
            />
          </div>

          <div className="flex flex-col gap-4 lg:col-span-5">
            <div className="flex flex-wrap items-center gap-2 text-sm text-text-3">
              <span>{item.kind === "service" ? "Servicio" : "Producto"}</span>
              {item.categoryName && (
                <>
                  <span aria-hidden>·</span>
                  <span>{item.categoryName}</span>
                </>
              )}
            </div>

            <div className="min-w-0 space-y-2">
              <h1 className="break-words font-serif text-3xl leading-tight tracking-tight text-foreground [text-wrap:balance] sm:text-4xl">
                {item.name}
              </h1>
              <p className="text-2xl font-bold tabular-nums text-brand-ink">
                {item.priceFormatted ?? "Precio a consultar"}
              </p>
            </div>

            {item.description && (
              <div className="border-t border-border pt-4">
                <p className="whitespace-pre-line break-words text-sm leading-relaxed text-text-2 [text-wrap:pretty] sm:text-[15px]">
                  {item.description}
                </p>
              </div>
            )}

            <div className="mt-auto hidden flex-col gap-2.5 border-t border-border pt-5 sm:flex">
              {waLink && (
                <a
                  href={waLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    buttonVariants({ variant: "default", size: "lg" }),
                    "min-h-11 w-full rounded-lg"
                  )}
                >
                  <MessageCircle className="h-4 w-4" aria-hidden />
                  Consultar por WhatsApp
                </a>
              )}
              <CopyItemLinkButton url={itemUrl} />
            </div>

            {waLink && (
              <div className="border-t border-border pt-4 sm:hidden">
                <CopyItemLinkButton url={itemUrl} />
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Barra fija inferior en móvil con safe-area-inset-bottom */}
      <div
        style={{
          paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))",
        }}
        className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card px-4 pt-3 shadow-md sm:hidden"
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-text-3">
              {item.kind === "service" ? "Servicio" : "Producto"}
            </p>
            <p className="truncate text-base font-bold tabular-nums text-foreground">
              {item.priceFormatted ?? "Precio a consultar"}
            </p>
          </div>
          {waLink ? (
            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                buttonVariants({ variant: "default" }),
                "min-h-11 shrink-0 rounded-lg px-4"
              )}
            >
              <MessageCircle className="h-4 w-4" aria-hidden />
              WhatsApp
            </a>
          ) : (
            <CopyItemLinkButton url={itemUrl} compact />
          )}
        </div>
      </div>
    </div>
  );
}
