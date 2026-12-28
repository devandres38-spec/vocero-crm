"use client";

import { useEffect, useId, useRef } from "react";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DIALOG_LIGHT_DISMISS_ATTRS,
  isDialogBackdropClick,
} from "@/components/catalog/dialog-helpers";

export type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: "destructive" | "default";
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * Diálogo modal accesible sobre `<dialog>` nativo (Top Layer, foco atrapado y
 * cierre con Escape gestionados por el navegador).
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancelar",
  variant = "destructive",
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      {...(busy ? {} : DIALOG_LIGHT_DISMISS_ATTRS)}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      onClose={() => {
        if (open && !busy) onCancel();
      }}
      onClick={(e) => {
        if (!busy && isDialogBackdropClick(dialogRef.current, e)) onCancel();
      }}
      className="inset-0 m-auto max-h-[88dvh] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-xl border border-border-strong bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-overlay"
    >
      {open && (
        <div className="flex max-h-[calc(88dvh-2px)] flex-col overflow-hidden">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <div className="space-y-1.5">
              <h2 id={titleId} className="text-base font-bold tracking-tight">
                {title}
              </h2>
              <p id={descId} className="text-sm leading-relaxed text-text-2">
                {description}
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

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                disabled={busy}
                onClick={onCancel}
              >
                {cancelLabel}
              </Button>
              <Button
                type="button"
                variant={variant}
                className="min-h-11 sm:min-h-9"
                disabled={busy}
                onClick={onConfirm}
              >
                {busy ? "Procesando…" : confirmLabel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
