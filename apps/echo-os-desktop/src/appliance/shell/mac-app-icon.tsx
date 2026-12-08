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
  DesktopWallpaperVariantContext,
  type DesktopWallpaperSources,
  isWallpaperDecoded,
  preloadDesktopWallpapers,
  preloadWallpaperImage,
  useDesktopWallpaperSources,
} from "@/appliance/desktop-wallpaper";
import { getEchoAppArtwork } from "@/appliance/echo-app-artworks";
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
  "#eef1f4",
  "rgba(111, 227, 240, .2)",
);

const ECHO_APP_ICON_PALETTES: Record<string, EchoAppIconPalette> = {
  "echo:/workspace/realtime/new": ECHO_GRAPHITE,
  "echo:/browser": ECHO_GRAPHITE,
  "echo:/workspace/storage": ECHO_GRAPHITE,
  "echo:/photos": ECHO_GRAPHITE,
  "echo:/storage-center": ECHO_GRAPHITE,
  "echo:/device-link": ECHO_GRAPHITE,
  "echo:/workspace/knowledge": ECHO_GRAPHITE,
  "echo:/workspace/store": ECHO_GRAPHITE,
  "echo:/hub": ECHO_GRAPHITE,
  "echo:/workspace/observability": ECHO_GRAPHITE,
  "echo:/workspace": ECHO_GRAPHITE,
  "system:finder": ECHO_GRAPHITE,
  "system:files": ECHO_GRAPHITE,
  "system:launchpad": ECHO_GRAPHITE,
  "system:app-store": ECHO_GRAPHITE,
  "system:tasks": ECHO_GRAPHITE,
  "system:activity-monitor": ECHO_GRAPHITE,
  "system:settings": ECHO_GRAPHITE,
  "system:trash": ECHO_GRAPHITE,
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

const ECHO_TECH_FIELD_APP_IDS = new Set([
  "echo:/storage-center",
  "echo:/workspace/observability",
  "system:activity-monitor",
]);

/** Echo 默认壁纸，桌面与锁屏共用（支持 450ms 双层交叉溶解切换与轻微景深视差）。 */
export function MacDesktopWallpaperArtwork() {
  const wallpaper = useDesktopWallpaperSources();
  const variant = useContext(DesktopWallpaperVariantContext);
  const [displayedSources, setDisplayedSources] =
    useState<DesktopWallpaperSources>(wallpaper);
  const displayedRef = useRef<DesktopWallpaperSources>(displayedSources);
  const [prevSources, setPrevSources] =
    useState<DesktopWallpaperSources | null>(null);

  useEffect(() => {
    if (
      wallpaper.url === displayedRef.current.url &&
      wallpaper.srcSet === displayedRef.current.srcSet &&
      wallpaper.sizes === displayedRef.current.sizes
    ) {
      return;
    }

    const nextSources: DesktopWallpaperSources = {
      url: wallpaper.url,
      srcSet: wallpaper.srcSet,
      sizes: wallpaper.sizes,
    };
    let cancelled = false;
    let clearTimer: number | undefined;
    const commitTransition = () => {
      if (cancelled) return;
      setPrevSources(displayedRef.current);
      displayedRef.current = nextSources;
      setDisplayedSources(nextSources);
      clearTimer = window.setTimeout(() => {
        setPrevSources(null);
      }, 480);
    };

    if (
      import.meta.env.MODE === "test" ||
      isWallpaperDecoded(nextSources.url)
    ) {
      commitTransition();
    } else {
      void preloadWallpaperImage(nextSources.url).then(commitTransition);
    }

    return () => {
      cancelled = true;
      if (clearTimer !== undefined) {
        window.clearTimeout(clearTimer);
      }
    };
  }, [wallpaper.url, wallpaper.srcSet, wallpaper.sizes]);

  useEffect(() => {
    const win = typeof window !== "undefined" ? window : undefined;
    if (!win) return;
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(() => preloadDesktopWallpapers(variant));
      return () => win.cancelIdleCallback(id);
    }
    const timer = win.setTimeout(() => preloadDesktopWallpapers(variant), 350);
    return () => win.clearTimeout(timer);
  }, [variant]);

  return (
    <>
      {prevSources && (
        <span aria-hidden="true" className="desktop-wallpaper-art-layer-prev">
          <img
            aria-hidden="true"
            className="desktop-wallpaper-art desktop-wallpaper-art-depth"
            src={prevSources.url}
            srcSet={prevSources.srcSet}
            sizes={prevSources.sizes}
            alt=""
          />
        </span>
      )}
      <span
        key={displayedSources.url}
        aria-hidden="true"
        className={
          prevSources
            ? "desktop-wallpaper-art-crossfade-in"
            : "desktop-wallpaper-art-layer-active"
        }
      >
        <img
          aria-hidden="true"
          className="desktop-wallpaper-art desktop-wallpaper-art-depth"
          src={displayedSources.url}
          srcSet={displayedSources.srcSet}
          sizes={displayedSources.sizes}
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
  const appArtwork =
    iconUrl || showGlass ? null : (artwork ?? getEchoAppArtwork(appId));
  const echoPalette =
    iconUrl || showGlass
      ? undefined
      : ((appId ? ECHO_APP_ICON_PALETTES[appId] : undefined) ?? ECHO_GRAPHITE);
  const showTechField = appId ? ECHO_TECH_FIELD_APP_IDS.has(appId) : false;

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
      data-echo-family={echoPalette ? "true" : undefined}
      data-echo-surface={
        echoPalette && isLightSurface(echoPalette.surface) ? "light" : undefined
      }
      data-liquid-backdrop={liquidBackdrop ? "true" : undefined}
      data-icon-state={state}
      aria-hidden
    >
      {liquidBackdrop && <MacIconLiquidBackdrop />}
      {liquidBackdrop && (
        <span
          className="mac-app-icon-tint"
          style={{ background: gradient }}
          aria-hidden
        />
      )}
      {echoPalette && showTechField && (
        <span className="mac-app-icon-tech-field" />
      )}
      {echoPalette && (
        <span className="mac-app-icon-echo-signal">
          <span />
        </span>
      )}
      <span className="mac-app-icon-gloss" />
      <span className="mac-app-icon-specular" />
      {echoPalette && <span className="mac-app-icon-optical-rim" />}
      {(echoPalette || showGlass) && state === "thinking" && (
        <span className="mac-app-icon-thinking-ring" />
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
      {(echoPalette || showGlass) && state === "complete" && (
        <span className="mac-app-icon-complete-badge">
          <CheckCircle2Icon />
        </span>
      )}
    </span>
  );
}
