/** Pure derivation, persistence, and route helpers extracted from ``workspace-sidebar.tsx``. */

import type { ComponentType, SVGProps } from "react";

import { MODULE_ICONS } from "@/components/workspace/module-icons";
import { modulesInSection } from "@/core/modules/catalog";
import type { ModuleSection } from "@/core/modules/types";
import type { Project } from "@/core/projects/hooks";
import {
  activeWorkspaceThreadIdFromPathname,
  isGeneratedTeamProjectName,
  type ThreadSummary,
} from "@/core/threads/sidebar";
import { swallow } from "@/core/utils/log";
import { isAbsolutePath } from "@/lib/path-utils";
import { StoreIcon } from "lucide-react";

export type NavRoute = {
  to: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  labelKey?: string;
  label?: string;
  externalUrl?: string;
  iconUrl?: string;
};

// Sidebar history needs labels, routing metadata, workspace bindings and
// avatars, but never full message transcripts or artifacts. Keep metadata
// intact for legacy records while projecting only the values fallbacks still
// read by the sidebar derivation helpers.
export const SIDEBAR_THREAD_QUERY_PARAMS = {
  limit: 30,
  sortBy: "updated_at",
  sortOrder: "desc",
  select: [
    "thread_id",
    "updated_at",
    "metadata",
    "values.title",
    "values.sidebar_title_source",
    "values.current_speaker",
    "values.agent_name",
    "values.agent_roster",
    "values.team_members",
    "values.mode",
    "values.workspace_path",
    "values.workspace_id",
    "values.team_room_id",
    "values.room_id",
  ],
} as const;

/** Catalog descriptors → sidebar NavRoutes, in catalog order. */
export function moduleNavRoutes(section: ModuleSection): NavRoute[] {
  return modulesInSection(section).map((m) => ({
    to: m.to,
    labelKey: m.labelKey,
    icon: MODULE_ICONS[m.id] ?? StoreIcon,
  }));
}

export const CHAT_CAPABILITY_ROUTES: NavRoute[] = moduleNavRoutes("chatCapability");

export const COMMUNITY_ROUTES: NavRoute[] = moduleNavRoutes("community");

export const STORAGE_LIBRARY_ROUTES: NavRoute[] = moduleNavRoutes("storageLibrary");

export type SidebarFileExplorerTarget = {
  project: string;
  title: string;
  threadId: string | null;
  workDir: string | null;
  href?: string;
};

export const PROJECTS_KEY = "echo.projects";
export const RECENT_WORKDIRS_KEY = "echo:recentWorkdirs";
export const PROJECT_GROUPING_KEY = "echo.sidebar.project-grouping-enabled";
export const PROJECT_THREAD_PREVIEW_LIMIT = 6;

export function readUserProjects(): string[] {
  try {
    const raw = window.localStorage.getItem(PROJECTS_KEY);
    if (!raw) return [];
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data)
      ? data.filter(
          (name): name is string =>
            typeof name === "string" &&
            !!name.trim() &&
            !isGeneratedTeamProjectName(name),
        )
      : [];
  } catch (e) {
    swallow(e);
    return [];
  }
}

export function writeUserProjects(names: string[]) {
  try {
    window.localStorage.setItem(
      PROJECTS_KEY,
      JSON.stringify(names.filter((name) => !isGeneratedTeamProjectName(name))),
    );
  } catch (e) {
    swallow(e, "storage");
  }
}

export function rememberProjectWorkDir(path: string) {
  if (typeof window === "undefined" || !isAbsolutePath(path)) return;
  try {
    const raw = window.localStorage.getItem(RECENT_WORKDIRS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const current = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
    const normalize = (value: string) =>
      value.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const next = [
      path,
      ...current.filter((item) => normalize(item) !== normalize(path)),
    ].slice(0, 6);
    window.localStorage.setItem(RECENT_WORKDIRS_KEY, JSON.stringify(next));
  } catch (e) {
    swallow(e, "storage");
  }
}

export function emitWorkDirSelected(path: string) {
  if (typeof window === "undefined" || !isAbsolutePath(path)) return;
  rememberProjectWorkDir(path);
  window.dispatchEvent(
    new CustomEvent("echo:workdir-selected", {
      detail: { path, source: "projects" },
    }),
  );
}

export function readProjectGroupingEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(PROJECT_GROUPING_KEY);
    return raw === null ? true : raw === "1";
  } catch (e) {
    swallow(e);
    return true;
  }
}

/** 瞬时补位会话（运行中但未进历史列表 / 深链进入）拿不到线程元数据：
 *  team 路由可按前缀识别；其余沿用域层默认--无元数据按 chat 归入对话列表。 */
export function transientThreadModeFromHref(href: string): string {
  if (/^\/workspace\/team\//.test(href)) return "team";
  return "chat";
}

export function prioritizeActiveThread<T extends ThreadSummary>(
  threads: T[],
  pathname: string,
): T[] {
  const activeId = activeWorkspaceThreadIdFromPathname(pathname);
  if (!activeId) return threads;
  const activeIndex = threads.findIndex((thread) => thread.id === activeId);
  if (activeIndex <= 0) return threads;
  return [
    threads[activeIndex]!,
    ...threads.filter((_, index) => index !== activeIndex),
  ];
}

export function projectThreadsForPreview<T>(
  threads: T[],
  showAll: boolean,
  limit = PROJECT_THREAD_PREVIEW_LIMIT,
): T[] {
  return showAll ? threads : threads.slice(0, limit);
}

export type ProjectOsSidebarIndex = {
  projectNames: string[];
  projectNameByThreadId: Map<string, string>;
  projectIdByName: Map<string, string>;
  projectIconByName: Map<string, string>;
  threads: ThreadSummary[];
};

/**
 * Reconcile the agent-scoped thread search with Project OS' durable indexes.
 *
 * Project homes are shared work groups, so their discoverability must not
 * depend on the currently-selected agent or on optional thread metadata. The
 * projects endpoint keeps empty projects visible, while thread-map recovers
 * legacy bindings whose project record does not yet carry execution_thread_id.
 */
export function buildProjectOsSidebarIndex(
  projects: Project[],
  threadProjectMap: Record<string, string>,
  existingThreads: ThreadSummary[],
): ProjectOsSidebarIndex {
  const existingById = new Map(
    existingThreads.map((thread) => [thread.id, thread]),
  );
  const durableThreads: ThreadSummary[] = [];
  const durableThreadIds = new Set<string>();
  const projectNameByThreadId = new Map<string, string>();
  const projectIdByName = new Map<string, string>();
  const projectIconByName = new Map<string, string>();
  const projectNames: string[] = [];
  const seenProjectNames = new Set<string>();

  for (const project of projects) {
    const projectName = project.name.trim();
    if (!projectName) continue;
    if (!seenProjectNames.has(projectName)) {
      seenProjectNames.add(projectName);
      projectNames.push(projectName);
      projectIdByName.set(projectName, project.id);
      if (project.icon) projectIconByName.set(projectName, project.icon);
    }

    const mappedThreadIds = Object.entries(threadProjectMap)
      .filter(([, projectId]) => projectId === project.id)
      .map(([threadId]) => threadId.trim())
      .filter(Boolean);
    const canonicalThreadId =
      project.execution_thread_id?.trim() || mappedThreadIds[0] || "";
    const threadIds = Array.from(
      new Set([canonicalThreadId, ...mappedThreadIds].filter(Boolean)),
    );

    for (const threadId of threadIds) {
      // A corrupt cross-project duplicate should not render twice. Prefer the
      // first project returned by the authoritative project list.
      if (durableThreadIds.has(threadId)) continue;
      durableThreadIds.add(threadId);
      projectNameByThreadId.set(threadId, projectName);

      const existing = existingById.get(threadId);
      durableThreads.push({
        ...(existing ?? {
          id: threadId,
          updatedAt: project.created_at ?? "",
          mode: "code",
          href: `/workspace/realtime/${encodeURIComponent(threadId)}`,
          agents: [],
        }),
        // The canonical child is the stable project-group entry. Its label
        // must survive values.title being replaced by the first user message.
        title:
          threadId === canonicalThreadId
            ? projectName
            : existing?.title || projectName,
      });
    }
  }

  return {
    projectNames,
    projectNameByThreadId,
    projectIdByName,
    projectIconByName,
    // Put durable entries first so the project home cannot fall behind the
    // compact six-thread preview after a reload.
    threads: [
      ...durableThreads,
      ...existingThreads.filter((thread) => !durableThreadIds.has(thread.id)),
    ],
  };
}

export function syncedSidebarPathname(
  pathname: string,
  pendingThreadPath: string | null,
): string {
  return pendingThreadPath ?? pathname;
}
