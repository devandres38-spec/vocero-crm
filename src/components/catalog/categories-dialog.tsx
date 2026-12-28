"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DIALOG_LIGHT_DISMISS_ATTRS,
  isDialogBackdropClick,
} from "@/components/catalog/dialog-helpers";

export type CategoryDto = {
  id: string;
  name: string;
  position: number;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

type CategoriesDialogProps = {
  open: boolean;
  categories: CategoryDto[];
  onClose: () => void;
  onChanged: (nextCategories: CategoryDto[], refreshItems?: boolean) => void;
};

export function CategoriesDialog({
  open,
  categories,
  onClose,
  onChanged,
}: CategoriesDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CategoryDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string>("");

  const busy = creating || reordering || savingEdit || deleting;

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  function resetTransientState() {
    setError(null);
    setEditingId(null);
    setEditingName("");
    setDeleteTarget(null);
    setDeleteError(null);
  }

  function handleClose() {
    if (busy) return;
    resetTransientState();
    onClose();
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = newName.trim().replace(/\s+/g, " ");
    if (!cleaned) {
      setError("Escribe un nombre para la categoría.");
      return;
    }

    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/catalog/categories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error?.message ?? "No se pudo crear la categoría.");
        return;
      }
      const created = data.category as CategoryDto;
      setNewName("");
      onChanged([...categories, created], false);
      setAnnouncement(`Categoría «${created.name}» creada.`);
    } catch {
      setError("Error de conexión al crear la categoría.");
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveRename(categoryId: string) {
    const cleaned = editingName.trim().replace(/\s+/g, " ");
    if (!cleaned) {
      setError("El nombre de la categoría no puede quedar vacío.");
      return;
    }

    setSavingEdit(true);
    setError(null);
    try {
      const res = await fetch(`/api/catalog/categories/${categoryId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error?.message ?? "No se pudo actualizar la categoría.");
        return;
      }
      const updated = data.category as CategoryDto;
      const next = categories.map((c) => (c.id === updated.id ? updated : c));
      setEditingId(null);
      setEditingName("");
      onChanged(next, true);
      setAnnouncement(`Categoría renombrada a «${updated.name}».`);
    } catch {
      setError("Error de conexión al renombrar la categoría.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleMove(index: number, direction: -1 | 1) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= categories.length) return;

    const swapped = [...categories];
    const [moved] = swapped.splice(index, 1);
    if (!moved) return;
    swapped.splice(targetIdx, 0, moved);

    setReordering(true);
    setError(null);
    try {
      const res = await fetch("/api/catalog/categories/reorder", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderedIds: swapped.map((c) => c.id) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error?.message ?? "No se pudo guardar el nuevo orden.");
        return;
      }
      onChanged(data.categories as CategoryDto[], true);
      setAnnouncement(
        `«${moved.name}» movida a la posición ${targetIdx + 1} de ${swapped.length}.`
      );
    } catch {
      setError("Error de conexión al reordenar las categorías.");
    } finally {
      setReordering(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/catalog/categories/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setDeleteError(
          data.error?.message ?? "No se pudo eliminar la categoría."
        );
        return;
      }
      const next = categories.filter((c) => c.id !== deleteTarget.id);
      const removedName = deleteTarget.name;
      setDeleteTarget(null);
      onChanged(next, true);
      setAnnouncement(
        `Categoría «${removedName}» eliminada. Sus elementos quedaron sin categoría.`
      );
    } catch {
      setDeleteError("Error de conexión al eliminar la categoría.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <dialog
        ref={dialogRef}
        {...(busy ? {} : DIALOG_LIGHT_DISMISS_ATTRS)}
        aria-labelledby={titleId}
        onCancel={(e) => {
          e.preventDefault();
          handleClose();
        }}
        onClose={() => {
          if (open && !busy) handleClose();
        }}
        onClick={(e) => {
          if (isDialogBackdropClick(dialogRef.current, e)) handleClose();
        }}
        className="inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-hidden rounded-xl border border-border-strong bg-popover p-0 text-popover-foreground shadow-xl backdrop:bg-overlay"
      >
        {open && (
          <div className="flex max-h-[calc(85dvh-2px)] flex-col overflow-hidden">
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0 space-y-1">
                <h2
                  id={titleId}
                  className="text-base font-bold tracking-tight text-foreground"
                >
                  Categorías del catálogo
                </h2>
                <p className="text-sm text-text-2">
                  El orden definido aquí se refleja en el catálogo público y en
                  las consultas del agente.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 shrink-0 sm:min-h-9 sm:min-w-9"
                aria-label="Cerrar gestión de categorías"
                onClick={handleClose}
              >
                <X className="h-4 w-4" aria-hidden />
              </Button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <form
                onSubmit={handleCreate}
                className="flex flex-col gap-2 sm:flex-row"
              >
                <label htmlFor="new-catalog-category" className="sr-only">
                  Nombre de la nueva categoría
                </label>
                <input
                  id="new-catalog-category"
                  type="text"
                  maxLength={60}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ej. Tratamientos, Productos, Planes…"
                  className="min-h-11 flex-1 rounded-md border border-border-strong bg-background px-3 py-2 text-base text-foreground placeholder:text-text-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:text-sm"
                />
                <Button
                  type="submit"
                  className="min-h-11 shrink-0 sm:min-h-9"
                  disabled={creating || !newName.trim()}
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  {creating ? "Creando…" : "Añadir"}
                </Button>
              </form>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-danger-soft bg-danger-tint px-3 py-2 text-sm text-danger-text"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden
                  />
                  <span>{error}</span>
                </div>
              )}

              <p className="sr-only" aria-live="polite">
                {announcement}
              </p>

              {categories.length === 0 ? (
                <div className="rounded-md border border-dashed border-border-strong bg-subtle px-4 py-6 text-center text-sm text-text-2">
                  Todavía no has creado categorías. Los elementos sin categoría
                  seguirán visibles en el catálogo.
                </div>
              ) : (
                <ol className="divide-y divide-border rounded-lg border border-border">
                  {categories.map((cat, idx) => {
                    const isEditing = editingId === cat.id;
                    return (
                      <li
                        key={cat.id}
                        className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:gap-2.5"
                      >
                        {isEditing ? (
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <span
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-subtle text-sm font-medium tabular-nums text-text-3"
                              aria-hidden
                            >
                              {idx + 1}
                            </span>
                            <label
                              htmlFor={`edit-cat-${cat.id}`}
                              className="sr-only"
                            >
                              Nuevo nombre para {cat.name}
                            </label>
                            <input
                              id={`edit-cat-${cat.id}`}
                              type="text"
                              maxLength={60}
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleSaveRename(cat.id);
                                } else if (e.key === "Escape") {
                                  e.stopPropagation();
                                  setEditingId(null);
                                  setEditingName("");
                                }
                              }}
                              className="min-h-10 min-w-0 flex-1 rounded-md border border-border-strong bg-background px-2.5 py-1.5 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 sm:text-sm"
                              autoFocus
                            />
                            <Button
                              type="button"
                              size="icon"
                              className="min-h-10 min-w-10 shrink-0 sm:min-h-8 sm:min-w-8"
                              aria-label="Guardar nombre"
                              disabled={savingEdit}
                              onClick={() => void handleSaveRename(cat.id)}
                            >
                              <Check className="h-4 w-4" aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="min-h-10 min-w-10 shrink-0 sm:min-h-8 sm:min-w-8"
                              aria-label="Cancelar edición"
                              disabled={savingEdit}
                              onClick={() => {
                                setEditingId(null);
                                setEditingName("");
                              }}
                            >
                              <X className="h-4 w-4" aria-hidden />
                            </Button>
                          </div>
                        ) : (
                          <>
                            <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
                              <span
                                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-subtle text-sm font-medium tabular-nums text-text-3 sm:mt-0"
                                aria-hidden
                              >
                                {idx + 1}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="break-words text-sm font-semibold leading-snug text-foreground">
                                  {cat.name}
                                </p>
                                <p className="text-sm tabular-nums text-text-3">
                                  {cat.itemCount === 1
                                    ? "1 elemento"
                                    : `${cat.itemCount} elementos`}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center justify-end gap-1 border-t border-border pt-2 sm:border-t-0 sm:pt-0">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8"
                                aria-label={`Subir categoría «${cat.name}»`}
                                title="Subir"
                                disabled={idx === 0 || reordering}
                                onClick={() => void handleMove(idx, -1)}
                              >
                                <ArrowUp className="h-4 w-4" aria-hidden />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8"
                                aria-label={`Bajar categoría «${cat.name}»`}
                                title="Bajar"
                                disabled={
                                  idx === categories.length - 1 || reordering
                                }
                                onClick={() => void handleMove(idx, 1)}
                              >
                                <ArrowDown className="h-4 w-4" aria-hidden />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="min-h-10 min-w-10 sm:min-h-8 sm:min-w-8"
                                aria-label={`Renombrar categoría «${cat.name}»`}
                                title="Renombrar"
                                onClick={() => {
                                  setError(null);
                                  setEditingId(cat.id);
                                  setEditingName(cat.name);
                                }}
                              >
                                <Pencil className="h-4 w-4" aria-hidden />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="min-h-10 min-w-10 text-danger-text hover:bg-danger-tint sm:min-h-8 sm:min-w-8"
                                aria-label={`Eliminar categoría «${cat.name}»`}
                                title="Eliminar"
                                onClick={() => {
                                  setDeleteError(null);
                                  setDeleteTarget(cat);
                                }}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden />
                              </Button>
                            </div>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <div className="flex shrink-0 justify-end border-t border-border px-5 py-3">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                onClick={handleClose}
              >
                Listo
              </Button>
            </div>
          </div>
        )}
      </dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget
            ? `¿Eliminar categoría «${deleteTarget.name}»?`
            : "Eliminar categoría"
        }
        description={
          deleteTarget && deleteTarget.itemCount > 0
            ? `No se eliminará ningún producto ni servicio. Los ${deleteTarget.itemCount} elementos asociados quedarán «Sin categoría».`
            : "Esta categoría se eliminará de tu catálogo."
        }
        confirmLabel="Eliminar categoría"
        busy={deleting}
        error={deleteError}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
      />
    </>
  );
}
