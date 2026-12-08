import { useEffect, useState, type RefObject } from "react";
import {
  adjustAccentForTone,
  extractDominantAccentFromCanvas,
  parseHexRgb,
  readCustomOsWallpaper,
} from "@/appliance/custom-wallpaper";
import type { TVAmbienceMode } from "@/core/tv/preferences";

export type TVGlassTone = "dark" | "medium" | "bright";

export type TVAdaptiveGlassResult = {
  tone: TVGlassTone;
  luminance: number;
  vars: Record<string, string>;
};

export const WALLPAPER_BASE_LUMINANCE: Record<string, number> = {
  orbit: 0.14,
  coast: 0.24,
  ocean: 0.36,
  alpine: 0.48,
  beach: 0.74,
  lake: 0.80,
  shared: 0.45,
  custom: 0.38,
};

export const WALLPAPER_BASE_ACCENT: Record<string, string> = {
  orbit: "#818cf8",
  coast: "#fb923c",
  ocean: "#22d3ee",
  alpine: "#60a5fa",
  beach: "#2dd4bf",
  lake: "#38bdf8",
  shared: "#38bdf8",
  custom: "#38bdf8",
};

const imageLuminanceCache = new Map<string, number>();
const imageAccentCache = new Map<string, string>();

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function isJsdomEnvironment(): boolean {
  return (
    typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent || "")
  );
}

/**
 * Estimates scene luminance from wallpaper baseline, ambient room mode, and
 * picture brightness setting without touching DOM APIs.
 */
export function estimateWallpaperLuminance(
  wallpaper: string,
  ambience: TVAmbienceMode = "normal",
  pictureBrightness = 100,
): number {
  const base = WALLPAPER_BASE_LUMINANCE[wallpaper] ?? 0.32;
  const ambienceFactor =
    ambience === "cinema" ? 0.72 : ambience === "night" ? 0.85 : 1;
  const brightFactor = clamp(pictureBrightness / 100, 0.5, 1.4);
  return clamp(base * ambienceFactor * brightFactor, 0.06, 0.96);
}

/**
 * Converts scalar backdrop luminance into Apple-style calm smoked optical
 * tokens. Brightness stays strictly below 1.00 across every scene so Liquid
 * Glass never washes out or over-brightens.
 */
export function computeAdaptiveGlassTokens(
  luminance: number,
  accentHex = "#38bdf8",
): TVAdaptiveGlassResult {
  const clampedLum = clamp(luminance, 0.06, 0.96);
  const t = clamp((clampedLum - 0.15) / 0.7, 0, 1);
  const tone: TVGlassTone =
    clampedLum < 0.34 ? "dark" : clampedLum < 0.62 ? "medium" : "bright";
  const [ar, ag, ab] = adjustAccentForTone(
    accentHex,
    tone === "bright" ? "snow" : "graphite",
  );
  const resolvedHex = `#${[ar, ag, ab]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;

  return {
    tone,
    luminance: clampedLum,
    vars: {
      "--tv-lg-bright": lerp(0.85, 0.64, t).toFixed(3),
      "--tv-lg-sat": `${Math.round(lerp(136, 122, t))}%`,
      "--tv-lg-tint-alpha": lerp(0.3, 0.56, t).toFixed(3),
      "--tv-lg-tint-light-alpha": lerp(0.24, 0.5, t).toFixed(3),
      "--tv-lg-clear-bright": lerp(0.9, 0.7, t).toFixed(3),
      "--tv-lg-clear-alpha": lerp(0.22, 0.46, t).toFixed(3),
      "--tv-lg-edge-hi": lerp(0.44, 0.68, t).toFixed(3),
      "--tv-lg-sheen-top": lerp(0.042, 0.022, t).toFixed(3),
      "--tv-accent": resolvedHex,
      "--tv-accent-soft": `rgba(${ar}, ${ag}, ${ab}, 0.22)`,
      "--tv-accent-rim": `rgba(${ar}, ${ag}, ${ab}, 0.48)`,
      "--tv-accent-glow": `rgba(${ar}, ${ag}, ${ab}, 0.28)`,
    },
  };
}

function measureCanvasRegionLuminance(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
): number {
  ctx.drawImage(source, 0, 0, 16, 9);
  const data = ctx.getImageData(0, 0, 16, 9).data;
  let totalSum = 0;
  let totalCount = 0;
  let overlaySum = 0;
  let overlayCount = 0;

  for (let y = 0; y < 9; y++) {
    for (let x = 0; x < 16; x++) {
      const i = (y * 16 + x) * 4;
      const r = data[i]! / 255;
      const g = data[i + 1]! / 255;
      const b = data[i + 2]! / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      totalSum += lum;
      totalCount++;
      // Weight the right drawer (x >= 10) and bottom sheet (y >= 5) regions heavily.
      if (x >= 10 || y >= 5) {
        overlaySum += lum;
        overlayCount++;
      }
    }
  }

  const fullAvg = totalCount > 0 ? totalSum / totalCount : 0.3;
  const overlayAvg = overlayCount > 0 ? overlaySum / overlayCount : fullAvg;
  return clamp(overlayAvg * 0.65 + fullAvg * 0.35, 0.06, 0.96);
}

/**
 * Samples active wallpaper and playing video frames into adaptive smoked glass
 * legibility CSS custom properties.
 */
export function useTVAdaptiveGlass({
  wallpaper,
  wallpaperUrl,
  ambience,
  pictureBrightness,
  isPlaying,
  shellRef,
}: {
  wallpaper: string;
  wallpaperUrl: string | null;
  ambience: TVAmbienceMode;
  pictureBrightness: number;
  isPlaying: boolean;
  shellRef: RefObject<HTMLElement | null>;
}): TVAdaptiveGlassResult {
  const baseline = estimateWallpaperLuminance(
    wallpaper,
    ambience,
    pictureBrightness,
  );
  const [measuredBase, setMeasuredBase] = useState<number | null>(null);
  const [measuredAccent, setMeasuredAccent] = useState<string | null>(null);
  const [videoLuminance, setVideoLuminance] = useState<number | null>(null);

  useEffect(() => {
    setMeasuredBase(null);
    setMeasuredAccent(null);
    if (!wallpaperUrl || typeof window === "undefined" || isJsdomEnvironment()) {
      return;
    }

    const cached = imageLuminanceCache.get(wallpaperUrl);
    const cachedAccent = imageAccentCache.get(wallpaperUrl);
    if (cached !== undefined) {
      setMeasuredBase(cached);
      if (cachedAccent) setMeasuredAccent(cachedAccent);
      return;
    }

    let cancelled = false;
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (cancelled) return;
        try {
          const canvas = document.createElement("canvas");
          canvas.width = 16;
          canvas.height = 9;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;
          const rawLum = measureCanvasRegionLuminance(ctx, img);
          const dominant = extractDominantAccentFromCanvas(ctx, 16, 9);
          imageLuminanceCache.set(wallpaperUrl, rawLum);
          imageAccentCache.set(wallpaperUrl, dominant.hex);
          setMeasuredBase(rawLum);
          setMeasuredAccent(dominant.hex);
        } catch {
          // Cross-origin canvas read blocked; keep analytical estimate.
        }
      };
      img.src = wallpaperUrl;
    } catch {
      // Ignore image setup issues.
    }

    return () => {
      cancelled = true;
    };
  }, [wallpaperUrl]);

  useEffect(() => {
    if (!isPlaying || typeof window === "undefined" || isJsdomEnvironment()) {
      setVideoLuminance(null);
      return;
    }

    let canvas: HTMLCanvasElement | null = null;
    let ctx: CanvasRenderingContext2D | null = null;

    const sampleVideo = () => {
      if (document.hidden) return;
      const video = shellRef.current?.querySelector<HTMLVideoElement>(
        ".tv-player video",
      );
      if (!video || video.readyState < 2 || video.videoWidth <= 0) return;
      try {
        if (!canvas) {
          canvas = document.createElement("canvas");
          canvas.width = 16;
          canvas.height = 9;
          ctx = canvas.getContext("2d", { willReadFrequently: true });
        }
        if (!ctx) return;
        const lum = measureCanvasRegionLuminance(ctx, video);
        setVideoLuminance(lum);
      } catch {
        // Ignore CORS-tainted video sampling.
      }
    };

    const timer = window.setInterval(sampleVideo, 750);
    return () => {
      window.clearInterval(timer);
      setVideoLuminance(null);
    };
  }, [isPlaying, shellRef]);

  const rawLuminance =
    videoLuminance ??
    (measuredBase !== null
      ? clamp(
          measuredBase *
            (ambience === "cinema" ? 0.72 : ambience === "night" ? 0.85 : 1) *
            clamp(pictureBrightness / 100, 0.5, 1.4),
          0.06,
          0.96,
        )
      : baseline);

  const customAccent =
    wallpaper === "custom" || wallpaper === "shared"
      ? readCustomOsWallpaper()?.accent
      : undefined;
  const baseAccent =
    WALLPAPER_BASE_ACCENT[wallpaper] ??
    (customAccent && parseHexRgb(customAccent) ? customAccent : "#38bdf8");
  const resolvedAccent =
    measuredAccent ??
    (customAccent && parseHexRgb(customAccent) ? customAccent : baseAccent);

  return computeAdaptiveGlassTokens(rawLuminance, resolvedAccent);
}
