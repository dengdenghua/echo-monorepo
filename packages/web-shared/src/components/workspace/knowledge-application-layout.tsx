import { createContext, useContext, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  DatabaseIcon,
  FileImageIcon,
  FileTextIcon,
  FolderKeyIcon,
  HouseIcon,
  NetworkIcon,
  SearchIcon,
  VideoIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { useDesktopShell } from "@/components/workspace/desktop-shell-context";
import { useEchoDesktopWindowChrome } from "@/components/workspace/embedded-window-bridge";
import { SidebarCollapseButton } from "@/components/workspace/sidebar-collapse-button";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import { useKnowledgeStatus } from "@/core/storage/use-knowledge-status";
import { WorkbenchSurfaceProvider } from "@/core/workbench/workbench-surface";
import { useCollapsibleSidebar } from "@/hooks/use-collapsible-sidebar";
import { cn } from "@/lib/utils";

const KnowledgeApplicationContext = createContext(false);
export const useKnowledgeApplication = () =>
  useContext(KnowledgeApplicationContext);

/** An application surface, independent of the project and conversation sidebar. */
export function KnowledgeApplicationLayout({
  children,
  returnTo,
  desktopHref,
}: {
  children: ReactNode;
  returnTo: string;
  desktopHref?: string;
}) {
  const { t, locale } = useI18n();
  const inDesktopShell = useDesktopShell();
  const echoDesktopOwnsChrome = useEchoDesktopWindowChrome();
  const wsCopy = knowledgeWorkspaceCopy(locale);
  const { layout: layoutCopy, plugin: pluginCopy } = wsCopy;
  const {
    open: sidebarOpen,
    setOpen: setSidebarOpen,
    toggle: toggleSidebar,
    isNarrow,
  } = useCollapsibleSidebar("echo:knowledge-sidebar-open.v1", {
    listenShortcut: true,
    collapseBelowPx: 1024,
  });
  const statusQuery = useKnowledgeStatus();
  const status = statusQuery.data;
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const graph = pathname.startsWith("/workspace/knowledge");
  const showHeaderStatus = Boolean(
    status && (graph || status.installed),
  );
  const statusLabel = showHeaderStatus && status
    ? !status.installed
      ? pluginCopy.notInstalled
      : !status.enabled
        ? pluginCopy.disabled
        : status.up
          ? pluginCopy.running
          : pluginCopy.offline
    : null;
  const selected = graph ? "graph" : params.get("library") || "computer";
  const items = [
    { id: "computer", label: layoutCopy.searchNav, icon: SearchIcon },
    {
      id: "sources",
      label: t.storage.libraries.sourcesLabel,
      icon: FolderKeyIcon,
    },
    { id: "docs", label: t.storage.libraries.docsLabel, icon: FileTextIcon },
    {
      id: "images",
      label: t.storage.libraries.imagesLabel,
      icon: FileImageIcon,
    },
    { id: "videos", label: t.storage.libraries.videosLabel, icon: VideoIcon },
    { id: "apps", label: t.storage.libraries.appsLabel, icon: AppWindowIcon },
    {
      id: "graph",
      label: layoutCopy.graphNav,
      icon: NetworkIcon,
    },
  ];
  const target = (id: string) => {
    const next = new URLSearchParams(search);
    next.delete("file");
    next.delete("directory");
    if (id === "graph") next.delete("library");
    else {
      next.delete("tab");
      next.set("library", id);
    }
    const query = next.toString();
    return `${id === "graph" ? "/workspace/knowledge" : "/workspace/storage"}${query ? `?${query}` : ""}`;
  };
  return (
    <KnowledgeApplicationContext.Provider value={true}>
      <div
        data-testid="knowledge-application"
        className="flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground"
      >
        <header
          className={cn(
            "flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/60 px-5",
            echoDesktopOwnsChrome && !inDesktopShell && "pl-20",
          )}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <SidebarCollapseButton
              open={sidebarOpen}
              onToggle={toggleSidebar}
              className="inline-flex"
              testId="knowledge-sidebar-toggle"
            />
            <h1 className="flex items-center gap-2.5 text-sm font-semibold">
              <DatabaseIcon className="size-[18px] text-muted-foreground" />
              {graph ? layoutCopy.title : layoutCopy.storageTitle}
            </h1>
            {statusLabel ? (
              <Badge
                variant="outline"
                data-testid="knowledge-header-status"
                className={cn(
                  "h-5 px-2 text-micro font-normal",
                  status?.up
                    ? "border-success/40 bg-success/5 text-success"
                    : "border-border bg-muted/40 text-muted-foreground",
                )}
              >
                {statusLabel}
              </Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {desktopHref && (
              <Link
                to={desktopHref}
                className="flex min-h-8 items-center gap-1.5 rounded-md px-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              >
                <HouseIcon className="size-3.5" />
                {layoutCopy.backDesktop}
              </Link>
            )}
            <Link
              to={returnTo}
              className="flex min-h-8 items-center gap-1.5 rounded-md px-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeftIcon className="size-3.5" />
              {layoutCopy.backChat}
            </Link>
          </div>
        </header>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col md:flex-row">
          {sidebarOpen && isNarrow ? (
            <div
              aria-hidden="true"
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-30 bg-black/30 lg:hidden"
            />
          ) : null}
          <nav
            aria-label={layoutCopy.navigationLabel}
            data-collapsed={sidebarOpen ? "false" : "true"}
            onClick={(event) => {
              if (
                isNarrow &&
                event.target instanceof Element &&
                event.target.closest("a")
              ) {
                setSidebarOpen(false);
              }
            }}
            className={cn(
              "flex shrink-0 gap-1 overflow-x-auto border-b border-border/60 bg-muted/20 p-2 md:w-[208px] md:flex-col md:overflow-y-auto md:overflow-x-hidden md:border-b-0 md:border-r md:p-3",
              isNarrow &&
                sidebarOpen &&
                "fixed inset-y-0 left-0 z-40 h-full w-64 flex-col overflow-y-auto overflow-x-hidden border-b-0 border-r bg-background p-3 shadow-lg",
              !sidebarOpen && "hidden md:hidden",
            )}
          >
            {items.map(({ id, label, icon: Icon }) => (
              <Link
                key={id}
                to={target(id)}
                aria-current={selected === id ? "page" : undefined}
                className={cn(
                  "flex min-h-9 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  selected === id &&
                    "bg-foreground/[0.065] font-medium text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" strokeWidth={1.7} />
                {label}
              </Link>
            ))}
            <p className="mt-auto hidden px-3 pb-2 pt-6 text-xs leading-5 text-muted-foreground md:block">
              {layoutCopy.localOnlyHint}
            </p>
          </nav>
          <main className="min-h-0 min-w-0 flex-1 overflow-auto">
            <WorkbenchSurfaceProvider surface="browser">
              {children}
            </WorkbenchSurfaceProvider>
          </main>
        </div>
      </div>
    </KnowledgeApplicationContext.Provider>
  );
}
