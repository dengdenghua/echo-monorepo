/**
 * Shared desktop wallpaper URLs.
 *
 * The original ECHO palette wallpapers are drawn by
 * scripts/generate-echo-wallpaper.mjs: 轨道 (orbit, the
 * default "Echo" ripples), 极光 (aurora), 日落 (sunset) and 午夜 (midnight).
 * The renderer uses the WebP variants (2560 wide, 3840 for high-DPI panels)
 * through a shared srcset; the default also has a 2560-wide JPEG for the
 * native liquid-glass addon, which loads the path directly and decodes it
 * outside the renderer.
 *
 * The 雪白 (snow) desktop uses the snow variant of the same composition; the
 * graphite and neural-glass desktops and the lock screen use the graphite one.
 *
 * The added image wallpapers retain their original resolution and appearance
 * in both tones. Regenerate the original set with the script above.
 */

import { createContext, useContext } from "react";
import type { DesktopWallpaperVariant } from "@/types/liquid-glass-surfaces";
import {
  buildAdaptivePaletteFromHex,
  readCustomOsWallpaper,
} from "./custom-wallpaper";

export type { DesktopWallpaperVariant };

export type DesktopWallpaperTone = "graphite" | "snow";

export type WallpaperAdaptivePalette = Readonly<{
  accent: string;
  accentSoft: string;
  glassRim: string;
  glow: string;
  label: string;
}>;

const WALLPAPER_PALETTES: Record<
  DesktopWallpaperVariant,
  { graphite: WallpaperAdaptivePalette; snow: WallpaperAdaptivePalette }
> = {
  orbit: {
    graphite: {
      accent: "#38bdf8",
      accentSoft: "rgba(56, 189, 248, 0.18)",
      glassRim: "rgba(125, 211, 252, 0.34)",
      glow: "rgba(14, 165, 233, 0.24)",
      label: "轨道天青",
    },
    snow: {
      accent: "#0284c7",
      accentSoft: "rgba(2, 132, 199, 0.14)",
      glassRim: "rgba(56, 189, 248, 0.28)",
      glow: "rgba(14, 165, 233, 0.16)",
      label: "晴空天青",
    },
  },
  lakeshore: {
    graphite: {
      accent: "#2dd4bf",
      accentSoft: "rgba(45, 212, 191, 0.18)",
      glassRim: "rgba(94, 234, 212, 0.32)",
      glow: "rgba(20, 184, 166, 0.22)",
      label: "湖畔松绿",
    },
    snow: {
      accent: "#0d9488",
      accentSoft: "rgba(13, 148, 136, 0.14)",
      glassRim: "rgba(45, 212, 191, 0.28)",
      glow: "rgba(20, 184, 166, 0.16)",
      label: "湖岸碧青",
    },
  },
  daylight: {
    graphite: {
      accent: "#60a5fa",
      accentSoft: "rgba(96, 165, 250, 0.18)",
      glassRim: "rgba(147, 197, 253, 0.34)",
      glow: "rgba(59, 130, 246, 0.22)",
      label: "晨光钴蓝",
    },
    snow: {
      accent: "#2563eb",
      accentSoft: "rgba(37, 99, 235, 0.13)",
      glassRim: "rgba(96, 165, 250, 0.28)",
      glow: "rgba(59, 130, 246, 0.16)",
      label: "日光浅蓝",
    },
  },
  aurora: {
    graphite: {
      accent: "#34d399",
      accentSoft: "rgba(52, 211, 153, 0.18)",
      glassRim: "rgba(110, 231, 183, 0.32)",
      glow: "rgba(16, 185, 129, 0.22)",
      label: "极光翡翠",
    },
    snow: {
      accent: "#059669",
      accentSoft: "rgba(5, 150, 105, 0.14)",
      glassRim: "rgba(52, 211, 153, 0.28)",
      glow: "rgba(16, 185, 129, 0.16)",
      label: "冰原翠绿",
    },
  },
  sunset: {
    graphite: {
      accent: "#fb923c",
      accentSoft: "rgba(251, 146, 60, 0.18)",
      glassRim: "rgba(253, 186, 116, 0.34)",
      glow: "rgba(249, 115, 22, 0.22)",
      label: "暮霞琥珀",
    },
    snow: {
      accent: "#ea580c",
      accentSoft: "rgba(234, 88, 12, 0.13)",
      glassRim: "rgba(251, 146, 60, 0.28)",
      glow: "rgba(249, 115, 22, 0.16)",
      label: "暖阳橙金",
    },
  },
  midnight: {
    graphite: {
      accent: "#818cf8",
      accentSoft: "rgba(129, 140, 248, 0.18)",
      glassRim: "rgba(165, 180, 252, 0.32)",
      glow: "rgba(99, 102, 241, 0.24)",
      label: "午夜星靛",
    },
    snow: {
      accent: "#4f46e5",
      accentSoft: "rgba(79, 70, 229, 0.13)",
      glassRim: "rgba(129, 140, 248, 0.26)",
      glow: "rgba(99, 102, 241, 0.16)",
      label: "深空靛蓝",
    },
  },
  "ocean-glass": {
    graphite: {
      accent: "#22d3ee",
      accentSoft: "rgba(34, 211, 238, 0.18)",
      glassRim: "rgba(103, 232, 249, 0.34)",
      glow: "rgba(6, 182, 212, 0.22)",
      label: "琉璃海青",
    },
    snow: {
      accent: "#0891b2",
      accentSoft: "rgba(8, 145, 178, 0.14)",
      glassRim: "rgba(34, 211, 238, 0.28)",
      glow: "rgba(6, 182, 212, 0.16)",
      label: "浅海晶蓝",
    },
  },
  "violet-ribbon": {
    graphite: {
      accent: "#c084fc",
      accentSoft: "rgba(192, 132, 252, 0.18)",
      glassRim: "rgba(216, 180, 254, 0.34)",
      glow: "rgba(168, 85, 247, 0.22)",
      label: "暮紫丝带",
    },
    snow: {
      accent: "#9333ea",
      accentSoft: "rgba(147, 51, 234, 0.13)",
      glassRim: "rgba(192, 132, 252, 0.28)",
      glow: "rgba(168, 85, 247, 0.16)",
      label: "淡紫晶彩",
    },
  },
  "amber-dusk": {
    graphite: {
      accent: "#fbbf24",
      accentSoft: "rgba(251, 191, 36, 0.18)",
      glassRim: "rgba(252, 211, 77, 0.32)",
      glow: "rgba(245, 158, 11, 0.22)",
      label: "鎏金暮色",
    },
    snow: {
      accent: "#d97706",
      accentSoft: "rgba(217, 119, 6, 0.13)",
      glassRim: "rgba(251, 191, 36, 0.26)",
      glow: "rgba(245, 158, 11, 0.16)",
      label: "暖金浅辉",
    },
  },
  custom: {
    graphite: {
      accent: "#38bdf8",
      accentSoft: "rgba(56, 189, 248, 0.18)",
      glassRim: "rgba(125, 211, 252, 0.34)",
      glow: "rgba(14, 165, 233, 0.24)",
      label: "自定义主色",
    },
    snow: {
      accent: "#0284c7",
      accentSoft: "rgba(2, 132, 199, 0.14)",
      glassRim: "rgba(56, 189, 248, 0.28)",
      glow: "rgba(14, 165, 233, 0.16)",
      label: "自定义浅辉",
    },
  },
};

export function getWallpaperAdaptivePalette(
  variant: DesktopWallpaperVariant = "orbit",
  tone: DesktopWallpaperTone = "graphite",
): WallpaperAdaptivePalette {
  if (variant === "custom") {
    const custom = readCustomOsWallpaper();
    if (custom?.accent) {
      return buildAdaptivePaletteFromHex(
        custom.accent,
        tone,
        custom.label || "自定义主色",
      );
    }
  }
  const entry = WALLPAPER_PALETTES[variant] ?? WALLPAPER_PALETTES.orbit;
  return tone === "snow" ? entry.snow : entry.graphite;
}

export function wallpaperAdaptiveCssVariables(
  variant: DesktopWallpaperVariant = "orbit",
  tone: DesktopWallpaperTone = "graphite",
): Record<string, string> {
  const palette = getWallpaperAdaptivePalette(variant, tone);
  return {
    "--echo-wallpaper-accent": palette.accent,
    "--echo-wallpaper-accent-soft": palette.accentSoft,
    "--echo-wallpaper-rim": palette.glassRim,
    "--echo-wallpaper-glow": palette.glow,
  };
}

const CUSTOM_WALLPAPERS: Partial<Record<DesktopWallpaperVariant, string>> = {
  lakeshore: "/echo/wallpaper-lakeshore.webp",
  daylight: "/echo/wallpaper-daylight.webp",
  "ocean-glass": "/echo/wallpaper-ocean-glass.webp",
  "violet-ribbon": "/echo/wallpaper-violet-ribbon.webp",
  "amber-dusk": "/echo/wallpaper-amber-dusk.webp",
};

const WALLPAPER_STEMS: Partial<
  Record<DesktopWallpaperVariant, Readonly<{ graphite: string; snow: string }>>
> = {
  orbit: {
    graphite: "/echo/wallpaper-echo",
    snow: "/echo/wallpaper-echo-snow",
  },
  aurora: {
    graphite: "/echo/wallpaper-aurora",
    snow: "/echo/wallpaper-aurora-snow",
  },
  sunset: {
    graphite: "/echo/wallpaper-sunset",
    snow: "/echo/wallpaper-sunset-snow",
  },
  midnight: {
    graphite: "/echo/wallpaper-midnight",
    snow: "/echo/wallpaper-midnight-snow",
  },
};

function wallpaperBase(
  tone: DesktopWallpaperTone,
  variant: DesktopWallpaperVariant,
): string {
  const stems = WALLPAPER_STEMS[variant] ?? WALLPAPER_STEMS.orbit!;
  return tone === "snow" ? stems.snow : stems.graphite;
}

export type DesktopWallpaperSources = Readonly<{
  url: string;
  srcSet: string;
  sizes: string;
}>;

export function desktopWallpaperSources(
  tone: DesktopWallpaperTone,
  variant: DesktopWallpaperVariant = "orbit",
): DesktopWallpaperSources {
  if (variant === "custom") {
    const customWp = readCustomOsWallpaper();
    if (customWp?.url) {
      return { url: customWp.url, srcSet: "", sizes: "100vw" };
    }
    return {
      url: CUSTOM_WALLPAPERS.lakeshore ?? "/echo/wallpaper-lakeshore.webp",
      srcSet: "",
      sizes: "100vw",
    };
  }
  const custom = CUSTOM_WALLPAPERS[variant];
  if (custom) {
    return { url: custom, srcSet: "", sizes: "100vw" };
  }
  const base = wallpaperBase(tone, variant);
  return {
    // Primary source: 2560 wide, matches the common full-screen desktop case.
    url: `${base}-2560.webp`,
    // Candidate set for <img srcSet>; browsers pick by viewport width.
    srcSet: [`${base}-2560.webp 2560w`, `${base}-3840.webp 3840w`].join(", "),
    // The wallpaper always fills the window.
    sizes: "100vw",
  };
}

export function desktopWallpaperThumbUrl(
  tone: DesktopWallpaperTone,
  variant: DesktopWallpaperVariant = "orbit",
): string {
  if (variant === "custom") {
    return (
      readCustomOsWallpaper()?.url || "/echo/thumbs/wallpaper-lakeshore-thumb.webp"
    );
  }
  if (CUSTOM_WALLPAPERS[variant]) {
    return `/echo/thumbs/wallpaper-${variant}-thumb.webp`;
  }
  const stem = wallpaperBase(tone, variant).split("/").pop() || "wallpaper-echo";
  return `/echo/thumbs/${stem}-thumb.webp`;
}

const GRAPHITE = desktopWallpaperSources("graphite");

/** Primary source: 2560 wide, matches the common full-screen desktop case. */
export const DESKTOP_WALLPAPER_URL = GRAPHITE.url;

/** Candidate set for <img srcSet>; browsers pick by viewport width. */
export const DESKTOP_WALLPAPER_SRCSET = GRAPHITE.srcSet;

/** The wallpaper always fills the window. */
export const DESKTOP_WALLPAPER_SIZES = GRAPHITE.sizes;

/** The desktop provides its theme's tone; everything else stays graphite. */
export const DesktopWallpaperToneContext =
  createContext<DesktopWallpaperTone>("graphite");

/** The desktop provides the chosen wallpaper; everything else shows 轨道. */
export const DesktopWallpaperVariantContext =
  createContext<DesktopWallpaperVariant>("orbit");

const decodedWallpaperUrls = new Set<string>();
const inFlightWallpaperPreloads = new Map<string, Promise<void>>();

export function isWallpaperDecoded(url: string): boolean {
  return Boolean(url) && (url.startsWith("data:") || decodedWallpaperUrls.has(url));
}

/**
 * Fetch and decode a wallpaper URL once, deduplicating concurrent requests and
 * resolving cleanly on timeout or error so UI crossfades never stall.
 */
export function preloadWallpaperImage(url: string): Promise<void> {
  if (
    !url ||
    url.startsWith("data:") ||
    decodedWallpaperUrls.has(url) ||
    typeof window === "undefined" ||
    typeof Image === "undefined" ||
    import.meta.env.MODE === "test"
  ) {
    if (url) decodedWallpaperUrls.add(url);
    return Promise.resolve();
  }
  const existing = inFlightWallpaperPreloads.get(url);
  if (existing) return existing;

  const task = new Promise<void>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      inFlightWallpaperPreloads.delete(url);
      if (ok) decodedWallpaperUrls.add(url);
      resolve();
    };
    const timeoutId = window.setTimeout(() => finish(false), 15000);
    img.onload = () => {
      if (typeof img.decode === "function") {
        void img
          .decode()
          .then(() => finish(true))
          .catch(() => finish(true));
      } else {
        finish(true);
      }
    };
    img.onerror = () => finish(false);
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      finish(true);
    }
  });
  inFlightWallpaperPreloads.set(url, task);
  return task;
}

/**
 * Gently warm only the active wallpaper's opposite tone during idle so theme
 * toggles never flicker without saturating HTTP/1.1 connection pools at boot.
 */
export function preloadDesktopWallpapers(
  variant: DesktopWallpaperVariant = "orbit",
): void {
  if (
    typeof window === "undefined" ||
    typeof Image === "undefined" ||
    import.meta.env.MODE === "test"
  ) {
    return;
  }
  const snowUrl = desktopWallpaperSources("snow", variant).url;
  const graphiteUrl = desktopWallpaperSources("graphite", variant).url;
  void preloadWallpaperImage(graphiteUrl);
  if (snowUrl !== graphiteUrl) {
    void preloadWallpaperImage(snowUrl);
  }
}

export function useDesktopWallpaperSources(): DesktopWallpaperSources {
  return desktopWallpaperSources(
    useContext(DesktopWallpaperToneContext),
    useContext(DesktopWallpaperVariantContext),
  );
}
