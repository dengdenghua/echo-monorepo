/** Collapsible project group and thread rows for the workspace sidebar. */

import {
  ChevronRightIcon,
  FolderIcon,
  ListTodoIcon,
  MessageSquarePlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarGroup } from "@/components/ui/sidebar";
import { ThreadRunStatusLight } from "@/components/workspace/thread-run-status-light";
import { useI18n } from "@/core/i18n/hooks";
import { useRenameThread, useThreadListVisibility } from "@/core/threads/hooks";
import {
  activeWorkspaceThreadIdFromPathname,
  rollupThreadsRunStatus,
  syncThreadAgentSelection,
  type ThreadRunStatus,
  type ThreadSummary,
} from "@/core/threads/sidebar";
import { PRIMARY_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import { cn } from "@/lib/utils";

import { ProjectGroupTrigger } from "../project-group-trigger";
import {
  PROJECT_THREAD_PREVIEW_LIMIT,
  prioritizeActiveThread,
  projectThreadsForPreview,
} from "./helpers";
import {
  SidebarTimestamp,
  ThreadAvatar,
  projectHasBoundFolder,
} from "./nav-sections";
import { ThreadRenameDialog } from "./section-header";

/** Collapsible sidebar folder displaying one project and its previewed threads. */
export function ProjectGroup({
  project,
  icon,
  threads,
  pathname,
  deletable,
  deleting,
  runStatusByHref,
  onDeleteProject,
  onOpenFiles,
}: {
  project: string;
  icon?: string;
  threads: ThreadSummary[];
  pathname: string;
  deletable: boolean;
  deleting: boolean;
  runStatusByHref: Map<string, ThreadRunStatus>;
  onDeleteProject: (project: string) => void | Promise<void>;
  onOpenFiles: (thread: ThreadSummary, project: string) => void;
}) {
  const { t } = useI18n();
  const hasBoundFolder = projectHasBoundFolder(threads);
  const boundWorkspacePath = threads.find((thread) =>
    Boolean(thread.workspacePath?.trim()),
  )?.workspacePath;
  const containsActiveThread = threads.some(
    (thread) => activeWorkspaceThreadIdFromPathname(pathname) === thread.id,
  );
  const orderedThreads = prioritizeActiveThread(threads, pathname);
  const projectRollup = rollupThreadsRunStatus(threads, runStatusByHref);
  // Project folders are an archive, not the primary task surface. Start them
  // folded unless they contain the active task; this keeps the sidebar useful
  // during a live conversation instead of filling it with old sessions.
  const [open, setOpen] = useState(() => containsActiveThread);
  const [showAllThreads, setShowAllThreads] = useState(false);
  useEffect(() => {
    if (containsActiveThread) setOpen(true);
  }, [containsActiveThread]);
  useEffect(() => {
    if (!open) setShowAllThreads(false);
  }, [open]);
  const hiddenThreadCount = Math.max(
    0,
    orderedThreads.length - PROJECT_THREAD_PREVIEW_LIMIT,
  );
  const activePinned = orderedThreads.filter((thread) =>
    Boolean(runStatusByHref?.get(thread.href)),
  );
  const previewPool =
    activePinned.length > 0
      ? [
          ...activePinned,
          ...orderedThreads.filter(
            (thread) => !runStatusByHref?.get(thread.href),
          ),
        ]
      : orderedThreads;
  const visibleThreads = projectThreadsForPreview(previewPool, showAllThreads);
  const deleteThread = useThreadListVisibility();
  const { mutate: renameThread } = useRenameThread();
  const navigate = useNavigate();
  const { confirm, confirmDialog } = useConfirmDialog();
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
  const handleDeleteThread = async (thread: ThreadSummary) => {
    const ok = await confirm({
      title: t.sidebar.deleteThreadTooltip,
      confirmLabel: t.sidebar.deleteThreadTooltip,
      destructive: false,
      description: t.sidebar.confirmDeleteThread(thread.title),
    });
    if (!ok) return;
    deleteThread.mutate(
      { threadId: thread.id },
      {
        onSuccess: () => {
          if (pathname === thread.href) void navigate(PRIMARY_WORKSPACE_ROUTE);
        },
      },
    );
  };
  const handleDeleteProject = async (targetProject: string) => {
    const ok = await confirm({
      title: t.sidebar.confirmDeleteProjectTitle,
      description: t.sidebar.confirmDeleteProject(targetProject),
    });
    if (!ok) return;
    void onDeleteProject(targetProject);
  };
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <SidebarGroup className="p-0 px-2 py-1">
        <div className="group/project relative">
          <ProjectGroupTrigger
            project={project}
            threadCount={threads.length}
            deletable={deletable}
            hasBoundFolder={hasBoundFolder}
            boundWorkspacePath={boundWorkspacePath}
            icon={icon}
            runStatus={!open ? projectRollup.status : undefined}
            activeCount={!open ? projectRollup.activeCount : 0}
          />
          {deletable && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={t.common.more}
                  aria-label={`${t.common.more}：${project}`}
                  disabled={deleting}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  className={cn(
                    "absolute right-0.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground opacity-100 transition-[opacity,background-color,color] duration-fast sm:text-muted-foreground sm:opacity-0",
                    "sm:group-hover/project:opacity-100 sm:group-focus-within/project:opacity-100 hover:bg-muted/55 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50 data-[state=open]:opacity-100",
                    deleting && "cursor-wait opacity-100",
                  )}
                >
                  {deleting ? (
                    <span className="size-3 animate-spin rounded-full border border-current border-t-transparent" />
                  ) : (
                    <MoreHorizontalIcon className="size-3.5" />
                  )}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="right">
                <DropdownMenuItem
                  onSelect={() => {
                    syncThreadAgentSelection([]);
                    void navigate(PRIMARY_WORKSPACE_ROUTE, {
                      state: {
                        workspacePath:
                          boundWorkspacePath || threads[0]?.workspacePath,
                        projectName: project,
                      },
                    });
                  }}
                >
                  <MessageSquarePlusIcon className="text-muted-foreground" />
                  <span>{t.sidebar.newChat}</span>
                </DropdownMenuItem>
                {threads[0] ? (
                  <DropdownMenuItem
                    onSelect={() => onOpenFiles(threads[0]!, project)}
                  >
                    <FolderIcon className="text-muted-foreground" />
                    <span>{t.sidebar.openThreadFilesTooltip}</span>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={() => setOpen((value) => !value)}>
                  <ChevronRightIcon
                    className={cn(
                      "text-muted-foreground transition-transform",
                      open && "rotate-90",
                    )}
                  />
                  <span>
                    {open
                      ? t.sidebar.collapseSection(t.sidebar.sectionProjects)
                      : t.sidebar.expandSection(t.sidebar.sectionProjects)}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={deleting}
                  onSelect={() => void handleDeleteProject(project)}
                  variant="destructive"
                >
                  <Trash2Icon />
                  <span>{t.sidebar.deleteProjectTooltip}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <CollapsibleContent className="overflow-hidden">
          {/* Keep task content indented, but let the active/hover bar span
              the full project lane in the code sidebar. */}
          <ul className="mt-1 space-y-0.5">
            {visibleThreads.map((thread) => {
              const active =
                activeWorkspaceThreadIdFromPathname(pathname) === thread.id;
              const runStatus = runStatusByHref.get(thread.href);
              return (
                <li key={thread.id} className="group/thread relative">
                  <Link
                    to={thread.href}
                    state={{
                      threadOwnerAgentId:
                        thread.agents.length === 1
                          ? thread.agents[0]
                          : undefined,
                      workspacePath: thread.workspacePath,
                    }}
                    onMouseDown={() => syncThreadAgentSelection(thread.agents)}
                    aria-current={active ? "page" : undefined}
                    title={thread.title}
                    className={cn(
                      "flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg py-1.5 pl-3 pr-3 text-[13px] text-foreground/78 transition-[padding,background-color,color] duration-fast group-hover/thread:pr-[4.25rem] group-focus-within/thread:pr-[4.25rem]",
                      "hover:bg-muted/40 hover:text-foreground",
                      "outline-none focus-visible:ring-1 focus-visible:ring-ring/45 focus-visible:ring-inset",
                      active &&
                        "text-foreground bg-[color:color-mix(in_oklab,var(--sidebar-accent)_62%,transparent)] shadow-[inset_2px_0_0_color-mix(in_oklab,var(--primary)_60%,transparent)]",
                    )}
                  >
                    <span className="relative flex size-5 shrink-0 items-center justify-center">
                      {active ? (
                        <>
                          <span aria-hidden="true">
                            <ThreadAvatar
                              agents={thread.agents}
                              className="size-5 shrink-0"
                            />
                          </span>
                          <ThreadRunStatusLight
                            status={runStatus}
                            threadId={thread.id}
                            className="absolute -bottom-0.5 -right-0.5 ring-2 ring-sidebar"
                          />
                        </>
                      ) : (
                        <ThreadRunStatusLight
                          idle="queue"
                          status={runStatus}
                          threadId={thread.id}
                        />
                      )}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1 break-words leading-tight">
                      {thread.title}
                    </span>
                    <SidebarTimestamp
                      updatedAt={thread.updatedAt}
                      className={
                        active
                          ? "w-0 opacity-0"
                          : "w-12 opacity-100 group-hover/thread:w-0 group-hover/thread:opacity-0 group-focus-within/thread:w-0 group-focus-within/thread:opacity-0"
                      }
                    />
                  </Link>
                  <button
                    type="button"
                    title={t.sidebar.openThreadFilesTooltip}
                    aria-label={t.sidebar.openThreadFilesTooltip}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenFiles(thread, project);
                    }}
                    className={cn(
                      "absolute right-0.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-fast",
                      "group-hover/thread:opacity-100 hover:bg-muted/55 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50",
                    )}
                  >
                    <ListTodoIcon className="size-3.5" />
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title={t.common.more}
                        aria-label={t.common.more}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        className="absolute right-8 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-opacity hover:bg-muted/40 hover:text-foreground group-hover/thread:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50 data-[state=open]:opacity-100"
                      >
                        <MoreHorizontalIcon className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" side="right">
                      <DropdownMenuItem
                        onSelect={() => {
                          setThreadToRename(thread);
                          setRenameValue(thread.title);
                        }}
                      >
                        <PencilIcon className="text-muted-foreground" />
                        <span>{t.common.rename}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        disabled={deleteThread.isPending}
                        onSelect={() => void handleDeleteThread(thread)}
                      >
                        <Trash2Icon />
                        <span>{t.sidebar.deleteThreadTooltip}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              );
            })}
          </ul>
          {hiddenThreadCount > 0 && (
            <button
              type="button"
              aria-expanded={showAllThreads}
              onClick={() => setShowAllThreads((visible) => !visible)}
              className="mt-1 flex min-h-8 w-full items-center gap-2 rounded-lg px-3 text-xs text-muted-foreground transition-colors hover:bg-muted/35 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <ChevronRightIcon
                className={cn(
                  "size-3 shrink-0 transition-transform",
                  showAllThreads && "rotate-90",
                )}
              />
              <span className="truncate">
                {showAllThreads
                  ? t.sidebar.showFewerProjectThreads
                  : t.sidebar.showMoreProjectThreads(hiddenThreadCount)}
              </span>
            </button>
          )}
        </CollapsibleContent>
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
    </Collapsible>
  );
}
