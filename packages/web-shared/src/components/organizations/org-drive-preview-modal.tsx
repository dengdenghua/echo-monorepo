import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangleIcon,
  DownloadIcon,
  FileTextIcon,
  Loader2Icon,
  PencilIcon,
  SaveIcon,
  SparklesIcon,
  XIcon,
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
import { EchoAPIError } from "@/core/api/request";
import {
  downloadOrgDriveFile,
  previewOrgDriveFile,
  saveOrgDriveContent,
  type OrgDriveSpace,
} from "@/core/organizations/api";
import type { OrgCopy } from "@/core/organizations/copy";
import { isRecord } from "@/core/utils/guards";

export interface PreviewTarget {
  driveId: string;
  space: OrgDriveSpace;
  scopeId: string;
  path: string;
  name: string;
}

export function OrgDrivePreviewModal({
  orgId,
  target,
  copy,
  onClose,
  onDownload,
  onAskAi,
  onSaved,
}: {
  orgId: string;
  target: PreviewTarget | null;
  copy: OrgCopy;
  onClose: () => void;
  onDownload: (path: string, name: string) => void;
  onAskAi: (path: string) => void;
  onSaved?: () => Promise<void> | void;
}) {
  const qc = useQueryClient();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflictDetail, setConflictDetail] = useState<{
    message: string;
    currentSha256: string;
    currentContent?: string;
  } | null>(null);

  const previewQuery = useQuery({
    queryKey: [
      "org-drive-preview",
      orgId,
      target?.driveId,
      target?.space,
      target?.scopeId,
      target?.path,
    ],
    queryFn: () =>
      previewOrgDriveFile(orgId, {
        drive_id: target!.driveId,
        space: target!.space,
        scope_id: target!.scopeId,
        path: target!.path,
      }),
    enabled: Boolean(target),
    retry: false,
  });

  const kind = previewQuery.data?.kind;

  useEffect(() => {
    setEditing(false);
    setConflictDetail(null);
  }, [target?.path, target?.space, target?.scopeId]);

  useEffect(() => {
    if (previewQuery.data?.kind === "text" && !editing) {
      setDraft(previewQuery.data.content ?? "");
    }
  }, [editing, previewQuery.data?.content, previewQuery.data?.kind]);

  useEffect(() => {
    let active = true;
    let currentUrl: string | null = null;
    if (target && (kind === "image" || kind === "pdf")) {
      void downloadOrgDriveFile(orgId, {
        drive_id: target.driveId,
        space: target.space,
        scope_id: target.scopeId,
        path: target.path,
      })
        .then((blob) => {
          if (!active) return;
          currentUrl = URL.createObjectURL(blob);
          setBlobUrl(currentUrl);
        })
        .catch(() => {
          if (active) setBlobUrl(null);
        });
    } else {
      setBlobUrl(null);
    }
    return () => {
      active = false;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [orgId, target, kind]);

  const data = previewQuery.data;
  const canEdit = Boolean(data?.kind === "text" && (data.editable ?? !data.truncated) && !data.docx_extracted);

  const handleSave = async (force = false) => {
    if (!target) return;
    setSaving(true);
    setConflictDetail(null);
    try {
      const res = await saveOrgDriveContent(orgId, {
        drive_id: target.driveId,
        space: target.space,
        scope_id: target.scopeId,
        path: target.path,
        content: draft,
        expected_sha256: data?.sha256,
        force,
      });
      toast.success(
        res.version_id ? "已保存文档并生成历史版本快照" : "文档已保存",
      );
      setEditing(false);
      await qc.invalidateQueries({ queryKey: ["org-drive-preview", orgId] });
      await previewQuery.refetch();
      await onSaved?.();
    } catch (err) {
      if (err instanceof EchoAPIError && err.status === 409 && isRecord(err.detail)) {
        setConflictDetail({
          message:
            typeof err.detail.message === "string"
              ? err.detail.message
              : "检测到并发编辑冲突，请刷新最新内容或强制覆盖。",
          currentSha256: String(err.detail.current_sha256 || ""),
          currentContent:
            typeof err.detail.current_content === "string"
              ? err.detail.current_content
              : undefined,
        });
      } else {
        toast.error(err instanceof Error ? err.message : copy.failed);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-3xl flex-col overflow-hidden">
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle className="flex flex-wrap items-center gap-2 truncate text-base">
            <FileTextIcon className="size-4 shrink-0 text-primary" />
            <span className="truncate">{target?.name}</span>
            {data?.mime_type ? (
              <Badge variant="secondary" className="text-micro font-normal">
                {data.mime_type}
              </Badge>
            ) : null}
            {data?.docx_extracted ? (
              <Badge variant="outline" className="text-micro font-normal">
                DOCX 正文提取
              </Badge>
            ) : null}
            {data?.sha256 ? (
              <Badge variant="outline" className="font-mono text-micro font-normal">
                sha:{data.sha256.slice(0, 8)}
              </Badge>
            ) : null}
          </DialogTitle>
        </DialogHeader>

        {conflictDetail ? (
          <div
            data-testid="drive-edit-conflict-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
          >
            <div className="flex items-center gap-1.5">
              <AlertTriangleIcon className="size-4 shrink-0" />
              <span>{conflictDetail.message}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  if (conflictDetail.currentContent !== undefined) {
                    setDraft(conflictDetail.currentContent);
                  }
                  setConflictDetail(null);
                  void previewQuery.refetch();
                }}
              >
                加载最新版本
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2 text-xs"
                disabled={saving}
                onClick={() => void handleSave(true)}
              >
                强制覆盖保存
              </Button>
            </div>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border bg-muted/20 p-3">
          {previewQuery.isPending ? (
            <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
              <Loader2Icon className="mr-2 size-4 animate-spin" />
              {copy.loading}
            </div>
          ) : previewQuery.isError ? (
            <p className="py-8 text-center text-xs text-destructive">
              {copy.failed}
            </p>
          ) : data?.kind === "text" ? (
            editing ? (
              <textarea
                data-testid="drive-inline-editor-textarea"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                    e.preventDefault();
                    void handleSave(false);
                  }
                }}
                rows={16}
                className="min-h-[320px] w-full resize-y rounded-md border border-border bg-background p-2.5 font-mono text-xs leading-relaxed text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            ) : (
              <div className="space-y-2">
                {data.truncated ? (
                  <p className="text-micro text-amber-600">
                    文件内容较长，已截断显示前段文本。
                  </p>
                ) : null}
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">
                  {data.content || "（空文件）"}
                </pre>
              </div>
            )
          ) : data?.kind === "image" ? (
            blobUrl ? (
              <div className="flex justify-center">
                <img
                  src={blobUrl}
                  alt={target?.name ?? "preview"}
                  className="max-h-[60vh] rounded object-contain"
                />
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-muted-foreground">
                {copy.loading}
              </p>
            )
          ) : data?.kind === "pdf" ? (
            blobUrl ? (
              <iframe
                title={target?.name ?? "PDF preview"}
                src={blobUrl}
                className="h-[60vh] w-full rounded border-0 bg-white"
              />
            ) : (
              <p className="py-8 text-center text-xs text-muted-foreground">
                {copy.loading}
              </p>
            )
          ) : (
            <div className="py-10 text-center text-xs text-muted-foreground">
              暂不支持直接预览该二进制格式，请点击下方「{copy.driveDownload}」查看，或「
              {copy.driveAskAi}」。
            </div>
          )}
        </div>

        {target ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-2">
              {canEdit ? (
                editing ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      data-testid="btn-drive-save-inline"
                      disabled={saving}
                      onClick={() => void handleSave(false)}
                    >
                      {saving ? (
                        <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
                      ) : (
                        <SaveIcon className="mr-1.5 size-3.5" />
                      )}
                      保存版本
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={saving}
                      onClick={() => {
                        setDraft(data?.content ?? "");
                        setEditing(false);
                        setConflictDetail(null);
                      }}
                    >
                      <XIcon className="mr-1 size-3.5" />
                      取消编辑
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="btn-drive-enter-edit"
                    onClick={() => {
                      setDraft(data?.content ?? "");
                      setEditing(true);
                    }}
                  >
                    <PencilIcon className="mr-1.5 size-3.5" />
                    在线编辑
                  </Button>
                )
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onAskAi(target.path)}
              >
                <SparklesIcon className="mr-1.5 size-3.5 text-primary" />
                {copy.driveAskAi}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => onDownload(target.path, target.name)}
              >
                <DownloadIcon className="mr-1.5 size-3.5" />
                {copy.driveDownload}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
