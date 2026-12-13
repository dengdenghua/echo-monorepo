import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";

const THEME_LIST = ["light", "dark"] as const;

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export interface ThemeProviderProps {
  children: ReactNode;
  defaultTheme?: string;
  storageKey?: string;
  forcedTheme?: string;
  enableSystem?: boolean;
  attribute?: string;
  themes?: string[];
  disableTransitionOnChange?: boolean;
}

export interface UseThemeResult {
  theme: string | undefined;
  setTheme: (next: string | ((prev: string) => string)) => void;
  resolvedTheme: ResolvedTheme;
  systemTheme: ResolvedTheme;
  forcedTheme?: string;
  themes: string[];
}

const ThemeContext = createContext<UseThemeResult | null>(null);

function detectSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function readStoredTheme(storageKey: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage?.getItem?.(storageKey);
    if (raw === "light" || raw === "dark" || raw === "system") {
      return raw;
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

/**
 * React 19 native ThemeProvider without injecting an inline <script> tag into
 * the component tree (eliminating client-render console warnings).
 */
export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "echo-theme",
  forcedTheme: forcedThemeProp,
  enableSystem = true,
  themes,
}: ThemeProviderProps) {
  const { pathname } = useLocation();
  const effectiveForcedTheme =
    forcedThemeProp ?? (pathname === "/" ? "dark" : undefined);
  const availableThemes = useMemo(
    () => (themes && themes.length > 0 ? themes : [...THEME_LIST]),
    [themes],
  );

  const [theme, setThemeState] = useState<string>(() =>
    readStoredTheme(storageKey, defaultTheme),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(detectSystemTheme);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemTheme(mq.matches ? "dark" : "light");
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    mq.addListener?.(update);
    return () => mq.removeListener?.(update);
  }, []);

  const resolvedTheme: ResolvedTheme = useMemo(() => {
    const candidate = effectiveForcedTheme ?? theme;
    if (candidate === "dark" || candidate === "light") {
      return candidate;
    }
    return enableSystem ? systemTheme : "light";
  }, [effectiveForcedTheme, enableSystem, systemTheme, theme]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(resolvedTheme);
    root.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  const setTheme = useCallback(
    (next: string | ((prev: string) => string)) => {
      setThemeState((prev) => {
        const value = typeof next === "function" ? next(prev) : next;
        try {
          window.localStorage?.setItem?.(storageKey, value);
        } catch {
          /* ignore */
        }
        return value;
      });
    },
    [storageKey],
  );

  const value = useMemo<UseThemeResult>(
    () => ({
      theme,
      setTheme,
      resolvedTheme,
      systemTheme,
      forcedTheme: effectiveForcedTheme,
      themes: availableThemes,
    }),
    [availableThemes, effectiveForcedTheme, resolvedTheme, setTheme, systemTheme, theme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): UseThemeResult {
  const ctx = useContext(ThemeContext);
  if (ctx) return ctx;
  const sys = detectSystemTheme();
  return {
    theme: "system",
    setTheme: () => {},
    resolvedTheme: sys,
    systemTheme: sys,
    themes: [...THEME_LIST],
  };
}
