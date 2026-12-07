import { useCallback, useEffect, useState } from "react";

import {
  CUSTOM_WALLPAPER_KEY,
  readStoredCustomWallpaper,
  readStoredWallpaperId,
  WALLPAPER_KEY_V2,
  type WallpaperId,
} from "@/core/appearance/wallpapers";
import { swallow } from "@/core/utils/log";

/**
 * Appearance preferences:
 *
 *   - cornerScale: global multiplier on all radius tokens (0.5–1.5).
 *   - density: global base font size and spacing scale (relaxed–ultradense).
 *   - palette: global curated color palette (echo, ocean, forest, amber, violet, rose).
 *   - surfaceBackground: chrome backdrop mode across workspace & browser (clean, aurora, wallpaper).
 *   - backdropSoftness: frosted glass blur & scrim strength for wallpaper mode (crisp, balanced, soft).
 *   - wallpaperId & customWallpaper: unified backdrop selection synced across start page, desktop shell & settings.
 */

export type CornerScale = 0.5 | 0.75 | 1 | 1.25 | 1.5;
export type Density =
  | "relaxed"
  | "comfortable"
  | "compact"
  | "dense"
  | "ultradense";

export type Palette =
  | "echo"
  | "ocean"
  | "forest"
  | "amber"
  | "violet"
  | "rose";

export type SurfaceBackground = "clean" | "aurora" | "wallpaper";
export type BackdropSoftness = "crisp" | "balanced" | "soft";

export interface PaletteSwatchMeta {
  id: Palette;
  lightPrimary: string;
  lightSurface: string;
  darkPrimary: string;
  darkSurface: string;
}

export const PALETTE_OPTIONS: readonly PaletteSwatchMeta[] = [
  {
    id: "echo",
    lightPrimary: "#111317",
    lightSurface: "#eef0f3",
    darkPrimary: "#eef1f4",
    darkSurface: "#090a0c",
  },
  {
    id: "ocean",
    lightPrimary: "#1d4ed8",
    lightSurface: "#edf2f8",
    darkPrimary: "#60a5fa",
    darkSurface: "#0a1019",
  },
  {
    id: "forest",
    lightPrimary: "#156d49",
    lightSurface: "#edf4f0",
    darkPrimary: "#52d198",
    darkSurface: "#09120e",
  },
  {
    id: "amber",
    lightPrimary: "#9a5209",
    lightSurface: "#f5f0e8",
    darkPrimary: "#f2b454",
    darkSurface: "#130f0b",
  },
  {
    id: "violet",
    lightPrimary: "#5b3fd1",
    lightSurface: "#f1eff8",
    darkPrimary: "#b49cff",
    darkSurface: "#0e0b17",
  },
  {
    id: "rose",
    lightPrimary: "#b02a5b",
    lightSurface: "#f6eff2",
    darkPrimary: "#f48fb1",
    darkSurface: "#150b10",
  },
];

const CORNER_KEY = "echo-corner-scale";
const DENSITY_KEY = "echo-density";
const PALETTE_KEY = "echo-palette";
const SURFACE_BG_KEY = "echo-surface-background";
const BACKDROP_SOFTNESS_KEY = "echo-backdrop-softness";
/** Legacy key from the old custom-colour picker; cleared on load. */
const CUSTOM_COLOR_KEY = "echo-custom-color";
const APPEARANCE_CHANGE_EVENT = "echo:appearance-change";
export const APPEARANCE_QUICK_DIALOG_EVENT = "echo:open-appearance-dialog";

const DEFAULT_CORNER: CornerScale = 1;
const DEFAULT_DENSITY: Density = "comfortable";
const DEFAULT_PALETTE: Palette = "echo";
const DEFAULT_SURFACE_BG: SurfaceBackground = "clean";
const DEFAULT_BACKDROP_SOFTNESS: BackdropSoftness = "balanced";

const CORNER_SCALES: readonly CornerScale[] = [0.5, 0.75, 1, 1.25, 1.5];

/** CSS variables an older inline custom-colour picker may have left on <html>. */
const LEGACY_CUSTOM_PALETTE_VARS = [
  "--primary",
  "--primary-foreground",
  "--ring",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-ring",
  "--chart-1",
] as const;

const DENSITY_TOKENS: Record<
  Density,
  {
    baseFontSize: string;
    cardMinHeight: string;
    gap: string;
    headerPaddingX: string;
    headerPaddingY: string;
    pagePadding: string;
    panelPadding: string;
    rowPaddingX: string;
    rowPaddingY: string;
  }
> = {
  relaxed: {
    baseFontSize: "16px",
    rowPaddingY: "calc(var(--spacing) * 1.75)",
    rowPaddingX: "calc(var(--spacing) * 3)",
    gap: "calc(var(--spacing) * 5)",
    pagePadding: "calc(var(--spacing) * 5)",
    panelPadding: "calc(var(--spacing) * 5)",
    headerPaddingY: "calc(var(--spacing) * 3.5)",
    headerPaddingX: "calc(var(--spacing) * 5.5)",
    cardMinHeight: "204px",
  },
  comfortable: {
    baseFontSize: "15px",
    rowPaddingY: "calc(var(--spacing) * 1.5)",
    rowPaddingX: "calc(var(--spacing) * 2.5)",
    gap: "calc(var(--spacing) * 4)",
    pagePadding: "calc(var(--spacing) * 4)",
    panelPadding: "calc(var(--spacing) * 4)",
    headerPaddingY: "calc(var(--spacing) * 3)",
    headerPaddingX: "calc(var(--spacing) * 5)",
    cardMinHeight: "184px",
  },
  compact: {
    baseFontSize: "14px",
    rowPaddingY: "calc(var(--spacing) * 1.25)",
    rowPaddingX: "calc(var(--spacing) * 2)",
    gap: "calc(var(--spacing) * 3)",
    pagePadding: "calc(var(--spacing) * 3.5)",
    panelPadding: "calc(var(--spacing) * 3.5)",
    headerPaddingY: "calc(var(--spacing) * 2.5)",
    headerPaddingX: "calc(var(--spacing) * 4)",
    cardMinHeight: "168px",
  },
  dense: {
    baseFontSize: "13px",
    rowPaddingY: "calc(var(--spacing) * 1)",
    rowPaddingX: "calc(var(--spacing) * 1.75)",
    gap: "calc(var(--spacing) * 2.5)",
    pagePadding: "calc(var(--spacing) * 3)",
    panelPadding: "calc(var(--spacing) * 3)",
    headerPaddingY: "calc(var(--spacing) * 2)",
    headerPaddingX: "calc(var(--spacing) * 3.5)",
    cardMinHeight: "152px",
  },
  ultradense: {
    baseFontSize: "12.5px",
    rowPaddingY: "calc(var(--spacing) * 0.75)",
    rowPaddingX: "calc(var(--spacing) * 1.5)",
    gap: "calc(var(--spacing) * 2)",
    pagePadding: "calc(var(--spacing) * 2.5)",
    panelPadding: "calc(var(--spacing) * 2.5)",
    headerPaddingY: "calc(var(--spacing) * 1.75)",
    headerPaddingX: "calc(var(--spacing) * 3)",
    cardMinHeight: "136px",
  },
};

function readCorner(): CornerScale {
  if (typeof window === "undefined") return DEFAULT_CORNER;
  const raw = window.localStorage.getItem(CORNER_KEY);
  const parsed = raw != null ? Number(raw) : NaN;
  return CORNER_SCALES.find((item) => item === parsed) ?? DEFAULT_CORNER;
}

function isDensity(value: string | null): value is Density {
  return (
    value === "relaxed" ||
    value === "comfortable" ||
    value === "compact" ||
    value === "dense" ||
    value === "ultradense"
  );
}

function readDensity(): Density {
  if (typeof window === "undefined") return DEFAULT_DENSITY;
  const raw = window.localStorage.getItem(DENSITY_KEY);
  return isDensity(raw) ? raw : DEFAULT_DENSITY;
}

function isPalette(value: string | null): value is Palette {
  return PALETTE_OPTIONS.some((option) => option.id === value);
}

function readPalette(): Palette {
  if (typeof window === "undefined") return DEFAULT_PALETTE;
  try {
    const raw = window.localStorage.getItem(PALETTE_KEY);
    window.localStorage.removeItem(CUSTOM_COLOR_KEY);
    if (isPalette(raw)) return raw;
    if (raw !== null) {
      window.localStorage.setItem(PALETTE_KEY, DEFAULT_PALETTE);
    }
  } catch (error) {
    swallow(error, "storage");
  }
  return DEFAULT_PALETTE;
}

function isSurfaceBackground(value: string | null): value is SurfaceBackground {
  return value === "clean" || value === "aurora" || value === "wallpaper";
}

function readSurfaceBackground(): SurfaceBackground {
  if (typeof window === "undefined") return DEFAULT_SURFACE_BG;
  const raw = window.localStorage.getItem(SURFACE_BG_KEY);
  return isSurfaceBackground(raw) ? raw : DEFAULT_SURFACE_BG;
}

function isBackdropSoftness(value: string | null): value is BackdropSoftness {
  return value === "crisp" || value === "balanced" || value === "soft";
}

function readBackdropSoftness(): BackdropSoftness {
  if (typeof window === "undefined") return DEFAULT_BACKDROP_SOFTNESS;
  const raw = window.localStorage.getItem(BACKDROP_SOFTNESS_KEY);
  return isBackdropSoftness(raw) ? raw : DEFAULT_BACKDROP_SOFTNESS;
}

function applyPalette(palette: Palette) {
  const root = document.documentElement;
  if (palette === DEFAULT_PALETTE) delete root.dataset.theme;
  else root.dataset.theme = palette;
  for (const v of LEGACY_CUSTOM_PALETTE_VARS) root.style.removeProperty(v);
}

function applyCorner(scale: CornerScale) {
  const root = document.documentElement;
  root.style.setProperty("--corner-radius-scale", String(scale));
  root.dataset.cornerScale = String(scale);
}

function applyDensity(density: Density) {
  const root = document.documentElement;
  const tokens = DENSITY_TOKENS[density];
  root.style.setProperty("--density-base-font-size", tokens.baseFontSize);
  root.style.setProperty("--density-row-padding-y", tokens.rowPaddingY);
  root.style.setProperty("--density-row-padding-x", tokens.rowPaddingX);
  root.style.setProperty("--density-gap", tokens.gap);
  root.style.setProperty("--density-page-padding", tokens.pagePadding);
  root.style.setProperty("--density-panel-padding", tokens.panelPadding);
  root.style.setProperty("--density-header-padding-y", tokens.headerPaddingY);
  root.style.setProperty("--density-header-padding-x", tokens.headerPaddingX);
  root.style.setProperty("--density-card-min-height", tokens.cardMinHeight);
  if (density === DEFAULT_DENSITY) delete root.dataset.density;
  else root.dataset.density = density;
}

function applySurfaceBackground(mode: SurfaceBackground) {
  const root = document.documentElement;
  if (mode === DEFAULT_SURFACE_BG) delete root.dataset.surfaceBg;
  else root.dataset.surfaceBg = mode;
}

function applyBackdropSoftness(softness: BackdropSoftness) {
  const root = document.documentElement;
  if (softness === DEFAULT_BACKDROP_SOFTNESS) delete root.dataset.backdropSoftness;
  else root.dataset.backdropSoftness = softness;
}

function emitAppearanceChange() {
  window.dispatchEvent(new Event(APPEARANCE_CHANGE_EVENT));
}

export function openAppearanceDialog() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(APPEARANCE_QUICK_DIALOG_EVENT));
  }
}

export function useAppearance() {
  const [cornerScale, setCornerScaleState] =
    useState<CornerScale>(DEFAULT_CORNER);
  const [density, setDensityState] = useState<Density>(DEFAULT_DENSITY);
  const [palette, setPaletteState] = useState<Palette>(DEFAULT_PALETTE);
  const [surfaceBackground, setSurfaceBackgroundState] =
    useState<SurfaceBackground>(DEFAULT_SURFACE_BG);
  const [backdropSoftness, setBackdropSoftnessState] =
    useState<BackdropSoftness>(DEFAULT_BACKDROP_SOFTNESS);
  const [wallpaperId, setWallpaperIdState] = useState<WallpaperId>(() =>
    readStoredWallpaperId(),
  );
  const [customWallpaper, setCustomWallpaperState] = useState<string>(() =>
    readStoredCustomWallpaper(),
  );

  useEffect(() => {
    const syncFromStorage = () => {
      const c = readCorner();
      const d = readDensity();
      const p = readPalette();
      const sb = readSurfaceBackground();
      const bs = readBackdropSoftness();
      const wp = readStoredWallpaperId();
      const cw = readStoredCustomWallpaper();

      setCornerScaleState(c);
      setDensityState(d);
      setPaletteState(p);
      setSurfaceBackgroundState(sb);
      setBackdropSoftnessState(bs);
      setWallpaperIdState(wp);
      setCustomWallpaperState(cw);

      applyCorner(c);
      applyDensity(d);
      applyPalette(p);
      applySurfaceBackground(sb);
      applyBackdropSoftness(bs);
    };

    syncFromStorage();
    window.addEventListener(APPEARANCE_CHANGE_EVENT, syncFromStorage);
    window.addEventListener("storage", syncFromStorage);
    return () => {
      window.removeEventListener(APPEARANCE_CHANGE_EVENT, syncFromStorage);
      window.removeEventListener("storage", syncFromStorage);
    };
  }, []);

  const setCornerScale = useCallback((scale: CornerScale) => {
    setCornerScaleState(scale);
    applyCorner(scale);
    try {
      window.localStorage.setItem(CORNER_KEY, String(scale));
    } catch (error) {
      swallow(error, "storage");
    }
    emitAppearanceChange();
  }, []);

  const setDensity = useCallback((nextDensity: Density) => {
    setDensityState(nextDensity);
    applyDensity(nextDensity);
    try {
      window.localStorage.setItem(DENSITY_KEY, nextDensity);
    } catch (error) {
      swallow(error, "storage");
    }
    emitAppearanceChange();
  }, []);

  const setPalette = useCallback((nextPalette: Palette) => {
    setPaletteState(nextPalette);
    applyPalette(nextPalette);
    try {
      window.localStorage.setItem(PALETTE_KEY, nextPalette);
    } catch (error) {
      swallow(error, "storage");
    }
    emitAppearanceChange();
  }, []);

  const setSurfaceBackground = useCallback((nextMode: SurfaceBackground) => {
    setSurfaceBackgroundState(nextMode);
    applySurfaceBackground(nextMode);
    try {
      window.localStorage.setItem(SURFACE_BG_KEY, nextMode);
    } catch (error) {
      swallow(error, "storage");
    }
    emitAppearanceChange();
  }, []);

  const setBackdropSoftness = useCallback((nextSoftness: BackdropSoftness) => {
    setBackdropSoftnessState(nextSoftness);
    applyBackdropSoftness(nextSoftness);
    try {
      window.localStorage.setItem(BACKDROP_SOFTNESS_KEY, nextSoftness);
    } catch (error) {
      swallow(error, "storage");
    }
    emitAppearanceChange();
  }, []);

  const setWallpaperId = useCallback((nextId: WallpaperId) => {
    setWallpaperIdState(nextId);
    try {
      window.localStorage.setItem(WALLPAPER_KEY_V2, nextId);
    } catch (error) {
      swallow(error, "storage");
    }
    emitAppearanceChange();
  }, []);

  const saveCustomWallpaper = useCallback((dataUrl: string): boolean => {
    try {
      window.localStorage.setItem(CUSTOM_WALLPAPER_KEY, dataUrl);
      window.localStorage.setItem(WALLPAPER_KEY_V2, "custom");
      setCustomWallpaperState(dataUrl);
      setWallpaperIdState("custom");
      emitAppearanceChange();
      return true;
    } catch (error) {
      swallow(error, "storage");
      return false;
    }
  }, []);

  const clearCustomWallpaper = useCallback(() => {
    try {
      window.localStorage.removeItem(CUSTOM_WALLPAPER_KEY);
      const current = readStoredWallpaperId();
      if (current === "custom") {
        window.localStorage.setItem(WALLPAPER_KEY_V2, "echo-cosmos");
        setWallpaperIdState("echo-cosmos");
      }
      setCustomWallpaperState("");
      emitAppearanceChange();
    } catch (error) {
      swallow(error, "storage");
    }
  }, []);

  return {
    cornerScale,
    density,
    palette,
    surfaceBackground,
    backdropSoftness,
    wallpaperId,
    customWallpaper,
    setCornerScale,
    setDensity,
    setPalette,
    setSurfaceBackground,
    setBackdropSoftness,
    setWallpaperId,
    saveCustomWallpaper,
    clearCustomWallpaper,
  };
}

/** Mount once at app root to hydrate appearance from storage before first paint. */
export function AppearanceBootstrap() {
  useAppearance();
  return null;
}
