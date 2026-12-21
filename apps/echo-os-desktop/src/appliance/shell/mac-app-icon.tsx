import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { CheckCircle2Icon } from "lucide-react";

import {
  DesktopWallpaperToneContext,
  DesktopWallpaperVariantContext,
  type DesktopWallpaperSources,
  preloadDesktopWallpapers,
  useDesktopWallpaperSources,
} from "@/appliance/desktop-wallpaper";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import { echoGlassIconForApp } from "@/core/icons/echo-glass-icons";
import "@/styles/echo-glass-icons.css";
import { cn } from "@/lib/utils";
import type { MacAppIconState, MacIcon } from "./mac-shell-types";

type EchoAppIconPalette = {
  surface: string;
  accent: string;
  glow: string;
};

function echoSolidPalette(
  surface: string,
  accent: string,
  glow: string,
): EchoAppIconPalette {
  return {
    surface,
    accent,
    glow,
  };
}

/**
 * Fallback ECHO family tile for apps without Echo Liquid Glass artwork: a
 * graphite tile with a snow glyph. Apps listed in core/icons/echo-glass-icons
 * use their glass object on a functional tone surface instead.
 */
const ECHO_GRAPHITE = echoSolidPalette(
  "#16191e",
  "#eef2f7",
  "rgba(111, 227, 240, .24)",
);
const ECHO_OCEAN_SLATE = echoSolidPalette(
  "#1b3148",
  "#e8f4ff",
  "rgba(56, 189, 248, .26)",
);
const ECHO_PLUM_SLATE = echoSolidPalette(
  "#2f2242",
  "#f4eeff",
  "rgba(192, 132, 252, .26)",
);
const ECHO_EMERALD_SLATE = echoSolidPalette(
  "#173332",
  "#e8fbf6",
  "rgba(52, 211, 153, .26)",
);
const ECHO_STEEL_SLATE = echoSolidPalette(
  "#272f3d",
  "#eef2f7",
  "rgba(148, 163, 184, .24)",
);

const ECHO_APP_ICON_PALETTES: Record<string, EchoAppIconPalette> = {
  "echo:/workspace/realtime/new": ECHO_OCEAN_SLATE,
  "echo:/browser": ECHO_OCEAN_SLATE,
  "echo:/workspace/storage": ECHO_OCEAN_SLATE,
  "echo:/photos": ECHO_PLUM_SLATE,
  "echo:/storage-center": ECHO_OCEAN_SLATE,
  "echo:/device-link": ECHO_EMERALD_SLATE,
  "echo:/workspace/knowledge": ECHO_PLUM_SLATE,
  "echo:/workspace/store": ECHO_EMERALD_SLATE,
  "echo:/hub": ECHO_PLUM_SLATE,
  "echo:/workspace/observability": ECHO_EMERALD_SLATE,
  "echo:/workspace": ECHO_OCEAN_SLATE,
  "system:finder": ECHO_OCEAN_SLATE,
  "system:files": ECHO_OCEAN_SLATE,
  "system:launchpad": ECHO_PLUM_SLATE,
  "system:app-store": ECHO_EMERALD_SLATE,
  "system:tasks": ECHO_EMERALD_SLATE,
  "system:activity-monitor": ECHO_EMERALD_SLATE,
  "system:settings": ECHO_STEEL_SLATE,
  "system:trash": ECHO_STEEL_SLATE,
};

/** 浅色底座上的单色图形改用强调色，否则白色图形会和底座融在一起。 */
function isLightSurface(hex: string): boolean {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return false;
  const value = Number.parseInt(match[1]!, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.72;
}

/** Never expose the previous owner's custom image before sign-in. */
export function EchoLockArtwork() {
  return (
    <DesktopWallpaperToneContext.Provider value="graphite">
      <DesktopWallpaperVariantContext.Provider value="living">
        <MacDesktopWallpaperArtwork />
      </DesktopWallpaperVariantContext.Provider>
    </DesktopWallpaperToneContext.Provider>
  );
}

/** Echo 默认壁纸，桌面与锁屏共用（支持 450ms 双层交叉溶解切换与轻微景深视差）。 */
export function MacDesktopWallpaperArtwork() {
  const wallpaper = useDesktopWallpaperSources();
  const variant = useContext(DesktopWallpaperVariantContext);
  // Load the actual responsive candidate in place. Keep the last good frame
  // underneath until the new <img> has loaded and its fade has finished.
  const [back, setBack] = useState<DesktopWallpaperSources>(wallpaper);
  const [loaded, setLoaded] = useState<DesktopWallpaperSources | null>(null);
  const changing = back.url !== wallpaper.url;
  const ready = loaded?.url === wallpaper.url;

  useEffect(() => {
    if (!changing || !ready) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setBack(loaded);
      return;
    }
    const timer = window.setTimeout(() => setBack(loaded), 480);
    return () => window.clearTimeout(timer);
  }, [changing, ready, loaded]);

  useEffect(() => {
    const win = typeof window !== "undefined" ? window : undefined;
    if (!win) return;
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(() =>
        preloadDesktopWallpapers(variant),
      );
      return () => win.cancelIdleCallback(id);
    }
    const timer = win.setTimeout(() => preloadDesktopWallpapers(variant), 350);
    return () => win.clearTimeout(timer);
  }, [variant]);

  return (
    <>
      {changing && (
        <span
          key={back.url}
          aria-hidden="true"
          className="desktop-wallpaper-art-layer-prev"
        >
          <img
            className="desktop-wallpaper-art desktop-wallpaper-art-depth"
            src={back.url}
            srcSet={back.srcSet}
            sizes={back.sizes}
            alt=""
          />
        </span>
      )}
      <span
        key={wallpaper.url}
        aria-hidden="true"
        className={
          changing && ready
            ? "desktop-wallpaper-art-crossfade-in"
            : "desktop-wallpaper-art-layer-active"
        }
        style={changing && !ready ? { opacity: 0 } : undefined}
      >
        <img
          className="desktop-wallpaper-art desktop-wallpaper-art-depth"
          src={wallpaper.url}
          srcSet={wallpaper.srcSet}
          sizes={wallpaper.sizes}
          fetchPriority="high"
          onLoad={() => setLoaded(wallpaper)}
          onError={(event) => {
            const image = event.currentTarget;
            if (image.srcset) image.removeAttribute("srcset");
          }}
          alt=""
        />
      </span>
    </>
  );
}

/**
 * A quiet wallpaper transmission layer for desktop app icons. Native macOS
 * icons remain authored artwork, while Echo's desktop treatment lets the
 * surrounding scene tint their glassy finish. Keeping this copy aligned to
 * the viewport makes the colour seam continuous with the widgets and Dock.
 */
function MacIconLiquidBackdrop() {
  const backdropRef = useRef<HTMLSpanElement>(null);
  const wallpaper = useDesktopWallpaperSources();

  useLayoutEffect(() => {
    const icon = backdropRef.current?.parentElement;
    if (!icon) return;

    const sync = () => {
      const rect = icon.getBoundingClientRect();
      icon.style.setProperty("--mac-icon-left", `${rect.left}px`);
      icon.style.setProperty("--mac-icon-top", `${rect.top}px`);
    };

    sync();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(icon);
    window.addEventListener("resize", sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, []);

  return (
    <span
      ref={backdropRef}
      className="mac-app-icon-liquid-backdrop"
      aria-hidden
    >
      <img
        src={wallpaper.url}
        srcSet={wallpaper.srcSet}
        sizes={wallpaper.sizes}
        alt=""
      />
    </span>
  );
}

export function MacAppIcon({
  icon: Icon,
  gradient,
  iconUrl,
  appId,
  className,
  liquidBackdrop = false,
  state = "default",
  artwork,
}: {
  icon: MacIcon;
  gradient: string;
  iconUrl?: string;
  appId?: string;
  className?: string;
  liquidBackdrop?: boolean;
  state?: MacAppIconState;
  artwork?: ReactNode;
}) {
  const glassIcon = iconUrl || artwork ? undefined : echoGlassIconForApp(appId);
  const showGlass = Boolean(glassIcon);
  const appArtwork = iconUrl || showGlass ? null : artwork;
  const echoPalette =
    iconUrl || showGlass
      ? undefined
      : ((appId ? ECHO_APP_ICON_PALETTES[appId] : undefined) ?? ECHO_GRAPHITE);
  // Shared illustrations already contain their material, including highlights.
  // Only the generic fallback glyph needs an optional wallpaper tint.
  const tintGlyph = liquidBackdrop && !iconUrl && !showGlass && !appArtwork;

  return (
    <span
      className={cn("mac-app-icon", showGlass && "echo-app-tile", className)}
      style={
        {
          "--mac-app-gradient": gradient,
          "--echo-app-surface": echoPalette?.surface,
          "--echo-app-accent": echoPalette?.accent,
          "--echo-app-glow": echoPalette?.glow,
        } as CSSProperties
      }
      data-app-id={appId}
      data-icon-source={
        iconUrl ? "image" : showGlass ? "glass" : appArtwork ? "art" : "glyph"
      }
      data-echo-tone={showGlass ? glassIcon?.tone : undefined}
      data-echo-art={glassIcon?.icon}
      data-echo-family={echoPalette ? "true" : undefined}
      data-echo-surface={
        echoPalette && isLightSurface(echoPalette.surface) ? "light" : undefined
      }
      data-liquid-backdrop={tintGlyph ? "true" : undefined}
      data-icon-state={state}
      aria-hidden
    >
      {tintGlyph && (
        <>
          <MacIconLiquidBackdrop />
          <span
            className="mac-app-icon-tint"
            style={{ background: gradient }}
            aria-hidden
          />
        </>
      )}
      {iconUrl ? (
        <img src={iconUrl} alt="" className="mac-app-icon-image" />
      ) : showGlass && glassIcon ? (
        <EchoAppIcon icon={glassIcon.icon} className="mac-app-icon-art-svg" />
      ) : appArtwork ? (
        appArtwork
      ) : (
        <Icon className="mac-app-icon-glyph" strokeWidth={1.8} />
      )}
      {state === "active" && <span className="mac-app-icon-active" />}
      {state === "thinking" && <span className="mac-app-icon-progress" />}
      {state === "complete" && (
        <span className="mac-app-icon-complete-badge">
          <CheckCircle2Icon />
        </span>
      )}
    </span>
  );
}
