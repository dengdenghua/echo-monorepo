/**
 * 桌面外观统一偏好 hook。
 *
 * 把原先四套独立的 localStorage 键合并为一个 `DesktopAppearance` 对象
 * （`echo:desktop-appearance`），一次读写；主题切换联动玻璃参数，
 * 消除 theme/liquid-glass-style/intensity/wallpaper 碎片化导致的视觉打架。
 *
 * 优先读取统一偏好；兼容旧键及已退役壁纸，读取时不写回。
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { CSSProperties } from "react";

import {
  clearCustomOsWallpaper,
  OS_APPEARANCE_CHANGE_EVENT,
  readCustomOsWallpaper,
  saveCustomOsWallpaper,
  type CustomOsWallpaper,
} from "./custom-wallpaper";
import type { DesktopTheme } from "./intent-desktop-surface";
import { isEchoScene, echoDayScene } from "@/core/appearance/echo-scenes";
import type { DesktopWallpaperVariant } from "./desktop-wallpaper";
import {
  DESKTOP_SCENES,
  LANDSCAPE,
  activeDesktopWallpaper,
  desktopWallpaperSources,
  desktopWallpaperThumbUrl,
  wallpaperAdaptiveCssVariables,
} from "./desktop-wallpaper";
import {
  DEFAULT_LIQUID_GLASS_TUNING,
  isDefaultLiquidGlassTuning,
  LIQUID_GLASS_TUNING_STORAGE_KEY,
  liquidGlassCssVariables,
  normalizeLiquidGlassTuning,
  parseLiquidGlassTuning,
  type LiquidGlassTuning,
} from "./liquid-glass-settings";
import type {
  MacLiquidGlassIntensity,
  MacLiquidGlassStyle,
} from "./shell/mac-shell-types";

export type WallpaperVariant = DesktopWallpaperVariant;
export type DesktopThemeMode = "manual" | "system" | "schedule";

export type DesktopAppearance = {
  theme: DesktopTheme;
  themeMode?: DesktopThemeMode;
  liquidGlassStyle: MacLiquidGlassStyle;
  liquidGlassIntensity: MacLiquidGlassIntensity;
  liquidGlassTuning: LiquidGlassTuning;
  wallpaper: WallpaperVariant;
  adaptiveAccent?: boolean;
};

const APPEARANCE_STORAGE_KEY = "echo:desktop-appearance";

const DEFAULT_APPEARANCE: DesktopAppearance = {
  // New desktops follow the theme. Keep previously saved choices unchanged.
  theme: "theme-white",
  themeMode: "manual",
  liquidGlassStyle: "softlight",
  liquidGlassIntensity: "weak",
  liquidGlassTuning: DEFAULT_LIQUID_GLASS_TUNING,
  wallpaper: LANDSCAPE.id,
  adaptiveAccent: true,
};

const THEME_NAMES: Record<DesktopTheme, string> = {
  "theme-white": "雪白",
  "theme-glass": "神经玻璃",
  "theme-dark": "石墨",
};

/** 主题与玻璃参数的联动预设：切主题时把玻璃调到视觉协调的组合，并联动壁纸。 */
const THEME_GLASS_PRESETS: Record<
  DesktopTheme,
  Pick<
    DesktopAppearance,
    "liquidGlassStyle" | "liquidGlassIntensity" | "wallpaper"
  >
> = {
  "theme-white": {
    liquidGlassStyle: "softlight",
    liquidGlassIntensity: "weak",
    wallpaper: LANDSCAPE.id,
  },
  "theme-glass": {
    liquidGlassStyle: "crystal",
    liquidGlassIntensity: "balanced",
    wallpaper: LANDSCAPE.id,
  },
  "theme-dark": {
    liquidGlassStyle: "crystal",
    liquidGlassIntensity: "strong",
    wallpaper: LANDSCAPE.id,
  },
};

function normalizeWallpaper(
  value: string | null,
  theme: DesktopTheme,
): WallpaperVariant {
  if (value === "tahoe") return LANDSCAPE.id;
  if (value === "sequoia") return "aurora";
  if (value === "sonoma") return "sunset";
  if (value === "custom" && readCustomOsWallpaper()?.url) return "custom";
  if (isEchoScene(value) || value === "orbit") return activeDesktopWallpaper(value);
  if (value === "daycycle" || value === LANDSCAPE.id) return value;
  return value === "lakeshore" ||
    value === "daylight" ||
    value === "aurora" ||
    value === "sunset" ||
    value === "midnight" ||
    value === "ocean-glass" ||
    value === "violet-ribbon" ||
    value === "amber-dusk"
    ? value
    : THEME_GLASS_PRESETS[theme].wallpaper;
}

function normalizeThemeMode(value: unknown): DesktopThemeMode {
  return value === "system" || value === "schedule" ? value : "manual";
}

export function resolveAutoDesktopTheme(
  mode: DesktopThemeMode,
  fallback: DesktopTheme = "theme-white",
  now: Date = new Date(),
): DesktopTheme {
  if (mode === "system") {
    const prefersDark =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    return prefersDark ? "theme-glass" : "theme-white";
  }
  if (mode === "schedule") {
    const hour = now.getHours() + now.getMinutes() / 60;
    return hour >= 6.5 && hour < 18.5 ? "theme-white" : "theme-glass";
  }
  return fallback;
}

function normalizeTheme(value: string | null): DesktopTheme {
  return value === "theme-white" ||
    value === "theme-glass" ||
    value === "theme-dark"
    ? value
    : "theme-white";
}

function normalizeStyle(value: string | null): MacLiquidGlassStyle {
  return value === "softlight" || value === "harmony" ? "softlight" : "crystal";
}

function normalizeIntensity(value: string | null): MacLiquidGlassIntensity {
  return value === "weak" || value === "strong" ? value : "balanced";
}

function loadAppearance(): DesktopAppearance {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE;
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DesktopAppearance>;
      const themeMode = normalizeThemeMode(parsed.themeMode);
      const rawTheme = normalizeTheme(parsed.theme ?? null);
      const theme =
        themeMode === "manual"
          ? rawTheme
          : resolveAutoDesktopTheme(themeMode, rawTheme);
      const wallpaper = normalizeWallpaper(parsed.wallpaper ?? null, theme);
      return {
        theme,
        themeMode,
        liquidGlassStyle: normalizeStyle(
          parsed.liquidGlassStyle ??
            THEME_GLASS_PRESETS[theme].liquidGlassStyle,
        ),
        liquidGlassIntensity: normalizeIntensity(
          parsed.liquidGlassIntensity ??
            THEME_GLASS_PRESETS[theme].liquidGlassIntensity,
        ),
        liquidGlassTuning: parsed.liquidGlassTuning
          ? normalizeLiquidGlassTuning(parsed.liquidGlassTuning)
          : DEFAULT_LIQUID_GLASS_TUNING,
        wallpaper,
        adaptiveAccent: parsed.adaptiveAccent !== false,
      };
    }
    // 旧四键迁移
    if (
      ![
        "echo-desktop-theme",
        "echo:desktop-wallpaper",
        "echo:liquid-glass-style",
        "echo:liquid-glass-intensity",
        LIQUID_GLASS_TUNING_STORAGE_KEY,
      ].some((key) => localStorage.getItem(key) !== null)
    ) {
      return DEFAULT_APPEARANCE;
    }
    const theme = normalizeTheme(localStorage.getItem("echo-desktop-theme"));
    const wallpaper = normalizeWallpaper(
      localStorage.getItem("echo:desktop-wallpaper"),
      theme,
    );
    const migrated: DesktopAppearance = {
      theme,
      liquidGlassStyle: normalizeStyle(
        localStorage.getItem("echo:liquid-glass-style") ??
          THEME_GLASS_PRESETS[theme].liquidGlassStyle,
      ),
      liquidGlassIntensity: normalizeIntensity(
        localStorage.getItem("echo:liquid-glass-intensity") ??
          THEME_GLASS_PRESETS[theme].liquidGlassIntensity,
      ),
      liquidGlassTuning: parseLiquidGlassTuning(
        localStorage.getItem(LIQUID_GLASS_TUNING_STORAGE_KEY),
      ),
      wallpaper,
    };
    return migrated;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export const DESKTOP_WALLPAPER_LABELS: Record<DesktopWallpaperVariant, string> =
  {
    ...(Object.fromEntries(
      DESKTOP_SCENES.map(({ id, label }) => [id, label]),
    ) as Record<(typeof DESKTOP_SCENES)[number]["id"], string>),
    lakeshore: "湖岸晨光",
    origin: LANDSCAPE.label,
    orbit: LANDSCAPE.label,
    aurora: "极光",
    sunset: "日落",
    midnight: "午夜",
    daylight: "晴空",
    "ocean-glass": "深海蓝",
    "violet-ribbon": "紫色流光",
    "amber-dusk": "暖色暮景",
    custom: "自定义壁纸",
  };

export function readDesktopWallpaperUrl(): string {
  const { theme, wallpaper } = loadAppearance();
  return desktopWallpaperSources(
    theme === "theme-white" ? "snow" : "graphite",
    wallpaper,
  ).url;
}

export function readDesktopWallpaperThumbUrl(): string {
  const { theme, wallpaper } = loadAppearance();
  return desktopWallpaperThumbUrl(
    theme === "theme-white" ? "snow" : "graphite",
    wallpaper,
  );
}

export function readDesktopWallpaperLabel(): string {
  const { wallpaper } = loadAppearance();
  if (wallpaper === "custom") {
    return readCustomOsWallpaper()?.label || "自定义壁纸";
  }
  return DESKTOP_WALLPAPER_LABELS[wallpaper] ?? "湖岸晨光";
}

function persistAppearance(appearance: DesktopAppearance) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
    // 同步旧键，保证还在读旧键的组件（如 liquid-glass-settings 面板）一致
    localStorage.setItem("echo-desktop-theme", appearance.theme);
    localStorage.setItem(
      "echo:liquid-glass-style",
      appearance.liquidGlassStyle,
    );
    localStorage.setItem(
      "echo:liquid-glass-intensity",
      appearance.liquidGlassIntensity,
    );
    localStorage.setItem(
      LIQUID_GLASS_TUNING_STORAGE_KEY,
      JSON.stringify(appearance.liquidGlassTuning),
    );
    localStorage.setItem("echo:desktop-wallpaper", appearance.wallpaper);
    window.dispatchEvent(new Event(OS_APPEARANCE_CHANGE_EVENT));
  } catch {
    // localStorage 不可用时静默降级为会话内状态
  }
}

function applyThemeClass(theme: DesktopTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("theme-white", "theme-glass", "theme-dark");
  root.classList.add(theme);
  const resolved = theme === "theme-white" ? "light" : "dark";
  root.classList.remove(resolved === "dark" ? "light" : "dark");
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
  // Radix menus, popovers and dialogs portal to <body>, outside the desktop
  // root's .dark scope; scope the ECHO tokens on <html> so they match the desktop.
  root.dataset.echoTheme = theme === "theme-white" ? "snow" : "graphite";
}

export function useDesktopAppearance() {
  const [appearance, setAppearance] =
    useState<DesktopAppearance>(loadAppearance);
  const [customWallpaper, setCustomWallpaperState] =
    useState<CustomOsWallpaper | null>(readCustomOsWallpaper);

  useEffect(() => {
    applyThemeClass(appearance.theme);
  }, [appearance.theme]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncCustom = () => setCustomWallpaperState(readCustomOsWallpaper());
    window.addEventListener(OS_APPEARANCE_CHANGE_EVENT, syncCustom);
    window.addEventListener("storage", syncCustom);
    return () => {
      window.removeEventListener(OS_APPEARANCE_CHANGE_EVENT, syncCustom);
      window.removeEventListener("storage", syncCustom);
    };
  }, []);

  const update = useCallback((patch: Partial<DesktopAppearance>) => {
    setAppearance((current) => {
      const next: DesktopAppearance = {
        ...current,
        ...patch,
        liquidGlassTuning: patch.liquidGlassTuning
          ? normalizeLiquidGlassTuning(patch.liquidGlassTuning)
          : current.liquidGlassTuning,
      };
      persistAppearance(next);
      if (patch.theme && patch.theme !== current.theme) {
        applyThemeClass(patch.theme);
      }
      return next;
    });
  }, []);

  const setTheme = useCallback(
    (
      theme: DesktopTheme,
      options?: {
        linkGlass?: boolean;
        resetWallpaper?: boolean;
        silent?: boolean;
        fromAuto?: boolean;
      },
    ) => {
      const linkGlass = options?.linkGlass ?? true;
      const preset = THEME_GLASS_PRESETS[theme];
      update({
        theme,
        ...(options?.fromAuto ? {} : { themeMode: "manual" }),
        ...(linkGlass
          ? {
              liquidGlassStyle: preset.liquidGlassStyle,
              liquidGlassIntensity: preset.liquidGlassIntensity,
            }
          : {}),
        ...(options?.resetWallpaper ? { wallpaper: preset.wallpaper } : {}),
      });
      if (!options?.silent) {
        toast.success(`桌面主题已切换为：${THEME_NAMES[theme]}`);
      }
    },
    [update],
  );

  const themeMode = appearance.themeMode ?? "manual";

  const setThemeMode = useCallback(
    (mode: DesktopThemeMode) => {
      if (mode === "manual") {
        update({ themeMode: "manual" });
        toast.success("已切换为手动主题模式");
        return;
      }
      const nextTheme = resolveAutoDesktopTheme(mode, appearance.theme);
      const preset = THEME_GLASS_PRESETS[nextTheme];
      update({
        themeMode: mode,
        theme: nextTheme,
        liquidGlassStyle: preset.liquidGlassStyle,
        liquidGlassIntensity: preset.liquidGlassIntensity,
      });
      toast.success(
        mode === "system" ? "主题已设为跟随系统外观" : "主题已开启昼夜自动切换",
      );
    },
    [appearance.theme, update],
  );

  useEffect(() => {
    if (themeMode === "manual" || typeof window === "undefined") return;
    const syncAuto = () => {
      const next = resolveAutoDesktopTheme(themeMode, appearance.theme);
      if (next !== appearance.theme) {
        setTheme(next, { linkGlass: true, silent: true, fromAuto: true });
      }
    };
    syncAuto();
    if (themeMode === "system" && typeof window.matchMedia === "function") {
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      media.addEventListener?.("change", syncAuto);
      return () => media.removeEventListener?.("change", syncAuto);
    }
    if (themeMode === "schedule") {
      const timer = window.setInterval(syncAuto, 60_000);
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [appearance.theme, setTheme, themeMode]);

  const toggleTheme = useCallback(() => {
    const cycle: Record<DesktopTheme, DesktopTheme> = {
      "theme-white": "theme-glass",
      "theme-glass": "theme-dark",
      "theme-dark": "theme-white",
    };
    setTheme(cycle[appearance.theme] ?? "theme-white");
  }, [appearance.theme, setTheme]);

  const setLiquidGlassStyle = useCallback(
    (liquidGlassStyle: MacLiquidGlassStyle) => update({ liquidGlassStyle }),
    [update],
  );
  const setLiquidGlassIntensity = useCallback(
    (liquidGlassIntensity: MacLiquidGlassIntensity) =>
      update({ liquidGlassIntensity }),
    [update],
  );
  const patchLiquidGlassTuning = useCallback(
    (patch: Partial<LiquidGlassTuning>) =>
      update({
        liquidGlassTuning: { ...appearance.liquidGlassTuning, ...patch },
      }),
    [appearance.liquidGlassTuning, update],
  );
  const setWallpaper = useCallback(
    (wallpaper: WallpaperVariant) =>
      update({ wallpaper: activeDesktopWallpaper(wallpaper) }),
    [update],
  );
  const setCustomWallpaper = useCallback(
    (entry: CustomOsWallpaper) => {
      if (!saveCustomOsWallpaper(entry)) return false;
      setCustomWallpaperState(entry);
      update({ wallpaper: "custom" });
      return true;
    },
    [update],
  );
  const clearCustomWallpaper = useCallback(() => {
    clearCustomOsWallpaper();
    setCustomWallpaperState(null);
    if (appearance.wallpaper === "custom") {
      update({ wallpaper: LANDSCAPE.id });
    }
  }, [appearance.wallpaper, update]);
  const setAdaptiveAccent = useCallback(
    (adaptiveAccent: boolean) => update({ adaptiveAccent }),
    [update],
  );

  const cycleWallpaper = useCallback(() => {
    const order: WallpaperVariant[] = [
      ...DESKTOP_SCENES.map((x) => x.id),
      "lakeshore",
      "daylight",
      "aurora",
      "sunset",
      "midnight",
      "ocean-glass",
      "violet-ribbon",
      "amber-dusk",
      ...(readCustomOsWallpaper()?.url ? (["custom"] as const) : []),
    ];
    const index = order.indexOf(appearance.wallpaper);
    setWallpaper(order[(index + 1) % order.length] ?? LANDSCAPE.id);
  }, [appearance.wallpaper, setWallpaper]);

  const resetLiquidGlass = useCallback(() => {
    update({
      liquidGlassStyle: "crystal",
      liquidGlassIntensity: "balanced",
      liquidGlassTuning: DEFAULT_LIQUID_GLASS_TUNING,
    });
  }, [update]);

  const [phase, setPhase] = useState(() => echoDayScene(new Date().getHours()));
  useEffect(() => {
    if (appearance.wallpaper !== "daycycle") return;
    const sync = () => setPhase(echoDayScene(new Date().getHours()));
    sync();
    const timer = window.setInterval(sync, 60_000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [appearance.wallpaper]);
  const wallpaperTone =
    appearance.theme === "theme-white" ? "snow" : "graphite";
  const adaptiveAccent = appearance.adaptiveAccent !== false;

  const liquidGlassVariables = useMemo(
    () =>
      ({
        ...liquidGlassCssVariables(appearance.liquidGlassTuning),
        ...(adaptiveAccent
          ? wallpaperAdaptiveCssVariables(appearance.wallpaper, wallpaperTone, {
              phase,
              custom: customWallpaper,
            })
          : {}),
      }) as CSSProperties,
    [
      adaptiveAccent,
      appearance.liquidGlassTuning,
      appearance.wallpaper,
      customWallpaper,
      phase,
      wallpaperTone,
    ],
  );
  const liquidGlassUsesNativeDefaults = isDefaultLiquidGlassTuning(
    appearance.liquidGlassTuning,
  );

  return {
    ...appearance,
    wallpaperPhase: appearance.wallpaper === "daycycle" ? phase : undefined,
    themeMode,
    setThemeMode,
    adaptiveAccent,
    setAdaptiveAccent,
    customWallpaper,
    setCustomWallpaper,
    clearCustomWallpaper,
    setTheme,
    toggleTheme,
    setLiquidGlassStyle,
    setLiquidGlassIntensity,
    patchLiquidGlassTuning,
    setWallpaper,
    cycleWallpaper,
    resetLiquidGlass,
    liquidGlassVariables,
    liquidGlassUsesNativeDefaults,
  };
}
