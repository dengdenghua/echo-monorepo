import { useEffect, useCallback, useMemo, useState } from "react";
import {
  AppWindowIcon,
  Building2Icon,
  Columns2Icon,
  LayoutGridIcon,
  LaptopIcon,
  Maximize2Icon,
  PanelLeftIcon,
  PanelRightIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  TvIcon,
  XIcon,
} from "lucide-react";

import { echoGlassIconForApp } from "@/core/icons/echo-glass-icons";
import { cn } from "@/lib/utils";
import { dispatchWindowTile } from "./app-window";
import { getEchoAppArtwork } from "./echo-app-artworks";
import type { OfficeLayoutPreset } from "./shell/mac-shell-types";
import type { DesktopSpace } from "./use-desktop-spaces";

export interface MissionControlWindow {
  id: string;
  title: string;
  url: string;
  workspaceRoute?: string;
  integratedChrome?: boolean;
  iconUrl?: string;
}

export interface MissionControlProps {
  open: boolean;
  windows: MissionControlWindow[];
  activeWindowId?: string | null;
  onSelectWindow: (id: string) => void;
  onCloseWindow: (id: string) => void;
  onClose: () => void;
  spaces?: DesktopSpace[];
  activeSpaceId?: string;
  windowSpaceMap?: Record<string, string>;
  onSelectSpace?: (id: string) => void;
  onCreateSpace?: () => void;
  onDeleteSpace?: (id: string) => void;
  onMoveWindowToSpace?: (windowId: string, spaceId: string) => void;
  onApplyLayoutPreset?: (preset: OfficeLayoutPreset) => void;
  onAutoTile?: () => void;
  onHandoffToTV?: (windowId: string) => void;
}

/** 系统窗口（/system/<app>）对应 Dock 与启动台里的应用身份。 */
const SYSTEM_WINDOW_APP_IDS: Record<string, string> = {
  files: "system:files",
  finder: "system:finder",
  launchpad: "system:launchpad",
  "app-store": "system:app-store",
  "decision-inbox": "system:decision-inbox",
  "phone-mirror": "echo:/phone-mirror",
  photos: "echo:/photos",
  hub: "echo:/hub",
  "storage-center": "echo:/storage-center",
  "device-link": "echo:/device-link",
  "task-space": "system:tasks",
  "activity-monitor": "system:activity-monitor",
  settings: "system:settings",
  browser: "echo:/browser",
};

/** 按窗口找回它所属应用的 ID，用来画和 Dock 一样的应用图标。 */
export function missionControlAppId(win: MissionControlWindow): string | null {
  const route = (win.workspaceRoute ?? win.url).split(/[?#]/)[0] ?? "";
  const system = /^\/system\/([^/]+)/.exec(route)?.[1];
  if (system) {
    return Object.hasOwn(SYSTEM_WINDOW_APP_IDS, system)
      ? SYSTEM_WINDOW_APP_IDS[system] ?? null
      : null;
  }
  if (route.includes("/workspace/organizations"))
    return "echo:/workspace/organizations";
  if (route.includes("/workspace/observability"))
    return "echo:/workspace/observability";
  if (route.includes("/workspace/realtime"))
    return "echo:/workspace/realtime/new";
  if (/^\/workspace\/settings(?:\/|$)/.test(route)) return "system:settings";
  // Resolve nested app routes without passing document or thread IDs to the DOM.
  const root = /^\/workspace\/[^/]+/.exec(route)?.[0] ?? route;
  const id = `echo:${root}`;
  return echoGlassIconForApp(id) ? id : null;
}

function MissionControlAppIcon({
  win,
  size,
}: {
  win: MissionControlWindow;
  size: "sm" | "lg";
}) {
  const appId = missionControlAppId(win);
  const artwork = win.iconUrl ? (
    <img src={win.iconUrl} alt="" className="size-full object-contain" />
  ) : (
    getEchoAppArtwork(appId ?? undefined)
  );
  return (
    <span
      aria-hidden
      data-app-id={appId ?? undefined}
      className={cn(
        "grid shrink-0 place-items-center",
        !artwork &&
          "bg-[var(--echo-surface-raised)] text-[var(--echo-ink)] ring-1 ring-[var(--echo-line-strong)]",
        size === "sm" ? "size-5 rounded-md" : "size-16 rounded-2xl",
      )}
    >
      {artwork ?? (
        <AppWindowIcon
          className={size === "sm" ? "size-3.5" : "size-8"}
          strokeWidth={1.5}
        />
      )}
    </span>
  );
}

export function MissionControl({
  open,
  windows,
  activeWindowId,
  onSelectWindow,
  onCloseWindow,
  onClose,
  spaces,
  activeSpaceId,
  windowSpaceMap,
  onSelectSpace,
  onCreateSpace,
  onDeleteSpace,
  onMoveWindowToSpace,
  onApplyLayoutPreset,
  onAutoTile,
  onHandoffToTV,
}: MissionControlProps) {
  const [focusedIndex, setFocusedIndex] = useState(0);

  const visibleWindows = useMemo(() => {
    if (!spaces || spaces.length === 0 || !activeSpaceId) return windows;
    const validIds = new Set(spaces.map((s) => s.id));
    const defaultSpaceId = spaces[0]!.id;
    return windows.filter((w) => {
      const mapped = windowSpaceMap?.[w.id];
      const ownerSpace = mapped && validIds.has(mapped) ? mapped : defaultSpaceId;
      return ownerSpace === activeSpaceId;
    });
  }, [activeSpaceId, spaces, windowSpaceMap, windows]);

  useEffect(() => {
    if (!open || visibleWindows.length === 0) {
      setFocusedIndex(0);
      return;
    }
    const activeIdx = activeWindowId
      ? visibleWindows.findIndex((win) => win.id === activeWindowId)
      : -1;
    setFocusedIndex(activeIdx >= 0 ? activeIdx : 0);
  }, [open, activeWindowId, visibleWindows]);

  useEffect(() => {
    if (visibleWindows.length > 0 && focusedIndex >= visibleWindows.length) {
      setFocusedIndex(visibleWindows.length - 1);
    }
  }, [focusedIndex, visibleWindows.length]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (visibleWindows.length === 0) return;

      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        setFocusedIndex((prev) => (prev + 1) % visibleWindows.length);
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        setFocusedIndex((prev) => (prev - 1 + visibleWindows.length) % visibleWindows.length);
        return;
      }
      if (e.key === "Enter") {
        const target = visibleWindows[focusedIndex] ?? visibleWindows[0];
        if (target) {
          e.preventDefault();
          onSelectWindow(target.id);
        }
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        const target = visibleWindows[focusedIndex];
        if (target) {
          e.preventDefault();
          onCloseWindow(target.id);
        }
        return;
      }
      if (
        /^[1-9]$/.test(e.key) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const idx = Number(e.key) - 1;
        const target = visibleWindows[idx];
        if (target) {
          e.preventDefault();
          onSelectWindow(target.id);
        }
      }
    },
    [focusedIndex, onClose, onCloseWindow, onSelectWindow, visibleWindows],
  );

  useEffect(() => {
    if (!open) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, handleKeyDown]);

  if (!open) return null;

  return (
    <div
      data-testid="mission-control-overlay"
      data-echo-theme="graphite"
      className="fixed inset-0 z-[9990] flex flex-col items-center select-none bg-[color-mix(in_srgb,var(--echo-ground)_78%,transparent)] p-6 text-foreground backdrop-blur-2xl animate-in fade-in zoom-in-95 duration-250"
      onClick={onClose}
    >
      {/* 调度中心顶部抬头栏 */}
      <div
        className="flex w-full max-w-5xl items-center justify-between py-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5">
          <div className="grid size-8 place-items-center rounded-xl bg-card ring-1 ring-border">
            <LayoutGridIcon className="size-4.5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">调度中心 · 窗口平铺全览</h2>
            <p className="text-[12px] text-muted-foreground">
              当前空间 {visibleWindows.length} 个窗口（共 {windows.length} 个活动窗口）· 点击卡片切换
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden rounded-lg border border-border bg-card px-2.5 py-1 text-micro text-muted-foreground md:inline">
            ←/→ 选择 · 1-9 直达 · Enter 切换
          </span>
          <span className="hidden rounded-lg border border-border bg-card px-2.5 py-1 text-[12px] text-muted-foreground sm:inline">
            按 <kbd className="font-mono">Esc</kbd> 退出
          </span>
          <button
            type="button"
            data-testid="btn-close-mission-control"
            onClick={onClose}
            aria-label="关闭调度中心"
            className="grid size-8 place-items-center rounded-xl bg-card text-muted-foreground transition-colors hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      </div>

      {/* 虚拟桌面空间管理条 + 快捷分屏预设 */}
      {spaces && spaces.length > 0 && (
        <div
          data-testid="mission-control-spaces-bar"
          className="mb-2 flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/80 bg-card/75 px-3 py-2 backdrop-blur-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {spaces.map((sp) => {
              const isCurrent = sp.id === activeSpaceId;
              const defaultId = spaces[0]!.id;
              const spCount = windows.filter((w) => {
                const mapped = windowSpaceMap?.[w.id];
                const owner =
                  mapped && spaces.some((s) => s.id === mapped)
                    ? mapped
                    : defaultId;
                return owner === sp.id;
              }).length;
              return (
                <div
                  key={sp.id}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-medium transition-colors",
                    isCurrent
                      ? "border-core/60 bg-core/15 text-foreground"
                      : "border-border/60 bg-background/50 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <button
                    type="button"
                    data-testid={`mission-space-${sp.id}`}
                    onClick={() => onSelectSpace?.(sp.id)}
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>{sp.name}</span>
                    <span className="rounded bg-foreground/10 px-1 py-0 text-micro font-mono">
                      {spCount}
                    </span>
                  </button>
                  {spaces.length > 1 && sp.id !== defaultId && onDeleteSpace && (
                    <button
                      type="button"
                      aria-label={`删除${sp.name}`}
                      onClick={() => onDeleteSpace(sp.id)}
                      className="ml-0.5 rounded p-0.5 text-muted-foreground hover:bg-breach/15 hover:text-breach"
                    >
                      <XIcon className="size-3" />
                    </button>
                  )}
                </div>
              );
            })}
            {onCreateSpace && spaces.length < 6 && (
              <button
                type="button"
                data-testid="mission-space-add"
                onClick={onCreateSpace}
                className="inline-flex items-center gap-1 rounded-xl border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-core/50 hover:text-foreground cursor-pointer"
              >
                <PlusIcon className="size-3" />
                <span>新建桌面</span>
              </button>
            )}
          </div>

          {onApplyLayoutPreset && (
            <div className="flex flex-wrap items-center gap-1">
              {onAutoTile && (
                <button
                  type="button"
                  data-testid="mission-control-auto-tile"
                  onClick={() => {
                    onAutoTile();
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-core/35 bg-core/12 px-2 py-1 text-micro font-semibold text-core transition-colors hover:bg-core/20 cursor-pointer"
                >
                  <LayoutGridIcon className="size-3" aria-hidden />
                  <span>一键平铺</span>
                </button>
              )}
              {(
                [
                  { id: "coding", label: "编程双栏", icon: Columns2Icon },
                  { id: "research", label: "调研双栏", icon: SearchIcon },
                  { id: "org-collab", label: "企业协作", icon: Building2Icon },
                  { id: "focus", label: "极简专注", icon: SparklesIcon },
                ] as const
              ).map(({ id, label, icon: PresetIcon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`mission-preset-${id}`}
                  onClick={() => {
                    onApplyLayoutPreset(id);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-background/60 px-2 py-1 text-micro font-medium text-muted-foreground transition-colors hover:border-core/40 hover:text-foreground cursor-pointer"
                >
                  <PresetIcon className="size-3 text-core" aria-hidden />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 窗口全览平铺矩阵 */}
      <div
        className="flex flex-1 w-full max-w-6xl items-center justify-center p-4 overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {visibleWindows.length === 0 ? (
          <div
            data-testid="mission-control-empty"
            className="flex max-w-md flex-col items-center justify-center rounded-3xl border border-border bg-card p-8 text-center"
          >
            <LaptopIcon className="mb-3 size-12 text-muted-foreground" />
            <h3 className="text-base font-semibold">当前空间没有打开的窗口</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
              在底部 Dock 栏或启动台中点击任意应用即可在当前虚拟桌面开启多任务协作。
            </p>
          </div>
        ) : (
          <div
            data-testid="mission-control-grid"
            className={cn(
              "grid gap-6 w-full max-h-[78vh] transition-all",
              visibleWindows.length === 1 && "max-w-xl grid-cols-1",
              visibleWindows.length === 2 && "max-w-3xl grid-cols-1 sm:grid-cols-2",
              visibleWindows.length >= 3 &&
                visibleWindows.length <= 4 &&
                "max-w-4xl grid-cols-2",
              visibleWindows.length >= 5 && "max-w-5xl grid-cols-2 md:grid-cols-3",
            )}
          >
            {visibleWindows.map((win, index) => {
              const isActive = activeWindowId === win.id;
              const isKeyboardFocused = focusedIndex === index;
              return (
                <div
                  key={win.id}
                  data-testid={`mission-card-${win.id}`}
                  data-focused={isKeyboardFocused ? "true" : undefined}
                  onMouseEnter={() => setFocusedIndex(index)}
                  onClick={() => onSelectWindow(win.id)}
                  className={cn(
                    "group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border bg-card shadow-[var(--echo-shadow-raised)] transition-all duration-300 ease-out hover:scale-[1.03] active:scale-[0.99]",
                    isKeyboardFocused
                      ? "border-core/60 ring-2 ring-core/40"
                      : isActive
                        ? "border-core/40 ring-1 ring-core/25"
                        : "border-border hover:border-[var(--echo-line-strong)]",
                  )}
                  style={{
                    height: visibleWindows.length <= 2 ? "320px" : "240px",
                  }}
                >
                  {/* 卡片顶部标题栏：序号 + 应用图标 + 窗口标题 */}
                  <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
                    <div className="flex min-w-0 items-center gap-2">
                      {index < 9 && (
                        <span className="grid size-4 shrink-0 place-items-center rounded bg-foreground/10 font-mono text-micro font-semibold text-muted-foreground">
                          {index + 1}
                        </span>
                      )}
                      <MissionControlAppIcon win={win} size="sm" />
                      <span className="truncate text-[12px] font-semibold">
                        {win.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 opacity-80 transition-opacity group-hover:opacity-100">
                      {isActive && (
                        <span className="rounded bg-core/15 px-1.5 py-0.5 text-[12px] font-medium text-core">
                          当前活跃
                        </span>
                      )}
                      <button
                        type="button"
                        data-testid={`btn-close-card-${win.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseWindow(win.id);
                        }}
                        aria-label={`关闭窗口 ${win.title}`}
                        title="关闭此窗口"
                        className="grid size-5.5 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-breach/15 hover:text-breach"
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 卡片主体：大号应用图标 + 窗口标题 */}
                  <div className="flex flex-1 items-center justify-center p-4">
                    <div className="flex flex-col items-center gap-3">
                      <MissionControlAppIcon win={win} size="lg" />
                      <span className="max-w-[220px] truncate text-[13px] font-medium">
                        {win.title}
                      </span>
                    </div>
                  </div>

                  {/* 快捷分屏栏 */}
                  <div
                    className="flex flex-nowrap items-center justify-between gap-1 border-t border-border/60 bg-background/40 px-2 py-1.5 opacity-90 transition-opacity group-hover:opacity-100"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex min-w-0 items-center gap-0.5">
                      {(
                        [
                          { mode: "left", label: "左半屏", icon: PanelLeftIcon },
                          { mode: "right", label: "右半屏", icon: PanelRightIcon },
                          { mode: "maximize", label: "最大化", icon: Maximize2Icon },
                        ] as const
                      ).map(({ mode, label, icon: TileIcon }) => (
                        <button
                          key={mode}
                          type="button"
                          data-testid={`btn-tile-${mode}-${win.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatchWindowTile(win.id, mode);
                            onSelectWindow(win.id);
                          }}
                          className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-micro font-medium text-muted-foreground transition-colors hover:bg-core/15 hover:text-core"
                          title={`将该窗口排列到${label}`}
                        >
                          <TileIcon className="size-3 shrink-0" aria-hidden />
                          <span>{label}</span>
                        </button>
                      ))}
                      {onHandoffToTV && (
                        <button
                          type="button"
                          data-testid={`mission-control-handoff-tv-${win.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onHandoffToTV(win.id);
                          }}
                          className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-micro font-medium text-muted-foreground transition-colors hover:bg-core/15 hover:text-core"
                          title="流转该窗口到客厅 TV"
                        >
                          <TvIcon className="size-3 shrink-0" aria-hidden />
                          <span>流转 TV</span>
                        </button>
                      )}
                    </div>
                    {spaces && spaces.length > 1 && onMoveWindowToSpace && (
                      <select
                        aria-label={`移动窗口 ${win.title} 到空间`}
                        value={windowSpaceMap?.[win.id] ?? activeSpaceId ?? spaces[0]!.id}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          e.stopPropagation();
                          onMoveWindowToSpace(win.id, e.target.value);
                        }}
                        className="ml-0.5 max-w-[82px] shrink-0 truncate rounded-md border border-border/70 bg-background/80 px-1 py-0.5 text-micro text-foreground"
                      >
                        {spaces.map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            移至 {sp.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
