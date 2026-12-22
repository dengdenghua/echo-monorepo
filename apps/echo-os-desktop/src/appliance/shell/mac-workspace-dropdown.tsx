import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  Building2Icon,
  CheckIcon,
  ChevronDownIcon,
  Columns2Icon,
  CopyIcon,
  LayoutGridIcon,
  MonitorIcon,
  MoonIcon,
  PanelBottomIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";

import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import {
  MAX_DESKTOP_SPACES,
  type DesktopSpace,
} from "@/appliance/use-desktop-spaces";
import {
  isMacOsPlatform,
  useEscapeToClose,
  useMenuPresence,
  type OfficeLayoutPreset,
} from "./mac-shell-types";

const modes = [
  {
    id: "pure",
    name: "简洁桌面",
    hint: "收起工作区窗口",
    icon: PanelBottomIcon,
  },
  {
    id: "workspace",
    name: "多窗口工作台",
    hint: "恢复工作区窗口",
    icon: CopyIcon,
  },
] as const;

const presets = [
  { id: "coding", name: "编程双栏", icon: Columns2Icon },
  { id: "research", name: "调研双栏", icon: SearchIcon },
  { id: "org-collab", name: "企业协作", icon: Building2Icon },
  { id: "focus", name: "极简专注", icon: SparklesIcon },
] as const;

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
  onDeleteSpace?: (id: string) => void;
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
  onDeleteSpace,
}: MacWorkspaceDropdownProps) {
  const [entry, setEntry] = useState<
    "pointer" | "first" | "last" | "selected" | null
  >(null);
  const open = entry !== null;
  const [showLayouts, setShowLayouts] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const present = useMenuPresence(entry, panelRef);
  const isMac = isMacOsPlatform();
  const modeShortcut = isMac ? "⌥D" : "Alt+D";
  const focusShortcut = isMac ? "⌥⇧F" : "Alt+Shift+F";
  const mode = modes.find((item) => item.id === desktopMode) ?? modes[0];
  const activeSpace =
    spaces?.find((space) => space.id === activeSpaceId) ?? spaces?.[0];
  const spaceName = spaces && spaces.length > 1 ? activeSpace?.name : undefined;
  const description = [mode.name, spaceName, focusMode && "深度专注已开启"]
    .filter(Boolean)
    .join("，");

  const close = () => {
    setEntry(null);
    triggerRef.current?.focus({ preventScroll: true });
  };
  useEscapeToClose(open, close);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setEntry(null);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (!entry || entry === "pointer") return;
    if (entry === "selected") {
      panelRef.current
        ?.querySelector<HTMLButtonElement>(
          '.mac-workspace-option[aria-pressed="true"]',
        )
        ?.focus();
      return;
    }
    const buttons =
      panelRef.current?.querySelectorAll<HTMLButtonElement>("button:enabled");
    buttons?.[entry === "first" ? 0 : buttons.length - 1]?.focus();
  }, [entry]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    const { key } = event;
    if (!open) {
      if (key !== "ArrowDown" && key !== "ArrowUp") return;
      event.preventDefault();
      setEntry(key === "ArrowDown" ? "first" : "last");
      return;
    }
    if (
      ![
        "ArrowDown",
        "ArrowUp",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
      ].includes(key)
    )
      return;
    event.preventDefault();
    const buttons = Array.from(
      panelRef.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ??
        [],
    );
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    const forward = key === "ArrowDown" || key === "ArrowRight";
    if (key === "Home" || key === "End" || index < 0) {
      buttons[forward || key === "Home" ? 0 : buttons.length - 1]?.focus();
    } else {
      buttons[
        (index + (forward ? 1 : -1) + buttons.length) % buttons.length
      ]?.focus();
    }
  };

  return (
    <div
      ref={containerRef}
      className="mac-workspace-control relative select-none"
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setEntry(null);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={(event) => {
          setEntry(open ? null : event.detail === 0 ? "selected" : "pointer");
        }}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        aria-label="空间与模式控制"
        aria-description={description}
        className="mac-workspace-mode-pill flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap"
        title={`${description} · 桌面模式与布局`}
      >
        <mode.icon
          className="mac-workspace-mode-icon size-4 sm:hidden"
          aria-hidden
        />
        <span className="mac-workspace-mode-label max-sm:sr-only">
          {mode.name}
        </span>
        {spaceName && (
          <span
            data-testid="workspace-space-pill"
            className="mac-workspace-space-name max-w-20 truncate max-sm:hidden"
          >
            {spaceName}
          </span>
        )}
        {focusMode && (
          <span
            data-testid="workspace-focus-badge"
            className="mac-workspace-focus-badge"
          >
            <MoonIcon className="size-3.5" aria-hidden />
            <span className="sr-only">专注</span>
          </span>
        )}
        <ChevronDownIcon
          className="mac-workspace-chevron size-3 shrink-0"
          aria-hidden
        />
      </button>

      {present && (
        <div
          id={panelId}
          ref={panelRef}
          inert={!open}
          className="mac-menu-dropdown mac-workspace-panel left-1/2 -translate-x-1/2 overflow-y-auto overscroll-contain"
          data-liquid-surface="thick"
          role="dialog"
          aria-label="空间与模式面板"
        >
          <div className="mac-workspace-heading flex items-center justify-between">
            <span>桌面模式</span>
            <span className="mac-menu-shortcut">{modeShortcut}</span>
          </div>
          {modes.map(({ id, name, hint, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={desktopMode === id}
              onClick={() => {
                close();
                if (desktopMode !== id) onToggleMode();
              }}
              className="mac-menu-item mac-workspace-option"
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col text-left">
                <span>{name}</span>
                <span className="mac-workspace-hint">{hint}</span>
              </span>
              {desktopMode === id && (
                <CheckIcon
                  className="mac-workspace-check size-4 shrink-0"
                  aria-hidden
                />
              )}
            </button>
          ))}

          {onToggleFocusMode && (
            <>
              <div className="mac-menu-separator" />
              <button
                type="button"
                data-testid="workspace-focus-toggle"
                aria-pressed={focusMode}
                onClick={() => {
                  close();
                  onToggleFocusMode();
                }}
                className="mac-menu-item mac-workspace-focus"
              >
                <MoonIcon className="size-4 shrink-0" aria-hidden />
                <span className="flex-1 text-left">深度专注</span>
                <span className="mac-menu-shortcut">{focusShortcut}</span>
                <span className="mac-workspace-switch" aria-hidden />
              </button>
            </>
          )}

          {(onApplyLayoutPreset || onAutoTile) && (
            <>
              {onAutoTile && (
                <button
                  type="button"
                  data-testid="workspace-auto-tile"
                  onClick={() => {
                    close();
                    onAutoTile();
                  }}
                  className="mac-menu-item mac-workspace-tile"
                >
                  <LayoutGridIcon className="size-4 shrink-0" aria-hidden />
                  <span className="flex-1 text-left">平铺当前桌面窗口</span>
                </button>
              )}
              {onApplyLayoutPreset && (
                <button
                  type="button"
                  aria-expanded={showLayouts}
                  onClick={() => setShowLayouts((value) => !value)}
                  className="mac-menu-item mac-workspace-layouts"
                >
                  <Columns2Icon className="size-4 shrink-0" aria-hidden />
                  <span className="flex-1 text-left">办公预设</span>
                  <ChevronDownIcon
                    className="mac-workspace-chevron size-3.5"
                    aria-hidden
                  />
                </button>
              )}
              {showLayouts && onApplyLayoutPreset && (
                <div className="mac-layout-grid grid grid-cols-2 gap-1 px-1.5 py-1">
                  {presets.map(({ id, name, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      data-testid={`workspace-preset-${id}`}
                      onClick={() => {
                        close();
                        onApplyLayoutPreset(id);
                      }}
                      className="mac-workspace-preset flex items-center justify-center gap-1.5"
                    >
                      <Icon className="size-3.5" aria-hidden />
                      <span>{name}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {spaces && spaces.length > 0 && (
            <>
              <div className="mac-menu-separator" />
              <div className="mac-workspace-spaces flex items-center justify-between gap-2.5">
                <MonitorIcon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {spaces.length === 1 ? activeSpace?.name : "虚拟桌面"}
                </span>
                {onCreateSpace && spaces.length < MAX_DESKTOP_SPACES && (
                  <button
                    type="button"
                    data-testid="dropdown-create-space"
                    onClick={() => {
                      close();
                      onCreateSpace();
                    }}
                    className="mac-workspace-create inline-flex items-center gap-0.5"
                  >
                    <PlusIcon className="size-3" aria-hidden />
                    <span>新建桌面</span>
                  </button>
                )}
              </div>
              {spaces.length > 1 && (
                <div className="flex flex-wrap gap-1 px-1.5 pb-1.5">
                  {spaces.map((space) => (
                    <div
                      key={space.id}
                      className="inline-flex max-w-full items-center gap-0.5 rounded-md border border-border/50 bg-background/50 pr-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={space.id === activeSpace?.id}
                        disabled={!onSelectSpace}
                        onClick={() => {
                          close();
                          onSelectSpace?.(space.id);
                        }}
                        title={space.name}
                        className="mac-workspace-space max-w-full truncate"
                      >
                        {space.name}
                      </button>
                      {onDeleteSpace && (
                        <button
                          type="button"
                          data-testid={`dropdown-delete-space-${space.id}`}
                          aria-label={`关闭 ${space.name}`}
                          title={`关闭 ${space.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onDeleteSpace(space.id);
                          }}
                          className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                        >
                          <XIcon className="size-2.5" aria-hidden />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
