"use client";

import type {
  QuoteEffectiveStatus,
  QuoteItemKind,
  QuoteOrigin,
  QuoteStoredStatus,
} from "@/lib/quotes";
import { cn } from "@/lib/utils";

export type SerializedQuoteItem = {
  id: string;
  catalogItemId: string | null;
  kind: QuoteItemKind;
  name: string;
  description: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  position: number;
};

export type SerializedQuoteSummary = {
  id: string;
  contactId: string | null;
  conversationId: string | null;
  isTest: boolean;
  number: string;
  sequenceNumber: number;
  publicToken: string | null;
  publicUrl: string | null;
  status: QuoteStoredStatus;
  effectiveStatus: QuoteEffectiveStatus;
  origin: QuoteOrigin;
  currency: string;
  title: string | null;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  validUntil: string | null;
  notes: string | null;
  terms: string | null;
  contactNameSnapshot: string;
  contactPhoneSnapshot: string | null;
  issuerNameSnapshot: string;
  issuedAt: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  respondedAt: string | null;
  clientResponseNote: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
};

export type SerializedQuoteDetail = SerializedQuoteSummary & {
  items: SerializedQuoteItem[];
};

const STATUS_META: Record<
  QuoteEffectiveStatus,
  { label: string; className: string }
> = {
  draft: {
    label: "Borrador",
    className: "border-border bg-secondary text-text-2",
  },
  issued: {
    label: "Emitida",
    className: "border-brand-soft bg-brand-tint text-brand-ink",
  },
  sent: {
    label: "Enviada",
    className: "border-brand-soft bg-brand-tint text-brand-ink",
  },
  accepted: {
    label: "Aceptada",
    className: "border-success-soft bg-success-tint text-success-text",
  },
  rejected: {
    label: "Rechazada",
    className: "border-danger-soft bg-danger-tint text-danger-text",
  },
  cancelled: {
    label: "Anulada",
    className: "border-border-strong bg-subtle text-text-3",
  },
  expired: {
    label: "Vencida",
    className: "border-warning-soft bg-warning-tint text-warning-text",
  },
};

export function quoteStatusLabel(status: QuoteEffectiveStatus): string {
  return STATUS_META[status]?.label ?? status;
}

export function QuoteStatusBadge({
  status,
  className,
}: {
  status: QuoteEffectiveStatus;
  className?: string;
}) {
  const meta = STATUS_META[status] ?? STATUS_META.draft;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        meta.className,
        className
      )}
    >
      {meta.label}
    </span>
  );
}

export function formatQuoteDate(
  iso: string | Date | null | undefined,
  intlLocale = "es-CO"
): string {
  if (!iso) return "—";
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function formatQuoteDateTime(
  iso: string | Date | null | undefined,
  intlLocale = "es-CO"
): string {
  if (!iso) return "—";
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(intlLocale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString();
  }
}
