/**
 * Echo OS 桌面窗口(原生路线:桌面即窗口系统)。
 *
 * 第三方应用 Web UI 以 iframe 开成桌面内的可拖拽/缩放窗口。许多自托管应用
 * 默认允许内嵌即可直接显示;设了 X-Frame-Options 的需要反向代理剥头
 * (P2 后续,需真实应用验证),在此一律提供"新标签打开"兜底,不做不可靠的
 * 跨域内嵌探测。
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  ExternalLinkIcon,
  Maximize2Icon,
  Minimize2Icon,
  MinusIcon,
  MoonIcon,
  PanelLeftIcon,
  PanelRightIcon,
  XIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import {
  calculateLiquidGlassMotion,
  emitLiquidGlassMotion,
  type LiquidGlassMotionSample,
} from "@/appliance/liquid-glass-motion";
import {
  getDesktopWorkArea,
  getDesktopWorkAreaSync,
  type ScreenWorkArea,
} from "./desktop-screen-bounds";
import type { WindowGeometry } from "./use-desktop-windows";
import { playSystemSound } from "./desktop-audio-feedback";

export type DesktopWindow = {
  threadId?: string;
  workspaceRoute?: string;
  artifactRequest?: { path: string; revision: number };
  id: string;
  title: string;
  url: string;
  /** 系统内建应用直接渲染 React 内容，不经过 iframe 或另一套前端。 */
  content?: ReactNode;
  /** Agent 等内建应用把导航并入窗口内容，由 Echo OS 叠加唯一一套系统按钮。 */
  integratedChrome?: boolean;
  /** 首次打开时的期望尺寸，会按当前工作区收缩。 */
  preferredSize?: { w: number; h: number };
  /** 内容自带标题栏的高度：系统按钮在其中垂直居中，空白处可拖动窗口。 */
  chromeHeight?: number;
};

const MIN_W = 360;
const MIN_H = 240;

/** 窗口可占用区域相对工作区的留白：顶部让出菜单栏，右侧让出中转站把手，底部让出 Dock。 */
const WINDOW_SIDE_INSET = 6;
const WINDOW_RIGHT_EDGE_INSET = 36;
const WINDOW_TOP_INSET = 31;
const WINDOW_BOTTOM_INSET = 16;
const NORMAL_WINDOW_DOCK_CLEARANCE = 88;
/** 内建应用把导航并入窗口内容，顶部这一条的空白处都可以拖动窗口。 */
const TITLEBAR_DRAG_HEIGHT = 40;
const NON_DRAGGABLE_TARGET =
  "button, a, input, select, textarea, label, summary, [role='button'], [role='tab'], [role='menuitem'], [role='combobox'], [role='slider'], [contenteditable='true'], [data-no-window-drag]";
/** 手机悬浮小窗始终位于普通窗口之上。 */
const PHONE_PIP_Z = 10_000;
const SNAP_PREVIEW_Z = 9_000;

export type WindowSnapZone =
  | "none"
  | "maximize"
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "center";

export type WindowTileMode = Exclude<WindowSnapZone, "none" | "maximize">;

type Rect = { x: number; y: number; w: number; h: number };

function maximizedRect(area: ScreenWorkArea): Rect {
  const rightInset =
    area.width >= 768 ? WINDOW_RIGHT_EDGE_INSET : WINDOW_SIDE_INSET;
  return {
    x: area.x + WINDOW_SIDE_INSET,
    y: area.y + WINDOW_TOP_INSET,
    w: Math.max(MIN_W, area.width - WINDOW_SIDE_INSET - rightInset),
    h: Math.max(MIN_H, area.height - WINDOW_TOP_INSET - WINDOW_BOTTOM_INSET),
  };
}

function tiledRect(area: ScreenWorkArea, mode: WindowTileMode): Rect {
  const full = maximizedRect(area);
  const gap = 8;
  const leftW = Math.floor((full.w - gap) / 2);
  const rightW = full.w - leftW - gap;
  const topH = Math.floor((full.h - gap) / 2);
  const bottomH = full.h - topH - gap;

  switch (mode) {
    case "left":
      return { x: full.x, y: full.y, w: leftW, h: full.h };
    case "right":
      return { x: full.x + leftW + gap, y: full.y, w: rightW, h: full.h };
    case "top":
      return { x: full.x, y: full.y, w: full.w, h: topH };
    case "bottom":
      return { x: full.x, y: full.y + topH + gap, w: full.w, h: bottomH };
    case "top-left":
      return { x: full.x, y: full.y, w: leftW, h: topH };
    case "top-right":
      return { x: full.x + leftW + gap, y: full.y, w: rightW, h: topH };
    case "bottom-left":
      return { x: full.x, y: full.y + topH + gap, w: leftW, h: bottomH };
    case "bottom-right":
      return { x: full.x + leftW + gap, y: full.y + topH + gap, w: rightW, h: bottomH };
    case "center": {
      const w = Math.max(MIN_W, Math.min(full.w, Math.round(full.w * 0.8)));
      const h = Math.max(MIN_H, Math.min(full.h, Math.round(full.h * 0.82)));
      return {
        x: Math.round(full.x + (full.w - w) / 2),
        y: Math.round(full.y + (full.h - h) / 2),
        w,
        h,
      };
    }
  }
}

export const WINDOW_TILE_EVENT = "echo:window-tile";
export type WindowPresetMode =
  | WindowTileMode
  | "maximize"
  | "restore";
export type WindowTileEventDetail = {
  windowId: string;
  mode: WindowPresetMode;
};

export function computeWindowPresetGeometry(
  mode: WindowPresetMode,
  fallbackRect?: WindowGeometry | null,
): WindowGeometry {
  const area = getDesktopWorkAreaSync();
  if (mode === "maximize") {
    return { ...maximizedRect(area), maximized: true };
  }
  if (mode !== "restore") {
    return { ...tiledRect(area, mode), maximized: false };
  }
  if (
    fallbackRect &&
    typeof fallbackRect.x === "number" &&
    typeof fallbackRect.y === "number" &&
    fallbackRect.w >= MIN_W &&
    fallbackRect.h >= MIN_H
  ) {
    return {
      ...fitRectToWorkArea(
        {
          x: fallbackRect.x,
          y: fallbackRect.y,
          w: fallbackRect.w,
          h: fallbackRect.h,
        },
        area,
      ),
      maximized: false,
    };
  }
  return { ...initialRect(0, false, { w: 1020, h: 680 }), maximized: false };
}

export function dispatchWindowTile(
  windowId: string,
  mode: WindowPresetMode,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<WindowTileEventDetail>(WINDOW_TILE_EVENT, {
      detail: { windowId, mode },
    }),
  );
}

/**
 * 把窗口收回当前工作区：放得下就完整显示，放不下就缩到工作区大小。
 * 已在区域内的窗口原样返回（同一引用），调用方据此跳过状态更新。
 */
export function fitRectToWorkArea(rect: Rect, area: ScreenWorkArea): Rect {
  const bounds = maximizedRect(area);
  const w = Math.min(rect.w, bounds.w);
  const h = Math.min(rect.h, bounds.h);
  const x = Math.min(Math.max(rect.x, bounds.x), bounds.x + bounds.w - w);
  const y = Math.min(Math.max(rect.y, bounds.y), bounds.y + bounds.h - h);
  if (x === rect.x && y === rect.y && w === rect.w && h === rect.h) return rect;
  return { x, y, w, h };
}

function fitNormalRectToWorkArea(rect: Rect, area: ScreenWorkArea): Rect {
  const dockArea: ScreenWorkArea =
    area.height >= 640
      ? {
          ...area,
          height:
            area.height -
            (NORMAL_WINDOW_DOCK_CLEARANCE - WINDOW_BOTTOM_INSET),
        }
      : area;
  return fitRectToWorkArea(rect, dockArea);
}

function isStaleLandscapeStrip(
  geometry: WindowGeometry | undefined,
  preferredSize: { w: number; h: number } | undefined,
  area: ScreenWorkArea,
): boolean {
  if (!geometry || geometry.maximized || !preferredSize) return false;
  if (preferredSize.w <= preferredSize.h) return false;
  if (
    area.width >= 1024 &&
    geometry.w < 540 &&
    geometry.h > geometry.w * 1.5
  ) {
    return true;
  }
  const bounds = maximizedRect(area);
  return Boolean(
    area.width >= 860 &&
      preferredSize.w >= 900 &&
      geometry.w < Math.min(720, Math.round(bounds.w * 0.78)) &&
      geometry.h > geometry.w * 1.15,
  );
}

function ZoomTrafficLight({
  maximized,
  winTitle,
  onToggleMaximize,
  onTile,
}: {
  maximized: boolean;
  winTitle: string;
  onToggleMaximize: () => void;
  onTile: (mode: WindowTileMode) => void;
}) {
  const [showTileMenu, setShowTileMenu] = useState(false);
  const hoverTimer = useRef<number | null>(null);

  const handleMouseEnter = useCallback(() => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      setShowTileMenu(true);
    }, 320);
  }, []);

  const handleMouseLeave = useCallback(() => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      setShowTileMenu(false);
    }, 220);
  }, []);

  useEffect(() => {
    return () => {
      if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    };
  }, []);

  return (
    <div
      className="relative inline-flex items-center"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onToggleMaximize}
        title={maximized ? "恢复" : "缩放 (悬停分屏)"}
        aria-label={maximized ? `恢复${winTitle}` : `缩放${winTitle}`}
        className="mac-traffic-light zoom"
      >
        {maximized ? (
          <Minimize2Icon aria-hidden className="mac-traffic-glyph" />
        ) : (
          <Maximize2Icon aria-hidden className="mac-traffic-glyph" />
        )}
      </button>
      {showTileMenu && (
        <div
          data-testid="window-quick-tile-menu"
          className="mac-quick-tile-menu absolute left-0 top-5 z-50 flex min-w-[130px] flex-col gap-1 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-[var(--echo-shadow-raised)] backdrop-blur-xl"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2 py-0.5 text-[12px] font-semibold text-muted-foreground select-none">
            分屏排列
          </div>
          <button
            type="button"
            onClick={() => {
              playSystemSound("snap");
              onTile("left");
              setShowTileMenu(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-popover-foreground hover:bg-foreground/10 transition-colors"
          >
            <PanelLeftIcon className="size-3.5 text-core" />
            <span>靠左半屏</span>
          </button>
          <button
            type="button"
            onClick={() => {
              playSystemSound("snap");
              onTile("right");
              setShowTileMenu(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-popover-foreground hover:bg-foreground/10 transition-colors"
          >
            <PanelRightIcon className="size-3.5 text-core" />
            <span>靠右半屏</span>
          </button>
          <div className="grid grid-cols-2 gap-1 px-1 py-0.5">
            {(
              [
                ["top-left", "左上四分"],
                ["top-right", "右上四分"],
                ["bottom-left", "左下四分"],
                ["bottom-right", "右下四分"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-testid={`window-tile-${mode}`}
                onClick={() => {
                  playSystemSound("snap");
                  onTile(mode);
                  setShowTileMenu(false);
                }}
                className="rounded-md border border-border/60 px-1.5 py-1 text-[11px] text-popover-foreground hover:bg-foreground/10 transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-testid="window-tile-center"
            onClick={() => {
              playSystemSound("snap");
              onTile("center");
              setShowTileMenu(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-popover-foreground hover:bg-foreground/10 transition-colors"
          >
            <Maximize2Icon className="size-3.5 text-core" />
            <span>黄金比例居中</span>
          </button>
          <div className="my-0.5 border-t border-border" />
          <button
            type="button"
            onClick={() => {
              onToggleMaximize();
              setShowTileMenu(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs text-popover-foreground hover:bg-foreground/10 transition-colors"
          >
            {maximized ? (
              <>
                <Minimize2Icon className="size-3.5 text-core" />
                <span>还原窗口</span>
              </>
            ) : (
              <>
                <Maximize2Icon className="size-3.5 text-core" />
                <span>最大化 (全屏)</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}

function initialRect(
  index: number,
  phone = false,
  preferred?: { w: number; h: number },
): Rect {
  // 层叠摆放,避免完全重叠。
  const offset = (index % 6) * 28;
  if (preferred) {
    // 应用声明了自己的尺寸：居中打开并预留右侧中转站与底部 Dock 安全区，多窗口错开层叠。
    const area = getDesktopWorkAreaSync();
    const bounds = maximizedRect(area);
    const dockInset =
      area.height >= 640 ? NORMAL_WINDOW_DOCK_CLEARANCE : WINDOW_BOTTOM_INSET;
    const safeH = Math.max(
      MIN_H,
      area.height - WINDOW_TOP_INSET - dockInset,
    );
    const w = Math.min(preferred.w, bounds.w);
    const h = Math.min(preferred.h, safeH);
    const targetY = Math.min(
      Math.round(bounds.y + (safeH - h) / 2 + offset),
      bounds.y + safeH - h,
    );
    return fitRectToWorkArea(
      {
        x: Math.round(bounds.x + (bounds.w - w) / 2 + offset),
        y: Math.max(bounds.y, targetY),
        w,
        h,
      },
      area,
    );
  }
  const w = Math.min(
    phone ? 480 : 960,
    Math.max(MIN_W, window.innerWidth - 220),
  );
  const h = Math.min(
    phone ? 780 : 620,
    Math.max(MIN_H, window.innerHeight - (phone ? 100 : 220)),
  );
  return {
    x: Math.max(20, (window.innerWidth - w) / 2 - 60 + offset),
    y: Math.max(16, (window.innerHeight - h) / 2 - 40 + offset),
    w,
    h,
  };
}

export function AppWindow({
  win,
  index,
  focused,
  hidden = false,
  animateExit,
  stackOrder,
  initialGeometry,
  onGeometryChange,
  onFocus,
  onClose,
  onMinimize,
}: {
  win: DesktopWindow;
  index: number;
  focused: boolean;
  hidden?: boolean;
  /** 测试环境默认立即同步关闭/最小化；传入 true 或在真实桌面中播放吸入 Dock / 缩放退场动效。 */
  animateExit?: boolean;
  /** 在最近使用栈中的位置，越大越靠上。缺省时只区分聚焦与否。 */
  stackOrder?: number;
  initialGeometry?: WindowGeometry;
  onGeometryChange?: (geometry: WindowGeometry) => void;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
}) {
  const [rect, setRect] = useState<Rect>(() => {
    const area = getDesktopWorkAreaSync();
    if (initialGeometry?.maximized) return maximizedRect(area);
    if (
      initialGeometry &&
      !isStaleLandscapeStrip(initialGeometry, win.preferredSize, area) &&
      typeof initialGeometry.x === "number" &&
      typeof initialGeometry.y === "number" &&
      initialGeometry.w >= MIN_W &&
      initialGeometry.h >= MIN_H
    ) {
      // 上次会话可能在更大的屏幕上，恢复时先收回当前工作区；非全高平铺窗避让底部 Dock。
      const candidate = {
        x: initialGeometry.x,
        y: initialGeometry.y,
        w: initialGeometry.w,
        h: initialGeometry.h,
      };
      const isFullHeightTile =
        initialGeometry.h >= area.height - WINDOW_TOP_INSET - 40;
      return isFullHeightTile
        ? fitRectToWorkArea(candidate, area)
        : fitNormalRectToWorkArea(candidate, area);
    }
    return initialRect(index, win.url === "/phone-mirror", win.preferredSize);
  });
  const [maximized, setMaximized] = useState(
    () => !!initialGeometry?.maximized,
  );
  /** 入场动画只播一次；拖拽结束或重绘不应让窗口重新"弹入"。 */
  const [entered, setEntered] = useState(false);
  const [exitMotion, setExitMotion] = useState<"minimize" | "close" | null>(null);
  const [restoring, setRestoring] = useState(false);
  const wasHiddenRef = useRef(hidden);
  const exitTimerRef = useRef<number | null>(null);
  const effectiveAnimateExit =
    animateExit ?? import.meta.env.MODE !== "test";
  const [phonePip, setPhonePip] = useState(false);
  const beforePhonePip = useRef<WindowGeometry | null>(null);
  const [isSleeping, setIsSleeping] = useState(false);
  const [snapZone, setSnapZone] = useState<WindowSnapZone>("none");
  const snapZoneRef = useRef<WindowSnapZone>("none");
  snapZoneRef.current = snapZone;
  const restoreRect = useRef<Rect | null>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const rectFrame = useRef<number | null>(null);
  const pendingRect = useRef<Rect | null>(null);
  const motionPoint = useRef({ x: 0, y: 0, time: 0 });
  const lastMotion = useRef<LiquidGlassMotionSample>({
    x: 0,
    y: 0,
    energy: 0,
    settleMs: 0,
  });
  const drag = useRef<{
    mode: "move" | "resize";
    startX: number;
    startY: number;
    orig: Rect;
  } | null>(null);

  const rectRef = useRef(rect);
  rectRef.current = rect;
  const maximizedRef = useRef(maximized);
  maximizedRef.current = maximized;
  const onGeometryChangeRef = useRef(onGeometryChange);
  onGeometryChangeRef.current = onGeometryChange;

  const snapPreviewRect = useMemo<Rect | null>(() => {
    if (snapZone === "none") return null;
    const workArea = getDesktopWorkAreaSync();
    if (snapZone === "maximize") return maximizedRect(workArea);
    return tiledRect(workArea, snapZone);
  }, [snapZone]);

  // 最小化后再恢复时重播吸入恢复反馈。
  useEffect(() => {
    if (hidden) {
      setEntered(false);
      wasHiddenRef.current = true;
      return;
    }
    if (wasHiddenRef.current) {
      wasHiddenRef.current = false;
      setRestoring(true);
      const timer = window.setTimeout(() => setRestoring(false), 280);
      return () => window.clearTimeout(timer);
    }
  }, [hidden]);

  useEffect(
    () => () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    },
    [],
  );

  const shouldAnimateExit = () => {
    if (!effectiveAnimateExit) return false;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return false;
    }
    return true;
  };

  const handleAnimatedMinimize = useCallback(() => {
    if (exitMotion) return;
    if (!shouldAnimateExit()) {
      onMinimize();
      return;
    }
    setExitMotion("minimize");
    exitTimerRef.current = window.setTimeout(() => {
      setExitMotion(null);
      onMinimize();
    }, 180);
  }, [effectiveAnimateExit, exitMotion, onMinimize]);

  const handleAnimatedClose = useCallback(() => {
    if (exitMotion) return;
    if (!shouldAnimateExit()) {
      onClose();
      return;
    }
    setExitMotion("close");
    exitTimerRef.current = window.setTimeout(() => {
      setExitMotion(null);
      onClose();
    }, 150);
  }, [effectiveAnimateExit, exitMotion, onClose]);

  const handleWakeAndFocus = useCallback(() => {
    if (isSleeping) {
      setIsSleeping(false);
    }
    onFocus();
  }, [isSleeping, onFocus]);

  const tile = useCallback(
    (mode: WindowTileMode) => {
      handleWakeAndFocus();
      if (!maximized) {
        restoreRect.current = rect;
      }
      const targetRect = tiledRect(getDesktopWorkAreaSync(), mode);
      setRect(targetRect);
      setMaximized(false);
      onGeometryChange?.({ ...targetRect, maximized: false });
    },
    [handleWakeAndFocus, maximized, onGeometryChange, rect],
  );

  // 10 分钟后台未激活的非内建 iframe 窗口进入节能休眠状态
  useEffect(() => {
    if (focused || win.content || isSleeping) return;
    const timer = window.setTimeout(
      () => {
        setIsSleeping(true);
      },
      10 * 60 * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [focused, isSleeping, win.content]);

  const queueRect = useCallback((next: Rect) => {
    pendingRect.current = next;
    if (rectFrame.current !== null) return;
    rectFrame.current = window.requestAnimationFrame(() => {
      if (pendingRect.current) setRect(pendingRect.current);
      pendingRect.current = null;
      rectFrame.current = null;
    });
  }, []);

  const beginWindowMotion = useCallback(
    (x: number, y: number, mode: "move" | "resize", time: number) => {
      motionPoint.current = { x, y, time };
      const element = windowRef.current;
      if (!element) return;
      element.dataset.windowDragging = mode;
      element.style.setProperty("--window-tilt-x", "0deg");
      element.style.setProperty("--window-tilt-y", "0deg");
    },
    [],
  );

  const updateWindowMotion = useCallback(
    (x: number, y: number, mode: "move" | "resize", time: number) => {
      const previous = motionPoint.current;
      const motion = calculateLiquidGlassMotion(
        x - previous.x,
        y - previous.y,
        time - previous.time,
      );
      motionPoint.current = { x, y, time };
      lastMotion.current = motion;
      const element = windowRef.current;
      if (element) {
        const tiltScale = mode === "move" ? 0.62 : 0;
        element.style.setProperty(
          "--window-tilt-x",
          `${(-motion.y * tiltScale).toFixed(3)}deg`,
        );
        element.style.setProperty(
          "--window-tilt-y",
          `${(motion.x * tiltScale).toFixed(3)}deg`,
        );
        element.style.setProperty(
          "--liquid-motion-x",
          `${(motion.x * 5.5).toFixed(2)}px`,
        );
        element.style.setProperty(
          "--liquid-motion-y",
          `${(motion.y * 4.5).toFixed(2)}px`,
        );
        element.style.setProperty(
          "--liquid-motion-energy",
          motion.energy.toFixed(3),
        );
      }
      if (motion.energy > 0) {
        emitLiquidGlassMotion({
          source: mode === "move" ? "window-move" : "window-resize",
          ...motion,
          layout: true,
        });
      }
    },
    [],
  );

  const settleWindowMotion = useCallback(() => {
    if (rectFrame.current !== null) {
      window.cancelAnimationFrame(rectFrame.current);
      rectFrame.current = null;
    }
    let currentRect = rectRef.current;
    if (pendingRect.current) {
      currentRect = pendingRect.current;
      setRect(pendingRect.current);
      pendingRect.current = null;
    }
    const element = windowRef.current;
    if (element) {
      delete element.dataset.windowDragging;
      element.style.setProperty("--window-tilt-x", "0deg");
      element.style.setProperty("--window-tilt-y", "0deg");
      element.style.setProperty("--liquid-motion-x", "0px");
      element.style.setProperty("--liquid-motion-y", "0px");
      element.style.setProperty("--liquid-motion-energy", "0");
    }
    const motion = lastMotion.current;
    emitLiquidGlassMotion({
      source: drag.current?.mode === "resize" ? "window-resize" : "window-move",
      ...motion,
      settleMs: Math.max(180, motion.settleMs),
      layout: true,
    });
    lastMotion.current = { x: 0, y: 0, energy: 0, settleMs: 0 };
    onGeometryChangeRef.current?.({
      ...currentRect,
      maximized: maximizedRef.current,
    });
  }, []);

  const onPointerMove = useCallback(
    (event: globalThis.PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = event.clientX - d.startX;
      const dy = event.clientY - d.startY;
      const workArea = getDesktopWorkAreaSync();
      if (d.mode === "move") {
        const minX = workArea.x;
        const maxX = Math.max(minX, workArea.x + workArea.width - 80);
        const minY = workArea.y + 25;
        const maxY = Math.max(minY, workArea.y + workArea.height - 110);
        queueRect({
          ...d.orig,
          x: Math.max(minX, Math.min(maxX, d.orig.x + dx)),
          y: Math.max(minY, Math.min(maxY, d.orig.y + dy)),
        });

        // Smart edge + quadrant snap zone detection (macOS Sequoia style)
        const cornerH = Math.max(120, Math.round(workArea.height * 0.22));
        let nextZone: WindowSnapZone = "none";
        if (event.clientX <= workArea.x + 22) {
          if (event.clientY <= workArea.y + cornerH) {
            nextZone = "top-left";
          } else if (event.clientY >= workArea.y + workArea.height - cornerH) {
            nextZone = "bottom-left";
          } else {
            nextZone = "left";
          }
        } else if (event.clientX >= workArea.x + workArea.width - 24) {
          if (event.clientY <= workArea.y + cornerH) {
            nextZone = "top-right";
          } else if (event.clientY >= workArea.y + workArea.height - cornerH) {
            nextZone = "bottom-right";
          } else {
            nextZone = "right";
          }
        } else if (event.clientY <= workArea.y + 26) {
          nextZone = "maximize";
        }
        if (snapZoneRef.current !== nextZone) {
          snapZoneRef.current = nextZone;
          setSnapZone(nextZone);
        }
      } else {
        const maxW = Math.max(MIN_W, workArea.width - (d.orig.x - workArea.x));
        const maxH = Math.max(MIN_H, workArea.height - (d.orig.y - workArea.y));
        queueRect({
          ...d.orig,
          w: Math.max(MIN_W, Math.min(maxW, d.orig.w + dx)),
          h: Math.max(MIN_H, Math.min(maxH, d.orig.h + dy)),
        });
      }
      updateWindowMotion(
        event.clientX,
        event.clientY,
        d.mode,
        event.timeStamp || performance.now(),
      );
    },
    [queueRect, updateWindowMotion],
  );

  const endDrag = useCallback(() => {
    const activeZone = snapZoneRef.current;
    const workArea = getDesktopWorkAreaSync();
    settleWindowMotion();
    const d = drag.current;
    drag.current = null;
    snapZoneRef.current = "none";
    setSnapZone("none");
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", endDrag);

    if (activeZone !== "none") {
      playSystemSound("snap");
    }

    if (activeZone === "maximize") {
      if (d && !maximizedRef.current) {
        restoreRect.current = d.orig;
      }
      const maxRect = maximizedRect(workArea);
      setRect(maxRect);
      setMaximized(true);
      onGeometryChangeRef.current?.({ ...maxRect, maximized: true });
    } else if (activeZone !== "none") {
      if (d && !maximizedRef.current) {
        restoreRect.current = d.orig;
      }
      const targetRect = tiledRect(workArea, activeZone);
      setRect(targetRect);
      setMaximized(false);
      onGeometryChangeRef.current?.({ ...targetRect, maximized: false });
    }
  }, [onPointerMove, settleWindowMotion]);

  useEffect(
    () => () => {
      if (rectFrame.current !== null) {
        window.cancelAnimationFrame(rectFrame.current);
      }
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
    },
    [endDrag, onPointerMove],
  );

  const startDrag = (mode: "move" | "resize") => (event: PointerEvent) => {
    event.preventDefault();
    handleWakeAndFocus();
    void getDesktopWorkArea(true);
    if (mode === "resize" && maximized) return;

    let orig = rect;
    const startX = event.clientX;
    const startY = event.clientY;

    if (maximized && mode === "move") {
      const workArea = getDesktopWorkAreaSync();
      const restore = fitRectToWorkArea(
        restoreRect.current || initialRect(index, false, win.preferredSize),
        workArea,
      );
      const ratio = Math.min(
        Math.max((event.clientX - rect.x) / Math.max(1, rect.w), 0.1),
        0.9,
      );
      const newX = Math.round(event.clientX - restore.w * ratio);
      const newY = Math.max(workArea.y + 25, event.clientY - 16);
      orig = {
        x: Math.max(
          workArea.x,
          Math.min(workArea.x + workArea.width - 80, newX),
        ),
        y: newY,
        w: restore.w,
        h: restore.h,
      };
      setRect(orig);
      setMaximized(false);
      onGeometryChange?.({ ...orig, maximized: false });
    }

    drag.current = {
      mode,
      startX,
      startY,
      orig,
    };
    beginWindowMotion(
      event.clientX,
      event.clientY,
      mode,
      event.timeStamp || performance.now(),
    );
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDrag);
  };

  const toggleMaximize = useCallback(() => {
    handleWakeAndFocus();
    if (maximized) {
      // 最大化期间视口可能变小，还原尺寸也要收回当前工作区。
      const target = fitRectToWorkArea(
        restoreRect.current || rect,
        getDesktopWorkAreaSync(),
      );
      setRect(target);
      restoreRect.current = null;
      setMaximized(false);
      onGeometryChange?.({ ...target, maximized: false });
      return;
    }
    restoreRect.current = rect;
    const maxRect = maximizedRect(getDesktopWorkAreaSync());
    setRect(maxRect);
    setMaximized(true);
    onGeometryChange?.({ ...maxRect, maximized: true });
  }, [handleWakeAndFocus, maximized, onGeometryChange, rect]);

  useEffect(() => {
    if (!initialGeometry || drag.current) return;
    const area = getDesktopWorkAreaSync();
    const targetMax = !!initialGeometry.maximized;
    if (!targetMax && isStaleLandscapeStrip(initialGeometry, win.preferredSize, area)) {
      return;
    }
    const targetRect = targetMax
      ? maximizedRect(area)
      : typeof initialGeometry.x === "number" &&
          typeof initialGeometry.y === "number" &&
          initialGeometry.w >= MIN_W &&
          initialGeometry.h >= MIN_H
        ? (() => {
            const candidate = {
              x: initialGeometry.x,
              y: initialGeometry.y,
              w: initialGeometry.w,
              h: initialGeometry.h,
            };
            const isFullHeightTile =
              initialGeometry.h >= area.height - WINDOW_TOP_INSET - 40;
            return isFullHeightTile
              ? fitRectToWorkArea(candidate, area)
              : fitNormalRectToWorkArea(candidate, area);
          })()
        : null;
    if (!targetRect) return;
    const curr = rectRef.current;
    if (
      maximizedRef.current === targetMax &&
      curr.x === targetRect.x &&
      curr.y === targetRect.y &&
      curr.w === targetRect.w &&
      curr.h === targetRect.h
    ) {
      return;
    }
    if (targetMax && !maximizedRef.current) {
      restoreRect.current = curr;
    }
    setRect(targetRect);
    setMaximized(targetMax);
  }, [initialGeometry, win.preferredSize]);

  useEffect(() => {
    const handleTileEvent = (event: Event) => {
      const detail = (event as CustomEvent<WindowTileEventDetail>).detail;
      if (!detail || detail.windowId !== win.id) return;
      if (detail.mode === "maximize") {
        toggleMaximize();
        return;
      }
      if (detail.mode !== "restore") {
        tile(detail.mode);
        return;
      }
      if (detail.mode === "restore") {
        handleWakeAndFocus();
        const next = fitRectToWorkArea(
          restoreRect.current ||
            initialRect(index, win.url === "/phone-mirror", win.preferredSize),
          getDesktopWorkAreaSync(),
        );
        restoreRect.current = null;
        setRect(next);
        setMaximized(false);
        onGeometryChange?.({ ...next, maximized: false });
      }
    };
    window.addEventListener(WINDOW_TILE_EVENT, handleTileEvent);
    return () => window.removeEventListener(WINDOW_TILE_EVENT, handleTileEvent);
  }, [
    handleWakeAndFocus,
    index,
    onGeometryChange,
    tile,
    toggleMaximize,
    win.id,
    win.preferredSize,
    win.url,
  ]);

  useEffect(() => {
    if (!win.integratedChrome || win.content) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as
        | {
            type?: string;
            action?: "close" | "minimize" | "maximize";
            phase?: "start" | "move" | "end";
            screenX?: number;
            screenY?: number;
          }
        | undefined;
      if (!data || typeof data !== "object") return;

      if (data.type === "echo-os:window-control") {
        if (data.action === "close") handleAnimatedClose();
        else if (data.action === "minimize") handleAnimatedMinimize();
        else if (data.action === "maximize") toggleMaximize();
        return;
      }

      if (
        data.type !== "echo-os:window-drag" ||
        typeof data.screenX !== "number" ||
        typeof data.screenY !== "number"
      ) {
        return;
      }
      if (data.phase === "start") {
        onFocus();
        if (maximized) return;
        drag.current = {
          mode: "move",
          startX: data.screenX,
          startY: data.screenY,
          orig: rect,
        };
        beginWindowMotion(
          data.screenX,
          data.screenY,
          "move",
          performance.now(),
        );
      } else if (data.phase === "move") {
        const current = drag.current;
        if (!current || current.mode !== "move") return;
        const dx = data.screenX - current.startX;
        const dy = data.screenY - current.startY;
        queueRect({
          ...current.orig,
          x: Math.max(0, Math.min(window.innerWidth - 80, current.orig.x + dx)),
          y: Math.max(
            25,
            Math.min(window.innerHeight - 110, current.orig.y + dy),
          ),
        });
        updateWindowMotion(
          data.screenX,
          data.screenY,
          "move",
          performance.now(),
        );
      } else if (data.phase === "end") {
        settleWindowMotion();
        drag.current = null;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    beginWindowMotion,
    maximized,
    onClose,
    onFocus,
    onMinimize,
    queueRect,
    rect,
    settleWindowMotion,
    toggleMaximize,
    updateWindowMotion,
    win.content,
    win.integratedChrome,
  ]);

  // 视口变化（分辨率、窗口尺寸、外接屏）后：最大化窗口跟随新工作区，
  // 其余窗口收回可见区域，避免标题栏跑到屏幕外再也拖不回来。
  useEffect(() => {
    const resize = () => {
      const workArea = getDesktopWorkAreaSync();
      if (maximizedRef.current) {
        const maxRect = maximizedRect(workArea);
        setRect(maxRect);
        onGeometryChangeRef.current?.({ ...maxRect, maximized: true });
        return;
      }
      const current = rectRef.current;
      const next = fitRectToWorkArea(current, workArea);
      if (next === current) return;
      setRect(next);
      onGeometryChangeRef.current?.({ ...next, maximized: false });
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  const isTitlebarHit = (event: PointerEvent | MouseEvent<HTMLDivElement>) => {
    // 手机镜像的内容区逐像素映射到手机屏幕，不能拿来拖窗口。
    if (!win.integratedChrome || !win.content || win.url === "/phone-mirror")
      return false;
    const element = windowRef.current;
    const target = event.target;
    if (!element || !(target instanceof Element)) return false;
    // 系统按钮条自己处理拖动和双击，避免同一次双击被处理两次。
    if (target.closest(".mac-window-integrated-controls, .mac-window-titlebar"))
      return false;
    if (target.closest(NON_DRAGGABLE_TARGET)) return false;
    return (
      event.clientY - element.getBoundingClientRect().top <=
      (win.chromeHeight ?? TITLEBAR_DRAG_HEIGHT)
    );
  };

  const handleWindowPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current || event.button !== 0 || !isTitlebarHit(event)) {
      handleWakeAndFocus();
      return;
    }
    startDrag("move")(event);
  };

  const togglePhonePip = () => {
    if (!phonePip) {
      beforePhonePip.current = { ...rect, maximized };
      const area = getDesktopWorkAreaSync();
      const next = {
        x: Math.max(area.x, area.x + area.width - 380),
        y: Math.max(area.y + 35, area.y + area.height - 565),
        w: 360,
        h: 480,
      };
      setRect(next);
      setMaximized(false);
      onGeometryChange?.({ ...next, maximized: false });
    } else if (beforePhonePip.current) {
      setRect(beforePhonePip.current);
      setMaximized(!!beforePhonePip.current.maximized);
      onGeometryChange?.(beforePhonePip.current);
    }
    setPhonePip(!phonePip);
    onFocus();
  };

  return (
    <>
      {snapPreviewRect && (
        <div
          data-testid="window-snap-preview"
          className="mac-window-snap-preview fixed pointer-events-none rounded-2xl transition-all duration-200"
          style={{
            zIndex: SNAP_PREVIEW_Z,
            left: `${snapPreviewRect.x}px`,
            top: `${snapPreviewRect.y}px`,
            width: `${snapPreviewRect.w}px`,
            height: `${snapPreviewRect.h}px`,
          }}
        >
          <div className="size-full rounded-2xl border-2 border-core/30 bg-core/15 backdrop-blur-md shadow-[0_8px_32px_rgba(59,130,246,0.25)]" />
        </div>
      )}
      <div
        ref={windowRef}
        role="dialog"
        aria-label={win.title}
        data-window-id={win.id}
        data-desktop-interactive
        data-phone-pip={phonePip || undefined}
        data-window-entered={entered || undefined}
        data-window-exit={exitMotion || undefined}
        aria-hidden={hidden || undefined}
        data-liquid-surface="ultra-thick"
        onPointerDown={handleWindowPointerDown}
        onDoubleClick={(event) => {
          if (isTitlebarHit(event)) toggleMaximize();
        }}
        onAnimationEnd={(event) => {
          if (
            event.target === event.currentTarget &&
            event.animationName === "mac-window-spring-enter"
          ) {
            setEntered(true);
          }
        }}
        className={cn(
          // clip, not hidden: focusing a control near an edge must never scroll
          // the window frame itself (hidden still allows programmatic scroll).
          "mac-window absolute flex flex-col overflow-clip",
          !focused && "is-unfocused",
          exitMotion === "minimize" && "is-minimizing",
          exitMotion === "close" && "is-closing",
          restoring && "is-restoring",
          win.integratedChrome && "is-integrated-chrome",
        )}
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.w,
          height: rect.h,
          zIndex: phonePip
            ? PHONE_PIP_Z
            : stackOrder !== undefined
              ? 10 + stackOrder
              : focused
                ? 50
                : 40,
          display: hidden ? "none" : undefined,
        }}
      >
        {win.integratedChrome && (
          /* 全尺寸内容窗口没有第二条标题栏，但系统按钮必须始终存在。 */
          <div
            className="mac-window-integrated-controls select-none"
            style={
              win.url === "/phone-mirror"
                ? {
                    position: "relative",
                    inset: "auto",
                    width: "100%",
                    height: 32,
                    minHeight: 32,
                    padding: "4px 12px",
                    display: "flex",
                    gap: 12,
                    alignItems: "center",
                    background: "rgba(248,250,252,.95)",
                  }
                : win.chromeHeight
                  ? { height: win.chromeHeight }
                  : undefined
            }
            onPointerDown={startDrag("move")}
            onDoubleClick={toggleMaximize}
            aria-label={`${win.title}窗口控制`}
          >
            {win.url === "/phone-mirror" && (
              <button
                type="button"
                className="shrink-0 whitespace-nowrap rounded bg-card/90 px-2 py-1 text-[12px] text-foreground"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={togglePhonePip}
                aria-label={phonePip ? "恢复手机窗口" : "切换为悬浮小窗"}
              >
                {phonePip ? "恢复窗口" : "悬浮小窗"}
              </button>
            )}
            <div className="mac-traffic-lights">
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={handleAnimatedClose}
                title="关闭"
                aria-label={`关闭${win.title}`}
                className="mac-traffic-light close"
              >
                <XIcon aria-hidden className="mac-traffic-glyph" />
              </button>
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={handleAnimatedMinimize}
                title="最小化"
                aria-label={`最小化${win.title}`}
                className="mac-traffic-light minimize"
              >
                <MinusIcon aria-hidden className="mac-traffic-glyph" />
              </button>
              <ZoomTrafficLight
                maximized={maximized}
                winTitle={win.title}
                onToggleMaximize={toggleMaximize}
                onTile={tile}
              />
            </div>
          </div>
        )}

        {!win.integratedChrome && (
          /* 第三方应用仍由 Echo OS 提供完整窗口框架。 */
          <div
            onPointerDown={startDrag("move")}
            onDoubleClick={toggleMaximize}
            className="mac-window-titlebar select-none"
          >
            <div className="mac-traffic-lights">
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleAnimatedClose}
                title="关闭"
                aria-label={`关闭${win.title}`}
                className="mac-traffic-light close"
              >
                <XIcon aria-hidden className="mac-traffic-glyph" />
              </button>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleAnimatedMinimize}
                title="最小化"
                aria-label={`最小化${win.title}`}
                className="mac-traffic-light minimize"
              >
                <MinusIcon aria-hidden className="mac-traffic-glyph" />
              </button>
              <ZoomTrafficLight
                maximized={maximized}
                winTitle={win.title}
                onToggleMaximize={toggleMaximize}
                onTile={tile}
              />
            </div>
            <span className="mac-window-title">{win.title}</span>
            <div className="mac-window-actions flex items-center gap-1.5">
              {!win.content && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setIsSleeping((prev) => !prev)}
                  title={isSleeping ? "唤醒此窗口" : "智能挂起休眠以节省资源"}
                  aria-label={isSleeping ? "唤醒窗口" : "休眠窗口"}
                  className={cn(
                    "mac-window-action flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] transition-colors",
                    isSleeping
                      ? "bg-warning/20 text-warning font-semibold"
                      : "text-muted-foreground hover:text-white",
                  )}
                >
                  <MoonIcon className="size-3" />
                  <span className="hidden sm:inline">
                    {isSleeping ? "已休眠" : "休眠"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => window.open(win.url, "_blank", "noopener")}
                title="在新标签打开"
                className="mac-window-action"
              >
                <ExternalLinkIcon className="size-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* 内容 */}
        <div className="mac-window-content relative">
          {win.content ?? (
            <>
              <iframe
                ref={iframeRef}
                src={win.url}
                title={win.title}
                className={cn(
                  "size-full border-0 transition-opacity duration-300",
                  isSleeping && "invisible opacity-0 pointer-events-none",
                )}
                style={isSleeping ? { contentVisibility: "hidden" } : undefined}
                allow="camera; microphone; clipboard-read; clipboard-write; fullscreen"
                sandbox="allow-same-origin allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
              />
              {isSleeping && (
                <div
                  data-testid="window-sleep-shield"
                  onClick={handleWakeAndFocus}
                  className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-background/85 backdrop-blur-xl text-center p-6 select-none cursor-pointer"
                >
                  <div className="flex size-12 items-center justify-center rounded-2xl bg-core/15 border border-core/30 text-core shadow-inner">
                    <MoonIcon className="size-6 animate-pulse" />
                  </div>
                  <h4 className="mt-3 font-semibold text-xs text-foreground">
                    {win.title} · 已进入节能休眠
                  </h4>
                  <p className="mt-1 max-w-xs text-[12px] text-muted-foreground">
                    后台渲染与 iframe 运算已暂时挂起，大幅降低系统能耗。
                  </p>
                  <button
                    type="button"
                    onClick={handleWakeAndFocus}
                    className="mt-3.5 rounded-lg bg-primary px-3.5 py-1 text-xs font-semibold text-primary-foreground shadow-md shadow-black/20 hover:bg-primary transition-all"
                  >
                    点击即时唤醒 →
                  </button>
                </div>
              )}
            </>
          )}
          {/* iframe 失焦时盖一层透明层，避免拖动经过第三方页面被吞掉指针事件。 */}
          {!focused && !win.content && !isSleeping && (
            <div
              className="absolute inset-0"
              onPointerDown={handleWakeAndFocus}
            />
          )}
        </div>

        {/* 右下角缩放手柄 */}
        <div
          onPointerDown={startDrag("resize")}
          className="mac-window-resize"
        />
      </div>
    </>
  );
}
