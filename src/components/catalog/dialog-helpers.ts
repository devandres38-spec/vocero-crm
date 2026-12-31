import type { MouseEvent } from "react";

/**
 * Atributo declarativo de Modern Web Guidance para light-dismiss en `<dialog>`.
 * En navegadores que aún no soportan `closedby` (Safari), combinar siempre con
 * `isDialogBackdropClick` en el manejador `onClick`.
 */
export const DIALOG_LIGHT_DISMISS_ATTRS: Record<string, string> = {
  closedby: "any",
};

/**
 * Fallback seguro de light-dismiss por coordenadas: distingue un clic real en
 * el backdrop de un clic en el fondo/padding interno del `<dialog>`.
 */
export function isDialogBackdropClick(
  dialog: HTMLDialogElement | null,
  event: MouseEvent<HTMLDialogElement>
): boolean {
  if (!dialog || event.target !== dialog) return false;
  if ("closedBy" in HTMLDialogElement.prototype) return false;
  const rect = dialog.getBoundingClientRect();
  const inside =
    rect.top <= event.clientY &&
    event.clientY <= rect.top + rect.height &&
    rect.left <= event.clientX &&
    event.clientX <= rect.left + rect.width;
  return !inside;
}
