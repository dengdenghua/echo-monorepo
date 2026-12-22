import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { useDesktopWallpaperSources } from "@/appliance/desktop-wallpaper";
import {
  BellIcon,
  BotIcon,
  ChevronRightIcon,
  LayersIcon,
  HardDriveIcon,
  ImageIcon,
  InfoIcon,
  LayoutGridIcon,
  LockIcon,
  MoonIcon,
  PaletteIcon,
  SearchIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShoppingBagIcon,
  SlidersHorizontalIcon,
  SunIcon,
  TvIcon,
  WifiIcon,
  WifiOffIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { MacBatteryIcon } from "./mac-battery-icon";
import { EchoMark } from "@/components/brand/echo-mark";
import type {
  AgentDesktopHealth,
  AgentDesktopHealthState,
} from "@/appliance/agent-health";
import type { SystemControlState } from "@/types/electron";
import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import "@/styles/macos-desktop.css";
// Tahoe shell layer: menu bar, Dock platter, Launchpad and window chrome.
import "@/styles/macos-tahoe-shell.css";
import "@/styles/macos/echo-optical-shell.css";

import {
  appStatusDescription,
  isMacOsPlatform,
  useEscapeToClose,
  useMenuPresence,
  type MacShellApp,
  type MacSystemAction,
  type MacSystemCapabilities,
} from "./mac-shell-types";
import { MacAppIcon, MacDesktopWallpaperArtwork } from "./mac-app-icon";

type MenuAction = {
  label?: string;
  shortcut?: string;
  divider?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
};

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
  panelRef,
  closing,
}: {
  items: MenuAction[];
  panelRef: RefObject<HTMLDivElement | null>;
  closing: boolean;
}) {
  return (
    <div
      className="mac-menu-dropdown"
      ref={panelRef}
      inert={closing}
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
  superDevice,
  centerContent,
  desktopTheme = "theme-white",
  onToggleTheme,
  onCycleWallpaper,
  wallpaperLabel,
  showBattery = false,
  showWifi = false,
  onToggleMissionControl,
  desktopMode,
  focusMode = false,
  onToggleDesktopMode,
  onToggleFocusMode,
  onOpenWorkbench,
  onOpenBrowser,
  pendingApprovalCount = 0,
  onOpenTaskSpace,
  onOpenDecisionInbox,
  onOpenMemorySentinel,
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
  superDevice?: ReactNode;
  centerContent?: ReactNode;
  desktopTheme?: "theme-white" | "theme-glass" | "theme-dark";
  onToggleTheme?: () => void;
  onCycleWallpaper?: () => void;
  wallpaperLabel?: string;
  showBattery?: boolean;
  showWifi?: boolean;
  desktopMode?: DesktopMode;
  focusMode?: boolean;
  onToggleDesktopMode?: () => void;
  onToggleFocusMode?: () => void;
  onOpenWorkbench?: () => void;
  onOpenBrowser?: () => void;
  pendingApprovalCount?: number;
  onOpenTaskSpace?: () => void;
  onOpenDecisionInbox?: () => void;
  onOpenMemorySentinel?: () => void;
}) {
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const menuRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const visibleMenu = useMenuPresence(activeMenu, panelRef);

  useEscapeToClose(Boolean(activeMenu), () => {
    const closingKey = activeMenu;
    const activeEl =
      typeof document !== "undefined" ? document.activeElement : null;
    const shouldReturnFocus =
      Boolean(closingKey) &&
      activeEl instanceof Node &&
      Boolean(menuRef.current?.contains(activeEl));
    setActiveMenu(null);
    if (closingKey && shouldReturnFocus) {
      focusMenuTitle(closingKey);
    }
  });

  useEffect(() => {
    // The clock only displays minutes. Don't rerender open menus every second.
    let timer: number | undefined;
    const tick = () => {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const time = new Date();
      setNow(time);
      timer = window.setTimeout(tick, 60_000 - (time.getTime() % 60_000));
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  useEffect(() => {
    if (!activeMenu) return;
    const close = (event: Event) => {
      const root = menuRef.current?.querySelector(".mac-menu-left");
      if (!root?.contains(event.target as Node)) setActiveMenu(null);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("focusin", close);
    };
  }, [activeMenu]);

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
        const keys = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>("[data-menu-root]"),
        )
          .filter((node) => getComputedStyle(node).display !== "none")
          .map((node) => node.dataset.menuRoot!);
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
      label: "工作空间",
      key: "workspace",
      items: [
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
        {
          label: "文件与资产",
          shortcut: isMac ? "⌘N" : "Ctrl+N",
          onSelect: () => select(onOpenFiles),
        },
        { divider: true },
        ...(onToggleDesktopMode
          ? [
              {
                label:
                  desktopMode === "pure"
                    ? "切换到多窗口工作台"
                    : "切换到简洁桌面",
                shortcut: isMac ? "⌥D" : "Alt+D",
                onSelect: () => select(onToggleDesktopMode),
              },
            ]
          : []),
        ...(onToggleFocusMode
          ? [
              {
                label: focusMode ? "退出深度专注" : "开启深度专注",
                shortcut: isMac ? "⌥⇧F" : "Alt+Shift+F",
                onSelect: () => select(onToggleFocusMode),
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
      label: "编排与审计",
      key: "orchestration",
      items: [
        ...(onOpenTaskSpace
          ? [
              {
                label:
                  pendingApprovalCount > 0
                    ? `任务空间与审批 (${pendingApprovalCount})`
                    : "任务空间与审批",
                onSelect: () => select(onOpenTaskSpace),
              },
            ]
          : []),
        ...(onOpenMemorySentinel
          ? [
              {
                label: "记忆与 Sentinel 守卫",
                onSelect: () => select(onOpenMemorySentinel),
              },
            ]
          : []),
        ...(onOpenTaskSpace || onOpenMemorySentinel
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
            onPointerEnter={() => activeMenu && setActiveMenu("system")}
          >
            <EchoMark className="size-[17px]" />
          </button>
          {visibleMenu === "system" && (
            <MacMenuDropdown
              panelRef={panelRef}
              closing={!activeMenu}
              items={[
                { label: "关于本机", onSelect: () => select(onOpenAbout) },
                { divider: true },
                { label: "系统设置…", onSelect: () => select(onOpenSettings) },
                ...(onOpenDecisionInbox
                  ? [
                      {
                        label: "审批收件箱",
                        onSelect: () => select(onOpenDecisionInbox),
                      },
                    ]
                  : []),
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
              className="relative"
            >
              <button
                type="button"
                data-menu-trigger={menu.key}
                aria-haspopup="menu"
                aria-expanded={activeMenu === menu.key}
                className={cn(
                  "mac-menu-button",
                  index === 0 ? "font-semibold" : "font-normal",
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
              {visibleMenu === menu.key && (
                <MacMenuDropdown items={menu.items} panelRef={panelRef} closing={!activeMenu} />
              )}
            </div>
          );
        })}
        {pendingApprovalCount > 0 && (onOpenDecisionInbox || onOpenTaskSpace) && (
          <button
            type="button"
            data-testid="menubar-pending-approvals"
            onClick={() => select((onOpenDecisionInbox ?? onOpenTaskSpace)!)}
            className="ml-1 inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/20 px-1.5 text-micro font-semibold tabular-nums text-amber-700 transition hover:bg-amber-500/30 dark:text-amber-300"
            title={
              onOpenDecisionInbox ? "打开审批收件箱" : "打开任务空间与待审批队列"
            }
            aria-label={`待审批 ${pendingApprovalCount}`}
          >
            <ShieldCheckIcon className="size-3 shrink-0" aria-hidden />
            <span>
              <span className="hidden sm:inline">待审批 </span>
              {pendingApprovalCount}
            </span>
          </button>
        )}
      </div>

      {centerContent && (
        <div className="mac-menu-center">{centerContent}</div>
      )}

      <div className="mac-menu-right">
        {superDevice}
        {onOpenTV && (
          <button
            type="button"
            onClick={onOpenTV}
            onMouseEnter={() => void import("@/app/tv/page")}
            onFocus={() => void import("@/app/tv/page")}
            aria-label="娱乐模式"
            title="切换到娱乐大屏模式"
            className="mac-status-icon"
          >
            <TvIcon className="size-[15px]" aria-hidden />
          </button>
        )}
        {modelStatus}
        {(superDevice || onOpenTV || modelStatus) && (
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
            <LayersIcon className="size-[15px]" />
          </button>
        )}
        {onCycleWallpaper && (
          <button
            type="button"
            data-testid="menubar-cycle-wallpaper"
            className="mac-status-icon"
            onClick={onCycleWallpaper}
            aria-label="快速切换桌面壁纸"
            title={
              wallpaperLabel
                ? `壁纸：${wallpaperLabel} · 点击切换下一张`
                : "快速切换桌面壁纸"
            }
          >
            <ImageIcon className="size-[15px]" />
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
            <MacBatteryIcon battery={systemControls?.battery} className="size-[15px]" />
          </button>
        )}
        {(showWifi || Boolean(systemControls?.nativeShell)) && (
          <button
            type="button"
            className="mac-status-icon mac-menu-network"
            aria-label={wifiLabel}
            title={wifiLabel}
            onClick={onToggleControlCenter}
          >
            {systemControls?.nativeShell && !systemControls.wifi.enabled ? (
              <WifiOffIcon className="size-[15px]" />
            ) : (
              <WifiIcon className="size-[15px]" />
            )}
          </button>
        )}
        <button
          type="button"
          className={cn("mac-status-icon", controlCenterOpen && "is-active")}
          onClick={onToggleControlCenter}
          aria-label="控制中心"
          aria-expanded={controlCenterOpen}
          title="控制中心"
        >
          <SlidersHorizontalIcon className="size-[15px]" />
        </button>
        <button
          type="button"
          className="mac-status-icon"
          onClick={onOpenSpotlight}
          aria-label="全局搜索"
          aria-haspopup="dialog"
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
          aria-expanded={notificationsOpen}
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

export function MacDesktopIcon({ app }: { app: MacShellApp }) {
  return (
    <button
      type="button"
      data-desktop-interactive
      data-liquid-icon
      className="mac-desktop-icon"
      aria-description={appStatusDescription(app)}
      onDoubleClick={app.onOpen}
      onClick={(event) => {
        // Keyboard and assistive activation produce a click with no tap count.
        if (event.detail === 0) app.onOpen();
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
