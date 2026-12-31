import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  publicCatalogBrandStyle,
  tenantMonogramIconDataUri,
} from "@/components/catalog/public-brand";
import { PublicCatalogView } from "@/components/catalog/public-catalog-view";
import { CatalogThemeToggle } from "@/components/catalog/catalog-theme-toggle";
import { buildWhatsAppCatalogLink } from "@/lib/catalog";
import { parseCatalogCategoryParams } from "@/lib/catalog-share";
import { getPublicCatalogBySlug } from "@/server/catalog/store";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    q?: string;
    categoria?: string | string[];
    categorias?: string | string[];
  }>;
};

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const catalog = await getPublicCatalogBySlug(slug);
  if (!catalog) {
    return { title: "Catálogo no disponible" };
  }
  const { title, description, accent } = catalog.appearance;
  const icon = tenantMonogramIconDataUri(title, accent);
  const metaDesc =
    description || `Explora los productos y servicios de ${title}.`;
  return {
    title: `${title} — Catálogo`,
    description: metaDesc,
    icons: { icon, apple: icon },
    openGraph: {
      title: `${title} — Catálogo`,
      description: metaDesc,
      type: "website",
    },
  };
}

export default async function PublicCatalogPage({
  params,
  searchParams,
}: PageProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const catalog = await getPublicCatalogBySlug(slug);
  if (!catalog) notFound();

  const { title, description, accent } = catalog.appearance;
  const initial = (title.trim()[0] || "C").toUpperCase();
  const generalWaLink = buildWhatsAppCatalogLink(
    catalog.whatsappPhone,
    `Hola ${title}, vengo desde su catálogo y quisiera más información.`
  );

  return (
    <div
      data-catalog-brand
      data-catalog-public-root
      data-catalog-theme="light"
      style={publicCatalogBrandStyle(accent)}
      className="flex min-h-[100dvh] flex-col bg-subtle text-foreground"
    >
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand text-brand-fg sm:h-11 sm:w-11">
              {catalog.logoUrl ? (
                <img
                  src={catalog.logoUrl}
                  alt={title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span
                  aria-hidden
                  className="font-serif text-xl font-medium leading-none"
                >
                  {initial}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <h1 className="break-words font-serif text-2xl leading-tight tracking-tight text-foreground [text-wrap:balance] sm:text-3xl">
                {title}
              </h1>
              {description && (
                <p className="mt-0.5 line-clamp-2 text-sm leading-snug text-text-2 [text-wrap:pretty]">
                  {description}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <CatalogThemeToggle />
            {generalWaLink && (
              <a
                href={generalWaLink}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  buttonVariants({ variant: "default", size: "sm" }),
                  "min-h-11 shrink-0 px-3.5 sm:min-h-9 sm:px-4"
                )}
              >
                <MessageCircle className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">WhatsApp</span>
                <span className="sr-only sm:hidden">Escribir por WhatsApp</span>
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
        {catalog.bannerUrl && (
          <div className="mb-5 overflow-hidden rounded-xl border border-border bg-secondary sm:mb-6">
            <img
              src={catalog.bannerUrl}
              alt={`Portada de ${title}`}
              fetchPriority="high"
              loading="eager"
              decoding="async"
              className="h-28 w-full object-cover sm:h-40 lg:h-48"
            />
          </div>
        )}

        <PublicCatalogView
          slug={catalog.slug}
          businessName={title}
          whatsappPhone={catalog.whatsappPhone}
          categories={catalog.categories}
          hasUncategorized={catalog.hasUncategorized}
          items={catalog.items}
          hasBanner={Boolean(catalog.bannerUrl)}
          initialQuery={query.q}
          initialCategories={parseCatalogCategoryParams({
            categorias: query.categorias,
            categoria: query.categoria,
          })}
        />
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-sm text-text-3 sm:px-6 lg:px-8">
          <span className="font-serif text-base text-text-2">{title}</span>
          <span className="tabular-nums">
            {catalog.items.length === 1
              ? "1 referencia disponible"
              : `${catalog.items.length} referencias disponibles`}
          </span>
        </div>
      </footer>
    </div>
  );
}
