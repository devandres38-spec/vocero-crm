"use client";

import { useState } from "react";
import { Briefcase, Check, Copy, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CatalogKind } from "@/lib/catalog";
import type { CatalogImageRecord } from "@/server/catalog/store";
import { cn } from "@/lib/utils";

export function PublicItemGallery({
  itemName,
  kind,
  images,
}: {
  itemName: string;
  kind: CatalogKind;
  images: CatalogImageRecord[];
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const current = images[activeIdx] ?? images[0];

  return (
    <div className="space-y-3">
      <div className="aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-secondary">
        {current ? (
          <img
            src={current.url}
            alt={current.alt || itemName}
            fetchPriority="high"
            loading="eager"
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-text-3">
            {kind === "service" ? (
              <Briefcase className="h-12 w-12" strokeWidth={1.35} aria-hidden />
            ) : (
              <Package className="h-12 w-12" strokeWidth={1.35} aria-hidden />
            )}
            <span className="text-sm text-text-3">
              {kind === "service" ? "Servicio" : "Producto"}
            </span>
          </div>
        )}
      </div>

      {images.length > 1 && (
        <div
          role="group"
          aria-label="Galería de imágenes"
          className="grid grid-cols-5 gap-2"
        >
          {images.map((img, idx) => {
            const active = idx === activeIdx;
            return (
              <button
                key={img.id}
                type="button"
                aria-label={`Ver imagen ${idx + 1} de ${images.length}`}
                aria-pressed={active}
                onClick={() => setActiveIdx(idx)}
                className={cn(
                  "aspect-[4/3] overflow-hidden rounded-lg border-2 bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "border-brand"
                    : "border-transparent opacity-75 hover:opacity-100"
                )}
              >
                <img
                  src={img.url}
                  alt={img.alt || `${itemName} — imagen ${idx + 1}`}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function CopyItemLinkButton({
  url,
  compact = false,
}: {
  url: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Sin acceso al portapapeles
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      className={cn(
        "min-h-11 rounded-lg sm:min-h-10",
        compact ? "px-3.5" : "w-full"
      )}
      onClick={() => void handleCopy()}
    >
      {copied ? (
        <Check className="h-4 w-4 text-success-text" aria-hidden />
      ) : (
        <Copy className="h-4 w-4" aria-hidden />
      )}
      {copied ? "Enlace copiado" : "Copiar enlace"}
    </Button>
  );
}
