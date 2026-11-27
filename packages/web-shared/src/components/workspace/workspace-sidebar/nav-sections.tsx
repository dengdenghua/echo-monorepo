/** Navigation groups, database drawer, file explorer, and item helpers for ``workspace-sidebar.tsx``. */

import {
  ArrowLeftIcon,
  ChevronRightIcon,
  DatabaseIcon,
  FolderIcon,
  ListTodoIcon,
  MoreHorizontalIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AvatarCell } from "@/components/workspace/avatar-cell";
import { preloadWorkspaceRoute } from "@/core/navigation/workspace-route-preload";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { eventBus } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import type { ThreadSummary } from "@/core/threads/sidebar";
import { formatCompactRelativeTimestamp } from "@/core/utils/datetime";
import { setWorkspaceWebShortcut } from "@/core/workbench/apps";
import {
  isNavRouteActive,
  isStorageLibraryRouteActive,
  isStorageRouteActive,
} from "@/core/workspace/sidebar-routing";
import { basename } from "@/lib/path-utils";
import { cn } from "@/lib/utils";

import { FileTree } from "../file-tree";
import {
  RECENT_WORKDIRS_KEY,
  type NavRoute,
  type SidebarFileExplorerTarget,
} from "./helpers";

export type NavItem = NavRoute & { label: string };

export const primaryNavClassName =
  "group/nav relative h-8 w-full text-ui text-foreground/85 transition-colors hover:bg-foreground/[0.035] hover:text-foreground data-[active=true]:bg-foreground/[0.065] data-[active=true]:font-medium data-[active=true]:text-foreground outline-none [&:focus:not(:focus-visible)]:ring-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-foreground/30";

export function NavSection({
  items,
  pathname,
  search,
  label,
}: {
  items: NavItem[];
  pathname: string;
  search?: string;
  label?: string;
}) {
  return (
    <SidebarGroup className="p-0 px-1 group-data-[collapsible=icon]:px-0">
      {label && (
        <div className="px-2 pb-1 pt-2 text-ui-caption font-medium text-muted-foreground group-data-[collapsible=icon]:sr-only">
          {label}
        </div>
      )}
      <SidebarMenu className="gap-0.5">
        {items.map((item) => (
          <NavRow
            key={item.externalUrl ?? item.to}
            item={item}
            pathname={pathname}
            search={search}
          />
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

export function EditModulesButton({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <SidebarGroup className="p-0 px-1 pb-0.5 group-data-[collapsible=icon]:px-0">
      <SidebarMenu>
        <SidebarMenuItem className="justify-center">
          <SidebarMenuButton
            tooltip={{ children: t.sidebar.editModules, hidden: false }}
            aria-label={t.sidebar.editModules}
            onClick={onOpen}
            className={cn(
              "h-7 w-full justify-start text-muted-foreground",
              "transition-colors hover:bg-foreground/[0.035] hover:text-foreground",
              "group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0",
            )}
          >
            <span className="flex size-6 shrink-0 items-center justify-center">
              <MoreHorizontalIcon className="size-[16px]" />
            </span>
            <span className="group-data-[collapsible=icon]:hidden">
              {t.sidebar.editModules}
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroup>
  );
}

export function LocalDatabaseSection({
  title,
  items,
  pathname,
  search,
}: {
  title: string;
  items: NavItem[];
  pathname: string;
  search: string;
}) {
  const { state: sidebarState, setOpen: setSidebarOpen } = useSidebar();
  const [open, setOpen] = useState(false);
  const active = isStorageRouteActive(pathname);

  return (
    <SidebarGroup className="p-0 px-1 group-data-[collapsible=icon]:px-0">
      <SidebarMenu className="gap-0.5">
        <SidebarMenuItem className="justify-center">
          <SidebarMenuButton
            isActive={active}
            tooltip={title}
            aria-current={active ? "page" : undefined}
            aria-expanded={open}
            aria-label={sidebarState === "collapsed" ? title : undefined}
            onClick={() => {
              if (sidebarState === "collapsed") {
                setSidebarOpen(true);
                setOpen(true);
              } else {
                setOpen((value) => !value);
              }
            }}
            className={cn(
              primaryNavClassName,
              "group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0",
            )}
          >
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-lg transition-colors",
                active
                  ? "text-foreground"
                  : "text-muted-foreground/85 group-hover/nav:text-foreground",
              )}
            >
              <DatabaseIcon className="size-[16px]" strokeWidth={1.75} />
            </span>
            <span className="min-w-0 flex-1 truncate text-left group-data-[collapsible=icon]:hidden">
              {title}
            </span>
            <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground transition-colors group-hover/nav:text-foreground group-data-[collapsible=icon]:hidden">
              <ChevronRightIcon
                className={cn(
                  "size-3.5 transition-transform",
                  open && "rotate-90",
                )}
              />
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        {open && (
          <SidebarMenuItem className="ml-3 border-l border-border-subtle pl-1 group-data-[collapsible=icon]:hidden">
            <SidebarMenu className="gap-0.5">
              {items.map((item) => (
                <StorageLibraryRow
                  key={item.to}
                  item={item}
                  pathname={pathname}
                  search={search}
                />
              ))}
            </SidebarMenu>
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function StorageLibraryRow({
  item,
  pathname,
  search,
}: {
  item: NavItem;
  pathname: string;
  search: string;
}) {
  const active = isStorageLibraryRouteActive(pathname, search, item.to);
  const Icon = item.icon;
  return (
    <SidebarMenuItem className="justify-center">
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={item.label}
        className={cn(
          "group/nav relative h-8 w-full text-ui text-muted-foreground transition-colors hover:bg-foreground/[0.035] hover:text-foreground",
          "data-[active=true]:bg-foreground/[0.065] data-[active=true]:text-foreground",
        )}
      >
        <Link
          to={preserveWorkbenchPresentation(item.to, search)}
          onMouseEnter={() => preloadWorkspaceRoute(item.to)}
          onFocus={() => preloadWorkspaceRoute(item.to)}
          aria-label={item.label}
          aria-current={active ? "page" : undefined}
          className="flex items-center gap-2"
        >
          <span
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-lg transition-colors",
              active
                ? "text-foreground"
                : "text-muted-foreground/85 group-hover/nav:text-foreground",
            )}
          >
            <Icon className="size-[14px]" strokeWidth={1.75} />
          </span>
          <span className="truncate">{item.label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function ProjectFileExplorerView({
  target,
  fallbackWorkDir,
  onBack,
}: {
  target: SidebarFileExplorerTarget;
  fallbackWorkDir: string | null;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [eventWorkDir, setEventWorkDir] = useState<string | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      if (
        "detail" in e &&
        e.detail &&
        typeof e.detail === "object" &&
        "path" in e.detail &&
        typeof e.detail.path === "string" &&
        e.detail.path
      ) {
        setEventWorkDir(e.detail.path);
      }
    };
    window.addEventListener("echo:workdir-selected", handler);
    return () => window.removeEventListener("echo:workdir-selected", handler);
  }, []);

  const resolvedWorkDir =
    target.workDir ??
    fallbackWorkDir ??
    eventWorkDir ??
    (() => {
      try {
        const raw = window.localStorage.getItem(RECENT_WORKDIRS_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const first = parsed[0];
          if (typeof first === "string" && first) return first;
        }
      } catch {
        /* ignore */
      }
      return null;
    })();

  const hasWorkDir = Boolean(resolvedWorkDir);

  return (
    <div className="mt-2 min-h-0 group-data-[collapsible=icon]:hidden">
      <SidebarGroup className="p-0 px-2 pb-1">
        <div className="flex h-9 items-center gap-2 px-1 text-sm">
          <button
            type="button"
            onClick={onBack}
            title={t.sidebar.backToProjectList}
            aria-label={t.sidebar.backToProjectList}
            className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg text-left text-foreground/85 transition-colors hover:text-foreground"
          >
            <ArrowLeftIcon className="size-4 shrink-0" />
            <span className="truncate">{t.sidebar.backToProjectList}</span>
          </button>
          <button
            type="button"
            className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/55 hover:text-foreground"
            title={t.codeMode.explorer}
            aria-label={t.codeMode.explorer}
          >
            <ListTodoIcon className="size-3.5" />
          </button>
        </div>
        <div className="mt-1 flex h-8 items-center gap-2 rounded-lg px-1 text-sm text-muted-foreground">
          <FolderIcon className="size-4 shrink-0 opacity-75" />
          <span className="min-w-0 flex-1 truncate">
            {resolvedWorkDir ? basename(resolvedWorkDir) : target.project}
          </span>
        </div>
        <div className="mt-0.5 overflow-hidden rounded-lg">
          {hasWorkDir && resolvedWorkDir ? (
            <FileTree
              workDir={resolvedWorkDir}
              threadId={target.threadId}
              className="max-h-[calc(100vh-18rem)]"
              onFileClick={(path) => {
                window.dispatchEvent(
                  new CustomEvent("echo:open-file", {
                    detail: {
                      path,
                      workDir: resolvedWorkDir,
                      threadId: target.threadId,
                      sourceLabel: target.title,
                    },
                  }),
                );
              }}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-muted-foreground">
              <FolderIcon className="size-8 opacity-40" />
              <p>{t.agentWorkbenchPages.noWorkDirDescription}</p>
            </div>
          )}
        </div>
      </SidebarGroup>
    </div>
  );
}

export function SurfaceCreateButton({
  agentId,
  workspacePath,
}: {
  agentId?: string | null;
  workspacePath?: string | null;
}) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      title={t.sidebar.actionNewTask}
      aria-label={t.sidebar.actionNewTask}
      onClick={() =>
        eventBus.emit("task:new", {
          agentId: agentId || undefined,
          workspacePath: workspacePath || undefined,
        })
      }
      className="flex h-8 w-full shrink-0 items-center justify-start gap-2 rounded-lg bg-transparent px-3 text-ui font-medium text-foreground transition-colors hover:bg-foreground/[0.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:translate-x-[3px] group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
    >
      <PlusIcon className="size-4" />
      <span className="group-data-[collapsible=icon]:sr-only">
        {t.sidebar.actionNewTask}
      </span>
    </button>
  );
}

function NavRow({
  item,
  pathname,
  search = "",
}: {
  item: NavItem;
  pathname: string;
  search?: string;
}) {
  const [designCanvasVisible, setDesignCanvasVisible] = useState(false);
  useEffect(() => {
    if (pathname !== "/workspace/design" || item.to !== "/workspace/design")
      return;
    const onDesignView = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin ||
        event.data?.type !== "echo:design-view"
      )
        return;
      const sourceIsDesign = Array.from(
        document.querySelectorAll<HTMLIFrameElement>("iframe"),
      ).some(
        (frame) =>
          frame.contentWindow === event.source &&
          frame.src.includes("/api/workbench-packages/design/assets/"),
      );
      if (sourceIsDesign && typeof event.data.canvasVisible === "boolean")
        setDesignCanvasVisible(event.data.canvasVisible);
    };
    window.addEventListener("message", onDesignView);
    return () => window.removeEventListener("message", onDesignView);
  }, [pathname, item.to]);
  const active =
    item.to === "/workspace/design"
      ? pathname === "/workspace/design" && designCanvasVisible
      : item.externalUrl
        ? pathname === "/workspace/web-app" &&
          new URLSearchParams(search).get("url") === item.externalUrl
        : isNavRouteActive(pathname, item.to);
  const Icon = item.icon;

  const removeWebShortcut = () => {
    if (!item.externalUrl) return;
    setWorkspaceWebShortcut(
      {
        name: item.label,
        url: item.externalUrl,
        logoUrl: item.iconUrl,
      },
      false,
    );
    toast.success(`已从侧栏移除 ${item.label}`);
  };

  return (
    <SidebarMenuItem className="group/menu-item justify-center">
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={item.label}
        className={cn(primaryNavClassName)}
      >
        <Link
          to={preserveWorkbenchPresentation(item.to, search)}
          onMouseEnter={() => {
            if (!item.externalUrl) preloadWorkspaceRoute(item.to);
          }}
          onFocus={() => {
            if (!item.externalUrl) preloadWorkspaceRoute(item.to);
          }}
          aria-label={item.label}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex items-center gap-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0",
            item.externalUrl && "pr-7",
          )}
        >
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-lg transition-colors",
              active
                ? "text-foreground"
                : "text-muted-foreground/85 group-hover/nav:text-foreground",
            )}
          >
            {item.iconUrl ? (
              <img
                src={item.iconUrl}
                alt=""
                className="size-[16px] rounded-sm object-contain"
              />
            ) : (
              <Icon className="size-[16px]" strokeWidth={1.75} />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">
            {item.label}
          </span>
        </Link>
      </SidebarMenuButton>
      {item.externalUrl ? (
        <SidebarMenuAction
          showOnHover
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            removeWebShortcut();
          }}
          aria-label={`从侧栏移除 ${item.label}`}
          title={`从侧栏移除 ${item.label}`}
          className="text-muted-foreground hover:text-destructive md:pointer-events-none md:group-focus-within/menu-item:pointer-events-auto md:group-hover/menu-item:pointer-events-auto"
        >
          <Trash2Icon />
        </SidebarMenuAction>
      ) : null}
    </SidebarMenuItem>
  );
}

/** WeChat-style avatar block for a thread row.
 *
 *   - 1 agent  → single round avatar
 *   - 2-4      → 2×2 grid
 *   - 5-9      → 3×3 grid
 *   - 0        → fallback initial (the FolderIcon's space — a soft gray dot
 *                with no avatar URL · solo team threads with no roster yet)
 *
 *  Each cell is the agent avatar fetched from
 *  ``/api/agents/{name}/avatar``. The img onError flips to a colored
 *  initial fallback so a missing avatar doesn't show a broken-image
 *  glyph. The whole block is rounded-lg to mimic WeChat's group icon. */
export function ThreadAvatar({
  agents,
  className,
}: {
  agents: string[];
  className?: string;
}) {
  const list = agents.slice(0, 9);
  const isGroup = list.length >= 2;
  // Decide the grid columns. WeChat uses 2-col for 2-4 members,
  // 3-col for 5-9. Single avatar gets a plain round image.
  const cols = list.length <= 1 ? 1 : list.length <= 4 ? 2 : 3;
  if (list.length === 0) {
    return (
      <span
        className={cn(
          "inline-block rounded-full bg-muted/60 flex-shrink-0",
          className,
        )}
      />
    );
  }
  if (!isGroup) {
    return (
      <AvatarCell
        agentId={list[0]!}
        className={cn("rounded-full overflow-hidden", className)}
      />
    );
  }
  return (
    <span
      className={cn(
        "grid bg-muted/30 rounded-lg overflow-hidden flex-shrink-0",
        className,
      )}
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        // Tiny gap between cells like WeChat
        gap: "1px",
      }}
    >
      {list.map((id, i) => (
        <AvatarCell
          key={`${id}-${i}`}
          agentId={id}
          className="block w-full h-full"
        />
      ))}
    </span>
  );
}

export function projectHasBoundFolder(threads: ThreadSummary[]): boolean {
  return threads.some((thread) => Boolean(thread.workspacePath?.trim()));
}

export function SidebarTimestamp({
  updatedAt,
  className,
}: {
  updatedAt: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "shrink-0 overflow-hidden whitespace-nowrap text-right text-mini font-medium text-sidebar-foreground/70 transition-[width,opacity,color] duration-fast group-hover/thread:text-sidebar-foreground/90",
        className,
      )}
    >
      {formatCompactRelativeTimestamp(updatedAt)}
    </span>
  );
}

export function CollapseToggle({ compact = false }: { compact?: boolean }) {
  const {
    open: desktopOpen,
    openMobile,
    isMobile,
    toggleSidebar,
  } = useSidebar();
  const open = isMobile ? openMobile : desktopOpen;
  const { t } = useI18n();
  const Icon = open ? PanelLeftCloseIcon : PanelLeftOpenIcon;
  const isCollapsed = !open;

  return (
    <Tooltip open={isMobile ? false : undefined}>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={toggleSidebar}
          title={open ? t.sidebar.collapseSidebar : t.sidebar.expandSidebar}
          aria-label={
            open ? t.sidebar.collapseSidebar : t.sidebar.expandSidebar
          }
          aria-expanded={open}
          className={cn(
            "flex shrink-0 items-center justify-center justify-self-center bg-transparent text-muted-foreground shadow-none transition-colors hover:bg-foreground/[0.035] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/45",
            compact
              ? "size-8 rounded-[var(--appearance-radius-control)]"
              : "size-10 rounded-[var(--appearance-radius-lg)]",
          )}
        >
          <Icon className={compact ? "size-3.5" : "size-4"} />
        </button>
      </TooltipTrigger>
      <TooltipContent side={isCollapsed ? "right" : "bottom"} align="center">
        {open ? t.sidebar.collapseSidebar : t.sidebar.expandSidebar}
      </TooltipContent>
    </Tooltip>
  );
}
