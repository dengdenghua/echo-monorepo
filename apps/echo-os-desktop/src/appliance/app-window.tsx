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
} from "react";
import { ExternalLinkIcon, GlobeIcon, MoonIcon, ShieldCheckIcon, TvIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  getDesktopWorkArea,
  getDesktopWorkAreaSync,
} from "./desktop-screen-bounds";
import type { WindowGeometry } from "./use-desktop-windows";
import { playSystemSound } from "./desktop-audio-feedback";
import {
  WindowSleepShield,
  WindowSnapPreview,
  WindowTrafficLights,
} from "./app-window-chrome";
import { WorkspaceWindowFocusContext } from "@/components/workspace/embedded-window-bridge";
import {
  computeWindowPresetGeometry,
  detectSnapZone,
  dispatchWindowTile,
  fitNormalRectToWorkArea,
  fitRectToWorkArea,
  initialRect,
  isStaleLandscapeStrip,
  maximizedRect,
  MENU_BAR_HEIGHT,
  MIN_H,
  MIN_W,
  NON_DRAGGABLE_TARGET,
  PHONE_PIP_Z,
  tiledRect,
  TITLEBAR_DRAG_HEIGHT,
  WINDOW_TILE_EVENT,
  WINDOW_TOP_INSET,
  type DesktopWindow,
  type Rect,
  type WindowPresetMode,
  type WindowSnapZone,
  type WindowTileEventDetail,
  type WindowTileMode,
} from "./app-window-geometry";
import { useWindowMotion } from "./app-window-motion";

export {
  computeWindowPresetGeometry,
  dispatchWindowTile,
  fitRectToWorkArea,
  WINDOW_TILE_EVENT,
  type DesktopWindow,
  type WindowPresetMode,
  type WindowSnapZone,
  type WindowTileEventDetail,
  type WindowTileMode,
};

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
  spaces,
  currentSpaceId,
  onMoveToSpace,
  onHandoffToTV,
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
  spaces?: readonly { id: string; name: string }[];
  currentSpaceId?: string;
  onMoveToSpace?: (spaceId: string) => void;
  onHandoffToTV?: () => void;
}) {
  const [rect, setRect] = useState<Rect>(() => {
    const area = getDesktopWorkAreaSync();
    if (initialGeometry?.maximized) return maximizedRect(area);
    if (
      initialGeometry &&
      !isStaleLandscapeStrip(initialGeometry, win.preferredSize, area) &&
      typeof initialGeometry.x === "number" &&
      typeof initialGeometry.y === "number" &&
      initialGeometry.w >= Math.min(MIN_W, maximizedRect(area).w) &&
      initialGeometry.h >= Math.min(MIN_H, maximizedRect(area).h)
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
  const [exitMotion, setExitMotion] = useState<"minimize" | "close" | null>(
    null,
  );
  const [restoring, setRestoring] = useState(false);
  const wasHiddenRef = useRef(hidden);
  const exitTimerRef = useRef<number | null>(null);
  const effectiveAnimateExit = animateExit ?? import.meta.env.MODE !== "test";
  const [phonePip, setPhonePip] = useState(false);
  const beforePhonePip = useRef<WindowGeometry | null>(null);
  const [isSleeping, setIsSleeping] = useState(false);
  const [proxyEmbed, setProxyEmbed] = useState(Boolean(win.proxyEmbed));
  const isHttpIframeWindow = !win.content && /^https?:\/\//i.test(win.url);
  const effectiveIframeSrc =
    isHttpIframeWindow && proxyEmbed
      ? `/api/appliance/embed-proxy/fetch?url=${encodeURIComponent(win.url)}`
      : win.url;
  const [snapZone, setSnapZone] = useState<WindowSnapZone>("none");
  const snapZoneRef = useRef<WindowSnapZone>("none");
  snapZoneRef.current = snapZone;
  const restoreRect = useRef<Rect | null>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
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

  const {
    queueRect,
    beginWindowMotion,
    updateWindowMotion,
    settleWindowMotion,
  } = useWindowMotion({
    windowRef,
    rectRef,
    maximizedRef,
    onGeometryChangeRef,
    dragRef: drag,
    setRect,
  });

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
        const minY = workArea.y + MENU_BAR_HEIGHT;
        const maxY = Math.max(minY, workArea.y + workArea.height - 110);
        queueRect({
          ...d.orig,
          x: Math.max(minX, Math.min(maxX, d.orig.x + dx)),
          y: Math.max(minY, Math.min(maxY, d.orig.y + dy)),
        });

        // Smart edge + quadrant snap zone detection (macOS Sequoia style)
        const nextZone = detectSnapZone(event.clientX, event.clientY, workArea);
        if (snapZoneRef.current !== nextZone) {
          snapZoneRef.current = nextZone;
          setSnapZone(nextZone);
        }
      } else {
        const bounds = maximizedRect(workArea);
        const minW = Math.min(MIN_W, bounds.w);
        const minH = Math.min(MIN_H, bounds.h);
        const maxW = Math.max(minW, workArea.width - (d.orig.x - workArea.x));
        const maxH = Math.max(minH, workArea.height - (d.orig.y - workArea.y));
        queueRect({
          ...d.orig,
          w: Math.max(minW, Math.min(maxW, d.orig.w + dx)),
          h: Math.max(minH, Math.min(maxH, d.orig.h + dy)),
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
      const newY = Math.max(workArea.y + MENU_BAR_HEIGHT, event.clientY - 16);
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
    if (
      !targetMax &&
      isStaleLandscapeStrip(initialGeometry, win.preferredSize, area)
    ) {
      return;
    }
    const targetRect = targetMax
      ? maximizedRect(area)
      : typeof initialGeometry.x === "number" &&
          typeof initialGeometry.y === "number" &&
          initialGeometry.w >= Math.min(MIN_W, maximizedRect(area).w) &&
          initialGeometry.h >= Math.min(MIN_H, maximizedRect(area).h)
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
            MENU_BAR_HEIGHT,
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
    handleAnimatedClose,
    handleAnimatedMinimize,
    maximized,
    onFocus,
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
      {snapPreviewRect && <WindowSnapPreview rect={snapPreviewRect} />}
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
            <WindowTrafficLights
              winTitle={win.title}
              maximized={maximized}
              onClose={handleAnimatedClose}
              onMinimize={handleAnimatedMinimize}
              onToggleMaximize={toggleMaximize}
              onTile={tile}
              spaces={spaces}
              currentSpaceId={currentSpaceId}
              onMoveToSpace={onMoveToSpace}
            />
          </div>
        )}

        {!win.integratedChrome && (
          /* 第三方应用仍由 Echo OS 提供完整窗口框架。 */
          <div
            onPointerDown={startDrag("move")}
            onDoubleClick={toggleMaximize}
            className="mac-window-titlebar select-none"
          >
            <WindowTrafficLights
              winTitle={win.title}
              maximized={maximized}
              onClose={handleAnimatedClose}
              onMinimize={handleAnimatedMinimize}
              onToggleMaximize={toggleMaximize}
              onTile={tile}
              spaces={spaces}
              currentSpaceId={currentSpaceId}
              onMoveToSpace={onMoveToSpace}
            />
            <span className="mac-window-title">{win.title}</span>
            <div className="mac-window-actions flex items-center gap-1.5">
              {onHandoffToTV && (
                <button
                  type="button"
                  data-testid="window-handoff-tv"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={onHandoffToTV}
                  title="一碰流转当前窗口任务到客厅 TV"
                  aria-label="流转到客厅 TV"
                  className="mac-window-action flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-muted-foreground transition-colors hover:text-core"
                >
                  <TvIcon className="size-3" />
                  <span className="hidden sm:inline">流转 TV</span>
                </button>
              )}
              {isHttpIframeWindow && (
                <button
                  type="button"
                  data-testid="window-proxy-embed-toggle"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setProxyEmbed((prev) => !prev)}
                  title={
                    proxyEmbed
                      ? "当前经 Echo 同源代理网关嵌入 · 点击切回直连"
                      : "切换 Echo 同源代理网关嵌入（绕过 X-Frame-Options）"
                  }
                  aria-label={proxyEmbed ? "关闭代理窗化" : "开启代理窗化"}
                  aria-pressed={proxyEmbed}
                  className={cn(
                    "mac-window-action flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] transition-colors",
                    proxyEmbed
                      ? "bg-emerald-500/20 font-semibold text-emerald-300"
                      : "text-muted-foreground hover:text-white",
                  )}
                >
                  {proxyEmbed ? (
                    <ShieldCheckIcon className="size-3" />
                  ) : (
                    <GlobeIcon className="size-3" />
                  )}
                  <span className="hidden sm:inline">
                    {proxyEmbed ? "已代理窗化" : "代理窗化"}
                  </span>
                </button>
              )}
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
          {win.content ? (
            <WorkspaceWindowFocusContext.Provider value={focused && !hidden}>
              {win.content}
            </WorkspaceWindowFocusContext.Provider>
          ) : (
            <>
              <iframe
                ref={iframeRef}
                src={effectiveIframeSrc}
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
                <WindowSleepShield
                  title={win.title}
                  onWake={handleWakeAndFocus}
                />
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
