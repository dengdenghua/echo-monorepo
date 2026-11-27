import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeftIcon, LayoutGridIcon, SparklesIcon } from "lucide-react";

import { AssistantSurface } from "@/components/browser/assistant-surface";
import { usePersonalApps } from "@/components/store/use-personal-apps";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useDesktopShell } from "@/components/workspace/desktop-shell-context";
import { useEchoDesktopWindowChrome } from "@/components/workspace/embedded-window-bridge";
import { SidebarCollapseButton } from "@/components/workspace/sidebar-collapse-button";
import { WebShortcutEditor } from "@/components/workspace/web-shortcut-editor";
import { useCollapsibleSidebar } from "@/hooks/use-collapsible-sidebar";
import { useI18n } from "@/core/i18n/hooks";
import { workbenchCopy } from "@/core/i18n/locales/workbench";
import {
  getWorkbenchAssistantCopy,
  type WorkbenchAppKey,
} from "@/core/i18n/locales/workbench-assistant";
import { swallow } from "@/core/utils/log";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { cn } from "@/lib/utils";
import { useWorkbenchPackages } from "@/core/workbench/use-workbench-packages";
import {
  useWorkspaceWebShortcuts,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import {
  isWorkbenchApplication,
  recordRecentWorkbenchItem,
  resolveActiveWorkbenchTarget,
  saveLastWorkbenchRoute,
  WORKBENCH_HOME_ROUTE,
  workbenchPersonalAppRoute,
} from "@/core/workspace/workbench-application";

import {
  dedupePersonalApps,
  extractHostname,
  resolveBusinessAppItems,
} from "./workbench-items";
import { useWorkbenchAgentCapabilities } from "./use-workbench-agent-capabilities";
import { WorkbenchAssistantPanel } from "./workbench-assistant-panel";
import { WorkbenchShellContext } from "./workbench-shell-context";
import { WorkbenchSidebar } from "./workbench-sidebar";

const WORKBENCH_COPILOT_OPEN_KEY = "echo:workbench:copilot-open.v1";
const WORKBENCH_COPILOT_WIDTH_KEY = "echo:workbench:copilot-width.v1";

function readCopilotOpen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(WORKBENCH_COPILOT_OPEN_KEY) === "true";
  } catch (error) {
    swallow(error, "storage");
    return false;
  }
}

function readCopilotWidth(): number {
  if (typeof window === "undefined") return 380;
  try {
    const raw = Number(window.localStorage.getItem(WORKBENCH_COPILOT_WIDTH_KEY));
    return Number.isFinite(raw) && raw >= 280 ? Math.min(720, raw) : 380;
  } catch (error) {
    swallow(error, "storage");
    return 380;
  }
}

function resolveWorkbenchAppKey(
  target: ReturnType<typeof resolveActiveWorkbenchTarget>,
): WorkbenchAppKey {
  if (target.kind === "home") return "home";
  if (target.kind === "personal") return "personal";
  if (target.kind === "web") return "web-app";
  switch (target.app.id) {
    case "mail":
    case "projects":
    case "paper-trading":
    case "design":
    case "narrative":
    case "evolution":
    case "intelligence":
    case "community":
      return target.app.id;
    default:
      return "home";
  }
}

export function WorkbenchApplicationLayout({
  children,
  returnTo,
}: {
  children: ReactNode;
  returnTo: string;
}) {
  const { locale } = useI18n();
  const inDesktopShell = useDesktopShell();
  const echoDesktopOwnsChrome = useEchoDesktopWindowChrome();
  const copy = workbenchCopy(locale);
  const assistantCopy = getWorkbenchAssistantCopy(locale);
  const { pathname, search } = useLocation();
  const [webDialogOpen, setWebDialogOpen] = useState(false);
  const { open: sidebarOpen, toggle: toggleSidebar } = useCollapsibleSidebar(
    "echo:workbench-sidebar-open.v1",
    { listenShortcut: true },
  );
  const [copilotOpen, setCopilotOpen] = useState(readCopilotOpen);
  const [copilotWidth, setCopilotWidth] = useState(readCopilotWidth);
  const [assistantActivated, setAssistantActivated] = useState(readCopilotOpen);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);

  useWorkbenchAgentCapabilities();

  const updateCopilotOpen = useCallback((nextOpen: boolean) => {
    setCopilotOpen(nextOpen);
    try {
      window.localStorage.setItem(
        WORKBENCH_COPILOT_OPEN_KEY,
        nextOpen ? "true" : "false",
      );
    } catch (error) {
      swallow(error, "storage");
    }
  }, []);

  const updateCopilotWidth = useCallback((width: number) => {
    const clamped = Math.max(280, Math.min(720, Math.round(width)));
    setCopilotWidth(clamped);
    try {
      window.localStorage.setItem(WORKBENCH_COPILOT_WIDTH_KEY, String(clamped));
    } catch (error) {
      swallow(error, "storage");
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        updateCopilotOpen(!copilotOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [copilotOpen, updateCopilotOpen]);

  const packages = useWorkbenchPackages(true);
  const personalCatalog = usePersonalApps(true);
  const webShortcuts = useWorkspaceWebShortcuts();

  const businessItems = useMemo(
    () =>
      resolveBusinessAppItems({
        installedSet: packages.installedSet,
        packageStatuses: packages.packageStatuses,
        runtimeStatuses: packages.runtimeStatuses,
        copy,
      }),
    [
      copy,
      packages.installedSet,
      packages.packageStatuses,
      packages.runtimeStatuses,
    ],
  );

  const personalApps = useMemo(
    () => dedupePersonalApps(personalCatalog.data?.apps),
    [personalCatalog.data?.apps],
  );

  const activeTarget = useMemo(
    () => resolveActiveWorkbenchTarget(pathname, search),
    [pathname, search],
  );

  const activeTitle = useMemo(() => {
    if (activeTarget.kind === "home") return null;
    if (activeTarget.kind === "builtin") {
      return copy.localizedApps[activeTarget.app.id]?.name ?? activeTarget.app.name;
    }
    if (activeTarget.kind === "personal") {
      const matched = personalApps.find((item) => item.id === activeTarget.id);
      return matched?.app.name ?? activeTarget.id;
    }
    if (activeTarget.kind === "web") {
      return (
        activeTarget.title ||
        (activeTarget.url ? extractHostname(activeTarget.url) : "")
      );
    }
    return null;
  }, [activeTarget, copy.localizedApps, personalApps]);

  useEffect(() => {
    if (isWorkbenchApplication(pathname) && pathname !== "/workspace/web-app") {
      saveLastWorkbenchRoute(`${pathname}${search}`);
    }
  }, [pathname, search]);

  useEffect(() => {
    if (activeTarget.kind === "builtin") {
      const label =
        copy.localizedApps[activeTarget.app.id]?.name ?? activeTarget.app.name;
      recordRecentWorkbenchItem({
        key: `builtin:${activeTarget.app.id}`,
        kind: "builtin",
        label,
        to: activeTarget.app.workspaceRoute,
        iconKey: activeTarget.app.icon,
      });
      return;
    }
    if (activeTarget.kind === "personal") {
      const matched = personalApps.find((item) => item.id === activeTarget.id);
      if (!matched) return;
      recordRecentWorkbenchItem({
        key: `personal:${matched.id}`,
        kind: "personal",
        label: matched.app.name,
        to: workbenchPersonalAppRoute(matched.id),
        iconKey: matched.app.id,
      });
      return;
    }
    if (activeTarget.kind === "web" && activeTarget.url) {
      const matchedShortcut = webShortcuts.find(
        (item) => item.url === activeTarget.url,
      );
      const label =
        matchedShortcut?.name ||
        activeTarget.title ||
        extractHostname(activeTarget.url);
      recordRecentWorkbenchItem({
        key: `web:${activeTarget.url}`,
        kind: "web",
        label,
        to: workspaceWebAppRoute({ url: activeTarget.url, name: label }),
      });
    }
  }, [activeTarget, copy.localizedApps, personalApps, webShortcuts]);

  const activeAppKey = useMemo(
    () => resolveWorkbenchAppKey(activeTarget),
    [activeTarget],
  );
  const activeLabel = activeTitle || copy.title;

  const contextValue = useMemo(
    () => ({
      openWebDialog: () => setWebDialogOpen(true),
      openAssistant: (prompt?: string) => {
        if (prompt && prompt.trim()) setPendingPrompt(prompt.trim());
        updateCopilotOpen(true);
      },
      assistantOpen: copilotOpen,
    }),
    [copilotOpen, updateCopilotOpen],
  );

  return (
    <WorkbenchShellContext.Provider value={contextValue}>
      <div
        data-testid="workbench-application"
        className="flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground"
      >
        <header
          className={cn(
            "flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/60 px-3 sm:px-5",
            echoDesktopOwnsChrome && !inDesktopShell && "pl-20 sm:pl-20",
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <SidebarCollapseButton
              open={sidebarOpen}
              onToggle={toggleSidebar}
              className="hidden md:inline-flex"
              testId="workbench-sidebar-toggle"
            />
            <Link
              to={preserveWorkbenchPresentation(WORKBENCH_HOME_ROUTE, search)}
              className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm font-semibold text-foreground transition-colors hover:bg-muted/70"
            >
              <LayoutGridIcon className="size-4 text-muted-foreground" />
              <span>{copy.title}</span>
            </Link>
            {activeTitle ? (
              <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                <span aria-hidden="true">/</span>
                <span className="truncate font-medium text-foreground">
                  {activeTitle}
                </span>
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!inDesktopShell ? (
              <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                <Link
                  to={returnTo}
                  className="flex min-h-8 items-center gap-1.5 rounded-md px-2 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ArrowLeftIcon className="size-3.5" />
                  <span>{copy.backToChat}</span>
                </Link>
              </div>
            ) : null}
            <button
              type="button"
              data-testid="workbench-ai-toggle"
              onClick={() => updateCopilotOpen(!copilotOpen)}
              title={assistantCopy.triggerTooltip}
              aria-pressed={copilotOpen}
              className={cn(
                "relative flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                copilotOpen
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border-subtle bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <SparklesIcon className="size-3.5" />
              <span>{assistantCopy.triggerLabel}</span>
              {assistantActivated && !copilotOpen ? (
                <span
                  data-testid="workbench-ai-active-dot"
                  aria-label={assistantCopy.activeSessionDotLabel}
                  className="absolute right-1 top-1 size-1.5 rounded-full bg-primary"
                />
              ) : null}
            </button>
          </div>
        </header>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
          <WorkbenchSidebar
            copy={copy}
            activeTarget={activeTarget}
            businessItems={businessItems}
            personalApps={personalApps}
            webShortcuts={webShortcuts}
            collapsed={!sidebarOpen}
          />
          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <div
              data-testid="workbench-stage"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            >
              {children}
            </div>
            <AssistantSurface
              open={copilotOpen}
              onOpenChange={updateCopilotOpen}
              dockWidth={copilotWidth}
              onDockWidthChange={updateCopilotWidth}
              hideRestoreButton
              onActivatedChange={setAssistantActivated}
              label={assistantCopy.surfaceLabel}
              testId="workbench-assistant-surface"
            >
              <WorkbenchAssistantPanel
                appKey={activeAppKey}
                appLabel={activeLabel}
                route={`${pathname}${search}`}
                pendingPrompt={pendingPrompt}
                onConsumePendingPrompt={() => setPendingPrompt(null)}
              />
            </AssistantSurface>
          </div>
        </div>

        <Dialog open={webDialogOpen} onOpenChange={setWebDialogOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{copy.dialogs.webTitle}</DialogTitle>
              <DialogDescription>{copy.dialogs.webDescription}</DialogDescription>
            </DialogHeader>
            <WebShortcutEditor />
          </DialogContent>
        </Dialog>
      </div>
    </WorkbenchShellContext.Provider>
  );
}
