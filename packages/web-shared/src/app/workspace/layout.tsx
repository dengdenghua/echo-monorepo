import { objectLike } from "@/core/utils/guards";
import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { Banner } from "@/components/ui/banner";
import { AttentionNotifierHost } from "@/components/workspace/attention-notifier-host";
import {
  SidebarInset,
  SidebarProvider,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DesktopSidebarState,
  useDesktopShell,
} from "@/components/workspace/desktop-shell-context";
import { WorkspaceCollaborationProvider } from "@/components/workspace/workspace-collaboration-provider";
import { WorkspaceSidebar } from "@/components/workspace/workspace-sidebar";
import { WorkspaceRouteOutlet } from "@/components/workspace/workspace-route-outlet";
import { useWorkspaceWindowFocused } from "@/components/workspace/embedded-window-bridge";
import { useElectronTitleBar } from "@/components/electron-title-bar";
import {
  STUB_RESPONSE_EVENT,
  type StubResponseDetail,
} from "@/core/api/client";
import { useEvent } from "@/core/events";
import { useModuleRouteGuard } from "@/core/modules/use-module-route-guard";
import { PRIMARY_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import { swallow } from "@/core/utils/log";
import { uuid } from "@/core/utils/uuid";
import { cn } from "@/lib/utils";
import { useWorkspaceShortcuts } from "@/core/shortcuts/use-global-shortcuts";
import { useI18n } from "@/core/i18n/hooks";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import {
  getWorkbenchStatusBar,
  getWorkspaceDesktopHref,
  getWorkspaceNotificationHost,
} from "@/core/workspace/host-extensions";
import { useActiveAgentId } from "@/core/agents/active";
import { workspacePresetForAgent } from "@/core/workspace/workspace-presets";
import { useWorkbenchAvailabilitySync } from "@/core/workbench/availability";
import {
  isKnowledgeApplication,
  isMainConversationRoute,
  useConversationReturnRoute,
} from "@/core/workspace/knowledge-application";
import { KnowledgeApplicationLayout } from "@/components/workspace/knowledge-application-layout";
import { isWorkbenchApplication } from "@/core/workspace/workbench-application";
import { WorkbenchApplicationLayout } from "@/components/workspace/workbench/workbench-application-layout";

const CommandPalette = lazy(() =>
  import("@/components/workspace/command-palette").then((m) => ({
    default: m.CommandPalette,
  })),
);

function showStubResponseBanner(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.localStorage?.getItem?.("echo.debug.showStubResponses") === "true"
    );
  } catch (e) {
    swallow(e);
    return false;
  }
}

function StubResponseBannerHost() {
  const { t } = useI18n();
  const [latest, setLatest] = useState<StubResponseDetail | null>(null);
  const showStubBanner = showStubResponseBanner();

  useEffect(() => {
    if (!showStubBanner) return;
    const handler = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail = objectLike(event.detail);
      if (
        typeof detail?.method !== "string" ||
        !detail.method ||
        typeof detail.path !== "string" ||
        !detail.path
      )
        return;
      setLatest({ method: detail.method, path: detail.path });
    };
    window.addEventListener(STUB_RESPONSE_EVENT, handler);
    return () => window.removeEventListener(STUB_RESPONSE_EVENT, handler);
  }, [showStubBanner]);

  if (!showStubBanner || !latest) return null;

  return (
    <div className="border-b bg-background/95 px-3 py-2 backdrop-blur">
      <Banner
        tone="warning"
        title={t.common.stubResponseTitle}
        onDismiss={() => setLatest(null)}
        className="rounded-lg"
      >
        {t.common.stubResponseDescription(latest.method, latest.path)}
      </Banner>
    </div>
  );
}

function DesktopSidebarBridge({ enabled = true }: { enabled?: boolean }) {
  const { toggleSidebar } = useSidebar();
  useEffect(() => {
    if (!enabled) return;
    const toggle = () => toggleSidebar();
    window.addEventListener("echo:desktop-sidebar", toggle);
    return () => window.removeEventListener("echo:desktop-sidebar", toggle);
  }, [enabled, toggleSidebar]);
  return null;
}

/** Auto-collapse the primary sidebar below 1024px without overwriting wide-screen preferences. */
function ResponsiveSidebarAutoCollapse() {
  const { open, setOpen } = useSidebar();
  const openRef = useRef(open);
  const setOpenRef = useRef(setOpen);
  const autoCollapsedRef = useRef(false);
  const wasNarrowRef = useRef<boolean | null>(null);

  useEffect(() => {
    openRef.current = open;
    setOpenRef.current = setOpen;
    if (wasNarrowRef.current === true && open && autoCollapsedRef.current) {
      autoCollapsedRef.current = false;
    }
  }, [open, setOpen]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mql = window.matchMedia("(max-width: 1023px)");
    const apply = (narrow: boolean) => {
      if (wasNarrowRef.current === narrow) return;
      wasNarrowRef.current = narrow;
      if (narrow) {
        if (openRef.current) {
          autoCollapsedRef.current = true;
          setOpenRef.current(false, { persist: false });
        }
      } else if (autoCollapsedRef.current) {
        autoCollapsedRef.current = false;
        if (!openRef.current) {
          setOpenRef.current(true, { persist: false });
        }
      }
    };

    apply(mql.matches);
    const onChange = (event: MediaQueryListEvent) => apply(event.matches);
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
    mql.addListener(onChange);
    return () => mql.removeListener(onChange);
  }, []);

  return null;
}

export default function WorkspaceLayout({
  embeddedInWindow = false,
}: {
  embeddedInWindow?: boolean;
} = {}) {
  const { pathname } = useLocation();
  const windowFocused = useWorkspaceWindowFocused();
  const layoutRef = useRef<HTMLDivElement | null>(null);
  const conversationReturn = useConversationReturnRoute();
  const conversationNavigation = isMainConversationRoute(pathname);
  const framed = useDesktopShell();
  const constrained = framed || embeddedInWindow;
  const desktopSidebar = useContext(DesktopSidebarState);
  const { titleBarHeight, contentTopInset, controlsSafeInset } =
    useElectronTitleBar();
  // The shell reserves the title row once, including pages without a header.
  const titleBarReserve = "0px";
  const navigate = useNavigate();
  const activeAgentId = useActiveAgentId() ?? "general";
  const personaThemeId = workspacePresetForAgent(activeAgentId).themeId;
  const [searchParams] = useSearchParams();
  const currentSearch = searchParams.toString();
  const embeddedDesignChat = searchParams.get("embedded") === "design";
  const embeddedApp = searchParams.get("embedded") === "app";
  const embeddedWorkspace = embeddedDesignChat || embeddedApp;
  const NotificationHost = getWorkspaceNotificationHost();
  const WorkbenchStatusBar = getWorkbenchStatusBar();
  const hostDesktopHref = getWorkspaceDesktopHref();
  useWorkspaceShortcuts({ enabled: windowFocused, containerRef: layoutRef });
  useWorkbenchAvailabilitySync();
  // A hidden module's route must also be unreachable by URL, not just absent
  // from the sidebar.
  useModuleRouteGuard(PRIMARY_WORKSPACE_ROUTE);
  useEvent(
    "task:new",
    (taskIdentity) => {
      if (!windowFocused) return;
      const taskNonce = uuid();
      void navigate(
        preserveWorkbenchPresentation(
          taskWorkspaceRoute({
            agentId: taskIdentity?.agentId,
            workspacePath: taskIdentity?.workspacePath,
          }),
          currentSearch,
        ),
        {
          state: {
            taskNonce,
            workspacePath: taskIdentity?.workspacePath,
          },
        },
      );
    },
    [currentSearch, navigate, windowFocused],
  );
  if (pathname === "/workspace/browser") {
    return (
      <div ref={layoutRef} className="size-full min-h-0 overflow-hidden">
        {NotificationHost ? <NotificationHost /> : null}
        <WorkspaceRouteOutlet />
      </div>
    );
  }
  if (isKnowledgeApplication(pathname) && !embeddedWorkspace) {
    return (
      <SidebarProvider
        ref={layoutRef}
        className={cn(
          "workspace-shell overflow-hidden",
          constrained ? "h-full min-h-0" : "h-screen",
        )}
        defaultOpen={false}
        style={
          !constrained && titleBarHeight > 0
            ? { paddingTop: contentTopInset }
            : undefined
        }
      >
        <AttentionNotifierHost />
        {NotificationHost ? <NotificationHost /> : null}
        <KnowledgeApplicationLayout
          returnTo={preserveWorkbenchPresentation(
            conversationReturn,
            currentSearch,
          )}
          desktopHref={constrained ? undefined : (hostDesktopHref ?? undefined)}
        >
          <WorkspaceRouteOutlet />
        </KnowledgeApplicationLayout>
        {!framed && (
          <Suspense fallback={null}>
            <CommandPalette />
          </Suspense>
        )}
      </SidebarProvider>
    );
  }
  if (isWorkbenchApplication(pathname) && !embeddedWorkspace) {
    return (
      <SidebarProvider
        ref={layoutRef}
        className={cn(
          "workspace-shell overflow-hidden",
          constrained ? "h-full min-h-0" : "h-screen",
        )}
        defaultOpen={false}
        style={
          !constrained && titleBarHeight > 0
            ? { paddingTop: contentTopInset }
            : undefined
        }
      >
        <AttentionNotifierHost />
        {NotificationHost ? <NotificationHost /> : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {!framed && WorkbenchStatusBar ? (
            <WorkbenchStatusBar
              embeddedInWindow={embeddedInWindow}
              activeAgentId={activeAgentId}
              currentSearch={currentSearch}
            />
          ) : null}
          <WorkbenchApplicationLayout
            returnTo={preserveWorkbenchPresentation(
              conversationReturn,
              currentSearch,
            )}
          >
            <WorkspaceRouteOutlet />
          </WorkbenchApplicationLayout>
        </div>
        {!framed && (
          <Suspense fallback={null}>
            <CommandPalette />
          </Suspense>
        )}
      </SidebarProvider>
    );
  }
  return (
    <WorkspaceCollaborationProvider>
      {NotificationHost ? <NotificationHost /> : null}
      {embeddedWorkspace ? (
        <SidebarProvider
          ref={layoutRef}
          data-persona-theme={personaThemeId}
          className={cn(
            "persona-shell workspace-shell overflow-hidden bg-background",
            constrained ? "h-full min-h-0" : "h-screen",
          )}
          defaultOpen={false}
          style={
            titleBarHeight > 0 && embeddedApp && !constrained
              ? ({
                  paddingTop: contentTopInset,
                  "--window-content-top-inset": contentTopInset,
                  "--window-controls-safe-inset": controlsSafeInset,
                } as React.CSSProperties)
              : undefined
          }
        >
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <WorkspaceRouteOutlet />
          </div>
        </SidebarProvider>
      ) : (
        <>
          {/* Before the sidebar and pages so it subscribes to run-status
              events ahead of their first publish. */}
          <AttentionNotifierHost />
          <SidebarProvider
            ref={layoutRef}
            data-persona-theme={personaThemeId}
            className={cn(
              "persona-shell workspace-shell overflow-hidden",
              constrained ? "h-full min-h-0" : "h-screen",
            )}
            defaultOpen
            containMobileSheet={embeddedInWindow}
            open={
              framed && !conversationNavigation ? false : desktopSidebar?.open
            }
            onOpenChange={
              framed && !conversationNavigation
                ? () => {}
                : desktopSidebar?.setOpen
            }
            style={
              embeddedInWindow
                ? ({ "--sidebar-width-icon": "64px" } as React.CSSProperties)
                : titleBarHeight > 0 && !framed
                  ? ({
                      paddingTop: contentTopInset,
                      "--window-content-top-inset": contentTopInset,
                      "--window-controls-safe-inset": controlsSafeInset,
                      "--window-titlebar-reserve": titleBarReserve,
                    } as React.CSSProperties)
                  : undefined
            }
          >
            <ResponsiveSidebarAutoCollapse />
            {conversationNavigation && (
              <DesktopSidebarBridge enabled={windowFocused} />
            )}
            <WorkspaceSidebar />
            <SidebarInset className="relative z-[1] flex min-h-0 min-w-0 flex-col overflow-hidden">
              {!framed && WorkbenchStatusBar ? (
                <WorkbenchStatusBar
                  embeddedInWindow={embeddedInWindow}
                  activeAgentId={activeAgentId}
                  currentSearch={currentSearch}
                />
              ) : null}
              <StubResponseBannerHost />
              <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                <WorkspaceRouteOutlet />
              </div>
            </SidebarInset>
          </SidebarProvider>
          <Suspense fallback={null}>{!framed && <CommandPalette />}</Suspense>
        </>
      )}
    </WorkspaceCollaborationProvider>
  );
}
