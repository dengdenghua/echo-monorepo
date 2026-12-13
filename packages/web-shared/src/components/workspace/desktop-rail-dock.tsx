import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  FileTextIcon,
  GlobeIcon,
  MessageSquarePlusIcon,
  PinIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState, type ComponentType, type SVGProps } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/core/i18n/hooks";
import { desktopDockCopy } from "@/core/i18n/locales/desktop-dock";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import {
  clearUnpinnedDesktopTabs,
  closeOtherDesktopTabs,
  reorderDesktopTabs,
  toggleDesktopTabPin,
  type DesktopDockTab,
} from "@/core/workspace/desktop-tabs";
import { cn } from "@/lib/utils";

import { AppShortcutRow } from "./app-shortcut-row";
import { DesktopDockAddDialog } from "./desktop-dock-add-dialog";
import { DockTabBadge } from "./dock-tab-badge";
import { RailAddTabIcon, RailMoreAppsIcon } from "./rail-icons";

export { DockTabBadge } from "./dock-tab-badge";

export interface DockShortcutEntry {
  id: string;
  to: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  group: "shortcut" | "workbench" | "web";
  active: boolean;
}

export function DesktopRailDock({
  moreOpen,
  onMoreOpenChange,
  moreLabel,
  closeLabel,
  pinLabel,
  unpinLabel,
  pinHint,
  contentTopInset,
  pins,
  onTogglePin,
  customEntries,
  groupTitles,
  openTabs,
  activeTabId,
  onCloseTab,
  onBeforeActivateTab,
}: {
  moreOpen: boolean;
  onMoreOpenChange: (open: boolean) => void;
  moreLabel: string;
  closeLabel: string;
  pinLabel: string;
  unpinLabel: string;
  pinHint: string;
  contentTopInset: string;
  pins: readonly string[];
  onTogglePin: (id: string) => void;
  customEntries: readonly DockShortcutEntry[];
  groupTitles: Record<DockShortcutEntry["group"], string>;
  openTabs: readonly DesktopDockTab[];
  activeTabId: string | null;
  onCloseTab: (tab: DesktopDockTab, isActive: boolean) => void;
  onBeforeActivateTab?: (tab: DesktopDockTab) => void;
}) {
  const { locale } = useI18n();
  const dockCopy = desktopDockCopy(locale);
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  const [moreTooltipOpen, setMoreTooltipOpen] = useState(false);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addMode, setAddMode] = useState<"web" | "file">("web");
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dropTargetTabId, setDropTargetTabId] = useState<string | null>(null);

  useEffect(() => {
    setMoreTooltipOpen(false);
  }, [moreOpen, pathname]);

  const openTabIds = new Set(openTabs.map((tab) => tab.id));
  const pinnedShortcuts = pins
    .flatMap((id) => customEntries.find((entry) => entry.id === id) ?? [])
    .filter((entry) => !openTabIds.has(entry.id));

  const openQuickDialog = (mode: "web" | "file") => {
    setAddMode(mode);
    onMoreOpenChange(false);
    setAddDialogOpen(true);
  };

  const quoteFileTabInChat = (tab: DesktopDockTab) => {
    if (tab.kind !== "file" || !tab.subtitle) return;
    void navigate(
      preserveWorkbenchPresentation(
        "/workspace/realtime/echo-assistant?agent=echo",
        search,
      ),
    );
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("echo:open-file", {
          detail: { path: tab.subtitle, sourceLabel: tab.title },
        }),
      );
    }, 300);
  };

  const handleCloseOtherTabs = (tab: DesktopDockTab) => {
    closeOtherDesktopTabs(tab.id);
    if (activeTabId !== null && activeTabId !== tab.id) {
      onBeforeActivateTab?.(tab);
      void navigate(preserveWorkbenchPresentation(tab.to, search), {
        replace: true,
      });
    }
  };

  return (
    <>
      <div className="desktop-rail-divider" aria-hidden="true" />

      <DialogPrimitive.Root
        open={moreOpen}
        onOpenChange={onMoreOpenChange}
        modal={false}
      >
        <Tooltip
          open={moreOpen ? false : moreTooltipOpen}
          onOpenChange={(next) => setMoreTooltipOpen(moreOpen ? false : next)}
        >
          <TooltipTrigger asChild>
            <DialogPrimitive.Trigger asChild>
              <button
                type="button"
                className="desktop-rail-button"
                aria-label={moreLabel}
                data-desktop-app="more"
                data-state={moreOpen ? "open" : undefined}
              >
                <RailMoreAppsIcon />
              </button>
            </DialogPrimitive.Trigger>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            {dockCopy.customizeTitle || moreLabel}
          </TooltipContent>
        </Tooltip>

        <DialogPrimitive.Portal>
          <DialogPrimitive.Content
            className="desktop-more-panel"
            style={{
              top: `calc(${contentTopInset} + 64px)`,
              maxHeight: `calc(100svh - ${contentTopInset} - 80px)`,
            }}
            aria-describedby="desktop-more-hint"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
            }}
          >
            <div className="desktop-more-heading">
              <DialogPrimitive.Title>
                {dockCopy.customizeTitle}
              </DialogPrimitive.Title>
              <DialogPrimitive.Close
                aria-label={closeLabel}
                className="desktop-more-close"
              >
                <XIcon className="size-4" />
              </DialogPrimitive.Close>
            </div>
            <DialogPrimitive.Description
              id="desktop-more-hint"
              className="sr-only"
            >
              {pinHint}
            </DialogPrimitive.Description>

            <div className="desktop-more-scroll">
              {openTabs.length > 0 ? (
                <section>
                  <div className="flex items-center justify-between pr-2">
                    <h3>
                      {dockCopy.openTabsGroup} ({openTabs.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => clearUnpinnedDesktopTabs()}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <Trash2Icon className="size-3" />
                      <span>{dockCopy.clearOpenTabs}</span>
                    </button>
                  </div>
                  <div className="desktop-app-grid">
                    {openTabs.map((tab) => {
                      const isActive = activeTabId === tab.id;
                      return (
                        <div
                          key={tab.id}
                          className={cn(
                            "flex min-w-0 items-center rounded-lg transition-colors hover:bg-foreground/[0.055]",
                            isActive && "bg-foreground/[0.055]",
                          )}
                        >
                          <Link
                            to={preserveWorkbenchPresentation(tab.to, search)}
                            onClick={() => {
                              onBeforeActivateTab?.(tab);
                              onMoreOpenChange(false);
                            }}
                            className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm outline-none"
                          >
                            <DockTabBadge
                              tab={tab}
                              className="size-6 shrink-0"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium">
                                {tab.title}
                              </span>
                              {tab.subtitle ? (
                                <span className="block truncate text-xs text-muted-foreground">
                                  {tab.subtitle}
                                </span>
                              ) : null}
                            </span>
                          </Link>
                          <button
                            type="button"
                            aria-label={
                              tab.pinned ? dockCopy.unpinTab : dockCopy.pinTab
                            }
                            aria-pressed={Boolean(tab.pinned)}
                            onClick={() => toggleDesktopTabPin(tab.id)}
                            className={cn(
                              "grid size-7 shrink-0 place-items-center rounded-md hover:bg-foreground/[0.08]",
                              tab.pinned
                                ? "text-foreground"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            <PinIcon
                              className={cn(
                                "size-3.5 transition-transform duration-150",
                                tab.pinned ? "rotate-0 fill-current" : "rotate-45",
                              )}
                              strokeWidth={1.75}
                            />
                          </button>
                          <button
                            type="button"
                            aria-label={dockCopy.closeTab(tab.title)}
                            onClick={() => onCloseTab(tab, isActive)}
                            className="mr-1 grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          >
                            <XIcon className="size-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {(["shortcut", "workbench", "web"] as const).map((group) => {
                const items = customEntries.filter(
                  (entry) => entry.group === group,
                );
                if (!items.length) return null;
                return (
                  <section key={group}>
                    <h3>{groupTitles[group]}</h3>
                    <div className="desktop-app-grid">
                      {items.map((entry) => (
                        <AppShortcutRow
                          key={entry.id}
                          {...entry}
                          pinned={pins.includes(entry.id)}
                          pinLabel={pinLabel}
                          unpinLabel={unpinLabel}
                          pinDisabledReason={pinHint}
                          onTogglePin={() => onTogglePin(entry.id)}
                          onOpen={() => onMoreOpenChange(false)}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>

            <div className="desktop-more-footer">
              <button
                type="button"
                className="desktop-more-footer-btn"
                onClick={() => openQuickDialog("web")}
              >
                <GlobeIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span>+ {dockCopy.openWebTab}</span>
              </button>
              <button
                type="button"
                className="desktop-more-footer-btn"
                onClick={() => openQuickDialog("file")}
              >
                <FileTextIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span>+ {dockCopy.openFileTab}</span>
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* Lower Scrollable Custom & Live Tab Dock Zone */}
      <div
        className="desktop-rail-pins"
        data-testid="desktop-rail-custom"
        aria-label={dockCopy.customizeTitle}
      >
        {pinnedShortcuts.map((entry) => (
          <Tooltip key={entry.id}>
            <TooltipTrigger asChild>
              <Link
                to={entry.to}
                className="desktop-rail-button"
                data-desktop-app={entry.id}
                aria-label={entry.label}
                aria-current={entry.active ? "page" : undefined}
              >
                <entry.icon />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={10}>
              {entry.label}
            </TooltipContent>
          </Tooltip>
        ))}

        {pinnedShortcuts.length > 0 && openTabs.length > 0 ? (
          <div className="desktop-rail-subdivider" aria-hidden="true" />
        ) : null}

        {openTabs.map((tab) => {
          const isActive = activeTabId === tab.id;
          return (
            <ContextMenuPrimitive.Root key={tab.id}>
              <ContextMenuPrimitive.Trigger asChild>
                <div
                  className="desktop-rail-tab-wrap"
                  data-dock-tab={tab.id}
                  data-pinned={tab.pinned ? "true" : undefined}
                  data-drop-target={
                    dropTargetTabId === tab.id && draggedTabId !== tab.id
                      ? "true"
                      : undefined
                  }
                  draggable
                  onDragStart={(event) => {
                    setDraggedTabId(tab.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", tab.id);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (draggedTabId && draggedTabId !== tab.id) {
                      event.dataTransfer.dropEffect = "move";
                      if (dropTargetTabId !== tab.id) {
                        setDropTargetTabId(tab.id);
                      }
                    }
                  }}
                  onDragLeave={() => {
                    if (dropTargetTabId === tab.id) setDropTargetTabId(null);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const sourceId =
                      draggedTabId || event.dataTransfer.getData("text/plain");
                    if (sourceId && sourceId !== tab.id) {
                      reorderDesktopTabs(sourceId, tab.id);
                    }
                    setDraggedTabId(null);
                    setDropTargetTabId(null);
                  }}
                  onDragEnd={() => {
                    setDraggedTabId(null);
                    setDropTargetTabId(null);
                  }}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link
                        to={preserveWorkbenchPresentation(tab.to, search)}
                        onClick={() => onBeforeActivateTab?.(tab)}
                        className="desktop-rail-button desktop-rail-tab"
                        aria-label={tab.title}
                        aria-current={isActive ? "page" : undefined}
                      >
                        <DockTabBadge tab={tab} />
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={10} className="max-w-60">
                      <div className="font-medium">{tab.title}</div>
                      {tab.subtitle ? (
                        <div className="mt-0.5 truncate text-xs opacity-75">
                          {tab.subtitle}
                        </div>
                      ) : null}
                    </TooltipContent>
                  </Tooltip>
                  {tab.pinned ? (
                    <span
                      className="desktop-rail-tab-pin-dot"
                      aria-hidden="true"
                    />
                  ) : null}
                  <button
                    type="button"
                    aria-label={dockCopy.closeTab(tab.title)}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onCloseTab(tab, isActive);
                    }}
                    className="desktop-rail-tab-close"
                  >
                    <XIcon className="size-2.5" />
                  </button>
                </div>
              </ContextMenuPrimitive.Trigger>

              <ContextMenuPrimitive.Portal>
                <ContextMenuPrimitive.Content
                  data-testid="desktop-rail-tab-context-menu"
                  className="desktop-tab-context-menu"
                >
                  <ContextMenuPrimitive.Item
                    className="desktop-tab-context-item"
                    onSelect={() => toggleDesktopTabPin(tab.id)}
                  >
                    <PinIcon
                      className={cn(
                        "size-3.5",
                        tab.pinned && "fill-current",
                      )}
                    />
                    <span>
                      {tab.pinned ? dockCopy.unpinTab : dockCopy.pinTab}
                    </span>
                  </ContextMenuPrimitive.Item>
                  {tab.kind === "file" ? (
                    <ContextMenuPrimitive.Item
                      className="desktop-tab-context-item"
                      onSelect={() => quoteFileTabInChat(tab)}
                    >
                      <MessageSquarePlusIcon className="size-3.5" />
                      <span>{dockCopy.quoteFileInChat}</span>
                    </ContextMenuPrimitive.Item>
                  ) : null}
                  <ContextMenuPrimitive.Separator className="desktop-tab-context-separator" />
                  <ContextMenuPrimitive.Item
                    className="desktop-tab-context-item"
                    disabled={openTabs.length <= 1}
                    onSelect={() => handleCloseOtherTabs(tab)}
                  >
                    <Trash2Icon className="size-3.5" />
                    <span>{dockCopy.closeOtherTabs}</span>
                  </ContextMenuPrimitive.Item>
                  <ContextMenuPrimitive.Item
                    className="desktop-tab-context-item text-destructive"
                    onSelect={() => onCloseTab(tab, isActive)}
                  >
                    <XIcon className="size-3.5" />
                    <span>{dockCopy.closeTab(tab.title)}</span>
                  </ContextMenuPrimitive.Item>
                </ContextMenuPrimitive.Content>
              </ContextMenuPrimitive.Portal>
            </ContextMenuPrimitive.Root>
          );
        })}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-testid="desktop-rail-add-tab"
              aria-label={dockCopy.addTabLabel}
              onClick={() => openQuickDialog("web")}
              className="desktop-rail-add-slot"
            >
              <RailAddTabIcon className="size-[15px]" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{dockCopy.addTabLabel}</TooltipContent>
        </Tooltip>
      </div>

      <DesktopDockAddDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        mode={addMode}
        onModeChange={setAddMode}
      />
    </>
  );
}
