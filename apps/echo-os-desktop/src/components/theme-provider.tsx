import { useLayoutEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

export interface ThemeProviderProps {
  children: ReactNode;
  defaultTheme?: "light" | "dark" | "system";
  storageKey?: string;
}

/**
 * React 19 native theme class synchronizer without inline <script> injection,
 * eliminating next-themes dev warnings while preserving light/dark root classes.
 */
export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "theme",
}: ThemeProviderProps) {
  const { pathname } = useLocation();
  const forcedTheme = pathname === "/" ? "dark" : undefined;

  useLayoutEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const root = document.documentElement;
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;

    const applyTheme = () => {
      let stored: string | null = null;
      try {
        stored = window.localStorage.getItem(storageKey);
      } catch {
        stored = null;
      }
      const mode = forcedTheme ?? stored ?? defaultTheme;
      const resolved =
        mode === "system" ? (media?.matches ? "dark" : "light") : mode;
      const nextClass = resolved === "dark" ? "dark" : "light";
      const prevClass = nextClass === "dark" ? "light" : "dark";
      root.classList.remove(prevClass);
      root.classList.add(nextClass);
      root.style.colorScheme = nextClass;
    };

    applyTheme();
    if (forcedTheme || !media) return;
    media.addEventListener?.("change", applyTheme);
    return () => media.removeEventListener?.("change", applyTheme);
  }, [defaultTheme, forcedTheme, storageKey]);

  return <>{children}</>;
}
