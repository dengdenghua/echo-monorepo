import { RemovedThreadsButton } from "./removed-threads-button";
import { isMainConversationRoute } from "@/core/workspace/knowledge-application";
import { GlobeIcon, LayersIcon, SparklesIcon } from "lucide-react";
import {
  isFocusHiddenRoute,
  useWorkspaceFocusView,
} from "@/core/settings/workspace-view-mode";
import { useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { swallow } from "@/core/utils/log";
import { useEvent, emitProjectsChanged } from "@/core/events";

import {
  normalizeSettingsSection,
  type SettingsSection,
} from "./settings/settings-sections";
import { AgentFooter } from "./sidebar-footer";
import { ProjectGroupTrigger } from "./project-group-trigger";
import { useWorkspaceWindowFocused } from "./embedded-window-bridge";

const LazySettingsDialog = lazy(() =>
  import("./settings/settings-dialog").then((module) => ({
    default: module.SettingsDialog,
  })),
);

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
import { getAPIClient } from "@/core/api";
import { pickLocalDirectory } from "@/core/workspace/pick-local-directory";
import { useI18n } from "@/core/i18n/hooks";
import {
  useDeleteProject,
  useProjects,
  useThreadMap,
} from "@/core/projects/hooks";
import { useThreads } from "@/core/threads/hooks";
import {
  activeTeamTaskRoomId,
  activeWorkspaceThreadIdFromPathname,
  buildConversationThreadSummaries,
  buildProjectThreadSummaries,
  buildThreadRunStatusByHref,
  isProjectThreadMode,
  mergeThreadRunStatus,
  projectNameForThread,
  summarizeThreadForSidebar,
  withThreadSidebarMode,
  type ThreadSummary,
} from "@/core/threads/sidebar";
import type { AgentThread } from "@/core/threads/types";

import {
  BROWSER_WORKSPACE_ROUTE,
  isAgentSurfaceActive,
  isCompanySurfaceActive,
  isNavRouteActive,
} from "@/core/workspace/sidebar-routing";

import { ModuleEditorDialog } from "@/components/workspace/module-editor-dialog";
import {
  isInstallableModule,
  useEnabledModuleIds,
  useModuleAvailabilityKnown,
} from "@/core/modules/enabled-modules";
import {
  filterRoutesByEnabled,
  removableModuleForRoute,
} from "@/core/modules/module-routing";

import { useThreadRunStatusByHref } from "@/components/workspace/use-thread-run-status-by-href";
import { useActiveAgentId } from "@/core/agents/active";
import { basename, isAbsolutePath } from "@/lib/path-utils";
import { cn } from "@/lib/utils";
import { WorkspaceSurfaceHeader } from "@/components/workspace/workspace-surface-header";
import { useDesktopShell } from "./desktop-shell-context";
import { WorkspaceSwitcher } from "@/components/workspace/workspace-switcher";
import {
  useWorkspaceWebShortcuts,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import { stringAt } from "@/core/utils/guards";
import { isAssistantThreadId } from "@/core/threads/assistant-thread";

import {
  CHAT_CAPABILITY_ROUTES,
  COMMUNITY_ROUTES,
  PROJECT_GROUPING_KEY,
  RECENT_WORKDIRS_KEY,
  SIDEBAR_THREAD_QUERY_PARAMS,
  STORAGE_LIBRARY_ROUTES,
  buildProjectOsSidebarIndex,
  emitWorkDirSelected,
  prioritizeActiveThread,
  projectThreadsForPreview,
  readProjectGroupingEnabled,
  readUserProjects,
  syncedSidebarPathname,
  transientThreadModeFromHref,
  writeUserProjects,
  type NavRoute,
  type SidebarFileExplorerTarget,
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

export { CollapseToggle, syncedSidebarPathname };

export function WorkspaceSidebar(props: React.ComponentProps<typeof Sidebar>) {
  const framed = useDesktopShell();
  const { pathname, search, state: routeState } = useLocation();
  const navigateSettings = useNavigate();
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
  const queryClient = useQueryClient();
  const apiClient = useMemo(() => getAPIClient(), []);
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
  // Settings dialog state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsHostActivated, setSettingsHostActivated] = useState(false);
  const [moduleEditorOpen, setModuleEditorOpen] = useState(false);
  const [settingsDefaultSection, setSettingsDefaultSection] =
    useState<SettingsSection>("appearance");
  const pendingSettingsOpenRef = useRef<number | null>(null);
  const projectPickerRequestRef = useRef<AbortController | null>(null);
  const pendingSettingsFocusRef = useRef<number | null>(null);
  const restoreSettingsFocusRef = useRef(false);

  const openSettingsSection = useCallback(
    (tab?: string) => {
      projectPickerRequestRef.current?.abort();
      const next: SettingsSection = normalizeSettingsSection(tab);

      const openDialog = () => {
        pendingSettingsOpenRef.current = null;
        setSettingsHostActivated(true);
        setSettingsDefaultSection(next);
        setSettingsOpen(true);
      };

      if (isMobile && openMobile) {
        restoreSettingsFocusRef.current = true;
        setOpenMobile(false);
        if (pendingSettingsOpenRef.current !== null) {
          window.clearTimeout(pendingSettingsOpenRef.current);
        }
        // Radix needs one event turn to release the Sheet's focus guards.
        // Opening the settings Dialog in the same turn leaves two modal roots
        // mounted and can immediately dismiss or trap focus behind the dialog.
        pendingSettingsOpenRef.current = window.setTimeout(openDialog, 0);
        return;
      }

      openDialog();
    },
    [isMobile, openMobile, setOpenMobile],
  );

  useEffect(
    () => () => {
      projectPickerRequestRef.current?.abort();
      if (pendingSettingsOpenRef.current !== null) {
        window.clearTimeout(pendingSettingsOpenRef.current);
      }
      if (pendingSettingsFocusRef.current !== null) {
        window.clearTimeout(pendingSettingsFocusRef.current);
      }
    },
    [],
  );

  const handleSettingsOpenChange = useCallback((nextOpen: boolean) => {
    setSettingsOpen(nextOpen);
    if (nextOpen || !restoreSettingsFocusRef.current) return;

    restoreSettingsFocusRef.current = false;
    pendingSettingsFocusRef.current = window.setTimeout(() => {
      pendingSettingsFocusRef.current = null;
      const trigger = document.querySelector<HTMLElement>(
        '[data-sidebar="trigger"]',
      );
      if (trigger && trigger.getClientRects().length > 0) trigger.focus();
    }, 0);
  }, []);

  useEffect(() => {
    if (!routeState || typeof routeState.settingsSection !== "string") return;
    openSettingsSection(routeState.settingsSection);
    const { settingsSection: _consumed, ...remainingState } = routeState;
    void navigateSettings(
      { pathname, search },
      { replace: true, state: remainingState },
    );
  }, [routeState, pathname, search, openSettingsSection, navigateSettings]);

  // Listen for open-settings event via EventBus
  useEvent(
    "ui:open-settings",
    (payload) => {
      if (!windowFocused) return;
      openSettingsSection(payload.tab);
    },
    [windowFocused],
  );

  useEffect(() => {
    if (!windowFocused) return;
    const handler = (event: Event) => {
      const tab =
        event instanceof CustomEvent && typeof event.detail?.tab === "string"
          ? event.detail.tab
          : undefined;
      openSettingsSection(tab);
    };
    window.addEventListener("echo:open-settings", handler);
    return () => window.removeEventListener("echo:open-settings", handler);
  }, [openSettingsSection, windowFocused]);

  useEffect(() => {
    const handler = () => handleSettingsOpenChange(false);
    window.addEventListener("echo:close-settings", handler);
    return () => window.removeEventListener("echo:close-settings", handler);
  }, [handleSettingsOpenChange]);

  // Conversation history stays scoped to the currently-active agent
  // so the left-bottom persona switch only affects the current chat lane.
  // Solo project conversations follow the same role boundary below. Shared
  // team sessions are queried separately and remain visible to the team.
  const { data: rawConversationThreads } = useThreads(
    SIDEBAR_THREAD_QUERY_PARAMS,
    undefined,
    activeAgentId,
  );
  const { data: rawProjectThreads } = useThreads(
    SIDEBAR_THREAD_QUERY_PARAMS,
    "code",
    activeAgentId,
  );
  const { data: rawTeamThreads } = useThreads(
    SIDEBAR_THREAD_QUERY_PARAMS,
    "team",
    null,
  );
  const { data: projectOsProjects = [] } = useProjects();
  const { data: threadProjectMap = {} } = useThreadMap();
  const deleteProjectMutation = useDeleteProject();

  const mergedConversationRaw = (() => {
    const m = new Map<string, AgentThread>();
    for (const t of rawConversationThreads ?? []) m.set(t.thread_id, t);
    for (const t of rawTeamThreads ?? []) {
      m.set(t.thread_id, withThreadSidebarMode(t, "team"));
    }
    return Array.from(m.values()).sort((a, b) =>
      (b.updated_at || "").localeCompare(a.updated_at || ""),
    );
  })();

  const mergedProjectRaw = (() => {
    const m = new Map<string, AgentThread>();
    for (const t of rawProjectThreads ?? []) {
      m.set(t.thread_id, withThreadSidebarMode(t, "code"));
    }
    for (const t of rawTeamThreads ?? []) {
      m.set(t.thread_id, withThreadSidebarMode(t, "team"));
    }
    return Array.from(m.values()).sort((a, b) =>
      (b.updated_at || "").localeCompare(a.updated_at || ""),
    );
  })();

  const queriedProjectThreads = buildProjectThreadSummaries(mergedProjectRaw);
  const projectOsSidebar = buildProjectOsSidebarIndex(
    projectOsProjects,
    threadProjectMap,
    queriedProjectThreads,
  );
  const projectThreads = projectOsSidebar.threads;
  const conversationThreads: ThreadSummary[] = buildConversationThreadSummaries(
    mergedConversationRaw,
  ).filter((thread) => !projectOsSidebar.projectNameByThreadId.has(thread.id));

  // User-defined projects (localStorage) — so an empty project still
  // shows in the sidebar before any threads are tagged with it.
  const [userProjects, setUserProjects] = useState<string[]>(() =>
    readUserProjects(),
  );
  useEffect(() => {
    const refresh = () => setUserProjects(readUserProjects());
    window.addEventListener("storage", refresh);
    window.addEventListener("echo:projects-changed", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("echo:projects-changed", refresh);
    };
  }, []);
  const [projectGroupingEnabled, setProjectGroupingEnabled] = useState<boolean>(
    () => readProjectGroupingEnabled(),
  );
  useEffect(() => {
    try {
      window.localStorage.setItem(
        PROJECT_GROUPING_KEY,
        projectGroupingEnabled ? "1" : "0",
      );
    } catch (e) {
      swallow(e);
    }
  }, [projectGroupingEnabled]);
  const toggleProjectGrouping = useCallback(() => {
    setProjectGroupingEnabled((enabled) => !enabled);
  }, []);

  const saveProjectName = useCallback((name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = Array.from(new Set([trimmed, ...readUserProjects()]));
    writeUserProjects(next);
    setUserProjects(next);
    emitProjectsChanged();
  }, []);

  // The same system chooser is used by the desktop shell and local web app.
  // In web mode the local backend opens the OS dialog and returns the absolute
  // path, which keeps the project label, workspace binding, and permissions in
  // sync instead of creating a name-only project.
  const pickProjectFolder = useCallback(async () => {
    projectPickerRequestRef.current?.abort();
    const request = new AbortController();
    projectPickerRequestRef.current = request;
    try {
      const selected = await pickLocalDirectory("", { signal: request.signal });
      if (!selected || request.signal.aborted) return;
      saveProjectName(basename(selected) || selected);
      emitWorkDirSelected(selected);
    } catch (error) {
      if (request.signal.aborted) return;
      swallow(error);
      toast.error(t.sidebar.projectPickerFailed);
    }
  }, [saveProjectName, t.sidebar.projectPickerFailed]);

  useEffect(
    () => () => projectPickerRequestRef.current?.abort(),
    [pathname, search],
  );

  // Group code/team threads by project. Team history defaults to its bound
  // workspace folder, so multi-agent work sits with the project instead of
  // falling back to loose chat recents.
  const activeThreadId = activeWorkspaceThreadIdFromPathname(sidebarPathname);

  const activeThread = useMemo(() => {
    if (!activeThreadId) return null;
    return (
      mergedConversationRaw.find((t) => t.thread_id === activeThreadId) ||
      mergedProjectRaw.find((t) => t.thread_id === activeThreadId) ||
      null
    );
  }, [activeThreadId, mergedConversationRaw, mergedProjectRaw]);

  const activeTaskWorkspacePath = useMemo(() => {
    if (activeThread) {
      const value =
        activeThread.metadata?.["workspace_path"] ??
        activeThread.values?.["workspace_path"];
      if (typeof value === "string" && isAbsolutePath(value)) return value;
    }
    const routeValue = new URLSearchParams(search).get("workspace_path") ?? "";
    return isAbsolutePath(routeValue) ? routeValue : null;
  }, [activeThread, search]);

  // Tracks the active remote-workspace id (if the thread is bound to one).
  // Threads bound to a remote workspace carry ``workspace_id`` in their
  // metadata; threads bound to a plain local path keep ``workspace_path``
  // and have no ``workspace_id``.
  const activeWorkspaceId = useMemo(() => {
    if (!activeThread) return null;
    const value =
      activeThread.metadata?.["workspace_id"] ??
      activeThread.values?.["workspace_id"];
    return typeof value === "string" && value ? value : null;
  }, [activeThread]);

  // Switching workspace persists the new ``workspace_id`` (and clears
  // ``workspace_path``) on the active thread so the rest of the app —
  // file tree, FS endpoints, members panel — re-targets to the new
  // workspace. When no thread is active we no-op; the caller can still
  // see the switch in the trigger label via the ``activeWorkspaceId``
  // prop, but persistence will happen on the next thread state update.
  const handleSwitchWorkspace = useCallback(
    async (workspace: { id: string }) => {
      if (!activeThreadId) return;
      try {
        await apiClient.threads.updateState(activeThreadId, {
          metadata: {
            workspace_id: workspace.id,
            workspace_path: "",
          },
        });
        void queryClient.invalidateQueries({ queryKey: ["threads", "search"] });
      } catch (error) {
        console.error("Failed to switch workspace", error);
      }
    },
    [activeThreadId, apiClient, queryClient],
  );

  const activeTaskRoomId = activeTeamTaskRoomId(sidebarPathname, activeThread);

  const activeWorkDir = useMemo(() => {
    if (activeThread) {
      const path =
        activeThread.metadata?.["workspace_path"] ??
        activeThread.values?.["workspace_path"];
      if (typeof path === "string" && path) return path;
    }
    // Fallback: use the most-recent workdir from localStorage so the
    // file explorer is visible even on the "new task" page.
    try {
      const raw = window.localStorage.getItem(RECENT_WORKDIRS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const first = parsed[0];
        if (typeof first === "string" && first) return first;
      }
    } catch {
      /* ignore */
    }
    return null;
  }, [activeThread]);

  const [fileExplorerTarget, setFileExplorerTarget] =
    useState<SidebarFileExplorerTarget | null>(null);
  const openThreadFiles = useCallback(
    (thread: ThreadSummary, project: string) => {
      const workDir = thread.workspacePath ?? activeWorkDir;
      setFileExplorerTarget({
        project,
        title: thread.title,
        threadId: thread.id,
        workDir: workDir ?? null,
        href: thread.href,
      });
      if (workDir) emitWorkDirSelected(workDir);
    },
    [activeWorkDir],
  );

  const threadHrefById = useMemo(
    () =>
      new Map(
        [...projectThreads, ...conversationThreads].map((thread) => [
          thread.id,
          thread.href,
        ]),
      ),
    [conversationThreads, projectThreads],
  );
  const runStatusByHref = useThreadRunStatusByHref({
    activeTaskRoomId,
    threadHrefById,
  });

  const byProject: Record<string, ThreadSummary[]> = {};
  const threadIdsByProject: Record<string, string[]> = {};
  const ungroupedProjectThreads: ThreadSummary[] = [];
  for (const name of projectOsSidebar.projectNames) byProject[name] = [];
  for (const name of userProjects) byProject[name] = [];
  const rawThreadMap = new Map(mergedProjectRaw.map((r) => [r.thread_id, r]));
  for (const thread of projectThreads) {
    const raw = rawThreadMap.get(thread.id);
    const meta = raw?.metadata ?? {};
    const project =
      projectOsSidebar.projectNameByThreadId.get(thread.id) ??
      projectNameForThread(thread, meta, t.codeMode.personalSpace);
    if (!project) {
      ungroupedProjectThreads.push(thread);
      continue;
    }
    (threadIdsByProject[project] ??= []).push(thread.id);
    (byProject[project] ??= []).push(thread);
  }
  const projectOrder = Object.keys(byProject).filter(
    (p) =>
      (byProject[p]?.length ?? 0) > 0 ||
      userProjects.includes(p) ||
      projectOsSidebar.projectNames.includes(p),
  );
  const deletableProjects = new Set(projectOrder);
  const [deletingProject, setDeletingProject] = useState<string | null>(null);

  const deleteProject = async (project: string) => {
    const threadIds = threadIdsByProject[project] ?? [];
    const next = readUserProjects().filter((p) => p !== project);
    const serverProjectId = projectOsSidebar.projectIdByName.get(project);

    setDeletingProject(project);
    try {
      if (serverProjectId) {
        await deleteProjectMutation.mutateAsync(serverProjectId);
      }
      if (threadIds.length > 0) {
        await Promise.all(
          threadIds.map((threadId) =>
            apiClient.threads.updateState(threadId, {
              metadata: { project: "", workspace_path: "" },
            }),
          ),
        );
      }
      writeUserProjects(next);
      setUserProjects(next);
      emitProjectsChanged();
      window.dispatchEvent(new Event("echo:projects-changed"));
      queryClient.setQueriesData(
        { queryKey: ["threads", "search"], exact: false },
        (oldData: AgentThread[] | undefined) => {
          if (!oldData) return oldData;
          const ids = new Set(threadIds);
          return oldData.map((thread) =>
            ids.has(thread.thread_id)
              ? {
                  ...thread,
                  metadata: {
                    ...(thread.metadata ?? {}),
                    project: "",
                    workspace_path: "",
                  },
                }
              : thread,
          );
        },
      );
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["thread-map"] });
      void queryClient.invalidateQueries({ queryKey: ["portfolio"] });
      toast.success("项目已成功移除");
    } catch (error) {
      swallow(error);
      toast.error(t.sidebar.deleteProjectFailed);
    } finally {
      setDeletingProject(null);
      void queryClient.invalidateQueries({ queryKey: ["threads", "search"] });
    }
  };
  const sidebarConversationThreads = conversationThreads;
  const allHistoryThreads = [
    ...sidebarConversationThreads,
    ...ungroupedProjectThreads,
  ].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  // Keep a fallback summary for an older/deep-linked task that was not present
  // in the bounded history queries. It is inserted into the normal Chat list
  // below instead of becoming a separate pinned conversation above navigation.
  const activeThreadSummary = useMemo<ThreadSummary | null>(() => {
    const activeId = activeWorkspaceThreadIdFromPathname(sidebarPathname);
    if (!activeId) return null;
    // 助理是固定对话，本身就是一个持久会话，不当作"当前任务"重复置顶。
    if (isAssistantThreadId(activeId)) return null;
    return (
      [...projectThreads, ...conversationThreads, ...allHistoryThreads].find(
        (thread) => thread.id === activeId,
      ) ?? {
        id: activeId,
        title: t.sidebar.currentTaskSession,
        updatedAt: "",
        mode: transientThreadModeFromHref(sidebarPathname),
        href: sidebarPathname,
        workspacePath: activeTaskWorkspacePath ?? undefined,
        agents: activeAgentId ? [activeAgentId] : [],
      }
    );
  }, [
    activeAgentId,
    activeTaskWorkspacePath,
    allHistoryThreads,
    conversationThreads,
    projectThreads,
    sidebarPathname,
    t.sidebar.currentTaskSession,
  ]);
  const sidebarHistoryThreads = useMemo(() => {
    if (!activeThreadSummary) return allHistoryThreads;
    const activeIsProjectThread = projectThreads.some(
      (thread) => thread.id === activeThreadSummary.id,
    );
    const activeIsInHistory = allHistoryThreads.some(
      (thread) => thread.id === activeThreadSummary.id,
    );
    if (activeIsProjectThread || activeIsInHistory) return allHistoryThreads;
    return [activeThreadSummary, ...allHistoryThreads];
  }, [activeThreadSummary, allHistoryThreads, projectThreads]);

  return (
    <>
      {(!framed || conversationNavigation) && (
        <Sidebar
          variant="sidebar"
          collapsible={framed ? "offcanvas" : "icon"}
          inFlow={framed}
          expandedWidth={framed ? "248px" : undefined}
          className={cn(
            "border-r bg-sidebar",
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
                <span className="px-1 text-base font-semibold group-data-[collapsible=icon]:hidden">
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
                    activeWorkspaceId={activeWorkspaceId}
                    onSwitch={handleSwitchWorkspace}
                  />
                </SidebarGroup>
                <SidebarGroup className="p-0 px-1 pb-0.5 group-data-[collapsible=icon]:px-0">
                  <SurfaceCreateButton
                    agentId={activeAgentId}
                    workspacePath={activeTaskWorkspacePath}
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
              (fileExplorerTarget ? (
                <ProjectFileExplorerView
                  target={fileExplorerTarget}
                  fallbackWorkDir={activeWorkDir}
                  onBack={() => setFileExplorerTarget(null)}
                />
              ) : (
                <>
                  <ProjectsSection
                    groups={projectOrder}
                    byProject={byProject}
                    projectIcons={projectOsSidebar.projectIconByName}
                    pathname={sidebarPathname}
                    deletableProjects={deletableProjects}
                    deletingProject={deletingProject}
                    groupingEnabled={projectGroupingEnabled}
                    runStatusByHref={runStatusByHref}
                    onDeleteProject={deleteProject}
                    onToggleGrouping={toggleProjectGrouping}
                    onOpenFiles={openThreadFiles}
                    onNewProject={() => void pickProjectFolder()}
                  />
                  <ChatsSection
                    threads={sidebarHistoryThreads}
                    pathname={sidebarPathname}
                    label={t.sidebar.sectionChats}
                    agentId={activeAgentId}
                    workspacePath={activeTaskWorkspacePath}
                    runStatusByHref={runStatusByHref}
                  />
                </>
              ))}
          </SidebarContent>

          {framed && conversationNavigation && (
            <SidebarFooter className="flex-row items-center justify-between gap-1 px-2 py-1.5 group-data-[collapsible=icon]:justify-center">
              <button
                type="button"
                data-testid="workspace-focus-view-toggle"
                aria-pressed={focusView}
                onClick={toggleFocusView}
                title={
                  focusView
                    ? "当前为极简视图（已折叠工程/进阶入口），点击恢复完整视图"
                    : "切换极简视图：折叠工程监控与进阶菜单，聚焦日常对话与任务"
                }
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors group-data-[collapsible=icon]:hidden",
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
                <span>{focusView ? "极简视图" : "完整视图"}</span>
              </button>
              <RemovedThreadsButton variant="corner" />
            </SidebarFooter>
          )}
          {!framed && (
            <SidebarFooter className="border-t border-border-subtle p-1.5">
              {conversationNavigation && (
                <div className="flex items-center justify-between gap-1 px-1 group-data-[collapsible=icon]:justify-center">
                  <button
                    type="button"
                    data-testid="workspace-focus-view-toggle"
                    aria-pressed={focusView}
                    onClick={toggleFocusView}
                    title={
                      focusView
                        ? "当前为极简视图（已折叠工程/进阶入口），点击恢复完整视图"
                        : "切换极简视图：折叠工程监控与进阶菜单，聚焦日常对话与任务"
                    }
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors group-data-[collapsible=icon]:hidden",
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
                    <span>{focusView ? "极简视图" : "完整视图"}</span>
                  </button>
                  <RemovedThreadsButton variant="corner" />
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
