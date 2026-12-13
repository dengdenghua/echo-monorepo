import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CopyIcon,
  FileDiffIcon,
  HistoryIcon,
  Link2Icon,
  Loader2Icon,
  PencilIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  buildOrgDriveShareUrl,
  createOrgDriveShare,
  diffOrgDriveVersion,
  listOrgDriveShares,
  listOrgDriveVersions,
  renameOrgDriveFile,
  restoreOrgDriveVersion,
  revokeOrgDriveShare,
  type OrgDriveSpace,
  type OrgDriveVersionDiff,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";

export interface DriveFileTarget {
  driveId: string;
  space: OrgDriveSpace;
  scopeId: string;
  path: string;
  name: string;
}

function formatDateTime(ts: number): string {
  if (!ts) return "-";
  return new Date(ts * 1000).toLocaleString();
}

export function OrgDriveVersionsDialog({
  orgId,
  target,
  copy,
  onClose,
  onRestored,
}: {
  orgId: string;
  target: DriveFileTarget | null;
  copy: OrgCopy;
  onClose: () => void;
  onRestored: () => Promise<void> | void;
}) {
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [diffingId, setDiffingId] = useState<string | null>(null);
  const [activeDiff, setActiveDiff] = useState<OrgDriveVersionDiff | null>(null);

  const query = useQuery({
    queryKey: [
      "org-drive-versions",
      orgId,
      target?.driveId,
      target?.space,
      target?.scopeId,
      target?.path,
    ],
    queryFn: () =>
      listOrgDriveVersions(orgId, {
        drive_id: target!.driveId,
        space: target!.space,
        scope_id: target!.scopeId,
        path: target!.path,
      }),
    enabled: Boolean(target),
    retry: false,
  });

  const handleRestore = async (versionId: string) => {
    setRestoringId(versionId);
    try {
      const res = await restoreOrgDriveVersion(orgId, versionId);
      toast.success(`已恢复至 v${res.restored_version}`);
      await query.refetch();
      await onRestored();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setRestoringId(null);
    }
  };

  const handleDiff = async (versionId: string) => {
    setDiffingId(versionId);
    try {
      const res = await diffOrgDriveVersion(orgId, versionId);
      setActiveDiff(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setDiffingId(null);
    }
  };

  const versions = query.data?.versions ?? [];

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <HistoryIcon className="size-4 text-primary" />
            <span>
              {copy.driveVersions} · {target?.name}
            </span>
          </DialogTitle>
        </DialogHeader>
        {query.isPending ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            {copy.loading}
          </p>
        ) : versions.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            暂无历史版本（覆盖上传同名文件时会自动保存历史快照）。
          </p>
        ) : (
          <>
            <ul className="max-h-80 divide-y divide-border overflow-auto rounded-lg border border-border">
            {versions.map((v) => (
              <li
                key={v.version_id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="font-mono text-micro">
                      v{v.version_num}
                    </Badge>
                    <span className="font-mono text-micro text-muted-foreground">
                      {v.sha256.slice(0, 10)}
                    </span>
                    <span className="text-micro text-muted-foreground">
                      {v.size} B
                    </span>
                  </div>
                  <p className="text-micro text-muted-foreground">
                    {formatDateTime(v.created_at)}
                    {v.uploaded_by ? ` · ${v.uploaded_by}` : ""}
                  </p>
                </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-testid={`btn-drive-version-diff-${v.version_num}`}
                      disabled={diffingId === v.version_id}
                      onClick={() => void handleDiff(v.version_id)}
                      className="h-7 px-2 text-xs"
                    >
                      {diffingId === v.version_id ? (
                        <Loader2Icon className="mr-1 size-3 animate-spin" />
                      ) : (
                        <FileDiffIcon className="mr-1 size-3" />
                      )}
                      对比差异
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={restoringId === v.version_id}
                      onClick={() => void handleRestore(v.version_id)}
                      className="h-7 px-2 text-xs"
                    >
                      {restoringId === v.version_id ? (
                        <Loader2Icon className="mr-1 size-3 animate-spin" />
                      ) : (
                        <RotateCcwIcon className="mr-1 size-3" />
                      )}
                      {copy.driveVersionRestore}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            {activeDiff ? (
              <div
                data-testid="drive-version-diff-preview"
                className="mt-3 space-y-1.5 rounded-lg border border-border bg-muted/20 p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    v{activeDiff.version_num} ↔ 当前版本（+{activeDiff.added_lines} / -{activeDiff.removed_lines} 行）
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveDiff(null)}
                    className="text-micro text-muted-foreground hover:text-foreground"
                  >
                    收起
                  </button>
                </div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-background p-2 font-mono text-micro leading-relaxed">
                  {activeDiff.diff || "两版本文本内容完全一致。"}
                </pre>
              </div>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function OrgDriveShareDialog({
  orgId,
  target,
  copy,
  onClose,
}: {
  orgId: string;
  target: DriveFileTarget | null;
  copy: OrgCopy;
  onClose: () => void;
}) {
  const [ttlHours, setTtlHours] = useState<string>("72");
  const [password, setPassword] = useState("");
  const [maxDownloads, setMaxDownloads] = useState<string>("0");
  const [creating, setCreating] = useState(false);

  const sharesQuery = useQuery({
    queryKey: ["org-drive-shares", orgId, target?.path],
    queryFn: () => listOrgDriveShares(orgId, target?.path),
    enabled: Boolean(target),
    retry: false,
  });

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setCreating(true);
    try {
      const res = await createOrgDriveShare(orgId, {
        drive_id: target.driveId,
        space: target.space,
        scope_id: target.scopeId,
        path: target.path,
        ttl_hours: Number(ttlHours) || 0,
        password: password.trim(),
        max_downloads: Number(maxDownloads) || 0,
      });
      setPassword("");
      toast.success("已生成外链分享");
      const url = buildOrgDriveShareUrl(res.share.token);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url).catch(() => {});
      }
      await sharesQuery.refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (token: string) => {
    try {
      await revokeOrgDriveShare(orgId, token);
      toast.success("已撤销外链");
      await sharesQuery.refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    }
  };

  const handleCopy = async (token: string) => {
    const url = buildOrgDriveShareUrl(token);
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url).catch(() => {});
    }
    toast.success("已复制分享链接");
  };

  const shares = sharesQuery.data?.shares ?? [];

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Link2Icon className="size-4 text-primary" />
            <span>
              {copy.driveShare} · {target?.name}
            </span>
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleCreate} className="space-y-3 rounded-lg border border-border p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">有效期</span>
              <select
                value={ttlHours}
                onChange={(e) => setTtlHours(e.target.value)}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="24">24 小时</option>
                <option value="72">3 天</option>
                <option value="168">7 天</option>
                <option value="0">永久</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">提取密码（可选）</span>
              <Input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="留空免密"
                className="h-8 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-muted-foreground">下载次数上限（0 不限）</span>
              <Input
                type="number"
                min={0}
                value={maxDownloads}
                onChange={(e) => setMaxDownloads(e.target.value)}
                className="h-8 text-xs"
              />
            </label>
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={creating} className="h-8 text-xs">
              生成分享链接
            </Button>
          </div>
        </form>

        <div className="space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">已创建外链</h4>
          {shares.length === 0 ? (
            <p className="text-xs text-muted-foreground">{copy.none}</p>
          ) : (
            <ul className="max-h-56 divide-y divide-border overflow-auto rounded-lg border border-border">
              {shares.map((s) => (
                <li
                  key={s.token}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-micro">{s.token}</span>
                      {s.has_password ? (
                        <Badge variant="outline" className="text-micro">
                          需密码
                        </Badge>
                      ) : null}
                      {s.revoked ? (
                        <Badge variant="destructive" className="text-micro">
                          已撤销
                        </Badge>
                      ) : s.expired ? (
                        <Badge variant="secondary" className="text-micro">
                          已过期
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-micro text-muted-foreground">
                      已下载 {s.download_count}
                      {s.max_downloads > 0 ? ` / ${s.max_downloads}` : ""} 次
                      {s.expires_at > 0 ? ` · 过期 ${formatDateTime(s.expires_at)}` : " · 永久有效"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`复制 ${s.token}`}
                      onClick={() => void handleCopy(s.token)}
                      className="size-7"
                    >
                      <CopyIcon className="size-3.5" />
                    </Button>
                    {!s.revoked ? (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={`${copy.revoke} ${s.token}`}
                        onClick={() => void handleRevoke(s.token)}
                        className="size-7 text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function OrgDriveRenameDialog({
  orgId,
  target,
  copy,
  onClose,
  onRenamed,
}: {
  orgId: string;
  target: DriveFileTarget | null;
  copy: OrgCopy;
  onClose: () => void;
  onRenamed: () => Promise<void> | void;
}) {
  const [nextName, setNextName] = useState("");
  const [saving, setSaving] = useState(false);

  const currentParent = target
    ? target.path.split("/").slice(0, -1).join("/")
    : "";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = nextName.trim();
    if (!target || !clean) return;
    const newPath = currentParent ? `${currentParent}/${clean}` : clean;
    setSaving(true);
    try {
      await renameOrgDriveFile(orgId, {
        drive_id: target.driveId,
        space: target.space,
        scope_id: target.scopeId,
        old_path: target.path,
        new_path: newPath,
      });
      toast.success("已重命名");
      setNextName("");
      await onRenamed();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.failed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) {
          setNextName("");
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <PencilIcon className="size-4 text-primary" />
            <span>{copy.driveRename}</span>
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Input
            value={nextName}
            onChange={(e) => setNextName(e.target.value)}
            placeholder={target?.name ?? ""}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {copy.cancel}
            </Button>
            <Button type="submit" size="sm" disabled={saving || !nextName.trim()}>
              {copy.save}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
