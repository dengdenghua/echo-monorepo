import { swallow } from "@/core/utils/log";

export const WALLPAPER_KEY_V2 = "echo.browser.start.wallpaper.v2";
export const WALLPAPER_KEY_LEGACY = "echo.browser.start.wallpaper.v1";
export const CUSTOM_WALLPAPER_KEY = "echo.browser.start.custom-wallpaper.v1";
export const LEGACY_DESKTOP_BACKDROP_KEY = "echo:browser:desktop-backdrop";

export type BuiltinWallpaperId =
  | "echo-cosmos"
  | "theme-minimal"
  | "ocean"
  | "forest"
  | "sky"
  | "aurora"
  | "nocturne"
  | "ember"
  | "mist"
  | "clear";

export type WallpaperId = BuiltinWallpaperId | "custom";
export type WallpaperTone = "dark" | "light" | "adaptive";
export type WallpaperKind = "cosmos" | "theme" | "image";

export interface WallpaperOption {
  id: WallpaperId;
  kind: WallpaperKind;
  tone: WallpaperTone;
  url?: string;
}

export const WALLPAPER_CATALOG: readonly WallpaperOption[] = [
  { id: "echo-cosmos", kind: "cosmos", tone: "dark" },
  { id: "theme-minimal", kind: "theme", tone: "adaptive" },
  {
    id: "ocean",
    kind: "image",
    tone: "dark",
    url: "/images/browser-wallpapers/milky-way-ocean.webp",
  },
  {
    id: "forest",
    kind: "image",
    tone: "dark",
    url: "/images/browser-wallpapers/forest-calm.webp",
  },
  {
    id: "sky",
    kind: "image",
    tone: "light",
    url: "/images/browser-wallpapers/sky-studio.webp",
  },
  {
    id: "aurora",
    kind: "image",
    tone: "dark",
    url: "/images/browser-wallpapers/aurora-lab.webp",
  },
  {
    id: "nocturne",
    kind: "image",
    tone: "dark",
    url: "/images/browser-wallpapers/focus-nocturne.webp",
  },
  {
    id: "ember",
    kind: "image",
    tone: "dark",
    url: "/images/browser-wallpapers/ember-dusk.webp",
  },
  {
    id: "mist",
    kind: "image",
    tone: "light",
    url: "/images/browser-wallpapers/mist-glass.webp",
  },
  {
    id: "clear",
    kind: "image",
    tone: "light",
    url: "/images/browser-wallpapers/clear-productivity.webp",
  },
];

const LEGACY_BACKDROP_MAP: Record<string, WallpaperId> = {
  palette: "theme-minimal",
  "theme-mist": "mist",
  "theme-focus": "nocturne",
  "theme-clear": "clear",
  "wallpaper-sky": "sky",
  "wallpaper-clear-sky": "clear",
  "wallpaper-forest": "forest",
  "wallpaper-ember": "ember",
};

const ALLOWED_WALLPAPER_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const MAX_WALLPAPER_BYTES = 2 * 1024 * 1024;

export type WallpaperUploadErrorCode =
  | "invalid_type"
  | "too_large"
  | "read_failed"
  | "decode_failed"
  | "quota_exceeded";

export type WallpaperUploadResult =
  | { ok: true; dataUrl: string }
  | { ok: false; code: WallpaperUploadErrorCode };

export function isWallpaperId(value: string | null): value is WallpaperId {
  if (!value) return false;
  if (value === "custom") return true;
  return WALLPAPER_CATALOG.some((item) => item.id === value);
}

export function normalizeLegacyBackdropId(value: string | null): WallpaperId | null {
  if (!value) return null;
  if (isWallpaperId(value)) return value;
  return LEGACY_BACKDROP_MAP[value] ?? null;
}

export function readStoredCustomWallpaper(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(CUSTOM_WALLPAPER_KEY) || "";
  } catch (error) {
    swallow(error, "storage");
    return "";
  }
}

export function readStoredWallpaperId(): WallpaperId {
  if (typeof window === "undefined") return "echo-cosmos";
  try {
    const custom = window.localStorage.getItem(CUSTOM_WALLPAPER_KEY);
    const v2 = window.localStorage.getItem(WALLPAPER_KEY_V2);
    if (isWallpaperId(v2)) {
      if (v2 === "custom" && !custom) return "echo-cosmos";
      return v2;
    }
    const v1 = window.localStorage.getItem(WALLPAPER_KEY_LEGACY);
    if (v1 === "custom" && custom) return "custom";
    const legacyDesktop = window.localStorage.getItem(
      LEGACY_DESKTOP_BACKDROP_KEY,
    );
    const mappedLegacy = normalizeLegacyBackdropId(legacyDesktop);
    if (mappedLegacy) return mappedLegacy;
  } catch (error) {
    swallow(error, "storage");
  }
  return "echo-cosmos";
}

export function listWallpaperOptions(customWallpaper: string): WallpaperOption[] {
  if (!customWallpaper) return [...WALLPAPER_CATALOG];
  return [
    ...WALLPAPER_CATALOG,
    { id: "custom", kind: "image", tone: "dark", url: customWallpaper },
  ];
}

export function resolveWallpaperOption(
  id: WallpaperId,
  customWallpaper: string,
): WallpaperOption {
  const options = listWallpaperOptions(customWallpaper);
  return options.find((item) => item.id === id) ?? WALLPAPER_CATALOG[0]!;
}

export function validateAndReadWallpaperFile(
  file: File,
): Promise<WallpaperUploadResult> {
  if (!ALLOWED_WALLPAPER_TYPES.has(file.type)) {
    return Promise.resolve({ ok: false, code: "invalid_type" });
  }
  if (file.size > MAX_WALLPAPER_BYTES) {
    return Promise.resolve({ ok: false, code: "too_large" });
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => {
      resolve({ ok: false, code: "read_failed" });
    };
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      if (!dataUrl) {
        resolve({ ok: false, code: "read_failed" });
        return;
      }
      const img = new Image();
      img.onerror = () => {
        resolve({ ok: false, code: "decode_failed" });
      };
      img.onload = () => {
        resolve({ ok: true, dataUrl });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
