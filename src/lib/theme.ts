import { useSyncExternalStore } from "react";

export type ThemeMode = "light" | "dark";

const KEY = "prowtege-theme";
const LEGACY_KEY = "finance-manager-theme";
const listeners = new Set<() => void>();

function prefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function isMode(value: string | null): value is ThemeMode {
  return value === "light" || value === "dark";
}

export function readTheme(): ThemeMode {
  if (typeof localStorage === "undefined") return "light";
  const stored = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);
  if (isMode(stored)) {
    try {
      if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, stored);
    } catch {
      /* private mode */
    }
    return stored;
  }
  const mode: ThemeMode = prefersDark() ? "dark" : "light";
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* private mode */
  }
  return mode;
}

export function resolvedTheme(mode: ThemeMode): "light" | "dark" {
  return mode;
}

function applyFavicon(dark: boolean) {
  if (typeof document === "undefined") return;
  const rawBase = import.meta.env.BASE_URL || "/";
  const prefix = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
  const href = `${prefix}${dark ? "favicon-dark.svg" : "favicon.svg"}`;
  const links = document.querySelectorAll('link[rel="icon"][type="image/svg+xml"]');
  if (links.length === 0) {
    const link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/svg+xml";
    link.href = href;
    document.head.appendChild(link);
    return;
  }
  links.forEach((node) => {
    (node as HTMLLinkElement).href = href;
  });
}

export function applyTheme(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const dark = mode === "dark";
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#141311" : "#243542");
  applyFavicon(dark);
}

export function writeTheme(mode: ThemeMode) {
  try {
    localStorage.setItem(KEY, mode);
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* private mode */
  }
  applyTheme(mode);
}

let current: ThemeMode = "light";
if (typeof window !== "undefined") {
  current = readTheme();
  applyTheme(current);
}

function emit() {
  listeners.forEach((fn) => fn());
}

export function getTheme(): ThemeMode {
  return current;
}

export function setTheme(mode: ThemeMode) {
  current = mode;
  writeTheme(mode);
  emit();
}

export function subscribeTheme(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => "light" as const);
  return { theme, resolved: theme, setTheme };
}
