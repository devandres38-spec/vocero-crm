import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { CatalogThemeToggle } from "@/components/catalog/catalog-theme-toggle";
import {
  publicCatalogBrandStyle,
  tenantMonogramIconDataUri,
} from "@/components/catalog/public-brand";
import { PublicQuoteView } from "@/components/quotes/public-quote-view";
import { buttonVariants } from "@/components/ui/button";
import {
  buildPublicCatalogAppearanceMediaUrl,
  buildWhatsAppCatalogLink,
} from "@/lib/catalog";
import { cn } from "@/lib/utils";
import { getPublicQuoteByToken } from "@/server/quotes/store";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ token: string }>;
};

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { token } = await params;
  const pub = await getPublicQuoteByToken(token, { recordView: false });
  if (!pub) {
    return {
      title: "Cotización no disponible",
      robots: { index: false, follow: false },
    };
  }
  const title = pub.quote.issuerNameSnapshot;
  const icon = tenantMonogramIconDataUri(title, pub.appearance.accent);
  return {
    title: `Cotización ${pub.quote.number} — ${title}`,
    description:
      pub.quote.title || `Propuesta comercial emitida por ${title}.`,
    icons: { icon, apple: icon },
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

const PUBLIC_PAGE_RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 60,
} as const;

export default async function PublicQuotePage({ params }: PageProps) {
  const ip = clientIp(await headers());
  const rl = checkRateLimit(`public-quote-page:${ip}`, PUBLIC_PAGE_RATE_LIMIT);
  if (!rl.allowed) notFound();

  const { token } = await params;
  const pub = await getPublicQuoteByToken(token, { recordView: true });
  if (!pub) notFound();

  const { quote, appearance, intlLocale, whatsappPhone, slug } = pub;
  const initial = (quote.issuerNameSnapshot.trim()[0] || "C").toUpperCase();
  const logoUrl =
    appearance.published && appearance.logo && slug
      ? buildPublicCatalogAppearanceMediaUrl(slug, "logo", appearance.logo.version)
      : null;
  const waLink = buildWhatsAppCatalogLink(
    whatsappPhone,
    `Hola, tengo una consulta sobre la cotización ${quote.number}.`
  );

  return (
    <div
      data-catalog-brand
      data-catalog-public-root
      data-catalog-theme="light"
      style={publicCatalogBrandStyle(appearance.accent)}
      className="flex min-h-[100dvh] flex-col bg-subtle text-foreground"
    >
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-brand text-brand-fg sm:h-11 sm:w-11">
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt={quote.issuerNameSnapshot}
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
              <p className="text-xs font-medium uppercase tracking-wider text-text-3">
                Propuesta comercial
              </p>
              <h1 className="truncate font-serif text-xl leading-tight tracking-tight text-foreground sm:text-2xl">
                {quote.issuerNameSnapshot}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <CatalogThemeToggle />
            {waLink && (
              <a
                href={waLink}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "min-h-11 shrink-0 px-3.5 sm:min-h-9 sm:px-4"
                )}
              >
                <MessageCircle className="h-4 w-4" aria-hidden />
                <span className="hidden sm:inline">WhatsApp</span>
                <span className="sr-only sm:hidden">Consultar por WhatsApp</span>
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <PublicQuoteView
          token={token}
          intlLocale={intlLocale}
          initialQuote={{
            ...quote,
            validUntil: quote.validUntil ? quote.validUntil.toISOString() : null,
            issuedAt: quote.issuedAt ? quote.issuedAt.toISOString() : null,
            sentAt: quote.sentAt ? quote.sentAt.toISOString() : null,
            viewedAt: quote.viewedAt ? quote.viewedAt.toISOString() : null,
            respondedAt: quote.respondedAt
              ? quote.respondedAt.toISOString()
              : null,
            cancelledAt: quote.cancelledAt
              ? quote.cancelledAt.toISOString()
              : null,
            createdAt: quote.createdAt.toISOString(),
            updatedAt: quote.updatedAt.toISOString(),
          }}
        />
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-text-3 sm:px-6">
          <span>
            {quote.issuerNameSnapshot} · {quote.number}
          </span>
          <span>Enlace privado de cotización</span>
        </div>
      </footer>
    </div>
  );
}
