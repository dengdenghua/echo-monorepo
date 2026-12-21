/** Project and chat thread sections extracted from ``workspace-sidebar.tsx``. */

import { MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarGroup } from "@/components/ui/sidebar";
import { ThreadRunStatusLight } from "@/components/workspace/thread-run-status-light";
import { eventBus } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import { useRenameThread, useThreadListVisibility } from "@/core/threads/hooks";
import {
  activeWorkspaceThreadIdFromPathname,
  rollupThreadsRunStatus,
  syncThreadAgentSelection,
  type ThreadRunStatus,
  type ThreadSummary,
} from "@/core/threads/sidebar";
import { swallow } from "@/core/utils/log";
import { PRIMARY_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import { cn } from "@/lib/utils";

import { SidebarTimestamp } from "./nav-sections";
import { ProjectGroup } from "./project-group";
import {
  SectionHeader,
  ThreadRenameDialog,
  buildChatsSectionActions,
  buildProjectSectionActions,
  type SectionAction,
} from "./section-header";

export {
  buildChatsSectionActions,
  buildProjectSectionActions,
  type SectionAction,
};

export function ProjectsSection({
  groups,
  byProject,
  projectIcons,
  pathname,
  deletableProjects,
  deletingProject,
  groupingEnabled,
  runStatusByHref,
  onDeleteProject,
  onToggleGrouping,
  onOpenFiles,
  onNewProject,
}: {
  groups: string[];
  byProject: Record<string, ThreadSummary[]>;
  projectIcons: Map<string, string>;
  pathname: string;
  deletableProjects: Set<string>;
  deletingProject: string | null;
  groupingEnabled: boolean;
  runStatusByHref: Map<string, ThreadRunStatus>;
  onDeleteProject: (project: string) => void | Promise<void>;
  onToggleGrouping: () => void;
  onOpenFiles: (thread: ThreadSummary, project: string) => void;
  onNewProject: () => void;
}) {
  const { t } = useI18n();
  // Persist the open/closed state in localStorage so it stays
  // consistent across routes (chat ↔ code ↔ team) and across page
  // reloads. Without this, useState resets on remount and users
  // Implementation note.
  // expected the section to behave the same everywhere.
  const [open, setOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      const v = window.localStorage.getItem("echo.sidebar.projects-open");
      return v === null ? true : v === "1";
    } catch (e) {
      swallow(e, "storage");
      return true;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(
        "echo.sidebar.projects-open",
        open ? "1" : "0",
      );
    } catch (e) {
      swallow(e, "storage");
    }
  }, [open]);
  return (
    <div className="mt-2 group-data-[collapsible=icon]:hidden">
      <SidebarGroup className="p-0 px-2 pb-0">
        <SectionHeader
          label={t.sidebar.sectionProjects}
          open={groupingEnabled && open}
          onToggleOpen={() => {
            if (!groupingEnabled) {
              onToggleGrouping();
              return;
            }
            setOpen((v) => !v);
          }}
          actions={buildProjectSectionActions({
            groupingEnabled,
            newProjectLabel: t.sidebar.actionNewProject,
            onNewProject,
          })}
        />
        {groupingEnabled && open && (
          <div className="mt-0.5">
            {groups.map((project) => (
              <ProjectGroup
                key={project}
                project={project}
                icon={projectIcons.get(project)}
                threads={byProject[project]!}
                pathname={pathname}
                deletable={deletableProjects.has(project)}
                deleting={deletingProject === project}
                runStatusByHref={runStatusByHref}
                onDeleteProject={onDeleteProject}
                onOpenFiles={onOpenFiles}
              />
            ))}
          </div>
        )}
      </SidebarGroup>
    </div>
  );
}

export function ChatsSection({
  threads,
  pathname,
  label,
  newActionLabel,
  agentId,
  workspacePath,
  runStatusByHref,
}: {
  threads: ThreadSummary[];
  pathname: string;
  label?: string;
  newActionLabel?: string;
  agentId?: string | null;
  workspacePath?: string | null;
  runStatusByHref?: Map<string, ThreadRunStatus>;
}) {
  const { t: tr } = useI18n();
  // Match the ProjectsSection pattern · persist open/close so the
  // chats list doesn't appear surprisingly empty after a route hop
  // collapsed it.
  const [open, setOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      const v = window.localStorage.getItem("echo.sidebar.chats-open");
      return v === null ? true : v === "1";
    } catch (e) {
      swallow(e, "storage");
      return true;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem("echo.sidebar.chats-open", open ? "1" : "0");
    } catch (e) {
      swallow(e);
    }
  }, [open]);
  useEffect(() => {
    if (activeWorkspaceThreadIdFromPathname(pathname)) setOpen(true);
  }, [pathname]);
  const deleteThread = useThreadListVisibility();
  const { mutate: renameThread } = useRenameThread();
  const navigate = useNavigate();
  const { confirm, confirmDialog } = useConfirmDialog();
  // Emit a task-new event each click. Reusing a fixed /new link can be a
  // no-op when the pathname is already selected, so the workspace shell owns
  // fresh thread creation.
  const [threadToRename, setThreadToRename] = useState<ThreadSummary | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState("");
  const handleRenameSubmit = useCallback(() => {
    if (threadToRename && renameValue.trim()) {
      renameThread({ threadId: threadToRename.id, title: renameValue.trim() });
      setThreadToRename(null);
      setRenameValue("");
    }
  }, [renameThread, threadToRename, renameValue]);
  const handleDeleteThread = useCallback(
    async (thread: ThreadSummary) => {
      const ok = await confirm({
        title: tr.sidebar.deleteThreadTooltip,
        confirmLabel: tr.sidebar.deleteThreadTooltip,
        destructive: false,
        description: tr.sidebar.confirmDeleteThread(thread.title),
      });
      if (!ok) return;
      deleteThread.mutate(
        { threadId: thread.id },
        {
          onSuccess: () => {
            if (pathname === thread.href)
              void navigate(PRIMARY_WORKSPACE_ROUTE);
          },
        },
      );
    },
    [confirm, deleteThread, navigate, pathname, tr],
  );
  const startNewChat = useCallback(() => {
    eventBus.emit("task:new", {
      agentId: agentId || undefined,
      workspacePath: workspacePath || undefined,
    });
  }, [agentId, workspacePath]);
  const sectionLabel = label ?? tr.sidebar.sectionChats;
  const actionLabel = newActionLabel ?? tr.sidebar.actionNewTask;
  // Keep the global history scannable. Project folders already retain the
  // deeper archive, so the primary conversation section should surface only
  // the most useful recent set instead of becoming a second waterfall.
  const visibleLimit = 10;
  const displayedThreads = useMemo(() => {
    const activeId = activeWorkspaceThreadIdFromPathname(pathname);
    const current = activeId
      ? threads.find((thread) => thread.id === activeId)
      : undefined;
    const pinnedIds = new Set<string>();
    const pinned: ThreadSummary[] = [];
    if (current) {
      pinnedIds.add(current.id);
      pinned.push(current);
    }
    for (const thread of threads) {
      if (pinnedIds.has(thread.id)) continue;
      if (runStatusByHref?.get(thread.href)) {
        pinnedIds.add(thread.id);
        pinned.push(thread);
      }
    }
    const rest = threads.filter((thread) => !pinnedIds.has(thread.id));
    if (pinned.length === 0) return threads.slice(0, visibleLimit);
    return [
      ...pinned,
      ...rest.slice(0, Math.max(0, visibleLimit - pinned.length)),
    ];
  }, [pathname, runStatusByHref, threads]);
  const chatsRollup = rollupThreadsRunStatus(threads, runStatusByHref);
  return (
    <div className="mt-2 group-data-[collapsible=icon]:hidden">
      <SidebarGroup className="p-0 px-2 pb-1">
        <SectionHeader
          label={sectionLabel}
          open={open}
          badgeCount={chatsRollup.activeCount}
          onToggleOpen={() => setOpen((v) => !v)}
          actions={buildChatsSectionActions({
            sectionLabel,
            actionLabel,
            onNewChat: startNewChat,
          })}
        />
        {open &&
          (threads.length === 0 ? null : (
            <ul className="mt-0.5 space-y-px">
              {displayedThreads.map((t) => {
                const active =
                  activeWorkspaceThreadIdFromPathname(pathname) === t.id;
                const runStatus = runStatusByHref?.get(t.href);
                return (
                  <li key={t.id} className="group/thread relative">
                    <Link
                      to={t.href}
                      state={{
                        threadOwnerAgentId:
                          t.agents.length === 1 ? t.agents[0] : undefined,
                        workspacePath: t.workspacePath,
                      }}
                      onClick={() => syncThreadAgentSelection(t.agents)}
                      aria-current={active ? "page" : undefined}
                      title={t.title}
                      className={cn(
                        "flex min-h-8 w-full min-w-0 items-center gap-2 rounded-xl py-1.5 pl-2.5 pr-2 text-[13px] text-foreground/78 transition-colors duration-fast",
                        "hover:bg-foreground/[0.045] hover:text-foreground",
                        "outline-none focus-visible:ring-1 focus-visible:ring-ring/45 focus-visible:ring-inset",
                        active && "bg-foreground/[0.075] font-medium text-foreground",
                      )}
                    >
                      <ThreadRunStatusLight
                        active={active}
                        idle="queue"
                        status={runStatus}
                        threadId={t.id}
                        className="ml-0.5"
                      />
                      <span className="min-w-0 flex-1 truncate leading-tight">
                        {t.title}
                      </span>
                      <SidebarTimestamp
                        updatedAt={t.updatedAt}
                        className="w-12 group-hover/thread:opacity-0 group-focus-within/thread:opacity-0"
                      />
                    </Link>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          title={tr.common.more}
                          aria-label={tr.common.more}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 flex size-8 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-opacity group-hover/thread:opacity-100 hover:bg-muted/40 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50 data-[state=open]:opacity-100"
                        >
                          <MoreHorizontalIcon className="size-3.5" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" side="right">
                        <DropdownMenuItem
                          onSelect={() => {
                            setThreadToRename(t);
                            setRenameValue(t.title);
                          }}
                        >
                          <PencilIcon className="text-muted-foreground" />
                          <span>{tr.common.rename}</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          disabled={deleteThread.isPending}
                          onSelect={() => void handleDeleteThread(t)}
                        >
                          <Trash2Icon />
                          <span>{tr.sidebar.deleteThreadTooltip}</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
            </ul>
          ))}
      </SidebarGroup>
      <ThreadRenameDialog
        open={threadToRename !== null}
        value={renameValue}
        onValueChange={setRenameValue}
        onClose={() => {
          setThreadToRename(null);
          setRenameValue("");
        }}
        onSubmit={handleRenameSubmit}
      />
      {confirmDialog}
    </div>
  );
}
