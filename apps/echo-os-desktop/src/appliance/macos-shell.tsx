import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { useDesktopWallpaperSources } from "@/appliance/desktop-wallpaper";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { getBackendBaseURL } from "@/core/config";
import { I18nContext } from "@/core/i18n/context";
import {
  AppWindowIcon,
  BatteryFullIcon,
  BellIcon,
  BluetoothIcon,
  BotIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  Columns2Icon,
  CommandIcon,
  DropletsIcon,
  HardDriveIcon,
  InfoIcon,
  LayoutGridIcon,
  ListChecksIcon,
  LockIcon,
  Loader2Icon,
  MoonIcon,
  PaletteIcon,
  SearchIcon,
  SettingsIcon,
  ShoppingBagIcon,
  SlidersHorizontalIcon,
  RefreshCwIcon,
  SparklesIcon,
  SunIcon,
  TvIcon,
  Volume2Icon,
  WifiIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { echoGlassIconForApp } from "@/core/icons/echo-glass-icons";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import "@/styles/echo-glass-icons.css";
import { EchoMark } from "@/components/brand/echo-mark";
import { getEchoAppArtwork } from "./echo-app-artworks";
import {
  resolveInstantDesktopAction,
  type InstantDesktopAction,
} from "./intent-actions";
import type {
  AgentDesktopHealth,
  AgentDesktopHealthState,
} from "@/appliance/agent-health";
import type {
  NativeNotification,
  SystemControlState,
  SystemUpdateCapabilities,
  SystemUpdateStatus,
} from "@/types/electron";
import {
  LIQUID_GLASS_TINTS,
  type LiquidGlassTuning,
} from "@/appliance/liquid-glass-settings";
import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import "@/styles/macos-desktop.css";
// Tahoe shell layer: menu bar, Dock platter, Launchpad and window chrome.
// Imported after macos-desktop.css so it is the final word on those surfaces.
import "@/styles/macos-tahoe-shell.css";

type MacIcon = typeof SearchIcon;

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
 * use their glass object on a functional tone surface instead (owner decision,
 * 2026-11-21: one colourful glass family shared by the desktop and TV).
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

export type MacShellApp = {
  id: string;
  name: string;
  subtitle?: string;
  icon: MacIcon;
  gradient: string;
  iconUrl?: string;
  running?: boolean;
  iconState?: MacAppIconState;
  muted?: boolean;
  onOpen: () => void;
};

export type MacAppIconState = "default" | "active" | "thinking" | "complete";

/** Echo 默认壁纸，桌面与锁屏共用。 */
export function MacDesktopWallpaperArtwork() {
  const wallpaper = useDesktopWallpaperSources();
  return (
    <img
      aria-hidden="true"
      className="desktop-wallpaper-art"
      src={wallpaper.url}
      srcSet={wallpaper.srcSet}
      sizes={wallpaper.sizes}
      alt=""
    />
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
  // Dock、启动台、桌面和 Spotlight 共用同一套 macOS 26 风格的彩色玻璃图标。
  // 没有注册图标的应用回退到原有石墨图标。
  const glassIcon = iconUrl || artwork ? undefined : echoGlassIconForApp(appId);
  const showGlass = Boolean(glassIcon);
  const appArtwork =
    iconUrl || showGlass ? null : (artwork ?? getEchoAppArtwork(appId));
  // Apps that ship their own picture keep it; every glyph app joins the family tile.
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

/** The frontend package version, injected by Vite (vite.config.ts). */
declare const __ECHO_OS_VERSION__: string;

type MenuAction = {
  label?: string;
  shortcut?: string;
  divider?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
};

export type MacSystemAction = "logout" | "suspend" | "restart" | "shutdown";

export type MacSystemCapabilities = {
  lock: boolean;
  logout: boolean;
  suspend: boolean;
  restart: boolean;
  shutdown: boolean;
};

export type MacLiquidGlassStyle = "crystal" | "softlight";
export type MacLiquidGlassIntensity = "weak" | "balanced" | "strong";

/** The enabled items of the menu-bar menu `key`, in order. */
function enabledMenuItems(
  container: HTMLElement | null,
  key: string,
): HTMLButtonElement[] {
  return Array.from(
    container?.querySelectorAll<HTMLButtonElement>(
      `[data-menu-root="${key}"] .mac-menu-item:not(:disabled)`,
    ) ?? [],
  );
}

function MacMenuDropdown({
  items,
  align = "left",
}: {
  items: MenuAction[];
  align?: "left" | "right";
}) {
  return (
    <div
      className={cn("mac-menu-dropdown", align === "right" && "right-0")}
      data-liquid-surface="thick"
    >
      {items.map((item, index) =>
        item.divider ? (
          <div key={`divider-${index}`} className="mac-menu-separator" />
        ) : (
          <button
            key={`${item.label}-${index}`}
            type="button"
            // An item with nothing to run is shown disabled, not as a dead
            // click target (e.g. 隐藏 until the shell can hide an app).
            disabled={item.disabled || !item.onSelect}
            onClick={item.onSelect}
            className="mac-menu-item"
          >
            <span>{item.label}</span>
            {item.shortcut && (
              <span className="mac-menu-shortcut">{item.shortcut}</span>
            )}
          </button>
        ),
      )}
    </div>
  );
}

export type OfficeLayoutPreset = "coding" | "research" | "focus";

function isMacOsPlatform(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
  );
}

export interface MacWorkspaceDropdownProps {
  desktopMode: DesktopMode;
  onToggleMode: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  onApplyLayoutPreset?: (preset: OfficeLayoutPreset) => void;
}

export function MacWorkspaceDropdown({
  desktopMode,
  onToggleMode,
  focusMode = false,
  onToggleFocusMode,
  onApplyLayoutPreset,
}: MacWorkspaceDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const isMac = isMacOsPlatform();
  const modeShortcut = isMac ? "⌥D" : "Alt+D";
  const focusShortcut = isMac ? "⌥⇧F" : "Alt+Shift+F";

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  return (
    <div ref={containerRef} className="relative select-none">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label="空间与模式控制"
        className={cn(
          // Never wraps: at phone width the label uses sr-only so the pill
          // stays on one compact row inside the menu bar.
          "flex shrink-0 items-center gap-1.5 h-[22px] px-2 whitespace-nowrap rounded-[5px] text-xs transition-colors border border-transparent cursor-pointer",
          open ? "bg-current/14 text-inherit" : "bg-transparent text-inherit hover:bg-current/10",
        )}
        title="桌面模式与办公布局：点击切换纯净态、多窗口工作台或专注布局"
      >
        <span
          className={cn(
            "size-1.5 rounded-full transition-transform",
            desktopMode === "pure" ? "bg-core" : "bg-primary",
          )}
        />
        <span className="flex items-center gap-1 text-[12px] font-medium tracking-tight">
          {desktopMode === "pure" ? (
            <span className="max-sm:sr-only">意图纯净态</span>
          ) : (
            <>
              <LayoutGridIcon className="size-3" aria-hidden />
              <span className="max-sm:sr-only">多窗口工作台</span>
            </>
          )}
          {focusMode && (
            <span
              data-testid="workspace-focus-badge"
              className="max-md:hidden rounded bg-current/12 px-1 py-px text-[10px] font-semibold"
            >
              专注
            </span>
          )}
        </span>
        <ChevronDownIcon
          className={cn(
            "size-3 text-inherit opacity-60 transition-transform duration-150",
            open && "rotate-180",
          )}
        />
      </button>

      {open && (
        <div
          className="mac-menu-dropdown -translate-x-1/2"
          style={{ width: 296, left: "50%", top: 25, padding: 10 }}
          data-liquid-surface="thick"
        >
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold text-muted-foreground">
              桌面模式
            </span>
            <span className="mac-menu-shortcut text-[10px]">
              {modeShortcut}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/[0.05] p-1 dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => {
                if (desktopMode !== "pure") onToggleMode();
                setOpen(false);
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] transition-all cursor-pointer",
                desktopMode === "pure"
                  ? "bg-background/90 font-semibold text-foreground shadow-xs dark:bg-white/14"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  desktopMode === "pure"
                    ? "bg-core"
                    : "bg-muted-foreground/45",
                )}
              />
              <span>意图纯净态</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (desktopMode !== "workspace") onToggleMode();
                setOpen(false);
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] transition-all cursor-pointer",
                desktopMode === "workspace"
                  ? "bg-background/90 font-semibold text-foreground shadow-xs dark:bg-white/14"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  desktopMode === "workspace"
                    ? "bg-primary"
                    : "bg-muted-foreground/45",
                )}
              />
              <span>多窗口工作台</span>
            </button>
          </div>

          {(onToggleFocusMode || onApplyLayoutPreset) && (
            <>
              <div className="mac-menu-separator my-2" />
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold text-muted-foreground">
                  专注与办公布局
                </span>
                {onToggleFocusMode && (
                  <span className="mac-menu-shortcut text-[10px]">
                    {focusShortcut}
                  </span>
                )}
              </div>
            </>
          )}

          {onToggleFocusMode && (
            <button
              type="button"
              data-testid="workspace-focus-toggle"
              onClick={() => {
                onToggleFocusMode();
                setOpen(false);
              }}
              className={cn(
                "mb-1.5 flex w-full items-center justify-between rounded-xl border px-2.5 py-1.5 text-[12px] transition-colors cursor-pointer",
                focusMode
                  ? "border-core/40 bg-core/10 text-foreground"
                  : "border-transparent bg-black/[0.03] text-foreground/85 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]",
              )}
            >
              <span className="flex items-center gap-2">
                <span
                  className={cn(
                    "size-2 rounded-full",
                    focusMode ? "bg-core" : "bg-muted-foreground/50",
                  )}
                />
                <span className={focusMode ? "font-semibold" : "font-normal"}>
                  专注办公模式
                </span>
              </span>
              <span
                className={cn(
                  "inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors",
                  focusMode ? "bg-core" : "bg-black/15 dark:bg-white/20",
                )}
              >
                <span
                  className={cn(
                    "size-3 rounded-full bg-white shadow-xs transition-transform",
                    focusMode ? "translate-x-3" : "translate-x-0",
                  )}
                />
              </span>
            </button>
          )}

          {onApplyLayoutPreset && (
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                data-testid="workspace-preset-coding"
                onClick={() => {
                  onApplyLayoutPreset("coding");
                  setOpen(false);
                }}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border border-transparent bg-black/[0.03] px-1.5 py-2 text-center transition-colors hover:border-border/60 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Columns2Icon className="size-3.5 text-core" aria-hidden />
                <span className="text-[11px] font-semibold leading-tight">
                  编程双栏
                </span>
                <span className="text-[10px] text-muted-foreground leading-tight">
                  工作台+浏览器
                </span>
              </button>
              <button
                type="button"
                data-testid="workspace-preset-research"
                onClick={() => {
                  onApplyLayoutPreset("research");
                  setOpen(false);
                }}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border border-transparent bg-black/[0.03] px-1.5 py-2 text-center transition-colors hover:border-border/60 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <Columns2Icon className="size-3.5 text-primary" aria-hidden />
                <span className="text-[11px] font-semibold leading-tight">
                  调研双栏
                </span>
                <span className="text-[10px] text-muted-foreground leading-tight">
                  工作台+文件
                </span>
              </button>
              <button
                type="button"
                data-testid="workspace-preset-focus"
                onClick={() => {
                  onApplyLayoutPreset("focus");
                  setOpen(false);
                }}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border border-transparent bg-black/[0.03] px-1.5 py-2 text-center transition-colors hover:border-border/60 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] cursor-pointer"
              >
                <SparklesIcon className="size-3.5 text-core" aria-hidden />
                <span className="text-[11px] font-semibold leading-tight">
                  极简专注
                </span>
                <span className="text-[10px] text-muted-foreground leading-tight">
                  全屏工作台
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function toggleBrowserFullscreen(): void {
  if (typeof document === "undefined") return;
  if (document.fullscreenElement) {
    void document.exitFullscreen?.().catch(() => {});
  } else {
    void document.documentElement.requestFullscreen?.().catch(() => {});
  }
}

export function MacMenuBar({
  activeApp = "文件管理器",
  controlCenterOpen,
  notificationsOpen,
  liquidGlassOpen,
  onOpenSpotlight,
  onToggleControlCenter,
  onToggleNotifications,
  onToggleLiquidGlass,
  onOpenAbout,
  onOpenTV,
  onOpenFiles,
  onOpenSettings,
  appStoreAvailable,
  onOpenAppStore,
  onOpenLaunchpad,
  systemCapabilities,
  systemControls,
  onLockScreen,
  onSystemAction,
  notificationCount = 0,
  modelStatus,
  centerContent,
  desktopTheme = "theme-white",
  onToggleTheme,
  showBattery = false,
  showWifi = false,
  onToggleMissionControl,
  desktopMode,
  focusMode = false,
  onToggleDesktopMode,
  onToggleFocusMode,
  onOpenWorkbench,
  onOpenBrowser,
}: {
  activeApp?: string;
  controlCenterOpen: boolean;
  notificationsOpen: boolean;
  liquidGlassOpen: boolean;
  onOpenSpotlight: () => void;
  onToggleControlCenter: () => void;
  onToggleNotifications: () => void;
  onToggleLiquidGlass?: () => void;
  onOpenAbout: () => void;
  onOpenTV?: () => void;
  onOpenFiles: () => void;
  onOpenSettings: () => void;
  appStoreAvailable: boolean;
  onOpenAppStore: () => void;
  onOpenLaunchpad: () => void;
  onToggleMissionControl?: () => void;
  systemCapabilities: MacSystemCapabilities;
  systemControls?: SystemControlState | null;
  onLockScreen: () => void;
  onSystemAction: (action: MacSystemAction) => void;
  notificationCount?: number;
  modelStatus?: ReactNode;
  centerContent?: ReactNode;
  desktopTheme?: "theme-white" | "theme-glass" | "theme-dark";
  onToggleTheme?: () => void;
  showBattery?: boolean;
  showWifi?: boolean;
  desktopMode?: DesktopMode;
  focusMode?: boolean;
  onToggleDesktopMode?: () => void;
  onToggleFocusMode?: () => void;
  onOpenWorkbench?: () => void;
  onOpenBrowser?: () => void;
}) {
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // 页面不可见时暂停时钟，回到前台立即刷新，避免后台每秒空转 setState
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setActiveMenu(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const select = (action: () => void) => {
    setActiveMenu(null);
    action();
  };

  // Keyboard: the menu titles stay in the Tab order. Left/Right move between
  // titles (or between menus while one is open), Down/Up open a menu and walk
  // its items, Home/End jump, and Escape closes it back onto its title.
  const pendingItemFocus = useRef<"first" | "last" | null>(null);
  useEffect(() => {
    const which = pendingItemFocus.current;
    if (!activeMenu || !which) return;
    pendingItemFocus.current = null;
    const items = enabledMenuItems(menuRef.current, activeMenu);
    (which === "last" ? items[items.length - 1] : items[0])?.focus();
  }, [activeMenu]);

  const focusMenuTitle = (key: string) =>
    menuRef.current
      ?.querySelector<HTMLElement>(`[data-menu-trigger="${key}"]`)
      ?.focus();

  const openMenuAt = (key: string, which: "first" | "last") => {
    if (activeMenu === key) {
      const items = enabledMenuItems(menuRef.current, key);
      (which === "last" ? items[items.length - 1] : items[0])?.focus();
      return;
    }
    pendingItemFocus.current = which;
    setActiveMenu(key);
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement;
    const key =
      target.closest<HTMLElement>("[data-menu-root]")?.dataset.menuRoot;
    if (!key) return;
    const inMenu = target.classList.contains("mac-menu-item");
    switch (event.key) {
      case "ArrowRight":
      case "ArrowLeft": {
        event.preventDefault();
        const keys = ["system", ...menus.map((menu) => menu.key)];
        const step = event.key === "ArrowRight" ? 1 : -1;
        const next =
          keys[(keys.indexOf(key) + step + keys.length) % keys.length]!;
        if (activeMenu) openMenuAt(next, "first");
        else focusMenuTitle(next);
        return;
      }
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        const forward = event.key === "ArrowDown";
        if (!inMenu) {
          openMenuAt(key, forward ? "first" : "last");
          return;
        }
        const items = enabledMenuItems(menuRef.current, key);
        const index = items.indexOf(target as HTMLButtonElement);
        items[
          (index + (forward ? 1 : -1) + items.length) % items.length
        ]?.focus();
        return;
      }
      case "Home":
      case "End": {
        if (!inMenu) return;
        event.preventDefault();
        const items = enabledMenuItems(menuRef.current, key);
        (event.key === "Home" ? items[0] : items[items.length - 1])?.focus();
        return;
      }
      case "Escape":
        if (!activeMenu) return;
        event.preventDefault();
        setActiveMenu(null);
        focusMenuTitle(key);
        return;
      case "Tab":
        if (activeMenu) setActiveMenu(null);
        return;
    }
  };

  const isMac = isMacOsPlatform();
  const menus: Array<{ label: string; key: string; items: MenuAction[] }> = [
    {
      label: activeApp,
      key: "app",
      items: [
        { label: `关于 ${activeApp}`, onSelect: () => select(onOpenAbout) },
        { divider: true },
        {
          label: "设置…",
          shortcut: isMac ? "⌘," : "Ctrl+,",
          onSelect: () => select(onOpenSettings),
        },
      ],
    },
    {
      label: "文件",
      key: "file",
      items: [
        {
          label: "新建文件窗口",
          shortcut: isMac ? "⌘N" : "Ctrl+N",
          onSelect: () => select(onOpenFiles),
        },
        ...(onOpenWorkbench
          ? [
              {
                label: "打开 AI 工作台",
                onSelect: () => select(onOpenWorkbench),
              },
            ]
          : []),
        ...(onOpenBrowser
          ? [
              {
                label: "打开 AI 浏览器",
                onSelect: () => select(onOpenBrowser),
              },
            ]
          : []),
        { divider: true },
        {
          label: "全局指挥中心…",
          shortcut: isMac ? "⌘K" : "Ctrl+K",
          onSelect: () => select(onOpenSpotlight),
        },
      ],
    },
    {
      label: "显示",
      key: "view",
      items: [
        ...(onToggleDesktopMode
          ? [
              {
                label:
                  desktopMode === "pure"
                    ? "切换到多窗口工作台"
                    : "切换到意图纯净态",
                shortcut: isMac ? "⌥D" : "Alt+D",
                onSelect: () => select(onToggleDesktopMode),
              },
            ]
          : []),
        ...(onToggleFocusMode
          ? [
              {
                label: focusMode ? "退出专注办公模式" : "开启专注办公模式",
                shortcut: isMac ? "⌥⇧F" : "Alt+Shift+F",
                onSelect: () => select(onToggleFocusMode),
              },
            ]
          : []),
        ...(onToggleDesktopMode || onToggleFocusMode
          ? [{ divider: true } as MenuAction]
          : []),
        {
          label: "调度中心",
          shortcut: "F3",
          onSelect: () => select(() => onToggleMissionControl?.()),
        },
        {
          label: "显示应用库",
          shortcut: "F4",
          onSelect: () => select(onOpenLaunchpad),
        },
        { divider: true },
        {
          label: "切换全屏显示",
          onSelect: () => select(toggleBrowserFullscreen),
        },
      ],
    },
  ];

  const monthDayText = `${now.getMonth() + 1}月${now.getDate()}日`;
  const weekdayText = `周${"日一二三四五六"[now.getDay()]}`;
  const timeText = now.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const batteryLabel = systemControls?.nativeShell
    ? systemControls.battery.present &&
      systemControls.battery.percentage !== null
      ? `电池 ${systemControls.battery.percentage}%`
      : "未检测到电池"
    : "电池";
  const wifiLabel = systemControls?.nativeShell
    ? systemControls.wifi.enabled
      ? `Wi-Fi ${systemControls.wifi.connection || "已打开"}`
      : systemControls.wifi.enabled === false
        ? "Wi-Fi 已关闭"
        : "Wi-Fi 不可用"
    : "Wi-Fi";

  return (
    <header
      ref={menuRef}
      data-desktop-interactive
      className={cn("mac-menu-bar", desktopTheme)}
      data-theme={desktopTheme}
    >
      <div className="mac-menu-left" onKeyDown={handleMenuKeyDown}>
        <div className="relative" data-menu-root="system">
          <button
            type="button"
            data-menu-trigger="system"
            aria-haspopup="menu"
            aria-expanded={activeMenu === "system"}
            className={cn(
              "mac-menu-logo",
              activeMenu === "system" && "is-active",
            )}
            onClick={() =>
              setActiveMenu((value) => (value === "system" ? null : "system"))
            }
            aria-label="ECHO 菜单"
          >
            <EchoMark className="size-[17px]" />
          </button>
          {activeMenu === "system" && (
            <MacMenuDropdown
              items={[
                { label: "关于本机", onSelect: () => select(onOpenAbout) },
                { divider: true },
                { label: "系统设置…", onSelect: () => select(onOpenSettings) },
                ...(onOpenTV
                  ? [{ label: "大屏模式", onSelect: () => select(onOpenTV) }]
                  : []),
                {
                  label: "应用中心…",
                  disabled: !appStoreAvailable,
                  onSelect: () => select(onOpenAppStore),
                },
                { divider: true },
                {
                  label: "睡眠…",
                  disabled: !systemCapabilities.suspend,
                  onSelect: () => select(() => onSystemAction("suspend")),
                },
                {
                  label: "重新启动…",
                  disabled: !systemCapabilities.restart,
                  onSelect: () => select(() => onSystemAction("restart")),
                },
                {
                  label: "关机…",
                  disabled: !systemCapabilities.shutdown,
                  onSelect: () => select(() => onSystemAction("shutdown")),
                },
                { divider: true },
                {
                  label: "锁定屏幕",
                  shortcut: isMac ? "⌃⌘Q" : "Ctrl+Alt+Q",
                  disabled: !systemCapabilities.lock,
                  onSelect: () => select(onLockScreen),
                },
                {
                  label: "退出登录…",
                  disabled: !systemCapabilities.logout,
                  onSelect: () => select(() => onSystemAction("logout")),
                },
              ]}
            />
          )}
        </div>
        {menus.map((menu, index) => {
          return (
            <div
              key={menu.key}
              data-menu-root={menu.key}
              className={cn("relative", index === 0 && "mr-1")}
            >
              <button
                type="button"
                data-menu-trigger={menu.key}
                aria-haspopup="menu"
                aria-expanded={activeMenu === menu.key}
                className={cn(
                  "mac-menu-button",
                  index === 0
                    ? "font-bold text-inherit"
                    : "text-inherit opacity-90 font-normal",
                  activeMenu === menu.key && "is-active",
                )}
                onClick={() =>
                  setActiveMenu((value) =>
                    value === menu.key ? null : menu.key,
                  )
                }
                onPointerEnter={() => activeMenu && setActiveMenu(menu.key)}
              >
                {menu.label}
              </button>
              {activeMenu === menu.key && (
                <MacMenuDropdown items={menu.items} />
              )}
            </div>
          );
        })}
      </div>

      {centerContent && (
        <div className="mac-menu-center">{centerContent}</div>
      )}

      <div className="mac-menu-right">
        {onOpenTV && (
          <button
            type="button"
            onClick={onOpenTV}
            aria-label="娱乐模式"
            title="切换到娱乐大屏模式"
            className="mac-status-icon"
          >
            <TvIcon className="size-[15px]" aria-hidden />
          </button>
        )}
        {modelStatus}
        {(onOpenTV || modelStatus) && (
          <span
            aria-hidden
            className="mx-0.5 h-3 w-px bg-current/15 max-sm:hidden"
          />
        )}
        {onToggleLiquidGlass && (
          <button
            type="button"
            className={cn("mac-status-icon", liquidGlassOpen && "is-active")}
            onClick={onToggleLiquidGlass}
            aria-label="流光玻璃设置"
            title="流光玻璃设置"
            aria-pressed={liquidGlassOpen}
          >
            <DropletsIcon className="size-[15px]" />
          </button>
        )}
        {onToggleTheme && (
          <button
            type="button"
            className="mac-status-icon"
            onClick={onToggleTheme}
            aria-label="快速切换桌面主题"
            title={`当前主题：${desktopTheme === "theme-white" ? "雪白" : desktopTheme === "theme-glass" ? "神经玻璃" : "石墨"} · 点击快速切换`}
          >
            {desktopTheme === "theme-white" ? (
              <SunIcon className="size-[15px]" />
            ) : desktopTheme === "theme-glass" ? (
              <PaletteIcon className="size-[15px]" />
            ) : (
              <MoonIcon className="size-[15px]" />
            )}
          </button>
        )}
        {(showBattery ||
          (systemControls?.nativeShell && systemControls.battery.present)) && (
          <button
            type="button"
            className="mac-status-icon"
            aria-label={batteryLabel}
            title={batteryLabel}
            onClick={onToggleControlCenter}
          >
            <BatteryFullIcon className="size-[15px]" />
          </button>
        )}
        {(showWifi || Boolean(systemControls?.nativeShell)) && (
          <button
            type="button"
            className={cn(
              "mac-status-icon",
              systemControls?.nativeShell &&
                systemControls.wifi.enabled === false &&
                "opacity-45",
            )}
            aria-label={wifiLabel}
            title={wifiLabel}
            onClick={onToggleControlCenter}
          >
            <WifiIcon className="size-[15px]" />
          </button>
        )}
        <button
          type="button"
          className={cn("mac-status-icon", controlCenterOpen && "is-active")}
          onClick={onToggleControlCenter}
          aria-label="控制中心"
          title="控制中心"
        >
          <SlidersHorizontalIcon className="size-[15px]" />
        </button>
        <button
          type="button"
          className="mac-status-icon"
          onClick={onOpenSpotlight}
          aria-label="全局搜索"
          title={isMac ? "全局指挥中心 (⌘K)" : "全局指挥中心 (Ctrl+K)"}
        >
          <SearchIcon className="size-[14px]" />
        </button>
        <button
          type="button"
          className={cn(
            "mac-clock",
            notificationsOpen && "is-active",
            notificationCount > 0 && "has-notifications",
          )}
          onClick={onToggleNotifications}
          aria-label={
            notificationCount > 0
              ? `通知中心，${notificationCount} 条通知`
              : "通知中心"
          }
          title={`${now.getFullYear()}年${monthDayText} ${weekdayText} ${timeText}`}
        >
          <span className="hidden 2xl:inline">{monthDayText}</span>
          <span className="hidden sm:inline">{weekdayText}</span>
          <span>{timeText}</span>
          {notificationCount > 0 && (
            <span className="mac-notification-count" aria-hidden>
              {notificationCount > 99 ? "99+" : notificationCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}

const GLASS_STYLE_OPTIONS: Array<{
  value: MacLiquidGlassStyle;
  label: string;
  description: string;
}> = [
  {
    value: "crystal",
    label: "晶透",
    description: "清晰折射 · 镜面高光",
  },
  {
    value: "softlight",
    label: "柔光",
    description: "柔和扩散 · 低眩光",
  },
];

const GLASS_INTENSITY_OPTIONS: Array<{
  value: MacLiquidGlassIntensity;
  label: string;
}> = [
  { value: "weak", label: "克制" },
  { value: "balanced", label: "均衡" },
  { value: "strong", label: "沉浸" },
];

function MacGlassParameter({
  label,
  value,
  min,
  max,
  unit,
  formatValue,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  formatValue?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const progress = ((value - min) / Math.max(1, max - min)) * 100;

  return (
    <label className="mac-glass-parameter">
      <span>
        <strong>{label}</strong>
        <output>{formatValue ? formatValue(value) : `${value}${unit}`}</output>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        value={value}
        style={{ "--glass-range-progress": `${progress}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  );
}

export function MacLiquidGlassPanel({
  open,
  style,
  intensity,
  tuning,
  onStyleChange,
  onIntensityChange,
  onTuningChange,
  onResetTuning,
  onClose,
  desktopTheme = "theme-white",
  onDesktopThemeChange,
}: {
  open: boolean;
  style: MacLiquidGlassStyle;
  intensity: MacLiquidGlassIntensity;
  tuning: LiquidGlassTuning;
  onStyleChange: (style: MacLiquidGlassStyle) => void;
  onIntensityChange: (intensity: MacLiquidGlassIntensity) => void;
  onTuningChange: (patch: Partial<LiquidGlassTuning>) => void;
  onResetTuning: () => void;
  onClose: () => void;
  desktopTheme?: "theme-white" | "theme-glass" | "theme-dark";
  onDesktopThemeChange?: (
    theme: "theme-white" | "theme-glass" | "theme-dark",
  ) => void;
}) {
  if (!open) return null;

  return (
    <>
      <button
        className="mac-panel-scrim"
        type="button"
        onClick={onClose}
        aria-label="关闭流光玻璃设置"
      />
      <section
        className="mac-liquid-glass-panel"
        data-desktop-interactive
        data-liquid-surface="thick"
        aria-label="流光玻璃设置"
      >
        <header className="mac-glass-panel-header">
          <span className="mac-glass-panel-mark">
            <DropletsIcon />
          </span>
          <span>
            <strong>流光玻璃</strong>
            <small>材质、光学与颜色滤镜</small>
          </span>
          <button
            type="button"
            className="mac-glass-panel-reset"
            onClick={onResetTuning}
            aria-label="恢复全部默认玻璃设置"
            title="恢复全部默认"
          >
            <RefreshCwIcon />
          </button>
        </header>

        <div className="mac-glass-preview" aria-hidden>
          <span className="mac-glass-preview-orb is-primary" />
          <span className="mac-glass-preview-orb is-secondary" />
          <span className="mac-glass-preview-lens">
            <DropletsIcon />
          </span>
          <small>{style === "crystal" ? "Crystal Flow" : "Soft Aurora"}</small>
        </div>

        {/* 桌面环境主题预设 (雪白 / 神经玻璃 / 石墨) */}
        <fieldset className="mac-glass-fieldset">
          <legend>桌面环境主题</legend>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className={cn(
                "flex flex-col items-center justify-center gap-1.5 rounded-xl border p-2 text-xs font-semibold transition-all",
                desktopTheme === "theme-white"
                  ? "border-warning/30 bg-warning/15 text-warning shadow-sm ring-1 ring-warning/30"
                  : "border-black/5 bg-card/40 text-muted-foreground hover:bg-card",
              )}
              onClick={() => onDesktopThemeChange?.("theme-white")}
              aria-pressed={desktopTheme === "theme-white"}
            >
              <SunIcon className="size-4 text-warning" />
              <span>雪白</span>
              <small className="text-[12px] font-normal text-muted-foreground">
                轻柔晨光
              </small>
            </button>

            <button
              type="button"
              className={cn(
                "flex flex-col items-center justify-center gap-1.5 rounded-xl border p-2 text-xs font-semibold transition-all",
                desktopTheme === "theme-glass"
                  ? "border-core/30 bg-core/15 text-core shadow-sm ring-1 ring-core/30"
                  : "border-black/5 bg-card/40 text-muted-foreground hover:bg-card",
              )}
              onClick={() => onDesktopThemeChange?.("theme-glass")}
              aria-pressed={desktopTheme === "theme-glass"}
            >
              <DropletsIcon className="size-4 text-core" />
              <span>神经玻璃</span>
              <small className="text-[12px] font-normal text-muted-foreground">
                澄澈流光
              </small>
            </button>

            <button
              type="button"
              className={cn(
                "flex flex-col items-center justify-center gap-1.5 rounded-xl border p-2 text-xs font-semibold transition-all",
                desktopTheme === "theme-dark"
                  ? "border-core/30 bg-core/15 text-core shadow-sm ring-1 ring-core/30"
                  : "border-black/5 bg-card/40 text-muted-foreground hover:bg-card",
              )}
              onClick={() => onDesktopThemeChange?.("theme-dark")}
              aria-pressed={desktopTheme === "theme-dark"}
            >
              <MoonIcon className="size-4 text-core" />
              <span>石墨</span>
              <small className="text-[12px] font-normal text-muted-foreground">
                冷光玻璃
              </small>
            </button>
          </div>
        </fieldset>

        <fieldset className="mac-glass-fieldset">
          <legend>材质模式</legend>
          <div className="mac-glass-style-options">
            {GLASS_STYLE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={cn(style === option.value && "is-selected")}
                onClick={() => onStyleChange(option.value)}
                aria-pressed={style === option.value}
              >
                <strong>{option.label}</strong>
                <small>{option.description}</small>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="mac-glass-fieldset">
          <legend>动效强度</legend>
          <div className="mac-glass-intensity-options">
            {GLASS_INTENSITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={cn(intensity === option.value && "is-selected")}
                onClick={() => onIntensityChange(option.value)}
                aria-pressed={intensity === option.value}
              >
                {option.label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="mac-glass-fieldset mac-glass-parameter-fieldset">
          <legend>光学参数</legend>
          <div className="mac-glass-parameter-list">
            <MacGlassParameter
              label="透明度"
              value={tuning.transparency}
              min={35}
              max={100}
              unit="%"
              onChange={(transparency) => onTuningChange({ transparency })}
            />
            <MacGlassParameter
              label="磨砂度"
              value={tuning.frost}
              min={0}
              max={64}
              unit="px"
              onChange={(frost) => onTuningChange({ frost })}
            />
            <MacGlassParameter
              label="折射率"
              value={tuning.refraction}
              min={0}
              max={100}
              unit=""
              formatValue={(value) => (1 + value * 0.008).toFixed(2)}
              onChange={(refraction) => onTuningChange({ refraction })}
            />
            <MacGlassParameter
              label="光学厚度"
              value={tuning.thickness}
              min={1}
              max={24}
              unit="mm"
              onChange={(thickness) => onTuningChange({ thickness })}
            />
            <MacGlassParameter
              label="色散 Δn"
              value={tuning.dispersion}
              min={0}
              max={40}
              unit=""
              formatValue={(value) => (value / 1000).toFixed(3)}
              onChange={(dispersion) => onTuningChange({ dispersion })}
            />
            <MacGlassParameter
              label="色彩浓度"
              value={tuning.saturation}
              min={70}
              max={180}
              unit="%"
              onChange={(saturation) => onTuningChange({ saturation })}
            />
          </div>
        </fieldset>

        <fieldset className="mac-glass-fieldset">
          <legend>玻璃滤镜</legend>
          <div className="mac-glass-tint-options">
            {LIQUID_GLASS_TINTS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={cn(tuning.tint === option.value && "is-selected")}
                onClick={() => onTuningChange({ tint: option.value })}
                aria-label={`使用${option.label}滤镜`}
                aria-pressed={tuning.tint === option.value}
              >
                <span style={{ backgroundColor: option.value }} />
                {option.label}
              </button>
            ))}
            <label className="mac-glass-custom-tint" title="自定义颜色">
              <input
                type="color"
                aria-label="自定义玻璃颜色"
                value={tuning.tint}
                onChange={(event) =>
                  onTuningChange({ tint: event.currentTarget.value })
                }
              />
              自定
            </label>
          </div>
          <MacGlassParameter
            label="染色浓度"
            value={tuning.tintStrength}
            min={0}
            max={40}
            unit="%"
            onChange={(tintStrength) => onTuningChange({ tintStrength })}
          />
        </fieldset>

        <footer>
          <span className="mac-glass-live-dot" />
          交互时实时计算，静止后折射层自动休眠
        </footer>
      </section>
    </>
  );
}

export function MacDesktopIcon({ app }: { app: MacShellApp }) {
  return (
    <button
      type="button"
      data-desktop-interactive
      data-liquid-icon
      className="mac-desktop-icon"
      onDoubleClick={app.onOpen}
      onClick={(event) => {
        if (event.detail === 2) app.onOpen();
      }}
      title={`打开${app.name}`}
    >
      <MacAppIcon
        icon={app.icon}
        gradient={app.gradient}
        iconUrl={app.iconUrl}
        appId={app.id}
        state={app.iconState ?? (app.running ? "active" : "default")}
      />
      <span className="mac-desktop-icon-label">{app.name}</span>
    </button>
  );
}

/**
 * A small, viewport-aligned copy of the wallpaper used inside the desktop
 * widgets. Chromium's backdrop-filter can blur the scene reliably, but its
 * custom backdrop displacement is not consistent across compositor paths.
 * Keeping this lens as a clipped, low-opacity copy gives the glass a real
 * colour seam to bend while retaining the regular backdrop-filter fallback.
 */
function MacSurfaceLens() {
  const lensRef = useRef<HTMLSpanElement>(null);
  const wallpaper = useDesktopWallpaperSources();

  useLayoutEffect(() => {
    const lens = lensRef.current;
    const surface = lens?.parentElement;
    if (!lens || !surface) return;

    const sync = () => {
      const rect = surface.getBoundingClientRect();
      lens.style.setProperty("--mac-lens-left", `${rect.left}px`);
      lens.style.setProperty("--mac-lens-top", `${rect.top}px`);
    };

    sync();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(surface);
    window.addEventListener("resize", sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, []);

  return (
    <span ref={lensRef} className="mac-surface-lens" aria-hidden>
      <span className="mac-surface-lens-raster">
        <img
          src={wallpaper.url}
          srcSet={wallpaper.srcSet}
          sizes={wallpaper.sizes}
          alt=""
        />
      </span>
      <MacDesktopWallpaperArtwork />
    </span>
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

export function MacDesktopWidgets({
  onOpenWorkspace,
  onOpenNotifications,
  agentHealth,
}: {
  onOpenWorkspace: () => void;
  onOpenNotifications?: () => void;
  agentHealth: AgentDesktopHealth;
}) {
  const today = new Date();
  const agentCopy: Record<
    AgentDesktopHealthState,
    { title: string; detail: string; label: string }
  > = {
    checking: {
      title: "正在连接 Echo",
      detail: "正在检查本机 Agent Runtime",
      label: "正在连接 Echo Agent，打开 Agent",
    },
    ready: {
      title: "Echo Agent 在线",
      detail: "点击开始新的 Agent 会话",
      label: "Echo Agent 在线，开始新的 Agent 会话",
    },
    "restart-required": {
      title: "Echo Agent 等待重启",
      detail: "Runtime 更新将在重启后生效",
      label: "Echo Agent 等待重启，打开 Agent",
    },
    unavailable: {
      title: "Echo Agent 未连接",
      detail: "点击打开 Agent 检查连接",
      label: "Echo Agent 未连接，打开 Agent 检查连接",
    },
  };
  const statusCopy = agentCopy[agentHealth.state];
  if (agentHealth.state === "ready") {
    if (agentHealth.verifiedBundle && agentHealth.sourceId) {
      statusCopy.title = "Echo Agent 已验证";
      statusCopy.detail = `${agentHealth.version ? `v${agentHealth.version} · ` : ""}${agentHealth.sourceId.slice(0, 8)}`;
      statusCopy.label = `${statusCopy.title}，${statusCopy.detail}，开始新的 Agent 会话`;
    } else {
      statusCopy.detail = agentHealth.version
        ? `v${agentHealth.version} · 来源未验证`
        : "Runtime 版本未知 · 来源未验证";
      statusCopy.label = `${statusCopy.title}，${statusCopy.detail}，开始新的 Agent 会话`;
    }
  }

  return (
    <aside className="mac-widget-stack" data-desktop-interactive>
      <button
        type="button"
        className="mac-calendar-widget"
        data-liquid-surface="thick-dark"
        aria-label="日历"
        onClick={onOpenNotifications}
      >
        <MacSurfaceLens />
        <span className="mac-widget-eyebrow">
          周{"日一二三四五六"[today.getDay()]}
        </span>
        <span className="mac-widget-date">{today.getDate()}</span>
        <span className="mac-widget-caption">
          {today.getFullYear()}年{today.getMonth() + 1}月
        </span>
      </button>
      <button
        type="button"
        className={cn("mac-agent-widget", `is-${agentHealth.state}`)}
        data-liquid-surface="thick-dark"
        data-agent-status={agentHealth.state}
        data-agent-entry="primary"
        onClick={onOpenWorkspace}
        aria-label={statusCopy.label}
      >
        <MacSurfaceLens />
        <span className="mac-agent-orb">
          <EchoMark tone="light" className="size-5" />
        </span>
        <span className="min-w-0 text-left" aria-live="polite">
          <strong>{statusCopy.title}</strong>
          <small>{statusCopy.detail}</small>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 opacity-55" />
      </button>
    </aside>
  );
}

export interface MacSpotlightWindowItem {
  id: string;
  title: string;
  subtitle?: string;
  minimized?: boolean;
  focused?: boolean;
  onFocus: () => void;
}

export interface MacSpotlightCommandItem {
  id: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  onRun: () => void;
}

export interface MacSpotlightAgentItem {
  id: string;
  name: string;
  description?: string | null;
  avatarUrl?: string | null;
  onSelect: () => void;
}

export interface MacSpotlightTaskItem {
  id: string;
  title: string;
  statusLabel: string;
  agentName?: string;
  onOpen: () => void;
}

function resolveSpotlightAgentAvatarSrc(url?: string | null): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return withAgentAvatarVersion(trimmed);
  }
  if (trimmed.startsWith("/api/") || trimmed.startsWith("api/")) {
    const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return withAgentAvatarVersion(`${getBackendBaseURL()}${path}`);
  }
  return withAgentAvatarVersion(trimmed);
}

function SpotlightAgentAvatar({
  name,
  avatarUrl,
}: {
  name: string;
  avatarUrl?: string | null;
}) {
  const src = resolveSpotlightAgentAvatarSrc(avatarUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <span className="grid size-10 shrink-0 place-items-center rounded-full border border-border/60 bg-muted text-foreground/80">
        <BotIcon className="size-5" aria-hidden />
      </span>
    );
  }
  return (
    <span className="relative inline-flex size-10 shrink-0 overflow-hidden rounded-full border border-border/60 bg-muted">
      <img
        src={src}
        alt={name}
        className="size-full object-cover"
        decoding="async"
        onError={() => setFailedSrc(src)}
      />
    </span>
  );
}

export function MacSpotlight({
  open,
  query,
  apps,
  windows = [],
  quickCommands = [],
  agents = [],
  recentTasks = [],
  onQueryChange,
  onClose,
  onSubmit,
  onExecuteInstantAction,
  onDispatchIntent,
}: {
  open: boolean;
  query: string;
  apps: MacShellApp[];
  windows?: MacSpotlightWindowItem[];
  quickCommands?: MacSpotlightCommandItem[];
  agents?: MacSpotlightAgentItem[];
  recentTasks?: MacSpotlightTaskItem[];
  onQueryChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  onExecuteInstantAction?: (action: InstantDesktopAction) => boolean | void;
  onDispatchIntent?: (prompt: string) => void | Promise<unknown>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLowerCase();

  const instantAction = useMemo(
    () => (trimmedQuery ? resolveInstantDesktopAction(trimmedQuery) : null),
    [trimmedQuery],
  );
  const matchedWindows = useMemo(() => {
    if (!needle) return windows.slice(0, 4);
    return windows
      .filter((win) =>
        `${win.title} ${win.subtitle ?? ""}`.toLowerCase().includes(needle),
      )
      .slice(0, 5);
  }, [needle, windows]);
  const matchedCommands = useMemo(() => {
    if (!needle) return quickCommands.slice(0, 5);
    return quickCommands
      .filter((cmd) =>
        `${cmd.label} ${cmd.subtitle ?? ""} ${cmd.keywords ?? ""} ${cmd.shortcut ?? ""}`
          .toLowerCase()
          .includes(needle),
      )
      .slice(0, 6);
  }, [needle, quickCommands]);
  const matchedAgents = useMemo(() => {
    if (!needle) return agents.slice(0, 4);
    return agents
      .filter((agent) =>
        `${agent.id} ${agent.name} ${agent.description ?? ""}`
          .toLowerCase()
          .includes(needle),
      )
      .slice(0, 5);
  }, [agents, needle]);
  const filtered = useMemo(() => {
    if (!needle) return apps.slice(0, 5);
    return apps
      .filter((app) =>
        `${app.name} ${app.subtitle ?? ""}`.toLowerCase().includes(needle),
      )
      .slice(0, 6);
  }, [apps, needle]);
  const matchedTasks = useMemo(() => {
    if (!needle) return recentTasks.slice(0, 3);
    return recentTasks
      .filter((task) =>
        `${task.title} ${task.agentName ?? ""} ${task.statusLabel}`
          .toLowerCase()
          .includes(needle),
      )
      .slice(0, 5);
  }, [needle, recentTasks]);
  const showAgentFallback = Boolean(
    trimmedQuery.length >= 2 && onDispatchIntent,
  );

  const navigableEntries = useMemo(() => {
    const entries: Array<{ key: string; run: () => void }> = [];
    if (instantAction) {
      entries.push({
        key: "instant",
        run: () => {
          if (onExecuteInstantAction) {
            onExecuteInstantAction(instantAction);
          } else {
            onSubmit();
          }
        },
      });
    }
    for (const win of matchedWindows) {
      entries.push({ key: `win:${win.id}`, run: win.onFocus });
    }
    for (const cmd of matchedCommands) {
      entries.push({ key: `cmd:${cmd.id}`, run: cmd.onRun });
    }
    for (const agent of matchedAgents) {
      entries.push({ key: `agent:${agent.id}`, run: agent.onSelect });
    }
    for (const app of filtered) {
      entries.push({ key: `app:${app.id}`, run: app.onOpen });
    }
    for (const task of matchedTasks) {
      entries.push({ key: `task:${task.id}`, run: task.onOpen });
    }
    if (showAgentFallback) {
      entries.push({
        key: "agent-fallback",
        run: () => {
          void onDispatchIntent?.(trimmedQuery);
        },
      });
    }
    return entries;
  }, [
    filtered,
    instantAction,
    matchedAgents,
    matchedCommands,
    matchedTasks,
    matchedWindows,
    onDispatchIntent,
    onExecuteInstantAction,
    onSubmit,
    showAgentFallback,
    trimmedQuery,
  ]);

  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    setActiveIndex(0);
  }, [open, trimmedQuery]);

  const clampedActiveIndex =
    navigableEntries.length > 0
      ? Math.min(activeIndex, navigableEntries.length - 1)
      : -1;

  const indexByKey = useMemo(
    () => new Map(navigableEntries.map((entry, idx) => [entry.key, idx])),
    [navigableEntries],
  );

  useEffect(() => {
    if (!open || clampedActiveIndex < 0) return;
    activeItemRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [clampedActiveIndex, open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;
  const hasAnyResults = navigableEntries.length > 0;

  return (
    <div
      className="mac-overlay mac-spotlight-overlay"
      data-desktop-interactive
      onPointerDown={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="全局指挥中心"
        data-testid="spotlight-command-hub"
        className="mac-spotlight"
        data-liquid-surface="thick"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="mac-spotlight-input-row">
          <SearchIcon className="mac-spotlight-search-icon" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                if (navigableEntries.length === 0) return;
                event.preventDefault();
                setActiveIndex((prev) => (prev + 1) % navigableEntries.length);
                return;
              }
              if (event.key === "ArrowUp") {
                if (navigableEntries.length === 0) return;
                event.preventDefault();
                setActiveIndex(
                  (prev) =>
                    (prev - 1 + navigableEntries.length) %
                    navigableEntries.length,
                );
                return;
              }
              if (event.key === "Enter") {
                const activeEntry =
                  clampedActiveIndex >= 0
                    ? navigableEntries[clampedActiveIndex]
                    : undefined;
                if (activeEntry) {
                  event.preventDefault();
                  activeEntry.run();
                  onClose();
                  return;
                }
                onSubmit();
              }
              if (event.key === "Escape") onClose();
            }}
            placeholder="搜索应用、系统指令或直接交代 Echo 任务…"
            className="mac-spotlight-input"
          />
          <kbd className="mac-keycap">esc</kbd>
        </div>
        <div className="mac-spotlight-results">
          {instantAction && (
            <>
              <p className="mac-spotlight-heading">瞬时直达</p>
              {(() => {
                const idx = indexByKey.get("instant") ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    data-testid="spotlight-instant-result"
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      if (onExecuteInstantAction) {
                        onExecuteInstantAction(instantAction);
                      } else {
                        onSubmit();
                      }
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-amber-400/35 bg-amber-500/15 text-amber-400">
                      <ZapIcon className="size-5" />
                    </span>
                    <span>
                      <strong>{instantAction.label}</strong>
                      <small>零等待瞬时执行 · OS 级控制</small>
                    </span>
                    <span className="mac-result-kind">瞬时直达</span>
                  </button>
                );
              })()}
            </>
          )}

          {matchedWindows.length > 0 && (
            <>
              <p className="mac-spotlight-heading">已打开窗口</p>
              {matchedWindows.map((win) => {
                const key = `win:${win.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-window-${win.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      win.onFocus();
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border/60 bg-background/70 text-foreground/85">
                      <AppWindowIcon className="size-5" aria-hidden />
                    </span>
                    <span>
                      <strong>{win.title}</strong>
                      <small>
                        {win.subtitle ||
                          (win.minimized ? "已最小化 · 点击恢复" : "点击聚焦")}
                      </small>
                    </span>
                    <span className="mac-result-kind">
                      {win.focused ? "当前窗口" : "窗口"}
                    </span>
                  </button>
                );
              })}
            </>
          )}

          {matchedCommands.length > 0 && (
            <>
              <p className="mac-spotlight-heading">办公快捷命令</p>
              {matchedCommands.map((cmd) => {
                const key = `cmd:${cmd.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-command-${cmd.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      cmd.onRun();
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
                      <Columns2Icon className="size-5" aria-hidden />
                    </span>
                    <span>
                      <strong>{cmd.label}</strong>
                      <small>{cmd.subtitle || "办公工作区与窗口控制"}</small>
                    </span>
                    <span className="mac-result-kind">
                      {cmd.shortcut || "命令"}
                    </span>
                  </button>
                );
              })}
            </>
          )}

          {matchedAgents.length > 0 && (
            <>
              <p className="mac-spotlight-heading">Agent 团队</p>
              {matchedAgents.map((agent) => {
                const key = `agent:${agent.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-agent-${agent.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      agent.onSelect();
                      onClose();
                    }}
                  >
                    <SpotlightAgentAvatar
                      name={agent.name}
                      avatarUrl={agent.avatarUrl}
                    />
                    <span>
                      <strong>{agent.name}</strong>
                      <small>{agent.description || "在工作台中发起对话"}</small>
                    </span>
                    <span className="mac-result-kind">Agent</span>
                  </button>
                );
              })}
            </>
          )}

          {filtered.length > 0 && (
            <>
              <p className="mac-spotlight-heading">
                {needle ? "应用程序" : "常用应用"}
              </p>
              {filtered.map((app) => {
                const key = `app:${app.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    key={app.id}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      app.onOpen();
                      onClose();
                    }}
                  >
                    <MacAppIcon
                      icon={app.icon}
                      gradient={app.gradient}
                      iconUrl={app.iconUrl}
                      appId={app.id}
                      state={app.iconState ?? (app.running ? "active" : "default")}
                    />
                    <span>
                      <strong>{app.name}</strong>
                      <small>{app.subtitle || "应用程序"}</small>
                    </span>
                    <span className="mac-result-kind">应用程序</span>
                  </button>
                );
              })}
            </>
          )}

          {matchedTasks.length > 0 && (
            <>
              <p className="mac-spotlight-heading">最近任务</p>
              {matchedTasks.map((task) => {
                const key = `task:${task.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-task-${task.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      task.onOpen();
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-core/25 bg-core/10 text-core">
                      <ListChecksIcon className="size-5" aria-hidden />
                    </span>
                    <span>
                      <strong>{task.title}</strong>
                      <small>
                        {[task.agentName, task.statusLabel]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <span className="mac-result-kind">{task.statusLabel}</span>
                  </button>
                );
              })}
            </>
          )}

          {showAgentFallback && (
            <>
              {matchedWindows.length +
                matchedCommands.length +
                matchedAgents.length +
                filtered.length +
                matchedTasks.length >
                0 && <p className="mac-spotlight-heading">智能体直达</p>}
              {(() => {
                const idx = indexByKey.get("agent-fallback") ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    data-testid="spotlight-agent-fallback"
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      void onDispatchIntent?.(trimmedQuery);
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-400">
                      <SparklesIcon className="size-5" />
                    </span>
                    <span>
                      <strong>交给 Echo 处理：“{trimmedQuery}”</strong>
                      <small>派发至后台智能体执行并实时同步状态</small>
                    </span>
                    <span className="mac-result-kind">AI 意图</span>
                  </button>
                );
              })()}
            </>
          )}

          {!hasAnyResults && (
            <div className="mac-spotlight-empty">没有找到匹配的项目</div>
          )}
        </div>
        <footer className="mac-spotlight-footer">
          <span>↑↓ 导航 · Return 执行</span>
          <span>Ctrl+K / Ctrl+Space 呼出全局指挥中心</span>
        </footer>
      </section>
    </div>
  );
}

/**
 * Exit animation length; keep in step with `tahoe-launchpad-veil-out` and
 * `tahoe-launchpad-zoom-out` in styles/macos-tahoe-shell.css.
 */
const LAUNCHPAD_EXIT_MS = 240;

/**
 * Launchpad grid for a viewport: 7 columns on a wide screen, fewer as it
 * narrows, and as many rows as fit between the search capsule and the Dock.
 */
export function launchpadGridFor(width: number, height: number) {
  const columns =
    width >= 1280
      ? 7
      : width >= 1024
        ? 6
        : width >= 800
          ? 5
          : width >= 560
            ? 4
            : 3;
  // Menu bar, search capsule and top margin above; page dots and Dock below.
  const usable = height - 25 - 112 - 150;
  const rows = Math.max(2, Math.min(5, Math.floor(usable / 128)));
  return { columns, rows, perPage: columns * rows };
}

function readLaunchpadGrid() {
  return launchpadGridFor(
    typeof window === "undefined" ? 1440 : window.innerWidth,
    typeof window === "undefined" ? 900 : window.innerHeight,
  );
}

function useLaunchpadGrid(active: boolean) {
  const [grid, setGrid] = useState(readLaunchpadGrid);
  useEffect(() => {
    if (!active) return;
    const sync = () => setGrid(readLaunchpadGrid());
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [active]);
  return grid;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function MacLaunchpad({
  open,
  apps,
  onClose,
}: {
  open: boolean;
  apps: MacShellApp[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  // Stays mounted for the zoom-out after `open` turns false.
  const [exiting, setExiting] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setPage(0);
      setExiting(false);
    } else {
      setExiting(!prefersReducedMotion());
    }
  }

  useEffect(() => {
    if (!exiting) return;
    const timer = window.setTimeout(() => setExiting(false), LAUNCHPAD_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [exiting]);

  const grid = useLaunchpadGrid(open);
  const visibleApps = useMemo(() => {
    const value = query.trim().toLowerCase();
    return value
      ? apps.filter((app) =>
          `${app.name} ${app.subtitle ?? ""}`.toLowerCase().includes(value),
        )
      : apps;
  }, [apps, query]);
  const pages = useMemo(() => {
    const chunks: MacShellApp[][] = [];
    for (let start = 0; start < visibleApps.length; start += grid.perPage) {
      chunks.push(visibleApps.slice(start, start + grid.perPage));
    }
    return chunks.length ? chunks : [[]];
  }, [visibleApps, grid.perPage]);
  const currentPage = Math.min(page, pages.length - 1);

  const goToPage = (next: number) =>
    setPage(Math.max(0, Math.min(pages.length - 1, next)));

  // Escape clears a search first, then closes; Left/Right turn pages unless
  // the caret is busy inside a non-empty search.
  const pageCount = pages.length;
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (query) setQuery("");
        else onClose();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" && query) return;
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      setPage((value) => Math.max(0, Math.min(pageCount - 1, value + step)));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, query, pageCount]);

  // A wheel or trackpad flick turns one page, then rests briefly so a single
  // gesture never skips several pages.
  const wheelRef = useRef({ total: 0, lockedUntil: 0 });
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (pages.length < 2) return;
    const now = performance.now();
    const wheel = wheelRef.current;
    if (now < wheel.lockedUntil) return;
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;
    wheel.total += delta;
    if (Math.abs(wheel.total) < 40) return;
    goToPage(currentPage + (wheel.total > 0 ? 1 : -1));
    wheel.total = 0;
    wheel.lockedUntil = now + 450;
  };

  // A horizontal mouse drag across the grid also turns the page.
  const dragRef = useRef<{ x: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  if (!open && !exiting) return null;
  return (
    <div
      className="mac-launchpad"
      data-desktop-interactive
      data-state={open ? "open" : "closed"}
      role="dialog"
      aria-modal="true"
      aria-label="应用库"
      onWheel={onWheel}
      onPointerDown={(event) => {
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        dragRef.current = { x: event.clientX, moved: false };
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag && Math.abs(event.clientX - drag.x) > 8) drag.moved = true;
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag?.moved) return;
        const dx = event.clientX - drag.x;
        suppressClickRef.current = true;
        if (Math.abs(dx) > 60) goToPage(currentPage + (dx < 0 ? 1 : -1));
      }}
      onClick={(event) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        // Clicking the blurred wallpaper (anywhere but an app, the search or
        // the page dots) closes Launchpad, as on macOS.
        if (
          event.target instanceof Element &&
          !event.target.closest(
            ".mac-launchpad-app, .mac-launchpad-search, .mac-page-dots, .mac-launchpad-close",
          )
        ) {
          onClose();
        }
      }}
    >
      <div className="mac-launchpad-backdrop" aria-hidden />
      <button
        type="button"
        onClick={onClose}
        className="mac-launchpad-close"
        aria-label="关闭应用库"
      >
        <XIcon className="size-4" />
      </button>
      <div className="mac-launchpad-search">
        <SearchIcon className="size-3.5" aria-hidden />
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
          }}
          placeholder="搜索"
          aria-label="搜索应用"
          autoFocus
        />
      </div>
      <div
        className="mac-launchpad-pages"
        style={
          {
            "--launchpad-columns": grid.columns,
            "--launchpad-rows": grid.rows,
          } as CSSProperties
        }
      >
        <div
          className="mac-launchpad-strip"
          style={{ transform: `translateX(${currentPage * -100}%)` }}
        >
          {pages.map((pageApps, index) => (
            <div
              key={index}
              className="mac-launchpad-grid"
              inert={index !== currentPage}
              aria-hidden={index !== currentPage || undefined}
            >
              {pageApps.map((app) => (
                <button
                  type="button"
                  key={app.id}
                  className="mac-launchpad-app"
                  onClick={() => {
                    if (suppressClickRef.current) return;
                    app.onOpen();
                    onClose();
                  }}
                >
                  <MacAppIcon
                    icon={app.icon}
                    gradient={app.gradient}
                    iconUrl={app.iconUrl}
                    appId={app.id}
                    state={
                      app.iconState ?? (app.running ? "active" : "default")
                    }
                  />
                  <span className="mac-launchpad-label">{app.name}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        {visibleApps.length === 0 && (
          <p className="mac-launchpad-empty">没有找到匹配的应用</p>
        )}
      </div>
      {pages.length > 1 && (
        <div className="mac-page-dots" role="group" aria-label="应用库页面">
          {pages.map((_, index) => (
            <button
              type="button"
              key={index}
              className={cn(index === currentPage && "is-active")}
              aria-label={`第 ${index + 1} 页`}
              aria-current={index === currentPage ? "page" : undefined}
              onClick={() => goToPage(index)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function MacControlCenter({
  open,
  onClose,
  onOpenSettings,
  onOpenLiquidGlass,
  systemControls,
  onSetWifiEnabled,
  onSetBluetoothEnabled,
  onSetAudioVolume,
  onSetDisplayBrightness,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenLiquidGlass?: () => void;
  systemControls?: SystemControlState | null;
  onSetWifiEnabled?: (enabled: boolean) => Promise<unknown> | unknown;
  onSetBluetoothEnabled?: (enabled: boolean) => Promise<unknown> | unknown;
  onSetAudioVolume?: (percentage: number) => Promise<unknown> | unknown;
  onSetDisplayBrightness?: (percentage: number) => Promise<unknown> | unknown;
}) {
  const [previewWifi, setPreviewWifi] = useState(true);
  const [previewBluetooth, setPreviewBluetooth] = useState(true);
  const [focus, setFocus] = useState(false);
  const [brightness, setBrightness] = useState(78);
  const [volume, setVolume] = useState(42);
  const [busyControl, setBusyControl] = useState<"wifi" | "bluetooth" | null>(
    null,
  );

  useEffect(() => {
    const nativeBrightness = systemControls?.display?.brightness;
    const nativeVolume = systemControls?.audio?.volume;
    if (typeof nativeBrightness === "number") {
      setBrightness(nativeBrightness);
    }
    if (typeof nativeVolume === "number") {
      setVolume(nativeVolume);
    }
  }, [systemControls]);

  const nativeControls = systemControls?.nativeShell === true;
  const wifi = nativeControls
    ? systemControls.wifi.enabled === true
    : previewWifi;
  const bluetooth = nativeControls
    ? systemControls.bluetooth.enabled === true
    : previewBluetooth;
  const wifiUnavailable =
    nativeControls &&
    (!systemControls?.wifi.available || systemControls?.wifi.enabled === null);
  const bluetoothUnavailable =
    nativeControls &&
    (!systemControls?.bluetooth.available ||
      !systemControls?.bluetooth.present ||
      systemControls?.bluetooth.enabled === null);

  const toggleWifi = async () => {
    const next = !wifi;
    if (!nativeControls) {
      setPreviewWifi(next);
      return;
    }
    if (wifiUnavailable || !onSetWifiEnabled) return;
    setBusyControl("wifi");
    try {
      await onSetWifiEnabled(next);
    } finally {
      setBusyControl(null);
    }
  };

  const toggleBluetooth = async () => {
    const next = !bluetooth;
    if (!nativeControls) {
      setPreviewBluetooth(next);
      return;
    }
    if (bluetoothUnavailable || !onSetBluetoothEnabled) return;
    setBusyControl("bluetooth");
    try {
      await onSetBluetoothEnabled(next);
    } finally {
      setBusyControl(null);
    }
  };

  const commitSlider = (kind: "audio" | "display", value: number) => {
    if (!nativeControls) return;
    if (kind === "audio") void onSetAudioVolume?.(value);
    else void onSetDisplayBrightness?.(value);
  };

  if (!open) return null;
  return (
    <>
      <button
        className="mac-panel-scrim"
        type="button"
        onClick={onClose}
        aria-label="关闭控制中心"
      />
      <section className="mac-control-center" data-desktop-interactive>
        <div className="mac-control-grid">
          <button
            type="button"
            className="mac-control-network"
            data-liquid-surface="thick"
            disabled={wifiUnavailable || busyControl === "wifi"}
            onClick={() => void toggleWifi()}
          >
            <span className={cn("mac-control-round", wifi && "is-on")}>
              <WifiIcon />
            </span>
            <span>
              <strong>Wi-Fi</strong>
              <small>
                {wifiUnavailable
                  ? "不可用"
                  : wifi
                    ? systemControls?.wifi.connection || "打开"
                    : "关闭"}
              </small>
            </span>
            <ChevronRightIcon className="ml-auto size-3.5 opacity-40" />
          </button>
          <button
            type="button"
            className="mac-control-network"
            data-liquid-surface="thick"
            disabled={bluetoothUnavailable || busyControl === "bluetooth"}
            onClick={() => void toggleBluetooth()}
          >
            <span className={cn("mac-control-round", bluetooth && "is-on")}>
              <BluetoothIcon />
            </span>
            <span>
              <strong>蓝牙</strong>
              <small>
                {bluetoothUnavailable ? "不可用" : bluetooth ? "打开" : "关闭"}
              </small>
            </span>
            <ChevronRightIcon className="ml-auto size-3.5 opacity-40" />
          </button>
          <button
            type="button"
            className={cn("mac-control-tile", focus && "is-on")}
            data-liquid-surface="thick"
            aria-pressed={focus}
            onClick={() => setFocus((value) => !value)}
          >
            <span className="mac-control-round">
              <MoonIcon />
            </span>
            <strong>专注模式</strong>
          </button>
          {onOpenLiquidGlass ? (
            <button
              type="button"
              className="mac-control-tile"
              data-liquid-surface="thick"
              onClick={() => {
                onClose();
                onOpenLiquidGlass();
              }}
              title="调节流光玻璃材质与光泽"
            >
              <span className="mac-control-round">
                <DropletsIcon />
              </span>
              <strong>流光玻璃</strong>
            </button>
          ) : (
            <button
              type="button"
              className="mac-control-tile"
              data-liquid-surface="thick"
              onClick={onOpenSettings}
            >
              <span className="mac-control-round">
                <SettingsIcon />
              </span>
              <strong>系统设置</strong>
            </button>
          )}
        </div>
        <label className="mac-control-slider" data-liquid-surface="thick">
          <span>
            <SunIcon className="size-4" />
            显示器
          </span>
          <input
            type="range"
            min="10"
            max="100"
            value={brightness}
            style={
              { "--mac-control-progress": `${brightness}%` } as CSSProperties
            }
            aria-label="显示器亮度"
            disabled={nativeControls && !systemControls.display.available}
            onChange={(event) => setBrightness(Number(event.target.value))}
            onPointerUp={(event) =>
              commitSlider("display", Number(event.currentTarget.value))
            }
            onKeyUp={(event) =>
              commitSlider("display", Number(event.currentTarget.value))
            }
          />
        </label>
        <label className="mac-control-slider" data-liquid-surface="thick">
          <span>
            <Volume2Icon className="size-4" />
            声音
          </span>
          <input
            type="range"
            min="0"
            max="100"
            value={volume}
            style={{ "--mac-control-progress": `${volume}%` } as CSSProperties}
            aria-label="系统音量"
            disabled={nativeControls && !systemControls.audio.available}
            onChange={(event) => setVolume(Number(event.target.value))}
            onPointerUp={(event) =>
              commitSlider("audio", Number(event.currentTarget.value))
            }
            onKeyUp={(event) =>
              commitSlider("audio", Number(event.currentTarget.value))
            }
          />
        </label>
        <div className="mac-control-footer">
          <span>
            <CommandIcon className="size-3.5" /> ECHO OS
          </span>
          <button type="button" onClick={onOpenSettings}>
            控制中心设置…
          </button>
        </div>
      </section>
    </>
  );
}

export function MacNotificationCenter({
  open,
  onClose,
  notifications = [],
  nativeServiceAvailable = false,
  onDismiss,
  onClear,
}: {
  open: boolean;
  onClose: () => void;
  notifications?: NativeNotification[];
  nativeServiceAvailable?: boolean;
  onDismiss?: (notificationId: number) => void;
  onClear?: () => void;
}) {
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), 1).getDay();
  const days = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  if (!open) return null;
  return (
    <>
      <button
        className="mac-panel-scrim"
        type="button"
        onClick={onClose}
        aria-label="关闭通知中心"
      />
      <aside className="mac-notification-center" data-desktop-interactive>
        <div className="mac-notification-date" data-liquid-surface="thin">
          <span className="mac-notification-day-row">
            <span>周{"日一二三四五六"[today.getDay()]}</span>
            {notifications.length > 0 && onClear && (
              <button type="button" onClick={onClear}>
                全部清除
              </button>
            )}
          </span>
          <strong>
            {today.getMonth() + 1}月{today.getDate()}日
          </strong>
        </div>
        <section className="mac-calendar-panel" data-liquid-surface="thick">
          <header>
            <strong>
              {today.getFullYear()}年{today.getMonth() + 1}月
            </strong>
            <span>‹　›</span>
          </header>
          <div className="mac-calendar-week">
            {"日一二三四五六".split("").map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="mac-calendar-days">
            {Array.from({ length: first }, (_, i) => (
              <span key={`blank-${i}`} />
            ))}
            {Array.from({ length: days }, (_, i) => (
              <span
                key={i + 1}
                className={i + 1 === today.getDate() ? "is-today" : ""}
              >
                {i + 1}
              </span>
            ))}
          </div>
        </section>
        <div className="mac-notification-list" role="list">
          {notifications.map((notification) => (
            <section
              className="mac-notification-card"
              role="listitem"
              key={notification.id}
              data-liquid-surface="thick"
            >
              <div className="mac-notification-app">
                <span>
                  <EchoMark tone="light" />
                </span>
                <strong>{notification.appName}</strong>
                <small>
                  {new Intl.DateTimeFormat("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  }).format(new Date(notification.updatedAt))}
                </small>
                {onDismiss && (
                  <button
                    type="button"
                    className="mac-notification-dismiss"
                    onClick={() => onDismiss(notification.id)}
                    aria-label={`清除 ${notification.appName} 通知`}
                  >
                    <XIcon />
                  </button>
                )}
              </div>
              {notification.summary && <p>{notification.summary}</p>}
              {notification.body && <span>{notification.body}</span>}
            </section>
          ))}
          {notifications.length === 0 && (
            <section
              className="mac-notification-empty"
              role="status"
              data-liquid-surface="thick"
            >
              <BellIcon />
              <strong>暂无通知</strong>
              <span>
                {nativeServiceAvailable
                  ? "来自应用和系统服务的新通知会显示在这里。"
                  : "系统通知在 ECHO OS 原生 Linux 会话中启用。"}
              </span>
            </section>
          )}
        </div>
      </aside>
    </>
  );
}

export function MacAboutDialog({
  open,
  onClose,
  onOpenSettings,
  agentHealth,
  updateStatus,
  updateCapabilities,
  updateBusy = false,
  onRefreshUpdate,
  onApplyUpdate,
  onRestart,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  agentHealth: AgentDesktopHealth;
  updateStatus?: SystemUpdateStatus | null;
  updateCapabilities?: SystemUpdateCapabilities | null;
  updateBusy?: boolean;
  onRefreshUpdate?: () => void;
  onApplyUpdate?: () => void;
  onRestart?: () => void;
}) {
  useEscapeToClose(open, onClose);
  // The desktop is Chinese-first; the English lines stay English only in an
  // English UI. Read the context directly so About also renders without one.
  const english = (useContext(I18nContext)?.locale ?? "zh-CN").startsWith("en");
  if (!open) return null;
  const state = updateStatus?.state || "unavailable";
  const updateCopy: Record<
    SystemUpdateStatus["state"],
    { title: string; detail: string }
  > = {
    idle: {
      title: "等待自动检查",
      detail: "系统会在联网并接通电源后检查签名更新。",
    },
    checking: {
      title: "正在检查更新",
      detail: "正在通过 HTTPS 下载并验证发布签名。",
    },
    ready: {
      title: updateStatus?.version
        ? `ECHO OS ${updateStatus.version} 已认证`
        : "更新已认证",
      detail: "安装将写入未启用的系统槽，当前系统保持可启动。",
    },
    installing: {
      title: "正在安装到备用系统",
      detail: "请保持供电；完成前不会切换当前启动系统。",
    },
    "reboot-required": {
      title: updateStatus?.version
        ? `ECHO OS ${updateStatus.version} 已就绪`
        : "更新已就绪",
      detail: "新系统已写入备用槽，重新启动后进行首次验证启动。",
    },
    failed: {
      title: "最近一次更新未完成",
      detail: "当前系统没有被替换；系统会保留可启动的旧槽。",
    },
    unavailable: {
      title: "原生系统更新不可用",
      detail:
        updateStatus?.error || "请在 ECHO OS 原生 Linux 桌面中查看系统更新。",
    },
  };
  const copy = updateCopy[state];
  const active = state === "checking" || state === "installing" || updateBusy;
  const agentStateCopy: Record<AgentDesktopHealthState, string> = {
    checking: "正在检查",
    ready: agentHealth.verifiedBundle ? "已验证并在线" : "在线",
    "restart-required": "等待重启",
    unavailable: "未连接",
  };
  return (
    <div
      className="mac-overlay mac-dialog-overlay"
      data-desktop-interactive
      onPointerDown={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="关于本机"
        className="mac-about-dialog"
        data-liquid-surface="ultra-thick"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="mac-about-close"
          onClick={onClose}
          aria-label="关闭"
        >
          <XIcon aria-hidden />
        </button>
        <div className="mac-about-mark">
          <EchoMark tone="light" />
        </div>
        <h1>ECHO OS</h1>
        <p>
          {english ? "Personal Agent Operating System" : "个人智能体操作系统"}
        </p>
        <dl data-liquid-surface="thick">
          <div>
            <dt>版本</dt>
            <dd>{__ECHO_OS_VERSION__}</dd>
          </div>
          <div>
            <dt>Agent</dt>
            <dd>{agentStateCopy[agentHealth.state]}</dd>
          </div>
          <div>
            <dt>Agent 版本</dt>
            <dd>{agentHealth.version || "未知"}</dd>
          </div>
          <div>
            <dt>Agent 来源</dt>
            {/* The id is mono telemetry; the Chinese fallback keeps the 12px floor. */}
            <dd
              className={
                agentHealth.sourceId ? "mac-about-agent-source" : undefined
              }
            >
              {agentHealth.sourceId || "未提供"}
            </dd>
          </div>
          <div>
            <dt>来源验证</dt>
            <dd>
              {agentHealth.verifiedBundle ? "已验证镜像 bundle" : "来源未验证"}
            </dd>
          </div>
          <div>
            <dt>系统</dt>
            <dd>{english ? "Debian Appliance Layer" : "Debian 设备层"}</dd>
          </div>
        </dl>
        <section
          className="mac-about-update"
          aria-label="系统更新"
          data-liquid-surface="thick"
        >
          <div className="mac-about-update-heading">
            <span className="mac-about-update-icon" aria-hidden>
              {active ? (
                <Loader2Icon className="is-spinning" />
              ) : state === "ready" || state === "reboot-required" ? (
                <CheckCircle2Icon />
              ) : (
                <RefreshCwIcon />
              )}
            </span>
            <span>
              <strong>{copy.title}</strong>
              <small>{copy.detail}</small>
            </span>
          </div>
          <div className="mac-about-update-actions">
            <button
              type="button"
              onClick={onRefreshUpdate}
              disabled={active || !updateCapabilities?.status}
            >
              刷新状态
            </button>
            {state === "ready" && (
              <button
                type="button"
                className="is-primary"
                onClick={onApplyUpdate}
                disabled={active || !updateCapabilities?.apply}
              >
                安装更新…
              </button>
            )}
            {state === "reboot-required" && (
              <button
                type="button"
                className="is-primary"
                onClick={onRestart}
                disabled={!onRestart}
              >
                重新启动…
              </button>
            )}
          </div>
        </section>
        <button
          type="button"
          className="mac-about-settings"
          onClick={onOpenSettings}
        >
          打开系统设置…
        </button>
        <small>© 2026 ECHO</small>
      </section>
    </div>
  );
}

const SYSTEM_ACTION_COPY: Record<
  MacSystemAction,
  { title: string; detail: string; confirm: string }
> = {
  logout: {
    title: "退出当前 ECHO OS 会话？",
    detail: "正在运行的应用会被关闭，并返回本地系统登录界面。",
    confirm: "退出登录",
  },
  suspend: {
    title: "让 ECHO OS 进入睡眠？",
    detail: "当前会话会暂停，按电源键或键盘即可唤醒设备。",
    confirm: "睡眠",
  },
  restart: {
    title: "重新启动 ECHO OS？",
    detail: "正在运行的应用会被关闭，请先保存尚未完成的工作。",
    confirm: "重新启动",
  },
  shutdown: {
    title: "关闭 ECHO OS？",
    detail: "正在运行的应用会被关闭，设备需要再次按下电源键才能启动。",
    confirm: "关机",
  },
};

/**
 * Modal shell dialogs mark themselves aria-modal, which makes the desktop's
 * global Escape handlers stand down; the dialog then owns Escape itself.
 */
function useEscapeToClose(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, onClose]);
}

// Signing out of ECHO OS in a browser ends only this browser's session; the
// device and its tasks keep running.
const WEB_LOGOUT_COPY = {
  title: "退出这个浏览器里的 ECHO OS？",
  detail: "设备上的任务会继续运行。再次使用时需要输入设备密码。",
  confirm: "退出登录",
};

export function MacSystemActionDialog({
  action,
  busy,
  error,
  onCancel,
  onConfirm,
  webSession = false,
}: {
  action: MacSystemAction | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  /** No native shell: logout ends the browser session only. */
  webSession?: boolean;
}) {
  useEscapeToClose(Boolean(action) && !busy, onCancel);
  if (!action) return null;
  const copy =
    action === "logout" && webSession
      ? WEB_LOGOUT_COPY
      : SYSTEM_ACTION_COPY[action];
  return (
    <div
      className="mac-system-action-overlay"
      data-desktop-interactive
      onPointerDown={() => !busy && onCancel()}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="mac-system-action-title"
        className="mac-system-action-dialog"
        data-liquid-surface="ultra-thick"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="mac-system-action-mark">
          <EchoMark tone="light" />
        </div>
        <div className="mac-system-action-copy">
          <h2 id="mac-system-action-title">{copy.title}</h2>
          <p>{copy.detail}</p>
          {error && <p className="mac-system-action-error">{error}</p>}
        </div>
        <div className="mac-system-action-buttons">
          <button type="button" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="is-primary"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "正在执行…" : copy.confirm}
          </button>
        </div>
      </section>
    </div>
  );
}

export function MacLockedBadge() {
  return (
    <span className="mac-locked-badge">
      <LockIcon />
      安全会话
    </span>
  );
}

export function MacStatusPill() {
  return (
    <span className="mac-status-pill">
      <InfoIcon />
      本地模式
    </span>
  );
}

export const MAC_SYSTEM_APPS = {
  launchpad: {
    icon: LayoutGridIcon,
    gradient: "linear-gradient(150deg, #1e1b4b 0%, #0f172a 60%, #020617 100%)",
  },
  settings: {
    icon: SettingsIcon,
    gradient: "linear-gradient(150deg, #94a3b8 0%, #475569 60%, #334155 100%)",
  },
  appStore: {
    icon: ShoppingBagIcon,
    gradient: "linear-gradient(150deg, #38bdf8 0%, #2563eb 55%, #1e40af 100%)",
  },
  notifications: {
    icon: BellIcon,
    gradient: "linear-gradient(145deg, #ff6b6b, #d3183e)",
  },
  agent: {
    icon: BotIcon,
    gradient: "linear-gradient(145deg, #7c5cff, #2b54d6)",
  },
  disk: {
    icon: HardDriveIcon,
    gradient: "linear-gradient(145deg, #e6e9ee, #89919d)",
  },
};
