import { currentActorId } from "@/core/auth/api";
import { ECHO_SCENES, type EchoScene } from "../appearance/echo-scenes";

const sceneImage = (id: EchoScene) => `/echo/wallpaper-${id}-2560.webp`;

export const TV_WALLPAPERS = [
  { id: "shared", label: "跟随办公模式壁纸", image: null, thumb: null },
  ...ECHO_SCENES.filter(({ id }) => id !== "origin").map(({ id, label }) => ({
    id, label,
    image: sceneImage(id),
    thumb: `/echo/thumbs/wallpaper-${id}-thumb.webp`,
  })),
  {
    id: "beach",
    label: "晴海沙岸",
    image: "/tv/wallpapers/beach.webp",
    thumb: "/tv/wallpapers/beach-thumb.webp",
  },
  {
    id: "ocean",
    label: "海洋流光",
    image: "/tv/wallpapers/ocean.webp",
    thumb: "/tv/wallpapers/ocean-thumb.webp",
  },
  {
    id: "coast",
    label: "海岸日落",
    image: "/tv/wallpapers/coast.webp",
    thumb: "/tv/wallpapers/coast-thumb.webp",
  },
  {
    id: "alpine",
    label: "雪山晨光",
    image: "/tv/wallpapers/alpine.webp",
    thumb: "/tv/wallpapers/alpine-thumb.webp",
  },
  {
    id: "orbit",
    label: "地球夜弧",
    image: "/tv/wallpapers/orbit.webp",
    thumb: "/tv/wallpapers/orbit-thumb.webp",
  },
  {
    id: "lake",
    label: "湖畔晴光",
    image: "/tv/wallpapers/lake-natural.webp",
    thumb: "/tv/wallpapers/lake-natural-thumb.webp",
  },
  { id: "custom", label: "自定义图片", image: null, thumb: null },
] as const;
export type TVWallpaper = (typeof TV_WALLPAPERS)[number]["id"];
export type TVProfileId = "owner" | "elder" | "kids";
export type TVAmbienceMode = "normal" | "cinema" | "night";
export type TVPicturePreset = "standard" | "cinema" | "vivid" | "warm" | "custom";
export type TVPictureSettings = {
  preset: TVPicturePreset;
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
};
export const DEFAULT_TV_PICTURE: TVPictureSettings = {
  preset: "standard",
  brightness: 100,
  contrast: 100,
  saturation: 100,
  warmth: 0,
};
export const TV_PICTURE_PRESETS: ReadonlyArray<{
  id: Exclude<TVPicturePreset, "custom">;
  label: string;
  settings: TVPictureSettings;
}> = [
  { id: "standard", label: "标准", settings: DEFAULT_TV_PICTURE },
  {
    id: "cinema",
    label: "电影",
    settings: {
      preset: "cinema",
      brightness: 94,
      contrast: 112,
      saturation: 94,
      warmth: 10,
    },
  },
  {
    id: "vivid",
    label: "鲜艳",
    settings: {
      preset: "vivid",
      brightness: 106,
      contrast: 114,
      saturation: 126,
      warmth: -4,
    },
  },
  {
    id: "warm",
    label: "暖色护眼",
    settings: {
      preset: "warm",
      brightness: 95,
      contrast: 100,
      saturation: 92,
      warmth: 22,
    },
  },
];
const VALID_PICTURE_PRESETS: ReadonlySet<TVPicturePreset> = new Set([
  "standard",
  "cinema",
  "vivid",
  "warm",
  "custom",
]);
function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}
export function normalizeTVPicture(
  raw?: Partial<TVPictureSettings> | null,
): TVPictureSettings {
  const brightness = clampInt(raw?.brightness, DEFAULT_TV_PICTURE.brightness, 70, 130);
  const contrast = clampInt(raw?.contrast, DEFAULT_TV_PICTURE.contrast, 70, 130);
  const saturation = clampInt(raw?.saturation, DEFAULT_TV_PICTURE.saturation, 50, 150);
  const warmth = clampInt(raw?.warmth, DEFAULT_TV_PICTURE.warmth, -30, 30);
  const isDefault =
    brightness === DEFAULT_TV_PICTURE.brightness &&
    contrast === DEFAULT_TV_PICTURE.contrast &&
    saturation === DEFAULT_TV_PICTURE.saturation &&
    warmth === DEFAULT_TV_PICTURE.warmth;
  const rawPreset = raw?.preset;
  const preset: TVPicturePreset =
    rawPreset && VALID_PICTURE_PRESETS.has(rawPreset)
      ? rawPreset
      : isDefault
        ? "standard"
        : "custom";
  return { preset, brightness, contrast, saturation, warmth };
}
export function isDefaultTVPicture(
  picture?: Partial<TVPictureSettings> | null,
): boolean {
  const p = normalizeTVPicture(picture);
  return (
    p.brightness === DEFAULT_TV_PICTURE.brightness &&
    p.contrast === DEFAULT_TV_PICTURE.contrast &&
    p.saturation === DEFAULT_TV_PICTURE.saturation &&
    p.warmth === DEFAULT_TV_PICTURE.warmth
  );
}
export function buildTVPictureFilter(
  picture?: Partial<TVPictureSettings> | null,
): string {
  if (isDefaultTVPicture(picture)) return "none";
  const p = normalizeTVPicture(picture);
  const parts = [
    `brightness(${(p.brightness / 100).toFixed(2)})`,
    `contrast(${(p.contrast / 100).toFixed(2)})`,
    `saturate(${(p.saturation / 100).toFixed(2)})`,
  ];
  if (p.warmth > 0) {
    parts.push(`sepia(${Math.min(0.32, (p.warmth / 30) * 0.24).toFixed(3)})`);
  } else if (p.warmth < 0) {
    parts.push(`hue-rotate(${((p.warmth / 30) * 10).toFixed(1)}deg)`);
  }
  return parts.join(" ");
}
export function buildTVPictureTint(
  picture?: Partial<TVPictureSettings> | null,
): string {
  const p = normalizeTVPicture(picture);
  if (p.warmth === 0) return "transparent";
  if (p.warmth > 0) {
    const alpha = Math.min(0.14, (p.warmth / 30) * 0.14).toFixed(3);
    return `rgba(255, 168, 88, ${alpha})`;
  }
  const alpha = Math.min(0.12, (Math.abs(p.warmth) / 30) * 0.12).toFixed(3);
  return `rgba(110, 185, 255, ${alpha})`;
}
// Only missing or invalid TV choices use this default. An explicit "shared"
// selection keeps following the desktop, even after the desktop theme changes.
export const DEFAULT_TV_WALLPAPER = "universe" satisfies TVWallpaper;
export const DEFAULT_TV_WALLPAPER_URL = sceneImage(DEFAULT_TV_WALLPAPER);
export type TVPreferences = {
  largeText: boolean;
  reduceMotion: boolean;
  wallpaper?: TVWallpaper;
  customWallpaperUrl?: string;
  customWallpaperLabel?: string;
  profile?: TVProfileId;
  ambience?: TVAmbienceMode;
  voiceWakeEnabled?: boolean;
  voiceTtsEnabled?: boolean;
  preferNativePlayer?: boolean;
  autoCinemaSceneOnPlay?: boolean;
  screensaverMinutes?: number;
  pauseHalfLight?: boolean;
  picture?: TVPictureSettings;
};
const VALID_PROFILES: ReadonlySet<TVProfileId> = new Set([
  "owner",
  "elder",
  "kids",
]);
const VALID_AMBIENCE: ReadonlySet<TVAmbienceMode> = new Set([
  "normal",
  "cinema",
  "night",
]);
const VALID_SCREENSAVER_MINUTES = new Set([0, 3, 5, 10]);
const key = () => `echo.tv.preferences.v1:${currentActorId() || "local"}`;
export function readTVPreferences(): TVPreferences {
  try {
    const v = JSON.parse(localStorage.getItem(key()) || "{}");
    return {
      largeText: v.largeText === true,
      reduceMotion: v.reduceMotion === true,
      wallpaper: TV_WALLPAPERS.some((w) => w.id === v.wallpaper)
        ? v.wallpaper
        : DEFAULT_TV_WALLPAPER,
      customWallpaperUrl:
        typeof v.customWallpaperUrl === "string" &&
        v.customWallpaperUrl.trim().length > 0
          ? v.customWallpaperUrl.trim()
          : undefined,
      customWallpaperLabel:
        typeof v.customWallpaperLabel === "string" &&
        v.customWallpaperLabel.trim().length > 0
          ? v.customWallpaperLabel.trim()
          : undefined,
      profile: VALID_PROFILES.has(v.profile) ? v.profile : "owner",
      ambience: VALID_AMBIENCE.has(v.ambience) ? v.ambience : "normal",
      voiceWakeEnabled: v.voiceWakeEnabled === true,
      voiceTtsEnabled: v.voiceTtsEnabled !== false,
      preferNativePlayer: v.preferNativePlayer === true,
      autoCinemaSceneOnPlay: v.autoCinemaSceneOnPlay === true,
      screensaverMinutes: VALID_SCREENSAVER_MINUTES.has(v.screensaverMinutes)
        ? v.screensaverMinutes
        : 5,
      pauseHalfLight: v.pauseHalfLight !== false,
      picture: normalizeTVPicture(v.picture),
    };
  } catch {
    return {
      largeText: false,
      reduceMotion: false,
      wallpaper: DEFAULT_TV_WALLPAPER,
      profile: "owner",
      ambience: "normal",
      voiceWakeEnabled: false,
      voiceTtsEnabled: true,
      preferNativePlayer: false,
      autoCinemaSceneOnPlay: false,
      screensaverMinutes: 5,
      pauseHalfLight: true,
      picture: DEFAULT_TV_PICTURE,
    };
  }
}
export function saveTVPreferences(value: TVPreferences) {
  localStorage.setItem(key(), JSON.stringify(value));
  window.dispatchEvent(new Event("echo-tv-preferences"));
}
