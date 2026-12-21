import { useI18nContext } from "@/core/i18n/context";
import { roomActionCopy } from "@/core/i18n/locales/room-actions";
import { GlobeIcon, LayersIcon, SparklesIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";

import {
  inElectron,
  useElectronTitleBar,
} from "@/components/electron-title-bar";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import { ModuleEditorDialog } from "@/components/workspace/module-editor-dialog";
import { WorkspaceSurfaceHeader } from "@/components/workspace/workspace-surface-header";
import { WorkspaceSwitcher } from "@/components/workspace/workspace-switcher";
import { useActiveAgentId } from "@/core/agents/active";
import { useEvent } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import {
  isInstallableModule,
  useEnabledModuleIds,
  useModuleAvailabilityKnown,
} from "@/core/modules/enabled-modules";
import {
  filterRoutesByEnabled,
  removableModuleForRoute,
} from "@/core/modules/module-routing";
import {
  isFocusHiddenRoute,
  useWorkspaceFocusView,
} from "@/core/settings/workspace-view-mode";
import {
  activeTeamTaskRoomId,
  buildConversationThreadSummaries,
  buildProjectThreadSummaries,
  buildThreadRunStatusByHref,
  isProjectThreadMode,
  mergeThreadRunStatus,
  projectNameForThread,
  summarizeThreadForSidebar,
  withThreadSidebarMode,
} from "@/core/threads/sidebar";
import { stringAt } from "@/core/utils/guards";
import {
  useWorkspaceWebShortcuts,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import { isMainConversationRoute } from "@/core/workspace/knowledge-application";
import {
  BROWSER_WORKSPACE_ROUTE,
  isAgentSurfaceActive,
  isCompanySurfaceActive,
  isNavRouteActive,
} from "@/core/workspace/sidebar-routing";
import { cn } from "@/lib/utils";

import { useDesktopShell } from "./desktop-shell-context";
import { useWorkspaceWindowFocused } from "./embedded-window-bridge";
import { ProjectGroupTrigger } from "./project-group-trigger";
import { RemovedThreadsButton } from "./removed-threads-button";
import { AgentFooter } from "./sidebar-footer";
import {
  CHAT_CAPABILITY_ROUTES,
  COMMUNITY_ROUTES,
  SIDEBAR_THREAD_QUERY_PARAMS,
  STORAGE_LIBRARY_ROUTES,
  buildProjectOsSidebarIndex,
  prioritizeActiveThread,
  projectThreadsForPreview,
  syncedSidebarPathname,
  transientThreadModeFromHref,
  type NavRoute,
} from "./workspace-sidebar/helpers";
import {
  CollapseToggle,
  EditModulesButton,
  LocalDatabaseSection,
  NavSection,
  ProjectFileExplorerView,
  SidebarTimestamp,
  SurfaceCreateButton,
  projectHasBoundFolder,
  type NavItem,
} from "./workspace-sidebar/nav-sections";
import {
  ChatsSection,
  ProjectsSection,
  buildChatsSectionActions,
  buildProjectSectionActions,
} from "./workspace-sidebar/sidebar-sections";
import { useSidebarSettings } from "./workspace-sidebar/use-sidebar-settings";
import { useSidebarThreads } from "./workspace-sidebar/use-sidebar-threads";

const LazySettingsDialog = lazy(() =>
  import("./settings/settings-dialog").then((module) => ({
    default: module.SettingsDialog,
  })),
);

export { CollapseToggle, syncedSidebarPathname };

function FocusViewToggleRow({
  focusView,
  onToggleFocusView,
}: {
  focusView: boolean;
  onToggleFocusView: () => void;
}) {
  const copy = roomActionCopy(useI18nContext().locale);
  return (
    <>
      <button
        type="button"
        data-testid="workspace-focus-view-toggle"
        aria-pressed={focusView}
        onClick={onToggleFocusView}
        title={
          focusView
            ? copy.restore
            : copy.simplify
        }
        className={cn(
          "inline-flex h-6 items-center gap-1 rounded-full px-2 text-micro font-medium transition-colors group-data-[collapsible=icon]:hidden",
          focusView
            ? "bg-primary/12 text-primary hover:bg-primary/20"
            : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
        )}
      >
        {focusView ? (
          <SparklesIcon className="size-3" aria-hidden="true" />
        ) : (
          <LayersIcon className="size-3" aria-hidden="true" />
        )}
        <span>{focusView ? copy.focus : copy.full}</span>
      </button>
      <RemovedThreadsButton variant="corner" />
    </>
  );
}

export function WorkspaceSidebar(props: React.ComponentProps<typeof Sidebar>) {
  const framed = useDesktopShell();
  const { pathname, search } = useLocation();
  const { t } = useI18n();
  const {
    isMobile,
    openMobile,
    setOpenMobile,
    state: sidebarState,
  } = useSidebar();
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, search, setOpenMobile]);
  const electron = inElectron();
  const windowFocused = useWorkspaceWindowFocused();
  const { controlsSide } = useElectronTitleBar();
  // Starting from `/new` swaps in a server thread id before the live page can
  // safely remount. Use its transient route for sidebar selection until the
  // page finishes the Router transition.
  const [pendingThreadPath, setPendingThreadPath] = useState<string | null>(
    null,
  );
  useEvent("thread:route-sync", ({ href }) => setPendingThreadPath(href), []);
  useEffect(() => {
    if (!pendingThreadPath) return;
    if (
      pathname === pendingThreadPath ||
      (pathname !== "/workspace/realtime/new" && pathname !== pendingThreadPath)
    ) {
      setPendingThreadPath(null);
    }
  }, [pathname, pendingThreadPath]);
  const sidebarPathname = syncedSidebarPathname(pathname, pendingThreadPath);
  const conversationNavigation = isMainConversationRoute(pathname);

  // Resolve a NavRoute's labelKey against the sidebar namespace; a key
  // with no string entry falls back to the key itself.
  const resolveLabel = useCallback(
    (key: string) => stringAt(t.sidebar, key) ?? key,
    [t],
  );
  const activeAgentId = useActiveAgentId();
  const enabledModuleIds = useEnabledModuleIds(activeAgentId ?? "general");
  // Installable apps are opt-in entries that only appear once installed. Until
  // install state is known (cached from the last session, or fetched now), keep
  // them out instead of showing every entry and removing most a moment later.
  const availabilityKnown = useModuleAvailabilityKnown();
  const workspaceWebShortcuts = useWorkspaceWebShortcuts();
  const resolveRoutes = useCallback(
    (routes: NavRoute[]): NavItem[] =>
      filterRoutesByEnabled(routes, enabledModuleIds)
        .filter((r) => {
          if (availabilityKnown) return true;
          const descriptor = removableModuleForRoute(r.to);
          return !descriptor || !isInstallableModule(descriptor.id);
        })
        .map((r) => ({
          ...r,
          label: r.label ?? (r.labelKey ? resolveLabel(r.labelKey) : r.to),
        })),
    [availabilityKnown, enabledModuleIds, resolveLabel],
  );
  const chatCapabilityItems = useMemo(
    () => resolveRoutes(CHAT_CAPABILITY_ROUTES),
    [resolveRoutes],
  );
  const workspaceWebShortcutItems = useMemo(
    () =>
      workspaceWebShortcuts.map((shortcut) => ({
        to: workspaceWebAppRoute(shortcut),
        icon: GlobeIcon,
        label: shortcut.name,
        externalUrl: shortcut.url,
        iconUrl: shortcut.logoUrl,
      })),
    [workspaceWebShortcuts],
  );
  const { focusView, toggleFocusView } = useWorkspaceFocusView();
  const workbenchCapabilityItems = useMemo(() => {
    const combined = [...chatCapabilityItems, ...workspaceWebShortcutItems];
    if (!focusView) return combined;
    return combined.filter(
      (item) => !isFocusHiddenRoute(item.to) || pathname.startsWith(item.to),
    );
  }, [chatCapabilityItems, focusView, pathname, workspaceWebShortcutItems]);
  const communityItems = useMemo(() => {
    const items = resolveRoutes(COMMUNITY_ROUTES);
    if (!focusView) return items;
    return items.filter((item) => pathname.startsWith(item.to));
  }, [focusView, pathname, resolveRoutes]);
  const nasLibraryItems = useMemo(() => {
    const items = resolveRoutes(STORAGE_LIBRARY_ROUTES);
    if (!focusView) return items;
    return items.filter(
      (item) => !isFocusHiddenRoute(item.to) || pathname.startsWith(item.to),
    );
  }, [focusView, pathname, resolveRoutes]);

  const [moduleEditorOpen, setModuleEditorOpen] = useState(false);

  const threadsState = useSidebarThreads({
    activeAgentId,
    pathname,
    search,
    sidebarPathname,
  });

  const {
    settingsOpen,
    settingsHostActivated,
    settingsDefaultSection,
    handleSettingsOpenChange,
  } = useSidebarSettings({
    isMobile,
    openMobile,
    setOpenMobile,
    windowFocused,
    onBeforeOpen: threadsState.abortProjectPicker,
  });

  return (
    <>
      {(!framed || conversationNavigation) && (
        <Sidebar
          variant="sidebar"
          collapsible={framed ? "offcanvas" : "icon"}
          inFlow={framed}
          expandedWidth={framed ? "248px" : undefined}
          className={cn(
            "border-r border-border/55 bg-sidebar",
            !framed &&
              (controlsSide === "left" || controlsSide === "right") &&
              "top-[var(--window-content-top-inset)] h-[calc(100svh-var(--window-content-top-inset))]",
          )}
          {...props}
        >
          {/* Implementation note. */}
          <SidebarHeader
            className={cn(
              framed ? "h-[56px]" : "h-10 border-b border-border/50",
              "shrink-0 bg-transparent p-0 pr-2 py-0 group-data-[collapsible=icon]:px-0",
            )}
            style={
              {
                paddingLeft: sidebarState === "collapsed" ? 0 : 10,
                WebkitAppRegion: electron ? "drag" : undefined,
              } as React.CSSProperties
            }
          >
            <div
              className="grid h-full w-full grid-cols-[auto_minmax(0,1fr)] items-center group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:justify-center"
              style={
                electron
                  ? ({ WebkitAppRegion: "no-drag" } as React.CSSProperties)
                  : undefined
              }
            >
              {framed ? (
                <span className="px-1 text-[15px] font-semibold tracking-[-0.018em] text-foreground/92 group-data-[collapsible=icon]:hidden">
                  {typeof document !== "undefined" &&
                  document.documentElement.dataset.echoBrand === "ECHO OS"
                    ? "Echo OS"
                    : "Echo AI"}
                </span>
              ) : (
                <WorkspaceSurfaceHeader
                  active={
                    pathname === BROWSER_WORKSPACE_ROUTE ? "browser" : "agent"
                  }
                  className="group-data-[collapsible=icon]:hidden"
                />
              )}
              <div className="flex shrink-0 items-center justify-self-end">
                <CollapseToggle compact />
              </div>
            </div>
          </SidebarHeader>

          {/* Tight body: px-1.5 py-1.5 instead of default p-2/px-2 so groups
          sit closer to the header and we win a few rows of vertical
          space back. */}
          <SidebarContent className="gap-1 px-2.5 py-2 group-data-[collapsible=icon]:px-1 group-data-[collapsible=icon]:py-1.5">
            {/* Workspace switcher — sits at the very top so users can flip
              between local folders and registered remote mounts without
              diving into a settings page. Hidden when the sidebar is
              collapsed to icon-only mode (the trigger label would clip). */}
            {conversationNavigation && (
              <>
                <SidebarGroup className="p-0 px-1 pb-0.5 group-data-[collapsible=icon]:hidden">
                  <WorkspaceSwitcher
                    activeWorkspaceId={threadsState.activeWorkspaceId}
                    onSwitch={threadsState.handleSwitchWorkspace}
                  />
                </SidebarGroup>
                <SidebarGroup className="p-0 px-1 pb-0.5 group-data-[collapsible=icon]:px-0">
                  <SurfaceCreateButton
                    agentId={activeAgentId}
                    workspacePath={threadsState.activeTaskWorkspacePath}
                  />
                </SidebarGroup>
              </>
            )}
            {/* Primary destinations stay visible; operational tools live in More. */}
            {!framed && (
              <>
                <NavSection
                  items={workbenchCapabilityItems}
                  pathname={pathname}
                  search={search}
                />
                <NavSection items={communityItems} pathname={pathname} />
                <LocalDatabaseSection
                  title={resolveLabel("navDatabase")}
                  items={nasLibraryItems}
                  pathname={pathname}
                  search={search}
                />
                <EditModulesButton onOpen={() => setModuleEditorOpen(true)} />
              </>
            )}
            {conversationNavigation &&
              (threadsState.fileExplorerTarget ? (
                <ProjectFileExplorerView
                  target={threadsState.fileExplorerTarget}
                  fallbackWorkDir={threadsState.activeWorkDir}
                  onBack={() => threadsState.setFileExplorerTarget(null)}
                />
              ) : (
                <>
                  <ProjectsSection
                    groups={threadsState.projectOrder}
                    byProject={threadsState.byProject}
                    projectIcons={threadsState.projectIcons}
                    pathname={sidebarPathname}
                    deletableProjects={threadsState.deletableProjects}
                    deletingProject={threadsState.deletingProject}
                    groupingEnabled={threadsState.projectGroupingEnabled}
                    runStatusByHref={threadsState.runStatusByHref}
                    onDeleteProject={threadsState.deleteProject}
                    onToggleGrouping={threadsState.toggleProjectGrouping}
                    onOpenFiles={threadsState.openThreadFiles}
                    onNewProject={() => void threadsState.pickProjectFolder()}
                  />
                  <ChatsSection
                    threads={threadsState.sidebarHistoryThreads}
                    pathname={sidebarPathname}
                    label={t.sidebar.sectionChats}
                    agentId={activeAgentId}
                    workspacePath={threadsState.activeTaskWorkspacePath}
                    runStatusByHref={threadsState.runStatusByHref}
                  />
                </>
              ))}
          </SidebarContent>

          {framed && conversationNavigation && (
            <SidebarFooter className="flex-row items-center justify-between gap-1 px-2 py-1.5 group-data-[collapsible=icon]:justify-center">
              <FocusViewToggleRow
                focusView={focusView}
                onToggleFocusView={toggleFocusView}
              />
            </SidebarFooter>
          )}
          {!framed && (
            <SidebarFooter className="border-t border-border-subtle p-1.5">
              {conversationNavigation && (
                <div className="flex items-center justify-between gap-1 px-1 group-data-[collapsible=icon]:justify-center">
                  <FocusViewToggleRow
                    focusView={focusView}
                    onToggleFocusView={toggleFocusView}
                  />
                </div>
              )}
              <AgentFooter />
            </SidebarFooter>
          )}
        </Sidebar>
      )}
      {/* Keep the settings host outside the responsive Sidebar sheet.
          Radix unmounts a closed mobile SheetContent, which previously also
          unmounted this dialog and made every narrow-screen settings event a
          no-op. */}
      {settingsHostActivated ? (
        <Suspense fallback={null}>
          <LazySettingsDialog
            open={settingsOpen}
            onOpenChange={handleSettingsOpenChange}
            defaultSection={settingsDefaultSection}
          />
        </Suspense>
      ) : null}
      <ModuleEditorDialog
        open={moduleEditorOpen}
        onOpenChange={setModuleEditorOpen}
      />
    </>
  );
}

export const __testing = {
  SIDEBAR_THREAD_QUERY_PARAMS,
  buildThreadRunStatusByHref,
  isProjectThreadMode,
  isNavRouteActive,
  isCompanySurfaceActive,
  isAgentSurfaceActive,
  projectHasBoundFolder,
  buildConversationThreadSummaries,
  buildProjectThreadSummaries,
  mergeThreadRunStatus,
  projectNameForThread,
  summarizeThreadForSidebar,
  withThreadSidebarMode,
  buildProjectSectionActions,
  buildChatsSectionActions,
  transientThreadModeFromHref,
  prioritizeActiveThread,
  projectThreadsForPreview,
  buildProjectOsSidebarIndex,
  syncedSidebarPathname,
  activeTeamTaskRoomId,
  ProjectGroupTrigger,
  SidebarTimestamp,
};
