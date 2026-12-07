import { useQuery } from "@tanstack/react-query";
import {
  FileTextIcon,
  FolderSearchIcon,
  GlobeIcon,
  Loader2Icon,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiGet, type ApiData } from "@/core/api/request";
import { useI18n } from "@/core/i18n/hooks";
import { desktopDockCopy } from "@/core/i18n/locales/desktop-dock";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import {
  setWorkspaceWebShortcut,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import {
  detectFileBadgeKind,
  extractFileName,
  normalizeWebTabUrl,
  openDesktopTab,
  workspaceFileTabRoute,
} from "@/core/workspace/desktop-tabs";

import { DockTabBadge } from "./dock-tab-badge";

type FsEntry = ApiData<"/api/fs/tree", "get">["entries"][number];

interface WorkspaceQuickFile {
  name: string;
  fullPath: string;
  displayPath: string;
  depth: number;
}

const MAX_QUICK_FILES = 60;

/** Matches local absolute paths (POSIX/Windows/UNC) or remote `workspace_id:` URIs. */
function isAbsoluteOrScopedPath(value: string): boolean {
  return /^([a-zA-Z]:[/\\]|[/\\]{1,2}|[a-zA-Z0-9_-]{2,}:)/.test(value);
}

/** Joins a `/api/fs/tree` relative entry path onto its owning root directory path. */
function joinRootAndEntryPath(rootPath: string, entryPath: string): string {
  const cleanEntry = entryPath.trim();
  if (!cleanEntry || isAbsoluteOrScopedPath(cleanEntry)) {
    return cleanEntry;
  }
  const cleanRoot = rootPath.trim();
  if (!cleanRoot) {
    return cleanEntry;
  }
  const sep = cleanRoot.includes("\\") && !cleanRoot.includes("/") ? "\\" : "/";
  const baseRoot = cleanRoot === "/" ? "/" : cleanRoot.replace(/[/\\]+$/, "");
  const normalizedEntry = cleanEntry
    .replace(/^[/\\]+/, "")
    .replace(/[/\\]+/g, sep);
  return baseRoot.endsWith(sep)
    ? `${baseRoot}${normalizedEntry}`
    : `${baseRoot}${sep}${normalizedEntry}`;
}

function filePriorityScore(name: string): number {
  const kind = detectFileBadgeKind(name);
  if (kind === "word" || kind === "excel" || kind === "ppt" || kind === "pdf") {
    return 0;
  }
  if (kind === "text" || kind === "image") return 1;
  if (kind === "code") return 2;
  return 3;
}

export function DesktopDockAddDialog({
  open,
  onOpenChange,
  mode,
  onModeChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "web" | "file";
  onModeChange: (mode: "web" | "file") => void;
}) {
  const { locale } = useI18n();
  const dockCopy = desktopDockCopy(locale);
  const { search } = useLocation();
  const navigate = useNavigate();

  const [webUrl, setWebUrl] = useState("");
  const [webTitle, setWebTitle] = useState("");
  const [saveWebShortcut, setSaveWebShortcut] = useState(true);
  const [filePath, setFilePath] = useState("");
  const [fileTitle, setFileTitle] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const workspaceFilesQuery = useQuery<WorkspaceQuickFile[]>({
    queryKey: ["desktop-dock-workspace-files"],
    enabled: open && mode === "file",
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      let roots: FsEntry[] = [];
      try {
        const res = await apiGet("/api/fs/roots", { signal });
        roots = res.entries ?? [];
      } catch {
        return [];
      }
      if (roots.length === 0) return [];
      const trees = await Promise.allSettled(
        roots.slice(0, 3).map(async (root) => ({
          rootPath: root.path,
          tree: await apiGet("/api/fs/tree", {
            query: { path: root.path, depth: 2 },
            signal,
          }),
        })),
      );
      const deduped = new Map<string, WorkspaceQuickFile>();
      for (const settled of trees) {
        if (settled.status !== "fulfilled") continue;
        const { rootPath, tree } = settled.value;
        for (const entry of tree.entries ?? []) {
          if (entry.type !== "file") continue;
          const fullPath = joinRootAndEntryPath(rootPath, entry.path);
          if (!fullPath) continue;
          const key = fullPath.toLowerCase();
          if (!deduped.has(key)) {
            deduped.set(key, {
              name: entry.name,
              fullPath,
              displayPath: entry.path,
              depth: entry.depth,
            });
          }
        }
      }
      return [...deduped.values()]
        .sort((a, b) => {
          const priorityDiff =
            filePriorityScore(a.name) - filePriorityScore(b.name);
          if (priorityDiff !== 0) return priorityDiff;
          if (a.depth !== b.depth) return a.depth - b.depth;
          return a.name.localeCompare(b.name);
        })
        .slice(0, MAX_QUICK_FILES);
    },
  });

  const filteredFiles = useMemo(() => {
    const items = workspaceFilesQuery.data ?? [];
    const needle = filePath.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(
      (entry) =>
        entry.name.toLowerCase().includes(needle) ||
        entry.displayPath.toLowerCase().includes(needle) ||
        entry.fullPath.toLowerCase().includes(needle),
    );
  }, [filePath, workspaceFilesQuery.data]);

  const openPickedFile = (pathValue: string, titleValue?: string) => {
    const cleanPath = pathValue.trim();
    if (!cleanPath) {
      setFormError(dockCopy.invalidPath);
      return;
    }
    const cleanTitle = titleValue?.trim() || extractFileName(cleanPath);
    const route = workspaceFileTabRoute({
      path: cleanPath,
      title: cleanTitle,
    });
    openDesktopTab({
      id: `file:${cleanPath}`,
      kind: "file",
      title: cleanTitle,
      to: route,
      subtitle: cleanPath,
    });
    setFilePath("");
    setFileTitle("");
    setFormError(null);
    onOpenChange(false);
    void navigate(preserveWorkbenchPresentation(route, search));
  };

  const submitWebTab = (event: FormEvent) => {
    event.preventDefault();
    const cleanUrl = normalizeWebTabUrl(webUrl);
    if (!cleanUrl) {
      setFormError(dockCopy.invalidUrl);
      return;
    }
    let fallbackName = cleanUrl;
    try {
      fallbackName =
        new URL(cleanUrl).hostname.replace(/^www\./i, "") || cleanUrl;
    } catch {
      fallbackName = cleanUrl;
    }
    const cleanTitle = webTitle.trim() || fallbackName;
    const route = workspaceWebAppRoute({ url: cleanUrl, name: cleanTitle });
    if (saveWebShortcut) {
      setWorkspaceWebShortcut({ name: cleanTitle, url: cleanUrl }, true);
    }
    openDesktopTab({
      id: `web:${cleanUrl}`,
      kind: "web",
      title: cleanTitle,
      to: route,
      subtitle: fallbackName,
    });
    setWebUrl("");
    setWebTitle("");
    setFormError(null);
    onOpenChange(false);
    void navigate(preserveWorkbenchPresentation(route, search));
  };

  const submitFileTab = (event: FormEvent) => {
    event.preventDefault();
    openPickedFile(filePath, fileTitle);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{dockCopy.addDialogTitle}</DialogTitle>
          <DialogDescription>{dockCopy.addDialogDescription}</DialogDescription>
        </DialogHeader>

        <Tabs
          value={mode}
          onValueChange={(value) => {
            onModeChange(value === "file" ? "file" : "web");
            setFormError(null);
          }}
          className="space-y-4"
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="web" className="gap-1.5 text-xs">
              <GlobeIcon className="size-3.5" />
              {dockCopy.openWebTab}
            </TabsTrigger>
            <TabsTrigger value="file" className="gap-1.5 text-xs">
              <FileTextIcon className="size-3.5" />
              {dockCopy.openFileTab}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="web" className="mt-0">
            <form className="space-y-3" onSubmit={submitWebTab}>
              <div className="space-y-1.5">
                <label
                  htmlFor="dock-web-url"
                  className="text-xs font-medium text-foreground"
                >
                  {dockCopy.webUrlLabel}
                </label>
                <Input
                  id="dock-web-url"
                  value={webUrl}
                  onChange={(event) => {
                    setWebUrl(event.target.value);
                    setFormError(null);
                  }}
                  placeholder={dockCopy.webUrlPlaceholder}
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="dock-web-title"
                  className="text-xs font-medium text-foreground"
                >
                  {dockCopy.webTitleLabel}
                </label>
                <Input
                  id="dock-web-title"
                  value={webTitle}
                  onChange={(event) => setWebTitle(event.target.value)}
                  placeholder={dockCopy.webTitlePlaceholder}
                  className="h-9 text-xs"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={saveWebShortcut}
                  onChange={(event) => setSaveWebShortcut(event.target.checked)}
                  className="size-3.5 rounded border-border accent-primary"
                />
                <span>{dockCopy.saveToWorkbench}</span>
              </label>

              {formError ? (
                <p role="alert" className="text-xs text-destructive">
                  {formError}
                </p>
              ) : null}

              <div className="flex justify-end pt-1">
                <Button type="submit" size="sm">
                  {dockCopy.openNow}
                </Button>
              </div>
            </form>
          </TabsContent>

          <TabsContent value="file" className="mt-0">
            <form className="space-y-3" onSubmit={submitFileTab}>
              <div className="space-y-1.5">
                <label
                  htmlFor="dock-file-path"
                  className="text-xs font-medium text-foreground"
                >
                  {dockCopy.filePathLabel}
                </label>
                <Input
                  id="dock-file-path"
                  value={filePath}
                  onChange={(event) => {
                    setFilePath(event.target.value);
                    setFormError(null);
                  }}
                  placeholder={dockCopy.filePathPlaceholder}
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="dock-file-title"
                  className="text-xs font-medium text-foreground"
                >
                  {dockCopy.fileTitleLabel}
                </label>
                <Input
                  id="dock-file-title"
                  value={fileTitle}
                  onChange={(event) => setFileTitle(event.target.value)}
                  placeholder={dockCopy.fileTitlePlaceholder}
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  {dockCopy.workspaceFilesHeading}
                </div>
                <div
                  data-testid="dock-file-picker-list"
                  className="max-h-52 space-y-1 overflow-y-auto rounded-lg border border-border/70 bg-muted/20 p-1.5"
                >
                  {workspaceFilesQuery.isLoading ? (
                    <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                      <Loader2Icon className="size-3.5 animate-spin" />
                      <span>{dockCopy.workspaceFilesLoading}</span>
                    </div>
                  ) : filteredFiles.length > 0 ? (
                    filteredFiles.map((entry) => (
                      <button
                        key={entry.fullPath}
                        type="button"
                        title={entry.fullPath}
                        onClick={() => openPickedFile(entry.fullPath, entry.name)}
                        className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-foreground/[0.06]"
                      >
                        <DockTabBadge
                          tab={{
                            kind: "file",
                            title: entry.name,
                            subtitle: entry.fullPath,
                          }}
                          className="size-6 shrink-0 text-micro"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-foreground">
                            {entry.name}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {entry.displayPath}
                          </span>
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-2 py-3 text-center text-xs text-muted-foreground">
                      {dockCopy.workspaceFilesEmpty}
                    </div>
                  )}
                </div>
              </div>

              {formError ? (
                <p role="alert" className="text-xs text-destructive">
                  {formError}
                </p>
              ) : null}

              <div className="flex items-center justify-between gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    void navigate(
                      preserveWorkbenchPresentation(
                        "/workspace/storage?library=docs",
                        search,
                      ),
                    );
                  }}
                >
                  <FolderSearchIcon className="mr-1.5 size-3.5" />
                  {dockCopy.browseKnowledge}
                </Button>
                <Button type="submit" size="sm">
                  {dockCopy.openNow}
                </Button>
              </div>
            </form>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
