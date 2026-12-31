import { redirect } from "next/navigation";
import { canConfigure } from "@/lib/auth/roles";
import { getSessionOrNull } from "@/lib/auth/session";
import { listQuotes } from "@/server/quotes/store";
import { QuotesClient } from "@/components/quotes/quotes-client";

export const dynamic = "force-dynamic";

export default async function QuotesPage() {
  const session = await getSessionOrNull();
  if (!session) redirect("/login");

  const initial = await listQuotes(session.organizationId, { limit: 100 });

  return (
    <QuotesClient
      puedeConfigurar={canConfigure(session.role)}
      initialQuotes={initial.quotes.map((q) => ({
        ...q,
        validUntil: q.validUntil ? q.validUntil.toISOString() : null,
        issuedAt: q.issuedAt ? q.issuedAt.toISOString() : null,
        sentAt: q.sentAt ? q.sentAt.toISOString() : null,
        viewedAt: q.viewedAt ? q.viewedAt.toISOString() : null,
        respondedAt: q.respondedAt ? q.respondedAt.toISOString() : null,
        cancelledAt: q.cancelledAt ? q.cancelledAt.toISOString() : null,
        createdAt: q.createdAt.toISOString(),
        updatedAt: q.updatedAt.toISOString(),
      }))}
      initialSummary={initial.summary}
      initialSettings={initial.settings}
      currency={initial.currency}
      intlLocale={initial.intlLocale}
    />
  );
}
