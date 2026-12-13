import { useEffect, useRef, useState } from "react";
import {
  Building2Icon,
  ChevronDownIcon,
  Columns2Icon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";

import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import type { DesktopSpace } from "@/appliance/use-desktop-spaces";
import { cn } from "@/lib/utils";
import {
  isMacOsPlatform,
  useEscapeToClose,
  type OfficeLayoutPreset,
} from "./mac-shell-types";

export interface MacWorkspaceDropdownProps {
  desktopMode: DesktopMode;
  onToggleMode: () => void;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  onApplyLayoutPreset?: (preset: OfficeLayoutPreset) => void;
  onAutoTile?: () => void;
  spaces?: DesktopSpace[];
  activeSpaceId?: string;
  onSelectSpace?: (id: string) => void;
  onCreateSpace?: () => void;
}

export function MacWorkspaceDropdown({
  desktopMode,
  onToggleMode,
  focusMode = false,
  onToggleFocusMode,
  onApplyLayoutPreset,
  onAutoTile,
  spaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
}: MacWorkspaceDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const isMac = isMacOsPlatform();
  const modeShortcut = isMac ? "⌥D" : "Alt+D";
  const focusShortcut = isMac ? "⌥⇧F" : "Alt+Shift+F";

  useEscapeToClose(open, () => setOpen(false));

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
          // Never wraps: at phone width the label uses sr-only so the pill stays single-line.
          "flex shrink-0 items-center gap-1.5 h-[22px] px-2 whitespace-nowrap rounded-[5px] text-xs transition-colors border border-transparent cursor-pointer",
          open
            ? "bg-current/14 text-inherit"
            : "bg-transparent text-inherit hover:bg-current/10",
        )}
        title="桌面模式与专注预设：点击切换纯净态 / 多窗口工作台"
      >
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full transition-transform",
            desktopMode === "pure" ? "bg-core" : "bg-primary",
          )}
          aria-hidden
        />
        <span className="max-sm:sr-only text-[12px] font-medium tracking-tight">
          {desktopMode === "pure" ? "意图纯净态" : "多窗口工作台"}
        </span>
        {spaces && spaces.length > 1 && (
          <span
            data-testid="workspace-space-pill"
            className="max-sm:hidden rounded bg-foreground/10 px-1 py-0 text-micro font-medium"
          >
            {spaces.find((s) => s.id === activeSpaceId)?.name ?? spaces[0]?.name}
          </span>
        )}
        {focusMode && (
          <span
            data-testid="workspace-focus-badge"
            className="rounded bg-indigo-500/20 px-1 py-0 text-[9px] font-semibold text-indigo-600 dark:text-indigo-300"
          >
            专注
          </span>
        )}
        <ChevronDownIcon
          className={cn(
            "size-3 text-inherit opacity-60 transition-transform duration-150",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div
          className="mac-menu-dropdown w-60 left-1/2 -translate-x-1/2 top-[25px]"
          data-liquid-surface="thick"
          role="dialog"
          aria-label="空间与模式面板"
        >
          <div className="px-2 py-1 text-[12px] font-semibold text-muted-foreground">
            桌面模式
          </div>
          <button
            type="button"
            onClick={() => {
              if (desktopMode !== "pure") onToggleMode();
              setOpen(false);
            }}
            className="mac-menu-item"
          >
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  "size-2 rounded-full",
                  desktopMode === "pure" ? "bg-core" : "bg-muted-foreground/50",
                )}
              />
              <span>意图纯净态</span>
            </span>
            <span className="mac-menu-shortcut">{modeShortcut}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (desktopMode !== "workspace") onToggleMode();
              setOpen(false);
            }}
            className="mac-menu-item"
          >
            <span className="flex items-center gap-2">
              <span
                className={cn(
                  "size-2 rounded-full",
                  desktopMode === "workspace"
                    ? "bg-primary"
                    : "bg-muted-foreground/50",
                )}
              />
              <span>多窗口工作台</span>
            </span>
            <span className="mac-menu-shortcut">{modeShortcut}</span>
          </button>

          {onToggleFocusMode && (
            <>
              <div className="mac-menu-separator" />
              <button
                type="button"
                data-testid="workspace-focus-toggle"
                onClick={() => {
                  onToggleFocusMode();
                  setOpen(false);
                }}
                className="mac-menu-item"
              >
                <span className="flex items-center gap-2">
                  <MoonIcon
                    className={cn(
                      "size-3.5",
                      focusMode ? "text-indigo-500" : "text-muted-foreground",
                    )}
                    aria-hidden
                  />
                  <span>{focusMode ? "关闭深度专注" : "开启深度专注"}</span>
                </span>
                <span className="mac-menu-shortcut">{focusShortcut}</span>
              </button>
            </>
          )}

          {onApplyLayoutPreset && (
            <>
              <div className="mac-menu-separator" />
              <div className="px-2 py-1 text-[12px] font-semibold text-muted-foreground">
                办公预设
              </div>
              <div className="grid grid-cols-2 gap-1 px-1.5 pb-1.5">
                <button
                  type="button"
                  data-testid="workspace-preset-coding"
                  onClick={() => {
                    onApplyLayoutPreset("coding");
                    setOpen(false);
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-black/[0.03] px-2 py-1.5 text-center transition-colors hover:border-border/60 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <Columns2Icon className="size-3.5 text-core" aria-hidden />
                  <span className="text-micro font-semibold leading-tight">
                    编程双栏
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="workspace-preset-research"
                  onClick={() => {
                    onApplyLayoutPreset("research");
                    setOpen(false);
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-black/[0.03] px-2 py-1.5 text-center transition-colors hover:border-border/60 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <SearchIcon className="size-3.5 text-core" aria-hidden />
                  <span className="text-micro font-semibold leading-tight">
                    调研双栏
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="workspace-preset-org-collab"
                  onClick={() => {
                    onApplyLayoutPreset("org-collab");
                    setOpen(false);
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-black/[0.03] px-2 py-1.5 text-center transition-colors hover:border-border/60 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <Building2Icon className="size-3.5 text-core" aria-hidden />
                  <span className="text-micro font-semibold leading-tight">
                    企业协作
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="workspace-preset-focus"
                  onClick={() => {
                    onApplyLayoutPreset("focus");
                    setOpen(false);
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-transparent bg-black/[0.03] px-2 py-1.5 text-center transition-colors hover:border-border/60 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:hover:bg-white/[0.08] cursor-pointer"
                >
                  <SparklesIcon className="size-3.5 text-core" aria-hidden />
                  <span className="text-micro font-semibold leading-tight">
                    极简专注
                  </span>
                </button>
                {onAutoTile && (
                  <button
                    type="button"
                    data-testid="workspace-auto-tile"
                    onClick={() => {
                      onAutoTile();
                      setOpen(false);
                    }}
                    className="col-span-2 flex items-center justify-center gap-1.5 rounded-lg border border-core/25 bg-core/10 px-2 py-1.5 text-center text-core transition-colors hover:bg-core/20 cursor-pointer"
                  >
                    <Columns2Icon className="size-3.5" aria-hidden />
                    <span className="text-micro font-semibold leading-tight">
                      智能一键平铺当前空间窗口
                    </span>
                  </button>
                )}
              </div>
              {spaces && spaces.length > 0 && (
                <>
                  <div className="mac-menu-separator" />
                  <div className="flex items-center justify-between px-2 py-1">
                    <span className="text-[12px] font-semibold text-muted-foreground">
                      虚拟桌面空间
                    </span>
                    {onCreateSpace && spaces.length < 6 && (
                      <button
                        type="button"
                        data-testid="dropdown-create-space"
                        onClick={() => {
                          onCreateSpace();
                          setOpen(false);
                        }}
                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-micro text-core hover:bg-core/10 cursor-pointer"
                      >
                        <PlusIcon className="size-3" />
                        <span>新建桌面</span>
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 px-1.5 pb-1.5">
                    {spaces.map((sp) => {
                      const active = sp.id === activeSpaceId;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() => {
                            onSelectSpace?.(sp.id);
                            setOpen(false);
                          }}
                          className={cn(
                            "rounded-md border px-2 py-1 text-micro font-medium transition-colors cursor-pointer",
                            active
                              ? "border-core/50 bg-core/15 text-foreground"
                              : "border-border/50 bg-black/[0.02] text-muted-foreground hover:text-foreground dark:bg-white/[0.03]",
                          )}
                        >
                          {sp.name}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
