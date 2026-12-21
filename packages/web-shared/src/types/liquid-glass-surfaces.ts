import type { EchoScene } from "../core/appearance/echo-scenes";

export type DesktopWallpaperVariant =
  | EchoScene
  | "landscape"
  | "daycycle"
  | "lakeshore"
  | "daylight"
  | "orbit"
  | "aurora"
  | "sunset"
  | "midnight"
  | "ocean-glass"
  | "violet-ribbon"
  | "amber-dusk"
  | "custom";

export type NativeLiquidGlassWallpaper = DesktopWallpaperVariant;

export type NativeLiquidGlassMaterial =
  | "ultra-thin"
  | "thin"
  | "thick"
  | "thick-dark"
  | "ultra-thick";

export type NativeLiquidGlassSurface = Readonly<{
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadius: number;
  material: NativeLiquidGlassMaterial;
}>;
