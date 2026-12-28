"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "vocero-catalog-theme";
const CHANGE_EVENT = "vocero-catalog-theme-change";

export type CatalogTheme = "light" | "dark";

function readStoredTheme(): CatalogTheme {
  if (typeof window === "undefined") return "light";
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "dark"
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

function subscribe(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) callback();
  };
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

function writeTheme(next: CatalogTheme): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Sin acceso a localStorage (navegación privada estricta)
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Conmutador de modo claro/oscuro exclusivo del catálogo público.
 * Opera únicamente sobre `data-catalog-theme` y `localStorage`, completamente
 * desacoplado de la cookie y del `data-theme` del CRM.
 */
export function CatalogThemeToggle() {
  const theme = useSyncExternalStore<CatalogTheme>(
    subscribe,
    readStoredTheme,
    () => "light"
  );

  useEffect(() => {
    const roots = document.querySelectorAll<HTMLElement>(
      "[data-catalog-public-root]"
    );
    for (const el of roots) {
      el.setAttribute("data-catalog-theme", theme);
    }
  }, [theme]);

  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={() => writeTheme(isDark ? "light" : "dark")}
      aria-label={
        isDark
          ? "Cambiar catálogo a modo claro"
          : "Cambiar catálogo a modo oscuro"
      }
      aria-pressed={isDark}
      title={isDark ? "Modo claro" : "Modo oscuro"}
      className={cn(
        buttonVariants({ variant: "outline", size: "icon" }),
        "min-h-11 min-w-11 shrink-0 rounded-lg bg-card text-foreground sm:min-h-9 sm:min-w-9"
      )}
    >
      {isDark ? (
        <Sun className="h-4 w-4" aria-hidden />
      ) : (
        <Moon className="h-4 w-4" aria-hidden />
      )}
    </button>
  );
}
