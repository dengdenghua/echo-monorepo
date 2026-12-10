import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2Icon,
  ChevronRightIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  HardDriveIcon,
  HashIcon,
  Loader2Icon,
  NetworkIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  UsersIcon,
  WifiOffIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createOrgDriveFolder,
  createOrgDriveMount,
  deleteOrgDriveFile,
  deleteOrgDriveMount,
  downloadOrgDriveFile,
  listOrgDriveFiles,
  listOrgDriveMounts,
  testOrgDriveMount,
  uploadOrgDriveFile,
  type OrgChannel,
  type OrgDepartment,
  type OrgDriveEntry,
  type OrgDriveMount,
  type OrgDriveMountType,
  type OrgDriveSpace,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { cn } from "@/lib/utils";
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

  const [driveId, setDriveId] = useState<string>("builtin");
  const [space, setSpace] = useState<OrgDriveSpace>(
    initialChannelId ? "channel" : "shared",
  );
  const [scopeId, setScopeId] = useState<string>(initialChannelId);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);

  const [mountFormOpen, setMountFormOpen] = useState(false);
  const [mountName, setMountName] = useState("");
  const [mountType, setMountType] = useState<OrgDriveMountType>("s3");
  const [mountTarget, setMountTarget] = useState("");
  const [mountUser, setMountUser] = useState("");
  const [mountSecret, setMountSecret] = useState("");
  const [mountBucketOrPath, setMountBucketOrPath] = useState("");
  const [testingMountId, setTestingMountId] = useState<string | null>(null);

  useEffect(() => {
    if (initialChannelId) {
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
    driveId !== "builtin" ||
    space === "shared" ||
    Boolean(effectiveScopeId);

  const filesQuery = useQuery({
    queryKey: [
      "org-drive-files",
      orgId,
      driveId,
      space,
      effectiveScopeId,
      currentPath,
      searchQuery,
    ],
    queryFn: () =>
      listOrgDriveFiles(orgId, {
        drive_id: driveId,
        space,
        scope_id: effectiveScopeId,
        path: currentPath,
        q: searchQuery,
      }),
    enabled: canQueryFiles,
    retry: false,
  });

  const mounts = mountsQuery.data?.mounts ?? [];
  const entries = filesQuery.data?.entries ?? [];
  const localRoot = filesQuery.data?.local_root ?? null;
  const breadcrumbs = currentPath.split("/").filter(Boolean);

  const refreshAll = async () => {
    await Promise.all([mountsQuery.refetch(), filesQuery.refetch()]);
  };

  const selectBuiltinSpace = (nextSpace: OrgDriveSpace, nextScopeId = "") => {
    setDriveId("builtin");
    setSpace(nextSpace);
    setScopeId(nextScopeId);
    setCurrentPath("");
  };

  const selectExternalMount = (mount: OrgDriveMount) => {
    setDriveId(mount.id);
    setSpace(mount.scope);
    setScopeId(mount.department_id || mount.channel_id || "");
    setCurrentPath("");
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
      toast.success(`已上传 ${files.length} 个文件`);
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

  const handleDownload = async (entry: OrgDriveEntry) => {
    try {
      const blob = await downloadOrgDriveFile(orgId, {
        drive_id: driveId,
        space,
        scope_id: effectiveScopeId,
        path: entry.path,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = entry.name;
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
      await deleteOrgDriveFile(orgId, {
        drive_id: driveId,
        space,
        scope_id: effectiveScopeId,
        path: entry.path,
      });
      await filesQuery.refetch();
    });
  };

  const handleAskAi = (entry: OrgDriveEntry) => {
    const prompt = entry.is_dir
      ? `请梳理并分析企业云盘目录「${entry.path}」下的文档与关键内容。`
      : `请读取并分析企业云盘文件「${entry.path}」，提炼核心要点与可执行建议。`;
    navigate(
      taskWorkspaceRoute({
        prompt,
        ...(localRoot ? { workspacePath: localRoot } : {}),
      }),
    );
  };

  const handleCreateMount = async (e: FormEvent) => {
    e.preventDefault();
    if (!mountName.trim() || !mountTarget.trim()) return;
    const options: Record<string, unknown> = {};
    if (mountType === "sftp") {
      if (mountUser.trim()) options.username = mountUser.trim();
      if (mountSecret.trim()) options.password = mountSecret.trim();
    } else if (mountType === "webdav") {
      if (mountUser.trim()) options.username = mountUser.trim();
      if (mountSecret.trim()) options.password = mountSecret.trim();
    } else if (mountType === "s3") {
      if (mountUser.trim()) options.access_key = mountUser.trim();
      if (mountSecret.trim()) options.secret_key = mountSecret.trim();
      if (mountBucketOrPath.trim()) options.endpoint_url = mountBucketOrPath.trim();
    } else if (mountType === "smb") {
      if (mountUser.trim()) options.username = mountUser.trim();
      if (mountSecret.trim()) options.password = mountSecret.trim();
    } else if (mountType === "nfs" && mountBucketOrPath.trim()) {
      options.mount_point = mountBucketOrPath.trim();
    }

    await action.run(async () => {
      const res = await createOrgDriveMount(orgId, {
        name: mountName.trim(),
        mount_type: mountType,
        mount_target: mountTarget.trim(),
        mount_options: options,
        scope: "shared",
      });
      setMountName("");
      setMountTarget("");
      setMountUser("");
      setMountSecret("");
      setMountBucketOrPath("");
      setMountFormOpen(false);
      await mountsQuery.refetch();
      selectExternalMount(res.mount);
    });
  };

  const handleTestMount = async (mount: OrgDriveMount) => {
    setTestingMountId(mount.id);
    try {
      const res = await testOrgDriveMount(orgId, mount.id);
      await mountsQuery.refetch();
      if (res.ok) {
        toast.success(`${mount.name}：${copy.sshStatusOk}`);
      } else {
        toast.warning(`${mount.name}：${res.detail || copy.sshStatusError}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setTestingMountId(null);
    }
  };

  const handleDeleteMount = async (mount: OrgDriveMount) => {
    await action.run(async () => {
      await deleteOrgDriveMount(orgId, mount.id);
      if (driveId === mount.id) {
        selectBuiltinSpace("shared");
      }
      await mountsQuery.refetch();
    });
  };

  return (
    <section aria-label={copy.orgDrive} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <HardDriveIcon className="size-4 text-primary" />
            {copy.orgDrive}
          </h2>
          <p className="text-xs text-muted-foreground">{copy.driveHint}</p>
        </div>
        {manage ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setMountFormOpen((v) => !v)}
          >
            <PlusIcon className="mr-1 size-3.5" />
            {copy.driveMountAdd}
          </Button>
        ) : null}
      </div>

      {/* Space switcher: Shared / Department / Channel */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-card p-2">
        <button
          type="button"
          onClick={() => selectBuiltinSpace("shared")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
            driveId === "builtin" && space === "shared"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <UsersIcon className="size-3.5" />
          {copy.driveSharedSpace}
        </button>

        <button
          type="button"
          onClick={() =>
            selectBuiltinSpace("department", departments[0]?.id ?? "")
          }
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
            driveId === "builtin" && space === "department"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <NetworkIcon className="size-3.5" />
          {copy.driveDeptSpace}
        </button>

        <button
          type="button"
          onClick={() => selectBuiltinSpace("channel", channels[0]?.id ?? "")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
            driveId === "builtin" && space === "channel"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <HashIcon className="size-3.5" />
          {copy.driveChannelSpace}
        </button>

        {mounts.map((mount) => (
          <button
            key={mount.id}
            type="button"
            onClick={() => selectExternalMount(mount)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
              driveId === mount.id
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            <HardDriveIcon className="size-3.5" />
            <span>{mount.name}</span>
            <Badge variant="secondary" className="px-1 py-0 text-[10px] uppercase">
              {mount.mount_type}
            </Badge>
          </button>
        ))}
      </div>

      {/* Sub-scope selector for Department / Channel */}
      {driveId === "builtin" && space === "department" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {departments.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              暂无部门，请先在「组织架构」中创建部门。
            </p>
          ) : (
            departments.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setScopeId(d.id);
                  setCurrentPath("");
                }}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs transition-colors",
                  effectiveScopeId === d.id
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                )}
              >
                {d.name}
              </button>
            ))
          )}
        </div>
      ) : null}

      {driveId === "builtin" && space === "channel" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {channels.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              暂无内部频道 / 群聊，请先在「内部频道」中创建。
            </p>
          ) : (
            channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  setScopeId(ch.id);
                  setCurrentPath("");
                }}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs transition-colors",
                  effectiveScopeId === ch.id
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border bg-muted/40 text-muted-foreground hover:text-foreground",
                )}
              >
                # {ch.name}
              </button>
            ))
          )}
        </div>
      ) : null}

      {/* Add external cloud / NAS mount form */}
      {manage && mountFormOpen ? (
        <form
          onSubmit={handleCreateMount}
          className="space-y-3 rounded-xl border border-border bg-card p-4"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{copy.driveMountAdd}</span>
            <button
              type="button"
              onClick={() => setMountFormOpen(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {copy.cancel}
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">挂载盘名称</span>
              <Input
                value={mountName}
                onChange={(e) => setMountName(e.target.value)}
                placeholder="例如：阿里云 OSS / 部门 NAS / Nextcloud"
                required
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-muted-foreground">存储协议</span>
              <select
                value={mountType}
                onChange={(e) =>
                  setMountType(e.target.value as OrgDriveMountType)
                }
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs"
              >
                <option value="s3">S3 / 阿里云 OSS / 腾讯云 COS / MinIO</option>
                <option value="webdav">WebDAV（Nextcloud / 坚果云 / Alist）</option>
                <option value="sftp">SFTP / SSH 文件盘</option>
                <option value="smb">SMB 企业内网共享盘</option>
                <option value="nfs">NFS 挂载目录</option>
                <option value="local">本机共享目录</option>
              </select>
            </label>
            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="font-medium text-muted-foreground">目标地址</span>
              <Input
                value={mountTarget}
                onChange={(e) => setMountTarget(e.target.value)}
                placeholder={
                  mountType === "s3"
                    ? "s3://my-bucket/org-docs"
                    : mountType === "webdav"
                      ? "https://pan.example.com/dav/"
                      : mountType === "sftp"
                        ? "sftp://10.0.1.24:22/srv/shared"
                        : mountType === "smb"
                          ? "smb://nas.internal/company-share"
                          : "/mnt/org-shared"
                }
                required
              />
            </label>
            {mountType !== "local" && mountType !== "nfs" ? (
              <>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">
                    {mountType === "s3" ? "Access Key（可选）" : "账号 / 用户名（可选）"}
                  </span>
                  <Input
                    value={mountUser}
                    onChange={(e) => setMountUser(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted-foreground">
                    {mountType === "s3" ? "Secret Key（可选）" : "密码 / Token（可选）"}
                  </span>
                  <Input
                    type="password"
                    value={mountSecret}
                    onChange={(e) => setMountSecret(e.target.value)}
                  />
                </label>
              </>
            ) : null}
            {mountType === "s3" || mountType === "nfs" ? (
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="font-medium text-muted-foreground">
                  {mountType === "s3"
                    ? "Endpoint URL（OSS / COS / MinIO 必填）"
                    : "本机挂载点路径"}
                </span>
                <Input
                  value={mountBucketOrPath}
                  onChange={(e) => setMountBucketOrPath(e.target.value)}
                  placeholder={
                    mountType === "s3"
                      ? "https://oss-cn-hangzhou.aliyuncs.com"
                      : "/mnt/nas"
                  }
                />
              </label>
            ) : null}
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={action.busy}>
              保存并挂载
            </Button>
          </div>
        </form>
      ) : null}

      {/* Selected external mount status bar */}
      {driveId !== "builtin" ? (
        (() => {
          const activeMount = mounts.find((m) => m.id === driveId);
          if (!activeMount) return null;
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-muted-foreground">
                  {activeMount.mount_target}
                </span>
                {activeMount.last_status === "ok" ? (
                  <Badge
                    variant="outline"
                    className="gap-1 border-emerald-500/40 px-1.5 py-0 text-[10px] text-emerald-600 dark:text-emerald-400"
                  >
                    <CheckCircle2Icon className="size-2.5" />
                    {copy.sshStatusOk}
                  </Badge>
                ) : activeMount.last_status === "error" ? (
                  <Badge variant="destructive" className="gap-1 px-1.5 py-0 text-[10px]">
                    <WifiOffIcon className="size-2.5" />
                    {copy.sshStatusError}
                  </Badge>
                ) : null}
                {activeMount.last_detail ? (
                  <span className="text-[11px] text-muted-foreground">
                    {activeMount.last_detail}
                  </span>
                ) : null}
              </div>
              {manage ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={testingMountId === activeMount.id}
                    onClick={() => void handleTestMount(activeMount)}
                    className="h-7 px-2 text-xs"
                  >
                    {testingMountId === activeMount.id ? (
                      <Loader2Icon className="mr-1 size-3 animate-spin" />
                    ) : null}
                    {copy.sshTest}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleDeleteMount(activeMount)}
                    className="h-7 px-2 text-xs text-destructive"
                  >
                    卸载
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })()
      ) : null}

      {/* File browser toolbar */}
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
                根目录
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
                  className="h-8 w-44 pl-7 text-xs"
                />
              </div>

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
                placeholder="输入新文件夹名称，例如：产品需求 / 周报归档"
                className="h-8 text-xs"
                required
              />
              <Button type="submit" size="sm" disabled={action.busy} className="h-8">
                创建
              </Button>
            </form>
          ) : null}

          {filesQuery.isPending ? (
            <p role="status" className="py-6 text-center text-xs text-muted-foreground">
              {copy.loading}
            </p>
          ) : entries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              当前目录暂无文件，可点击「{copy.driveUpload}」或将本地文件拖拽到此处。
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
                          className="block truncate font-medium text-left hover:text-primary hover:underline"
                        >
                          {entry.name}
                        </button>
                      ) : (
                        <span className="block truncate font-medium">
                          {searchQuery ? entry.path : entry.name}
                        </span>
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        {!entry.is_dir ? <span>{formatBytes(entry.size)}</span> : null}
                        {entry.uploaded_by ? (
                          <span>上传者：{entry.uploaded_by}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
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
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`${copy.driveDownload} ${entry.name}`}
                        onClick={() => void handleDownload(entry)}
                        className="h-7 px-2 text-xs"
                      >
                        <DownloadIcon className="mr-1 size-3" />
                        {copy.driveDownload}
                      </Button>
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
    </section>
  );
}
