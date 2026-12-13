import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  HistoryIcon,
  Link2Icon,
  Loader2Icon,
  PencilIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createOrgDriveFolder,
  deleteOrgDriveFile,
  downloadOrgDriveFile,
  listOrgDriveFiles,
  listOrgDriveMounts,
  listOrgDriveTrash,
  purgeOrgDriveTrash,
  reindexOrgDrive,
  restoreOrgDriveTrash,
  searchOrgDrive,
  uploadOrgDriveFile,
  type OrgChannel,
  type OrgDepartment,
  type OrgDriveEntry,
  type OrgDriveMount,
  type OrgDriveSearchHit,
  type OrgDriveSpace,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { formatDriveReferenceMention } from "@/core/organizations/drive-mention";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { cn } from "@/lib/utils";
import {
  OrgDriveRenameDialog,
  OrgDriveShareDialog,
  OrgDriveVersionsDialog,
  type DriveFileTarget,
} from "./org-drive-dialogs";
import {
  OrgDrivePreviewModal,
  type PreviewTarget,
} from "./org-drive-preview-modal";
import { OrgDriveNavigation } from "./org-drive-navigation";
import type { OrgAction } from "./use-org-action";

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = size;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${idx === 0 ? val : val.toFixed(1)} ${units[idx]}`;
}

export function OrgDrivePanel({
  orgId,
  departments,
  channels,
  manage,
  copy,
  action,
  initialChannelId = "",
}: {
  orgId: string;
  departments: OrgDepartment[];
  channels: OrgChannel[];
  manage: boolean;
  copy: OrgCopy;
  action: OrgAction;
  initialChannelId?: string;
}) {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [viewMode, setViewMode] = useState<"files" | "trash">("files");
  const [driveId, setDriveId] = useState<string>("builtin");
  const [space, setSpace] = useState<OrgDriveSpace>(
    initialChannelId ? "channel" : "shared",
  );
  const [scopeId, setScopeId] = useState<string>(initialChannelId);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchMode, setSearchMode] = useState<"content" | "filename">("content");
  const [reindexing, setReindexing] = useState(false);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);

  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null);
  const [versionsTarget, setVersionsTarget] = useState<DriveFileTarget | null>(null);
  const [shareTarget, setShareTarget] = useState<DriveFileTarget | null>(null);
  const [renameTarget, setRenameTarget] = useState<DriveFileTarget | null>(null);

  useEffect(() => {
    if (initialChannelId) {
      setViewMode("files");
      setDriveId("builtin");
      setSpace("channel");
      setScopeId(initialChannelId);
      setCurrentPath("");
    }
  }, [initialChannelId]);

  const mountsQuery = useQuery({
    queryKey: ["org-drive-mounts", orgId],
    queryFn: () => listOrgDriveMounts(orgId),
    retry: false,
  });

  const effectiveScopeId =
    space === "department"
      ? scopeId || departments[0]?.id || ""
      : space === "channel"
        ? scopeId || channels[0]?.id || ""
        : "";

  const canQueryFiles =
    viewMode === "files" &&
    (driveId !== "builtin" || space === "shared" || Boolean(effectiveScopeId));

  const useContentSearch =
    viewMode === "files" &&
    driveId === "builtin" &&
    searchMode === "content" &&
    searchQuery.trim().length > 0;

  const filesQuery = useQuery({
    queryKey: [
      "org-drive-files",
      orgId,
      driveId,
      space,
      effectiveScopeId,
      currentPath,
      searchMode === "filename" ? searchQuery : "",
    ],
    queryFn: () =>
      listOrgDriveFiles(orgId, {
        drive_id: driveId,
        space,
        scope_id: effectiveScopeId,
        path: currentPath,
        q: searchMode === "filename" ? searchQuery : "",
      }),
    enabled: canQueryFiles && !useContentSearch,
    retry: false,
  });

  const searchResultsQuery = useQuery({
    queryKey: ["org-drive-search", orgId, searchQuery.trim()],
    queryFn: () =>
      searchOrgDrive(orgId, {
        q: searchQuery.trim(),
        mode: "hybrid",
        limit: 40,
      }),
    enabled: useContentSearch,
    retry: false,
  });

  const trashQuery = useQuery({
    queryKey: ["org-drive-trash", orgId],
    queryFn: () => listOrgDriveTrash(orgId),
    enabled: viewMode === "trash",
    retry: false,
  });

  const mounts = mountsQuery.data?.mounts ?? [];
  const entries = filesQuery.data?.entries ?? [];
  const searchHits = searchResultsQuery.data?.hits ?? [];
  const trashItems = trashQuery.data?.items ?? [];
  const localRoot = filesQuery.data?.local_root ?? null;
  const breadcrumbs = currentPath.split("/").filter(Boolean);

  const refreshAll = async () => {
    const tasks: Promise<unknown>[] = [mountsQuery.refetch()];
    if (viewMode === "trash") {
      tasks.push(trashQuery.refetch());
    } else if (useContentSearch) {
      tasks.push(searchResultsQuery.refetch());
    } else {
      tasks.push(filesQuery.refetch());
    }
    await Promise.all(tasks);
  };

  const selectBuiltinSpace = (nextSpace: OrgDriveSpace, nextScopeId = "") => {
    setViewMode("files");
    setDriveId("builtin");
    setSpace(nextSpace);
    setScopeId(nextScopeId);
    setCurrentPath("");
  };

  const selectExternalMount = (mount: OrgDriveMount) => {
    setViewMode("files");
    setDriveId(mount.id);
    setSpace(mount.scope);
    setScopeId(mount.department_id || mount.channel_id || "");
    setCurrentPath("");
    setSearchMode("filename");
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !canQueryFiles) return;
    setUploading(true);
    try {
      const files = Array.from(fileList);
      for (const file of files) {
        await uploadOrgDriveFile(orgId, {
          file,
          drive_id: driveId,
          space,
          scope_id: effectiveScopeId,
          path: currentPath,
        });
      }
      toast.success(copy.drive.uploaded(files.length));
      await filesQuery.refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingOver(false);
    void handleUploadFiles(e.dataTransfer.files);
  };

  const handleCreateFolder = async (e: FormEvent) => {
    e.preventDefault();
    const clean = folderName.trim();
    if (!clean || !canQueryFiles) return;
    const nextPath = currentPath ? `${currentPath}/${clean}` : clean;
    await action.run(async () => {
      await createOrgDriveFolder(orgId, {
        drive_id: driveId,
        space,
        scope_id: effectiveScopeId,
        path: nextPath,
      });
      setFolderName("");
      setNewFolderOpen(false);
      await filesQuery.refetch();
    });
  };

  const handleDownloadByPath = async (
    targetDriveId: string,
    targetSpace: OrgDriveSpace,
    targetScopeId: string,
    path: string,
    name: string,
  ) => {
    try {
      const blob = await downloadOrgDriveFile(orgId, {
        drive_id: targetDriveId,
        space: targetSpace,
        scope_id: targetScopeId,
        path,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    }
  };

  const handleDeleteEntry = async (entry: OrgDriveEntry) => {
    await action.run(async () => {
      const res = await deleteOrgDriveFile(orgId, {
        drive_id: driveId,
        space,
        scope_id: effectiveScopeId,
        path: entry.path,
      });
      if (res.trashed) {
        toast.success(copy.drive.trashed);
      }
      await Promise.all([filesQuery.refetch(), trashQuery.refetch()]);
    });
  };

  const handleRestoreTrash = async (trashId: string) => {
    await action.run(async () => {
      const res = await restoreOrgDriveTrash(orgId, trashId);
      toast.success(copy.drive.restored(res.path));
      await Promise.all([trashQuery.refetch(), filesQuery.refetch()]);
    });
  };

  const handlePurgeTrash = async (trashId: string) => {
    await action.run(async () => {
      await purgeOrgDriveTrash(orgId, trashId);
      toast.success(copy.drive.deleted);
      await trashQuery.refetch();
    });
  };

  const handleReindex = async () => {
    setReindexing(true);
    try {
      const res = await reindexOrgDrive(orgId);
      toast.success(copy.drive.indexed(res.indexed));
      if (useContentSearch) await searchResultsQuery.refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setReindexing(false);
    }
  };

  const handleAskAi = (entry: OrgDriveEntry) => {
    const refTag =
      !entry.is_dir && driveId === "builtin"
        ? `${formatDriveReferenceMention(
            {
              org_id: orgId,
              drive_id: driveId,
              space,
              scope_id: effectiveScopeId,
              path: entry.path,
            },
            entry.name,
          )} `
        : "";
    const prompt = entry.is_dir
      ? copy.drive.askFolder(entry.path)
      : copy.drive.askFile(refTag, entry.path);
    navigate(
      taskWorkspaceRoute({
        prompt,
        ...(localRoot ? { workspacePath: localRoot } : {}),
      }),
    );
  };

  const handleAskAiHit = (hit: OrgDriveSearchHit) => {
    const refTag =
      hit.drive_id === "builtin"
        ? `${formatDriveReferenceMention(
            {
              org_id: hit.org_id || orgId,
              drive_id: hit.drive_id,
              space: hit.space,
              scope_id: hit.scope_id,
              path: hit.rel_path,
            },
            hit.file_name,
          )} `
        : "";
    const excerpt = hit.snippet ? `\n${copy.drive.excerpt} · ${hit.snippet}` : "";
    const prompt = copy.drive.askFile(refTag, hit.rel_path) + excerpt;
    navigate(
      taskWorkspaceRoute({
        prompt,
        ...(hit.local_root ? { workspacePath: hit.local_root } : {}),
      }),
    );
  };

  const toTarget = (entry: OrgDriveEntry): DriveFileTarget => ({
    driveId,
    space,
    scopeId: effectiveScopeId,
    path: entry.path,
    name: entry.name,
  });

  return (
    <section aria-label={copy.orgDrive} className="space-y-4">
      <OrgDriveNavigation
        key={orgId}
        orgId={orgId}
        departments={departments}
        channels={channels}
        manage={manage}
        copy={copy}
        action={action}
        viewMode={viewMode}
        driveId={driveId}
        space={space}
        effectiveScopeId={effectiveScopeId}
        mounts={mounts}
        refreshMounts={mountsQuery.refetch}
        selectBuiltinSpace={selectBuiltinSpace}
        selectExternalMount={selectExternalMount}
        openTrash={() => setViewMode("trash")}
      />

      {/* Trash View */}
      {viewMode === "trash" ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">{copy.driveTrash}</h3>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void trashQuery.refetch()}
              className="h-7 px-2 text-xs"
            >
              <RefreshCwIcon className="mr-1 size-3" />
              {copy.refresh}
            </Button>
          </div>
          {trashQuery.isPending ? (
            <p role="status" className="py-6 text-center text-xs text-muted-foreground">
              {copy.loading}
            </p>
          ) : trashItems.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {copy.none}
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {trashItems.map((it) => (
                <li
                  key={it.trash_id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-xs">
                        {it.space}
                      </Badge>
                      <span className="truncate font-medium">{it.rel_path}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(it.size)} · {copy.drive.deletedBy} {it.deleted_by || "system"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={action.busy}
                      onClick={() => void handleRestoreTrash(it.trash_id)}
                      className="h-7 px-2 text-xs"
                    >
                      <RotateCcwIcon className="mr-1 size-3" />
                      {copy.driveTrashRestore}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={action.busy}
                      onClick={() => void handlePurgeTrash(it.trash_id)}
                      className="h-7 px-2 text-xs text-destructive"
                    >
                      {copy.driveTrashPurge}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {/* File browser / Content Search */}
      {canQueryFiles ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingOver(true);
          }}
          onDragLeave={() => setDraggingOver(false)}
          onDrop={handleDrop}
          className={cn(
            "space-y-3 rounded-xl border border-border bg-card p-3.5 transition-colors",
            draggingOver && "border-primary bg-primary/5",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Breadcrumbs */}
            <nav
              aria-label="Drive path"
              className="flex flex-wrap items-center gap-1 text-xs"
            >
              <button
                type="button"
                onClick={() => setCurrentPath("")}
                className="font-medium text-primary hover:underline"
              >
                {copy.drive.root}
              </button>
              {breadcrumbs.map((seg, idx) => {
                const target = breadcrumbs.slice(0, idx + 1).join("/");
                return (
                  <span key={target} className="inline-flex items-center gap-1">
                    <ChevronRightIcon className="size-3 text-muted-foreground" />
                    <button
                      type="button"
                      onClick={() => setCurrentPath(target)}
                      className="font-medium hover:underline"
                    >
                      {seg}
                    </button>
                  </span>
                );
              })}
            </nav>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={copy.driveSearchPlaceholder}
                  className="h-8 w-56 sm:w-64 pl-7 text-xs"
                />
              </div>

              {driveId === "builtin" ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant={searchMode === "content" ? "secondary" : "ghost"}
                    onClick={() =>
                      setSearchMode((m) => (m === "content" ? "filename" : "content"))
                    }
                    className="h-8 px-2 text-xs"
                  >
                    {copy.driveContentSearch}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={reindexing}
                    onClick={() => void handleReindex()}
                    className="h-8 px-2 text-xs"
                  >
                    {reindexing ? (
                      <Loader2Icon className="mr-1 size-3 animate-spin" />
                    ) : null}
                    {copy.driveReindex}
                  </Button>
                </>
              ) : null}

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setNewFolderOpen((v) => !v)}
                className="h-8 px-2.5 text-xs"
              >
                <FolderPlusIcon className="mr-1 size-3.5" />
                {copy.driveNewFolder}
              </Button>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                aria-label={copy.driveUpload}
                onChange={(e) => void handleUploadFiles(e.target.files)}
              />
              <Button
                type="button"
                size="sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-2.5 text-xs"
              >
                {uploading ? (
                  <Loader2Icon className="mr-1 size-3.5 animate-spin" />
                ) : (
                  <UploadIcon className="mr-1 size-3.5" />
                )}
                {copy.driveUpload}
              </Button>

              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={copy.refresh}
                onClick={() => void refreshAll()}
                className="size-8"
              >
                <RefreshCwIcon className="size-3.5" />
              </Button>
            </div>
          </div>

          {newFolderOpen ? (
            <form onSubmit={handleCreateFolder} className="flex items-center gap-2">
              <Input
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder={copy.drive.folderHint}
                className="h-8 text-xs"
                required
              />
              <Button type="submit" size="sm" disabled={action.busy} className="h-8">
                {copy.drive.create}
              </Button>
            </form>
          ) : null}

          {useContentSearch ? (
            searchResultsQuery.isPending ? (
              <p role="status" className="py-6 text-center text-xs text-muted-foreground">
                {copy.loading}
              </p>
            ) : searchHits.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                {copy.drive.noResults}
              </div>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {searchHits.map((hit) => (
                  <li
                    key={`${hit.space}-${hit.scope_id}-${hit.rel_path}`}
                    className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5 text-xs hover:bg-muted/30"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="text-xs">
                          {hit.space}
                        </Badge>
                        {hit.match_mode === "semantic" ? (
                          <Badge variant="secondary" className="text-xs text-primary">
                            {copy.drive.semantic}
                            {typeof hit.semantic_score === "number" && hit.semantic_score > 0
                              ? ` ${Math.round(hit.semantic_score * 100)}%`
                              : ""}
                          </Badge>
                        ) : hit.match_mode === "hybrid" ? (
                          <Badge variant="secondary" className="text-xs text-primary">
                            {copy.drive.hybrid}
                            {typeof hit.semantic_score === "number" && hit.semantic_score > 0
                              ? ` ${Math.round(hit.semantic_score * 100)}%`
                              : ""}
                          </Badge>
                        ) : null}
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTarget({
                              driveId: hit.drive_id,
                              space: hit.space,
                              scopeId: hit.scope_id,
                              path: hit.rel_path,
                              name: hit.file_name,
                            })
                          }
                          className="truncate font-medium text-primary hover:underline"
                        >
                          {hit.rel_path}
                        </button>
                      </div>
                      {hit.snippet ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {hit.snippet}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setPreviewTarget({
                            driveId: hit.drive_id,
                            space: hit.space,
                            scopeId: hit.scope_id,
                            path: hit.rel_path,
                            name: hit.file_name,
                          })
                        }
                        className="h-7 px-2 text-xs"
                      >
                        <EyeIcon className="mr-1 size-3" />
                        {copy.drivePreview}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleAskAiHit(hit)}
                        className="h-7 px-2 text-xs text-primary"
                      >
                        <SparklesIcon className="mr-1 size-3" />
                        {copy.driveAskAi}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : filesQuery.isPending ? (
            <p role="status" className="py-6 text-center text-xs text-muted-foreground">
              {copy.loading}
            </p>
          ) : entries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              {copy.drive.empty}
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {entries.map((entry) => (
                <li
                  key={entry.path}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/30"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {entry.is_dir ? (
                      <FolderIcon className="size-4 shrink-0 text-amber-500" />
                    ) : (
                      <FileIcon className="size-4 shrink-0 text-primary" />
                    )}
                    <div className="min-w-0 flex-1">
                      {entry.is_dir ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setCurrentPath(entry.path);
                          }}
                          className="block truncate text-left font-medium hover:text-primary hover:underline"
                        >
                          {entry.name}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPreviewTarget(toTarget(entry))}
                          className="block truncate text-left font-medium hover:text-primary hover:underline"
                        >
                          {searchQuery ? entry.path : entry.name}
                        </button>
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {!entry.is_dir ? <span>{formatBytes(entry.size)}</span> : null}
                        {entry.uploaded_by ? (
                          <span>{copy.drive.uploadedBy} {entry.uploaded_by}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {!entry.is_dir ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`${copy.drivePreview} ${entry.name}`}
                        onClick={() => setPreviewTarget(toTarget(entry))}
                        className="h-7 px-2 text-xs"
                      >
                        <EyeIcon className="mr-1 size-3" />
                        {copy.drivePreview}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => handleAskAi(entry)}
                      className="h-7 px-2 text-xs text-primary"
                    >
                      <SparklesIcon className="mr-1 size-3" />
                      {copy.driveAskAi}
                    </Button>
                    {!entry.is_dir ? (
                      <>
                        {driveId === "builtin" ? (
                          <>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={`${copy.driveVersions} ${entry.name}`}
                              onClick={() => setVersionsTarget(toTarget(entry))}
                              className="size-7 text-muted-foreground"
                            >
                              <HistoryIcon className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={`${copy.driveShare} ${entry.name}`}
                              onClick={() => setShareTarget(toTarget(entry))}
                              className="size-7 text-muted-foreground"
                            >
                              <Link2Icon className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={`${copy.driveRename} ${entry.name}`}
                              onClick={() => setRenameTarget(toTarget(entry))}
                              className="size-7 text-muted-foreground"
                            >
                              <PencilIcon className="size-3.5" />
                            </Button>
                          </>
                        ) : null}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`${copy.driveDownload} ${entry.name}`}
                          onClick={() =>
                            void handleDownloadByPath(
                              driveId,
                              space,
                              effectiveScopeId,
                              entry.path,
                              entry.name,
                            )
                          }
                          className="h-7 px-2 text-xs"
                        >
                          <DownloadIcon className="mr-1 size-3" />
                          {copy.driveDownload}
                        </Button>
                      </>
                    ) : null}
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`${copy.delete} ${entry.name}`}
                      disabled={action.busy}
                      onClick={() => void handleDeleteEntry(entry)}
                      className="size-7 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <OrgDrivePreviewModal
        orgId={orgId}
        target={previewTarget}
        copy={copy}
        onClose={() => setPreviewTarget(null)}
        onSaved={async () => {
          await filesQuery.refetch();
        }}
        onDownload={(path, name) => {
          if (!previewTarget) return;
          void handleDownloadByPath(
            previewTarget.driveId,
            previewTarget.space,
            previewTarget.scopeId,
            path,
            name,
          );
        }}
        onAskAi={(path) => {
          const currentTarget = previewTarget;
          setPreviewTarget(null);
          const refTag =
            currentTarget && currentTarget.driveId === "builtin"
              ? `${formatDriveReferenceMention(
                  {
                    org_id: orgId,
                    drive_id: currentTarget.driveId,
                    space: currentTarget.space,
                    scope_id: currentTarget.scopeId,
                    path,
                  },
                  currentTarget.name,
                )} `
              : "";
          navigate(
            taskWorkspaceRoute({
              prompt: copy.drive.askFile(refTag, path),
              ...(localRoot ? { workspacePath: localRoot } : {}),
            }),
          );
        }}
      />

      <OrgDriveVersionsDialog
        orgId={orgId}
        target={versionsTarget}
        copy={copy}
        onClose={() => setVersionsTarget(null)}
        onRestored={async () => {
          await filesQuery.refetch();
        }}
      />

      <OrgDriveShareDialog
        orgId={orgId}
        target={shareTarget}
        copy={copy}
        onClose={() => setShareTarget(null)}
      />

      <OrgDriveRenameDialog
        orgId={orgId}
        target={renameTarget}
        copy={copy}
        onClose={() => setRenameTarget(null)}
        onRenamed={async () => {
          await filesQuery.refetch();
        }}
      />
    </section>
  );
}
