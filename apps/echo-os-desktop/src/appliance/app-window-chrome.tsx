import { useCallback, useEffect, useRef, useState } from "react";
import {
  Maximize2Icon,
  Minimize2Icon,
  MinusIcon,
  MoonIcon,
  PanelLeftIcon,
  PanelRightIcon,
  XIcon,
} from "lucide-react";

import {
  SNAP_PREVIEW_Z,
  type Rect,
  type WindowTileMode,
} from "./app-window-geometry";
import { playSystemSound } from "./desktop-audio-feedback";

export function ZoomTrafficLight({
  maximized,
  winTitle,
  onToggleMaximize,
  onTile,
  spaces,
  currentSpaceId,
  onMoveToSpace,
}: {
  maximized: boolean;
  winTitle: string;
  onToggleMaximize: () => void;
  onTile: (mode: WindowTileMode) => void;
  spaces?: readonly { id: string; name: string }[];
  currentSpaceId?: string;
  onMoveToSpace?: (spaceId: string) => void;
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
                className="rounded-md border border-border/60 px-1.5 py-1 text-micro text-popover-foreground hover:bg-foreground/10 transition-colors"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1 px-1 py-0.5">
            {(
              [
                ["left-70", "主窗 70%"],
                ["right-30", "辅窗 30%"],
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
                className="rounded-md border border-core/35 bg-core/10 px-1.5 py-1 text-micro font-medium text-core hover:bg-core/20 transition-colors"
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
          {spaces && spaces.length > 1 && onMoveToSpace && (
            <>
              <div className="my-0.5 border-t border-border" />
              <div className="px-2 py-0.5 text-micro font-semibold text-muted-foreground select-none">
                移至虚拟桌面
              </div>
              {spaces
                .filter((sp) => sp.id !== currentSpaceId)
                .map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    data-testid={`window-move-space-${sp.id}`}
                    onClick={() => {
                      playSystemSound("snap");
                      onMoveToSpace(sp.id);
                      setShowTileMenu(false);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs text-popover-foreground hover:bg-foreground/10 transition-colors"
                  >
                    <span>{sp.name}</span>
                  </button>
                ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function WindowTrafficLights({
  winTitle,
  maximized,
  onClose,
  onMinimize,
  onToggleMaximize,
  onTile,
  spaces,
  currentSpaceId,
  onMoveToSpace,
}: {
  winTitle: string;
  maximized: boolean;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onTile: (mode: WindowTileMode) => void;
  spaces?: readonly { id: string; name: string }[];
  currentSpaceId?: string;
  onMoveToSpace?: (spaceId: string) => void;
}) {
  return (
    <div className="mac-traffic-lights">
      <button
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onClose}
        title="关闭"
        aria-label={`关闭${winTitle}`}
        className="mac-traffic-light close"
      >
        <XIcon aria-hidden className="mac-traffic-glyph" />
      </button>
      <button
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onMinimize}
        title="最小化"
        aria-label={`最小化${winTitle}`}
        className="mac-traffic-light minimize"
      >
        <MinusIcon aria-hidden className="mac-traffic-glyph" />
      </button>
      <ZoomTrafficLight
        maximized={maximized}
        winTitle={winTitle}
        onToggleMaximize={onToggleMaximize}
        onTile={onTile}
        spaces={spaces}
        currentSpaceId={currentSpaceId}
        onMoveToSpace={onMoveToSpace}
      />
    </div>
  );
}

export function WindowSnapPreview({ rect }: { rect: Rect }) {
  return (
    <div
      data-testid="window-snap-preview"
      className="mac-window-snap-preview fixed pointer-events-none rounded-2xl transition-all duration-200"
      style={{
        zIndex: SNAP_PREVIEW_Z,
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.w}px`,
        height: `${rect.h}px`,
      }}
    >
      <div className="size-full rounded-2xl border-2 border-core/30 bg-core/15 backdrop-blur-md shadow-[0_8px_32px_rgba(59,130,246,0.25)]" />
    </div>
  );
}

export function WindowSleepShield({
  title,
  onWake,
}: {
  title: string;
  onWake: () => void;
}) {
  return (
    <div
      data-testid="window-sleep-shield"
      onClick={onWake}
      className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-background/85 backdrop-blur-xl text-center p-6 select-none cursor-pointer"
    >
      <div className="flex size-12 items-center justify-center rounded-2xl bg-core/15 border border-core/30 text-core shadow-inner">
        <MoonIcon className="size-6 animate-pulse" />
      </div>
      <h4 className="mt-3 font-semibold text-xs text-foreground">
        {title} · 已进入节能休眠
      </h4>
      <p className="mt-1 max-w-xs text-[12px] text-muted-foreground">
        后台渲染与 iframe 运算已暂时挂起，大幅降低系统能耗。
      </p>
      <button
        type="button"
        onClick={onWake}
        className="mt-3.5 rounded-lg bg-primary px-3.5 py-1 text-xs font-semibold text-primary-foreground shadow-md shadow-black/20 hover:bg-primary transition-all"
      >
        点击即时唤醒 →
      </button>
    </div>
  );
}
