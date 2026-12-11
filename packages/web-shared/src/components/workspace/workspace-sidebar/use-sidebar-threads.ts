/** Thread, project, and workspace state hook extracted from ``workspace-sidebar.tsx``. */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useThreadRunStatusByHref } from "@/components/workspace/use-thread-run-status-by-href";
import { getAPIClient } from "@/core/api";
import { emitProjectsChanged } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import {
  useDeleteProject,
  useProjects,
  useThreadMap,
} from "@/core/projects/hooks";
import { isAssistantThreadId } from "@/core/threads/assistant-thread";
import { useThreads } from "@/core/threads/hooks";
import {
  activeTeamTaskRoomId,
  activeWorkspaceThreadIdFromPathname,
  buildConversationThreadSummaries,
  buildProjectThreadSummaries,
  projectNameForThread,
  withThreadSidebarMode,
  type ThreadSummary,
} from "@/core/threads/sidebar";
import type { AgentThread } from "@/core/threads/types";
import { swallow } from "@/core/utils/log";
import { pickLocalDirectory } from "@/core/workspace/pick-local-directory";
import { basename, isAbsolutePath } from "@/lib/path-utils";

import {
  PROJECT_GROUPING_KEY,
  RECENT_WORKDIRS_KEY,
  SIDEBAR_THREAD_QUERY_PARAMS,
  buildProjectOsSidebarIndex,
  emitWorkDirSelected,
  readProjectGroupingEnabled,
  readUserProjects,
  transientThreadModeFromHref,
  writeUserProjects,
  type SidebarFileExplorerTarget,
} from "./helpers";

export function useSidebarThreads({
  activeAgentId,
  pathname,
  search,
  sidebarPathname,
}: {
  activeAgentId: string | null | undefined;
  pathname: string;
  search: string;
  sidebarPathname: string;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const apiClient = useMemo(() => getAPIClient(), []);
  const projectPickerRequestRef = useRef<AbortController | null>(null);

  const abortProjectPicker = useCallback(() => {
    projectPickerRequestRef.current?.abort();
  }, []);

  useEffect(
    () => () => {
      projectPickerRequestRef.current?.abort();
    },
    [],
  );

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
    for (const thread of rawConversationThreads ?? []) m.set(thread.thread_id, thread);
    for (const thread of rawTeamThreads ?? []) {
      m.set(thread.thread_id, withThreadSidebarMode(thread, "team"));
    }
    return Array.from(m.values()).sort((a, b) =>
      (b.updated_at || "").localeCompare(a.updated_at || ""),
    );
  })();

  const mergedProjectRaw = (() => {
    const m = new Map<string, AgentThread>();
    for (const thread of rawProjectThreads ?? []) {
      m.set(thread.thread_id, withThreadSidebarMode(thread, "code"));
    }
    for (const thread of rawTeamThreads ?? []) {
      m.set(thread.thread_id, withThreadSidebarMode(thread, "team"));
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
      mergedConversationRaw.find((thread) => thread.thread_id === activeThreadId) ||
      mergedProjectRaw.find((thread) => thread.thread_id === activeThreadId) ||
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

  return {
    abortProjectPicker,
    activeTaskWorkspacePath,
    activeWorkDir,
    activeWorkspaceId,
    byProject,
    deletableProjects,
    deleteProject,
    deletingProject,
    fileExplorerTarget,
    handleSwitchWorkspace,
    openThreadFiles,
    pickProjectFolder,
    projectGroupingEnabled,
    projectIcons: projectOsSidebar.projectIconByName,
    projectOrder,
    runStatusByHref,
    setFileExplorerTarget,
    sidebarHistoryThreads,
    toggleProjectGrouping,
  };
}
