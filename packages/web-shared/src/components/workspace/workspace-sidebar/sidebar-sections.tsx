/** Project and chat thread sections extracted from ``workspace-sidebar.tsx``. */

import {
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  ListTodoIcon,
  MessageSquarePlusIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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
import { isIMEComposing } from "@/lib/ime";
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

function ProjectGroup({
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
  const activePinned = orderedThreads.filter((thread) => Boolean(runStatusByHref?.get(thread.href)));
  const previewPool = activePinned.length > 0
    ? [...activePinned, ...orderedThreads.filter((thread) => !runStatusByHref?.get(thread.href))]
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
      <Dialog
        open={threadToRename !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setThreadToRename(null);
            setRenameValue("");
          }
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="w-[min(360px,calc(100vw-2rem))] gap-3 rounded-lg p-4 sm:max-w-[360px]"
        >
          <DialogHeader className="gap-1 text-left">
            <DialogTitle className="text-base">{t.common.rename}</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isIMEComposing(e)) {
                e.preventDefault();
                handleRenameSubmit();
              }
            }}
            autoFocus
            className="h-8 text-sm"
          />
          <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setThreadToRename(null);
                setRenameValue("");
              }}
            >
              {t.common.cancel}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!renameValue.trim()}
              onClick={handleRenameSubmit}
            >
              {t.common.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </Collapsible>
  );
}

export interface SectionAction {
  icon: LucideIcon;
  label: string;
  ariaLabel?: string;
  active?: boolean;
  onClick?: () => void;
  href?: string;
  menuItems?: SectionAction[];
}

export function buildProjectSectionActions({
  groupingEnabled,
  newProjectLabel,
  onNewProject,
}: {
  groupingEnabled: boolean;
  newProjectLabel: string;
  onNewProject: () => void;
}): SectionAction[] {
  if (!groupingEnabled) return [];
  return [
    {
      icon: FolderPlusIcon,
      label: newProjectLabel,
      onClick: onNewProject,
    },
  ];
}

export function buildChatsSectionActions({
  sectionLabel,
  actionLabel,
  onNewChat,
}: {
  sectionLabel: string;
  actionLabel: string;
  onNewChat: () => void;
}): SectionAction[] {
  return [
    {
      icon: MessageSquarePlusIcon,
      label: actionLabel,
      ariaLabel: `${sectionLabel} · ${actionLabel}`,
      onClick: onNewChat,
    },
  ];
}

/* Implementation note. */
function SectionHeader({
  label,
  actions,
  open,
  onToggleOpen,
  badgeCount = 0,
}: {
  label: string;
  actions?: SectionAction[];
  /** If provided, the header becomes a collapse trigger (chevron ▶/▼). */
  open?: boolean;
  onToggleOpen?: () => void;
  badgeCount?: number;
}) {
  const { t } = useI18n();
  const hasToggle =
    typeof open === "boolean" && typeof onToggleOpen === "function";
  return (
    <div className="group/section flex h-8 items-center justify-between gap-1">
      {hasToggle ? (
        <button
          type="button"
          onClick={onToggleOpen}
          title={
            open
              ? t.sidebar.collapseSection(label)
              : t.sidebar.expandSection(label)
          }
          aria-label={
            open
              ? t.sidebar.collapseSection(label)
              : t.sidebar.expandSection(label)
          }
          aria-expanded={open}
          className={cn(
            "flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 text-left text-ui font-medium transition-colors hover:bg-foreground/[0.035] outline-none focus-visible:ring-2 focus-visible:ring-ring/45",
            open
              ? "text-foreground/80"
              : "text-muted-foreground hover:bg-muted/35 hover:text-foreground",
          )}
        >
          {/* Implementation note. */}
          <ChevronRightIcon
            className={cn(
              "size-3 shrink-0 transition-transform duration-fast",
              open && "rotate-90",
            )}
          />
          <span className="truncate">{label}</span>
          {badgeCount > 0 ? (
            <span className="ml-1 inline-flex shrink-0 items-center rounded-full bg-success/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-success">
              {badgeCount}
            </span>
          ) : null}
        </button>
      ) : (
        <span className="text-ui font-medium text-muted-foreground">
          {label}
        </span>
      )}
      {actions && actions.length > 0 && (
        <div className="flex items-center gap-0.5">
          {actions.map((a) => {
            const Icon = a.icon;
            const cls = cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.035] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45",
              a.active && "text-foreground",
            );
            if (a.menuItems) {
              return (
                <DropdownMenu key={a.label}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      title={a.label}
                      aria-label={a.ariaLabel ?? a.label}
                      onClick={(event) => event.stopPropagation()}
                      className={cls}
                    >
                      <Icon className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-44">
                    {a.menuItems.map((item) => {
                      const ItemIcon = item.icon;
                      return (
                        <DropdownMenuItem
                          key={item.label}
                          onSelect={() => item.onClick?.()}
                        >
                          <ItemIcon className="mr-2 size-3.5" />
                          {item.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            }
            if (a.href) {
              return (
                <Link
                  key={a.label}
                  to={a.href}
                  title={a.label}
                  aria-label={a.ariaLabel ?? a.label}
                  className={cls}
                >
                  <Icon className="size-3.5" />
                </Link>
              );
            }
            return (
              <button
                key={a.label}
                type="button"
                title={a.label}
                aria-label={a.ariaLabel ?? a.label}
                onClick={(e) => {
                  e.stopPropagation();
                  a.onClick?.();
                }}
                className={cls}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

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
    return [...pinned, ...rest.slice(0, Math.max(0, visibleLimit - pinned.length))];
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
                      onMouseDown={() => syncThreadAgentSelection(t.agents)}
                      aria-current={active ? "page" : undefined}
                      title={t.title}
                      className={cn(
                        "flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg py-1 pl-2 pr-2 text-[13px] text-foreground/78 transition-colors duration-fast",
                        "hover:bg-foreground/[0.035] hover:text-foreground",
                        "outline-none focus-visible:ring-1 focus-visible:ring-ring/45 focus-visible:ring-inset",
                        active && "text-foreground bg-foreground/[0.065]",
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
      <Dialog
        open={threadToRename !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setThreadToRename(null);
            setRenameValue("");
          }
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="w-[min(360px,calc(100vw-2rem))] gap-3 rounded-lg p-4 sm:max-w-[360px]"
        >
          <DialogHeader className="gap-1 text-left">
            <DialogTitle className="text-base">{tr.common.rename}</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isIMEComposing(e)) {
                e.preventDefault();
                handleRenameSubmit();
              }
            }}
            autoFocus
            className="h-8 text-sm"
          />
          <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setThreadToRename(null);
                setRenameValue("");
              }}
            >
              {tr.common.cancel}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!renameValue.trim()}
              onClick={handleRenameSubmit}
            >
              {tr.common.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </div>
  );
}
