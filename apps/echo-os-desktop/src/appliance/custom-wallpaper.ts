export const CUSTOM_OS_WALLPAPER_KEY = "echo:os-custom-wallpaper";
export const OS_APPEARANCE_CHANGE_EVENT = "echo-desktop-appearance-change";

export interface CustomOsWallpaper {
  url: string;
  label: string;
  accent?: string;
  luminance?: number;
}

const ALLOWED_WALLPAPER_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const MAX_DIMENSION = 3840;
const MAX_DATA_URL_CHARS = 3_200_000;

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  );
}

export function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function adjustAccentForTone(
  hex: string,
  tone: "graphite" | "snow",
): [number, number, number] {
  const rgb = parseHexRgb(hex) ?? [56, 189, 248];
  const [r, g, b] = rgb;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (tone === "graphite" && lum < 0.42) {
    const lift = Math.min(0.6, (0.48 - lum) * 1.15);
    return [
      clampByte(r + (255 - r) * lift),
      clampByte(g + (255 - g) * lift),
      clampByte(b + (255 - b) * lift),
    ];
  }
  if (tone === "snow" && lum > 0.52) {
    const scale = Math.max(0.45, 0.48 / Math.max(0.05, lum));
    return [clampByte(r * scale), clampByte(g * scale), clampByte(b * scale)];
  }
  return [r, g, b];
}

export function buildAdaptivePaletteFromHex(
  hex: string,
  tone: "graphite" | "snow",
  label = "自定义主色",
) {
  const [r, g, b] = adjustAccentForTone(hex, tone);
  const accent = rgbToHex(r, g, b);
  return {
    accent,
    accentSoft: `rgba(${r}, ${g}, ${b}, ${tone === "snow" ? "0.14" : "0.18"})`,
    glassRim: `rgba(${r}, ${g}, ${b}, ${tone === "snow" ? "0.28" : "0.34"})`,
    glow: `rgba(${r}, ${g}, ${b}, ${tone === "snow" ? "0.16" : "0.22"})`,
    label,
  };
}

/**
 * Extracts a saturation-weighted dominant accent hex color from an already
 * drawn 2D canvas region.
 */
export function extractDominantAccentFromCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): { hex: string; luminance: number } {
  const data = ctx.getImageData(0, 0, width, height).data;
  let weightedR = 0;
  let weightedG = 0;
  let weightedB = 0;
  let weightSum = 0;
  let lumSum = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const a = data[i + 3]!;
    if (a < 128) continue;

    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    const delta = max - min;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    lumSum += lum;
    count++;

    if (delta < 0.08 || lum < 0.08 || lum > 0.94) continue;
    const sat = max > 0 ? delta / max : 0;
    const balance = 1 - Math.abs(lum - 0.5) * 1.4;
    const w = Math.max(0.05, sat * sat * Math.max(0.2, balance));
    weightedR += r * w;
    weightedG += g * w;
    weightedB += b * w;
    weightSum += w;
  }

  const luminance = count > 0 ? lumSum / count : 0.35;
  if (weightSum <= 0.01) {
    return { hex: "#38bdf8", luminance };
  }
  return {
    hex: rgbToHex(
      weightedR / weightSum,
      weightedG / weightSum,
      weightedB / weightSum,
    ),
    luminance,
  };
}

export function readCustomOsWallpaper(): CustomOsWallpaper | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CUSTOM_OS_WALLPAPER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomOsWallpaper>;
    if (typeof parsed.url !== "string" || !parsed.url.trim()) return null;
    return {
      url: parsed.url.trim(),
      label:
        typeof parsed.label === "string" && parsed.label.trim()
          ? parsed.label.trim()
          : "自定义壁纸",
      accent:
        typeof parsed.accent === "string" && parseHexRgb(parsed.accent)
          ? parsed.accent
          : undefined,
      luminance:
        typeof parsed.luminance === "number" &&
        Number.isFinite(parsed.luminance)
          ? parsed.luminance
          : undefined,
    };
  } catch {
    return null;
  }
}

export function saveCustomOsWallpaper(wallpaper: CustomOsWallpaper): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(
      CUSTOM_OS_WALLPAPER_KEY,
      JSON.stringify(wallpaper),
    );
    window.dispatchEvent(new Event(OS_APPEARANCE_CHANGE_EVENT));
    return true;
  } catch {
    return false;
  }
}

export function clearCustomOsWallpaper(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CUSTOM_OS_WALLPAPER_KEY);
    window.dispatchEvent(new Event(OS_APPEARANCE_CHANGE_EVENT));
  } catch {
    // ignore storage errors
  }
}

export type CompressWallpaperResult =
  | { ok: true; wallpaper: CustomOsWallpaper }
  | { ok: false; error: string };

export async function compressWallpaperFile(
  file: File,
): Promise<CompressWallpaperResult> {
  if (!ALLOWED_WALLPAPER_MIME.has(file.type)) {
    return { ok: false, error: "仅支持 PNG、JPG、WebP 格式图片" };
  }
  if (file.size > MAX_INPUT_BYTES) {
    return { ok: false, error: "图片体积不能超过 15 MB" };
  }

  const label = file.name.replace(/\.[^.]+$/, "").slice(0, 24) || "自定义壁纸";
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  }).catch(() => "");

  if (!dataUrl) {
    return { ok: false, error: "无法读取所选图片文件" };
  }

  if (typeof document === "undefined") {
    return { ok: true, wallpaper: { url: dataUrl, label } };
  }

  return new Promise<CompressWallpaperResult>((resolve) => {
    const img = new Image();
    img.onerror = () => resolve({ ok: false, error: "图片解码失败" });
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || img.width || 1920;
        const srcH = img.naturalHeight || img.height || 1080;
        const scale = srcW > MAX_DIMENSION ? MAX_DIMENSION / srcW : 1;
        const outW = Math.max(1, Math.round(srcW * scale));
        const outH = Math.max(1, Math.round(srcH * scale));

        const sampleCanvas = document.createElement("canvas");
        sampleCanvas.width = 32;
        sampleCanvas.height = 18;
        const sampleCtx = sampleCanvas.getContext("2d", {
          willReadFrequently: true,
        });
        let accent: string | undefined;
        let luminance: number | undefined;
        if (sampleCtx) {
          sampleCtx.drawImage(img, 0, 0, 32, 18);
          const extracted = extractDominantAccentFromCanvas(sampleCtx, 32, 18);
          accent = extracted.hex;
          luminance = extracted.luminance;
        }

        const outCanvas = document.createElement("canvas");
        outCanvas.width = outW;
        outCanvas.height = outH;
        const outCtx = outCanvas.getContext("2d");
        if (!outCtx) {
          resolve({ ok: true, wallpaper: { url: dataUrl, label, accent, luminance } });
          return;
        }
        outCtx.imageSmoothingEnabled = true;
        outCtx.imageSmoothingQuality = "high";
        outCtx.drawImage(img, 0, 0, outW, outH);

        let encoded = outCanvas.toDataURL("image/webp", 0.9);
        if (!encoded.startsWith("data:image/webp")) {
          encoded = outCanvas.toDataURL("image/jpeg", 0.9);
        }
        if (encoded.length > MAX_DATA_URL_CHARS) {
          const smallerW = Math.min(outW, 2560);
          const smallerH = Math.max(1, Math.round((outH * smallerW) / outW));
          outCanvas.width = smallerW;
          outCanvas.height = smallerH;
          outCtx.imageSmoothingEnabled = true;
          outCtx.imageSmoothingQuality = "high";
          outCtx.drawImage(img, 0, 0, smallerW, smallerH);
          encoded = outCanvas.toDataURL("image/webp", 0.84);
        }
        resolve({
          ok: true,
          wallpaper: {
            url: encoded.length < dataUrl.length ? encoded : dataUrl,
            label,
            accent,
            luminance,
          },
        });
      } catch {
        resolve({ ok: true, wallpaper: { url: dataUrl, label } });
      }
    };
    img.src = dataUrl;
  });
}
