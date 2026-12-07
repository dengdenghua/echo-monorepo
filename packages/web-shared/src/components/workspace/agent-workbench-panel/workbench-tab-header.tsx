import {
  memo,
  useContext,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { WorkbenchHeaderSlot } from "../workbench-header-slot";

import { CheckIcon, LayoutGridIcon, XIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useI18n } from "@/core/i18n/hooks";
import { workbenchUxCopy } from "@/core/i18n/locales/workbench-ux";
import { cn } from "@/lib/utils";
import type { AgentWorkbenchTabId } from "../agent-workbench-utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MainComputerStatusButton } from "./main-computer-status-button";
import {
  agentRunStatusLightClass,
  agentRunStatusLightPulseClass,
  type AgentRunState,
} from "../agent-run-status";
import { Tooltip } from "../tooltip";
import { useElectronTitleBar } from "@/components/electron-title-bar";

export type WorkbenchTab = {
  id: AgentWorkbenchTabId;
  label: string;
  Icon: LucideIcon;
  badge?: number;
};

function WorkbenchTabHeaderImpl({
  mainButton,
  hideMainButton = false,
  visibleTabs,
  workbenchTabs,
  closedTabs,
  effectiveActiveTab,
  onTabClick,
  onTabClose,
  onRestoreAllTabs,
  onClose,
  workspaceLabel,
  showWorkspaceLabel,
  mainRunStatusLabel,
  actions,
}: {
  mainButton: {
    active: boolean;
    label: string;
    onClick: () => void;
    runState: AgentRunState;
    title: string;
  };
  hideMainButton?: boolean;
  visibleTabs: WorkbenchTab[];
  workbenchTabs: WorkbenchTab[];
  closedTabs: Set<AgentWorkbenchTabId>;
  effectiveActiveTab: AgentWorkbenchTabId;
  onTabClick: (tabId: AgentWorkbenchTabId) => void;
  onTabClose: (tabId: AgentWorkbenchTabId) => void;
  onRestoreAllTabs?: () => void;
  onClose?: () => void;
  workspaceLabel?: string;
  showWorkspaceLabel?: boolean;
  mainRunStatusLabel?: string;
  actions?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const uxCopy = workbenchUxCopy(locale);
  const setHeaderSlot = useContext(WorkbenchHeaderSlot);
  const { controlsSide } = useElectronTitleBar();
  const tablistRef = useRef<HTMLDivElement>(null);
  // Roving tabindex: the selected tab is the single Tab stop of the list (the
  // first tab when the main computer, not a tab, is selected).
  const rovingTabId = visibleTabs.some(({ id }) => id === effectiveActiveTab)
    ? effectiveActiveTab
    : visibleTabs[0]?.id;

  const tabElements = () =>
    Array.from(
      tablistRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
    );

  // Arrow keys / Home / End move focus only; Enter or Space opens the tab, so
  // passing over a heavy panel (terminal, browser) does not mount it.
  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    tabId: AgentWorkbenchTabId,
  ) => {
    const tabs = tabElements();
    const index = tabs.indexOf(event.currentTarget);
    if (index < 0 || tabs.length === 0) return;
    let target: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowRight":
        target = tabs[(index + 1) % tabs.length];
        break;
      case "ArrowLeft":
        target = tabs[(index - 1 + tabs.length) % tabs.length];
        break;
      case "Home":
        target = tabs[0];
        break;
      case "End":
        target = tabs[tabs.length - 1];
        break;
      case "Delete":
        if (tabId === "workspace") return;
        event.preventDefault();
        // Keep focus in the list: the neighbour stays mounted (keyed by id).
        target = tabs[index + 1] ?? tabs[index - 1];
        onTabClose(tabId);
        target?.focus();
        return;
      default:
        return;
    }
    event.preventDefault();
    target?.focus();
  };

  const showActiveStatusPill =
    hideMainButton &&
    (mainButton.runState === "running" ||
      mainButton.runState === "waiting" ||
      mainButton.runState === "error" ||
      mainButton.runState === "setup");

  return (
    <header
      data-slot="workbench-tab-header"
      className={cn(
        "relative shrink-0 border-b border-border-default py-1.5",
        hideMainButton ? "px-1.5" : "px-2.5",
      )}
      style={
        {
          WebkitAppRegion: controlsSide === "right" ? "drag" : undefined,
        } as CSSProperties
      }
    >
      <div
        className={cn(
          "flex items-center",
          hideMainButton ? "gap-1" : "gap-1.5",
        )}
        style={
          controlsSide === "right"
            ? ({ WebkitAppRegion: "no-drag" } as CSSProperties)
            : undefined
        }
      >
        {!hideMainButton ? (
          <MainComputerStatusButton
            active={mainButton.active}
            label={mainButton.label}
            onClick={mainButton.onClick}
            runState={mainButton.runState}
            title={mainButton.title}
          />
        ) : showActiveStatusPill ? (
          <Tooltip content={`${t.agentWorkbenchPanel.currentConversation} · ${mainButton.label}`}>
            <span
              data-testid="workbench-run-status-dot"
              role="status"
              aria-label={`${t.agentWorkbenchPanel.currentConversation} · ${mainButton.label}`}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-muted/45"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 rounded-full",
                  agentRunStatusLightClass(mainButton.runState),
                  agentRunStatusLightPulseClass(mainButton.runState),
                )}
              />
            </span>
          </Tooltip>
        ) : null}
        {showWorkspaceLabel && visibleTabs.length === 0 ? (
          <div className="min-w-0 flex-1 px-0.5">
            <div
              className="truncate text-xs font-medium text-foreground/85"
              title={workspaceLabel ?? ""}
            >
              {workspaceLabel}
            </div>
            {mainRunStatusLabel ? (
              <div className="mt-0.5 truncate text-xs text-muted-foreground">
                {mainRunStatusLabel}
              </div>
            ) : null}
          </div>
        ) : null}
        <div
          ref={tablistRef}
          role="tablist"
          aria-label={t.agentWorkbench.agentComputer}
          aria-orientation="horizontal"
          className={cn(
            "min-w-0 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            hideMainButton ? "gap-0.5" : "gap-1 pr-2",
            visibleTabs.length > 2 &&
              "pr-3 [mask-image:linear-gradient(to_right,black_calc(100%-16px),transparent)]",
            visibleTabs.length === 0 && showWorkspaceLabel
              ? "hidden"
              : "flex flex-1",
          )}
        >
          {visibleTabs.map(({ id, label, Icon, badge }) => {
            const active = id === effectiveActiveTab;
            const closable = id !== "workspace";
            return (
              <div
                key={id}
                role="presentation"
                className={cn(
                  "group inline-flex h-8 max-w-[11rem] shrink-0 items-center border-b-2 border-transparent font-medium transition-colors",
                  hideMainButton ? "text-xs" : "text-sm",
                  active
                    ? "border-primary/80 text-foreground"
                    : "text-muted-foreground hover:bg-muted/35 hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-keyshortcuts={closable ? "Delete" : undefined}
                  tabIndex={id === rovingTabId ? 0 : -1}
                  title={label}
                  onClick={() => onTabClick(id)}
                  onKeyDown={(event) => handleTabKeyDown(event, id)}
                  className={cn(
                    "flex h-full min-w-0 items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    hideMainButton
                      ? "gap-1 px-1"
                      : closable
                        ? "gap-1.5 pl-2 pr-1"
                        : "gap-1.5 pl-2 pr-2",
                  )}
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                  {typeof badge === "number" && badge > 0 ? (
                    <span
                      aria-hidden="true"
                      className="ml-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-muted px-1.5 text-xs font-normal tabular-nums text-muted-foreground"
                    >
                      {badge > 99 ? "99+" : badge}
                    </span>
                  ) : null}
                </button>
                {closable ? (
                  // A pointer affordance beside the tab, outside the roving tab
                  // sequence; keyboard users press Delete on the tab instead.
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={t.editorTabs.closeTabAria(label)}
                    title={t.editorTabs.closeTabAria(label)}
                    onClick={() => onTabClose(id)}
                    className={cn(
                      "flex shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-[width,color,background-color,opacity] hover:bg-muted hover:text-foreground group-focus-within:opacity-100 group-hover:opacity-100",
                      hideMainButton
                        ? "h-6 w-0 overflow-hidden group-focus-within:w-5 group-hover:w-5"
                        : "mr-0.5 size-6",
                    )}
                  >
                    <XIcon className="size-3" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
        {(visibleTabs.length > 0 || !showWorkspaceLabel) && (
          <span
            aria-hidden="true"
            className="mx-0.5 h-4 w-px shrink-0 bg-border-default/80"
          />
        )}
        {actions}
        <DropdownMenu>
          <Tooltip content={t.agentWorkbenchPanel.tabList}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cn(
                  "relative flex shrink-0 items-center justify-center rounded-md border border-transparent bg-transparent text-muted-foreground transition-colors hover:border-border-subtle hover:bg-muted/45 hover:text-foreground",
                  hideMainButton ? "size-7" : "size-8",
                )}
                aria-label={t.agentWorkbenchPanel.tabList}
              >
                <LayoutGridIcon className="size-3.5" />
                {closedTabs.size > 0 && hideMainButton ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary"
                  />
                ) : null}
              </button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-44">
            {workbenchTabs.map(({ id, label, Icon }) => {
              const visible = !closedTabs.has(id);
              return (
                <DropdownMenuItem
                  key={id}
                  className="gap-2"
                  onClick={() => (visible ? onTabClose(id) : onTabClick(id))}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate">{label}</span>
                  {visible && <CheckIcon className="size-3.5 text-primary" />}
                </DropdownMenuItem>
              );
            })}
            {closedTabs.size > 0 && onRestoreAllTabs ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  data-testid="workbench-restore-all-tabs"
                  className="gap-2 text-xs font-medium"
                  onClick={onRestoreAllTabs}
                >
                  {uxCopy.restoreAllTabs}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {setHeaderSlot && (
          <div ref={setHeaderSlot} className="flex shrink-0 items-center" />
        )}
        {onClose ? (
          <Tooltip content={t.collab.workbench.closeTitle}>
            <button
              type="button"
              onClick={onClose}
              className={cn(
                "flex shrink-0 items-center justify-center rounded-md border border-transparent bg-transparent text-muted-foreground transition-colors hover:border-border-subtle hover:bg-muted/45 hover:text-foreground",
                hideMainButton ? "size-7" : "size-8",
              )}
              aria-label={t.collab.workbench.closeTitle}
            >
              <XIcon className="size-4" />
            </button>
          </Tooltip>
        ) : null}
      </div>
    </header>
  );
}

export const WorkbenchTabHeader = memo(WorkbenchTabHeaderImpl);
