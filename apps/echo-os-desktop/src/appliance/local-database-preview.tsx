import { useEffect, useRef, useState } from "react";
import {
  FileSearchIcon,
  FolderOpenIcon,
  PencilIcon,
  SaveIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { quoteDatabaseFiles } from "@/core/composer-file-inbox";
import { useI18n } from "@/core/i18n/hooks";
import {
  diffNASTextDocument,
  loadNASAssetText,
  nasTextEditError,
  readNASTextDocument,
  saveNASTextDocument,
  supportsNASTextEditing,
  type NASManifest,
  type NASTextDocument,
} from "@/core/storage/api";
import { cn } from "@/lib/utils";
import { downloadResourceUrl } from "./files";
import { previewKind, toneClass } from "./local-database-helpers";
import type { FileItem, FilePreviewState } from "./local-database-types";
import { useNASAssetState } from "./use-nas-asset";

export function FilePreviewDialog({
  item,
  onClose,
  manifest = null,
}: {
  item: FileItem | null;
  onClose: () => void;
  manifest?: NASManifest | null;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (open) return;
        if (editing) {
          toast.error("请先保存或取消编辑，再关闭预览");
          return;
        }
        onClose();
      }}
    >
      <DialogContent className="max-w-xl overflow-hidden p-0">
        {item && (
          <div className="flex max-h-[76vh] flex-col">
            <div className="border-b border-border px-5 py-4">
              <DialogTitle className="truncate pr-8 text-base font-semibold">
                {item.name}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {item.path}
              </DialogDescription>
              <div className="mt-1 truncate text-xs text-muted-foreground">
                {item.path}
              </div>
            </div>
            <div className="min-h-0 overflow-y-auto bg-muted/25 p-5">
              <PreviewPanel
                onEditStateChange={setEditing}
                title="文件预览"
                subtitle="确认文件信息后，可直接引用到任务或打开原文件。"
                item={item}
                manifest={manifest}
              />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function useFilePreview(item: FileItem | null): FilePreviewState {
  const kind = item ? previewKind(item) : null;
  const resourceId = item?.resourceId?.trim() || "";
  const hasPortableResource =
    resourceId.startsWith("storage-file:v1:") ||
    resourceId.startsWith("appliance-file:v1:");
  const textAssetId =
    item?.assetId || (hasPortableResource ? resourceId : undefined);
  const assetState = useNASAssetState(
    item?.assetId && kind && kind !== "text"
      ? `/v1/files/${encodeURIComponent(item.assetId)}/content`
      : resourceId.startsWith("storage-file:v1:") && kind && kind !== "text"
        ? `/v1/files/${encodeURIComponent(resourceId)}/content`
        : resourceId.startsWith("appliance-file:v1:") && kind && kind !== "text"
          ? downloadResourceUrl(resourceId)
          : undefined,
  );
  const [textState, setTextState] = useState<FilePreviewState>({
    loading: false,
    text: null,
    url: null,
    error: null,
  });

  useEffect(() => {
    if (!textAssetId || kind !== "text") {
      setTextState({ loading: false, text: null, url: null, error: null });
      return;
    }

    let disposed = false;
    setTextState({ loading: true, text: null, url: null, error: null });
    const finish = (next: Omit<FilePreviewState, "loading">) => {
      if (!disposed) setTextState({ loading: false, ...next });
    };

    void loadNASAssetText(textAssetId)
      .then((text) => finish({ text, url: null, error: null }))
      .catch((error) =>
        finish({
          text: null,
          url: null,
          error: error instanceof Error ? error.message : "无法读取预览",
        }),
      );

    return () => {
      disposed = true;
    };
  }, [item, kind, textAssetId]);

  if (kind !== "text") {
    return {
      loading: assetState.loading,
      text: null,
      url: assetState.url,
      error: assetState.error,
    };
  }
  return textState;
}

function PreviewPanel({
  title,
  subtitle,
  item,
  manifest = null,
  onEditStateChange,
}: {
  title: string;
  subtitle: string;
  item: FileItem;
  manifest?: NASManifest | null;
  onEditStateChange?: (editing: boolean) => void;
}) {
  const { t } = useI18n();
  const copy = t.storage;
  const Icon = item.icon;
  const preview = useFilePreview(item);
  const kind = previewKind(item);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [savedText, setSavedText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [document, setDocument] = useState<NASTextDocument | null>(null);
  const [patch, setPatch] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const operation = useRef(0);
  const canEdit =
    supportsNASTextEditing(manifest) &&
    Boolean(item.resourceId) &&
    kind === "text" &&
    preview.text !== null;
  const displayedText = savedText ?? preview.text;
  useEffect(() => {
    const dirty = saving || (editing && draft !== document?.text);
    onEditStateChange?.(dirty);
    const guard = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => {
      window.removeEventListener("beforeunload", guard);
      onEditStateChange?.(false);
    };
  }, [saving, editing, draft, document, onEditStateChange]);
  useEffect(() => {
    setEditing(false);
    setDraft("");
    setSavedText(null);
    setShowDiff(false);
    setDocument(null);
    setPatch("");
    setEditError(null);
    setSaving(false);
    operation.current += 1;
    return () => {
      operation.current += 1;
    };
  }, [item.path, item.resourceId]);
  useEffect(() => {
    if (!editing && preview.text !== null && savedText === null) {
      setDraft(preview.text);
    }
  }, [editing, preview.text, savedText]);
  const quoteInTask = () => {
    quoteDatabaseFiles([item.path], null, [item.resourceId]);
  };
  const openItem = async () => {
    if (!window.echo?.desktop) {
      toast.error("请在 ECHO OS 桌面端打开本机文件");
      return;
    }
    const result = await window.echo.desktop.openItem(item.path);
    if (!result.ok) toast.error(result.error || "无法打开文件");
  };
  const startEditing = async () => {
    if (!item.resourceId) return;
    const version = ++operation.current;
    setSaving(true);
    try {
      const full = await readNASTextDocument(item.resourceId);
      if (version !== operation.current) return;
      if (full.read_only) {
        toast.info("知识库提供只读预览，请在原应用中编辑文档后重新索引。");
        return;
      }
      setDocument(full);
      setSavedText(full.text);
      setDraft(full.text);
      setEditError(null);
      setShowDiff(false);
      setEditing(true);
    } catch (error) {
      if (version === operation.current) toast.error(nasTextEditError(error));
    } finally {
      if (version === operation.current) setSaving(false);
    }
  };
  const cancelEditing = () => {
    setDraft(displayedText || "");
    setShowDiff(false);
    setEditing(false);
    setEditError(null);
  };
  const refreshBase = async () => {
    if (!item.resourceId) return;
    const version = ++operation.current;
    setSaving(true);
    try {
      const latest = await readNASTextDocument(item.resourceId);
      if (version !== operation.current) return;
      setDocument(latest);
      setSavedText(latest.text);
      setShowDiff(false);
      setEditError(null);
      toast.success("已读取最新版本，草稿已保留；请查看差异并合并后保存");
    } catch (error) {
      if (version === operation.current) setEditError(nasTextEditError(error));
    } finally {
      if (version === operation.current) setSaving(false);
    }
  };
  const toggleDiff = async () => {
    if (showDiff) {
      setShowDiff(false);
      return;
    }
    if (!document || !item.resourceId) return;
    const version = ++operation.current;
    setSaving(true);
    try {
      const result = await diffNASTextDocument(
        item.resourceId,
        draft,
        document.revision,
      );
      if (version !== operation.current) return;
      setPatch(result.patch || "没有修改");
      setShowDiff(true);
    } catch (error) {
      if (version === operation.current) setEditError(nasTextEditError(error));
    } finally {
      if (version === operation.current) setSaving(false);
    }
  };
  const saveText = async () => {
    if (!document || !item.resourceId) return;
    const version = ++operation.current;
    setSaving(true);
    try {
      const saved = await saveNASTextDocument(
        item.resourceId,
        draft,
        document.revision,
      );
      if (version !== operation.current) return;
      setDocument(saved);
      setSavedText(saved.text);
      setShowDiff(false);
      setEditing(false);
      setEditError(null);
      toast.success("文本已保存");
    } catch (error) {
      if (version === operation.current) setEditError(nasTextEditError(error));
    } finally {
      if (version === operation.current) setSaving(false);
    }
  };
  return (
    <div className="flex min-h-full flex-col">
      <div className="rounded-lg bg-card p-4 shadow-[var(--shadow-xs)] ring-1 ring-border">
        <div className="text-sm font-semibold">{title}</div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {subtitle}
        </p>
        <div className="mt-4 rounded-lg bg-muted/50 p-4">
          <div
            className={cn(
              "mx-auto flex size-20 items-center justify-center rounded-lg",
              toneClass(item.tone),
            )}
          >
            <Icon className="size-9" />
          </div>
          <div className="mt-4 text-center text-sm font-semibold">
            {item.name}
          </div>
          <div className="mt-1 truncate text-center text-xs text-muted-foreground">
            {item.path}
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-lg bg-card p-4 shadow-[var(--shadow-xs)] ring-1 ring-border">
        <div className="text-sm font-semibold">
          {copy.preview.sourceLocation}
        </div>
        <div className="mt-3 space-y-2 text-xs text-muted-foreground">
          <div className="flex justify-between gap-3">
            <span>{copy.preview.typeLabel}</span>
            <span className="text-foreground">{item.kind}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span>{copy.preview.updatedLabel}</span>
            <span className="text-foreground">{item.updated}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span>{copy.preview.sizeLabel}</span>
            <span className="text-foreground">{item.size}</span>
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-lg bg-card p-4 shadow-[var(--shadow-xs)] ring-1 ring-border">
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm font-semibold">
            {copy.preview.snippetTitle}
          </div>
          {canEdit && !editing && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={startEditing}
              disabled={saving}
            >
              <PencilIcon className="size-3.5" />
              编辑文本
            </Button>
          )}
        </div>
        {preview.loading ? (
          <p className="mt-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
            正在读取受限预览…
          </p>
        ) : preview.error ? (
          <p className="mt-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs leading-5 text-muted-foreground">
            预览暂不可用：{preview.error}
          </p>
        ) : displayedText !== null ? (
          editing ? (
            <div className="mt-2 space-y-2">
              {editError && (
                <div
                  role="alert"
                  className="rounded-lg border border-warning/30 p-3 text-xs"
                >
                  <p>{editError}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={refreshBase}
                  >
                    读取最新版本（保留草稿）
                  </Button>
                </div>
              )}
              {showDiff ? (
                <pre
                  aria-label={`${item.name} 的修改差异`}
                  className="min-h-56 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs leading-5"
                >
                  {patch.split("\n").map((line, index) => (
                    <span
                      key={index}
                      className={cn(
                        "block",
                        line.startsWith("-") && "bg-breach/10 text-breach",
                        line.startsWith("+") && "bg-core/10 text-core",
                        !/^[+-]/.test(line) && "text-muted-foreground",
                      )}
                    >
                      {line || " "}
                    </span>
                  ))}
                </pre>
              ) : (
                <textarea
                  aria-label={`编辑 ${item.name}`}
                  value={draft}
                  disabled={saving}
                  onChange={(event) => setDraft(event.target.value)}
                  className="min-h-56 w-full resize-y rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              )}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={toggleDiff}
                  disabled={saving}
                >
                  {showDiff ? "返回编辑" : "查看差异"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={cancelEditing}
                  disabled={saving}
                >
                  <XIcon className="size-3.5" />
                  取消
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void saveText()}
                  disabled={saving}
                >
                  <SaveIcon className="size-3.5" />
                  {saving ? "保存中…" : "保存"}
                </Button>
              </div>
            </div>
          ) : (
            <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 font-mono text-xs leading-5 text-muted-foreground">
              {displayedText || "（文件为空）"}
            </pre>
          )
        ) : preview.url && kind === "image" ? (
          <img
            src={preview.url}
            alt={item.name}
            className="mt-2 max-h-72 w-full rounded-lg bg-muted/50 object-contain"
          />
        ) : preview.url && kind === "video" ? (
          <video
            controls
            preload="metadata"
            src={preview.url}
            className="mt-2 max-h-72 w-full rounded-lg bg-black"
          />
        ) : preview.url && kind === "pdf" ? (
          <iframe
            title={`${item.name} 预览`}
            src={preview.url}
            className="mt-2 h-72 w-full rounded-lg border border-border bg-muted/50"
          />
        ) : (
          <p className="mt-2 rounded-lg bg-muted/50 p-3 text-xs leading-5 text-muted-foreground">
            {copy.preview.snippetDesc}
          </p>
        )}
      </div>

      <div className="mt-3 grid gap-2">
        <Button
          variant="secondary"
          className="justify-start rounded-lg bg-card shadow-[var(--shadow-xs)]"
          onClick={quoteInTask}
        >
          <FileSearchIcon className="size-4" />
          {copy.preview.quoteInChat}
        </Button>
        <Button
          variant="secondary"
          className="justify-start rounded-lg bg-card shadow-[var(--shadow-xs)]"
          onClick={() => void openItem()}
        >
          <FolderOpenIcon className="size-4" />
          {copy.preview.openLocation}
        </Button>
      </div>
    </div>
  );
}
