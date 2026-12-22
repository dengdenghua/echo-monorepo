import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquareIcon,
  ClipboardCopyIcon,
  ClipboardPasteIcon,
  DownloadIcon,
  FileIcon,
  ImageIcon,
  KeyRoundIcon,
  PackageIcon,
  PaperclipIcon,
  SendIcon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
  TvIcon,
  UploadCloudIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import {
  useCrossDeviceClipboard,
  type CrossDeviceClipboardItem,
} from "@/appliance/super-device-clipboard";
import {
  buildSuperHubBatchIntent,
  classifySuperHubItemIntents,
  type SuperHubIntentChip,
} from "@/appliance/superhub-intent-classifier";
import { dispatchTVCommand } from "@/core/tv/tv-os";
import { cn } from "@/lib/utils";

function formatBlobSize(size?: number): string {
  if (!size || size <= 0) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function formatSuperHubItemForAI(item: CrossDeviceClipboardItem): string {
  if (item.kind === "image" || item.kind === "file") {
    const sizeText = formatBlobSize(item.sizeBytes);
    const label = item.kind === "image" ? "图片" : "文件";
    return `[${label}: ${item.fileName || item.text}${sizeText ? ` (${sizeText})` : ""}${item.blobUrl ? ` | 地址: ${item.blobUrl}` : ""}]`;
  }
  return item.text;
}

export const OPEN_EDGE_SUPERHUB_EVENT = "echo:open-edge-superhub";

/**
 * Right-edge floating AI SuperHub ("灵动贴边中转站"):
 * - Collapsed: razor-thin Liquid Glass edge handle with item count badge.
 * - Expanded (click, edge drag-over, or custom event): glass item stack with
 *   drag-and-drop capture, multi-select batch copy, TV cast, and "打包交给 AI".
 */
export function EdgeSuperHubDrawer({
  onRelayToWorkbench,
  onItemsChange,
}: {
  onRelayToWorkbench: (payload: { prompt: string; title?: string }) => void;
  onItemsChange?: (items: readonly CrossDeviceClipboardItem[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const clipboard = useCrossDeviceClipboard(true);

  const items = useMemo<CrossDeviceClipboardItem[]>(
    () =>
      clipboard.state.items.length > 0
        ? clipboard.state.items
        : clipboard.state.latest
          ? [clipboard.state.latest]
          : [],
    [clipboard.state.items, clipboard.state.latest],
  );

  useEffect(() => {
    onItemsChange?.(items);
  }, [items, onItemsChange]);

  useEffect(() => {
    const onOpen = () => {
      playSystemSound("whoosh");
      setOpen(true);
    };
    window.addEventListener(OPEN_EDGE_SUPERHUB_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EDGE_SUPERHUB_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const selectedItems = items.filter((item) => selectedIds.includes(item.id));

  const pushText = async (raw: string, toastMsg = "已收入 AI 超级中转站") => {
    const text = raw.trim();
    if (!text) return;
    setBusy(true);
    try {
      await clipboard.push(text, "ECHO OS", "desktop");
      playSystemSound("pop");
      toast.success(toastMsg);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "暂存失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSyncLocal = async () => {
    let text = draft.trim();
    if (!text && navigator.clipboard?.readText) {
      try {
        text = (await navigator.clipboard.readText()).trim();
      } catch {
        text = "";
      }
    }
    if (!text) {
      toast.info("请先复制内容或直接在下方输入");
      return;
    }
    setDraft("");
    await pushText(text);
  };

  const handleCopy = async (text: string, msg = "已复制到剪贴板") => {
    try {
      await navigator.clipboard.writeText(text);
      playSystemSound("snap");
      toast.success(msg);
    } catch {
      toast.error("当前浏览器限制写入剪贴板");
    }
  };

  const handleCastUrl = async (item: CrossDeviceClipboardItem) => {
    try {
      await dispatchTVCommand("cast.media_url", {
        url: item.text.trim(),
        title: `来自 ${item.sourceDevice || "超级中转站"}`,
      });
      playSystemSound("whoosh");
      toast.success("已甩屏至客厅电视");
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "甩屏失败");
    }
  };

  const pushFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    if (!clipboard.uploadFile) {
      toast.error("当前模式不支持上传文件");
      return;
    }
    setBusy(true);
    try {
      for (const file of files.slice(0, 5)) {
        await clipboard.uploadFile(file, "ECHO OS", "desktop");
      }
      playSystemSound("pop");
      toast.success(
        files.length > 1
          ? `已将 ${Math.min(files.length, 5)} 个文件收入中转站`
          : `已收入文件 ${files[0]?.name ?? ""}`,
      );
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "文件暂存失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRelayOne = (item: CrossDeviceClipboardItem) => {
    setOpen(false);
    playSystemSound("whoosh");
    onRelayToWorkbench({
      title: `超级中转站 · ${item.sourceDevice || "跨端"}`,
      prompt: `请基于我保存在「ECHO AI 超级中转站」的内容进行处理：\n\n${formatSuperHubItemForAI(item)}`,
    });
  };

  const handleBatchCopy = async () => {
    if (!selectedItems.length) return;
    await handleCopy(
      selectedItems.map((item) => formatSuperHubItemForAI(item)).join("\n\n"),
      `已合并复制 ${selectedItems.length} 条素材`,
    );
    setSelectedIds([]);
  };

  const handleBatchRelay = () => {
    if (!selectedItems.length) return;
    const bundle = selectedItems
      .map(
        (item, idx) =>
          `${idx + 1}. [${item.sourceDevice || "跨端"}] ${formatSuperHubItemForAI(item)}`,
      )
      .join("\n\n");
    setOpen(false);
    setSelectedIds([]);
    playSystemSound("whoosh");
    onRelayToWorkbench({
      title: `超级中转站打包 (${selectedItems.length} 条)`,
      prompt: `请整合分析以下从「ECHO AI 超级中转站」打包发送的 ${selectedItems.length} 条内容：\n\n${bundle}`,
    });
  };

  const handleIntentChip = (chip: SuperHubIntentChip) => {
    setOpen(false);
    playSystemSound("chime");
    onRelayToWorkbench({
      title: chip.title,
      prompt: chip.prompt,
    });
    toast.success(`已触发意图「${chip.label}」`);
  };

  const handleBatchIntentMode = (mode: "compare" | "archive_nas") => {
    if (!selectedItems.length) return;
    const payload = buildSuperHubBatchIntent(selectedItems, mode);
    setOpen(false);
    setSelectedIds([]);
    playSystemSound("chime");
    onRelayToWorkbench(payload);
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      void pushFiles(files);
      return;
    }
    const uri = event.dataTransfer?.getData("text/uri-list")?.trim();
    const plain = event.dataTransfer?.getData("text/plain")?.trim();
    const dropped = plain || uri || "";
    if (dropped) {
      void pushText(dropped);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        data-testid="edge-superhub-handle"
        aria-label="展开 AI 超级中转站"
        title="展开 AI 超级中转站 · 拖入文字/链接跨端打包"
        onClick={() => {
          playSystemSound("whoosh");
          setOpen(true);
        }}
        onDragEnter={(event) => {
          event.preventDefault();
          setOpen(true);
          setDragOver(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setOpen(true);
          setDragOver(true);
        }}
        className="echo-glass-specular echo-intent-chip-spring fixed right-0 top-1/2 z-[65] -translate-y-1/2 flex flex-col items-center gap-1.5 rounded-l-2xl border border-r-0 border-white/50 bg-background/78 px-1.5 py-3 text-foreground opacity-90 shadow-xl backdrop-blur-2xl hover:bg-background/92 hover:pl-2.5 hover:pr-2 hover:opacity-100 dark:border-white/18 dark:bg-zinc-900/78 cursor-pointer"
      >
        <span
          aria-hidden
          className="h-5 w-1 rounded-full"
          style={{
            background:
              "linear-gradient(180deg, color-mix(in srgb, var(--echo-wallpaper-accent, #d97706) 72%, white), var(--echo-wallpaper-accent, #d97706))",
          }}
        />
        <PackageIcon
          className="size-3.5"
          style={{ color: "var(--echo-wallpaper-accent, #d97706)" }}
        />
        <span className="text-[9px] font-semibold tracking-wider text-foreground/80 [writing-mode:vertical-rl]">
          中转站
        </span>
        {items.length > 0 && (
          <span
            className="grid min-w-[16px] h-4 place-items-center rounded-full px-1 text-[9px] font-bold text-white shadow-sm"
            style={{ backgroundColor: "var(--echo-wallpaper-accent, #d97706)" }}
          >
            {items.length}
          </span>
        )}
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        aria-label="关闭中转站"
        data-testid="edge-superhub-scrim"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(false);
        }}
        className="fixed inset-0 z-[86] cursor-default bg-black/20 backdrop-blur-[1px]"
      />
      <aside
        data-testid="edge-superhub-drawer"
        aria-label="AI 超级中转站抽屉"
        data-liquid-surface="thick"
        data-desktop-interactive
        onDragOver={(event) => {
          event.preventDefault();
          if (!dragOver) setDragOver(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) {
            setDragOver(false);
          }
        }}
        onDrop={handleDrop}
        className={cn(
          "echo-glass-specular fixed right-3 top-1/2 z-[88] flex max-h-[72vh] w-[364px] max-w-[calc(100vw-24px)] -translate-y-1/2 flex-col rounded-3xl border bg-background/95 p-3.5 shadow-[0_24px_70px_-15px_rgba(0,0,0,0.42)] backdrop-blur-2xl transition-all dark:bg-zinc-950/95",
          dragOver
            ? "echo-superhub-drag-halo border-amber-400 ring-2 ring-amber-400/50"
            : "border-white/35 dark:border-white/15",
        )}
      >
        <div className="mb-2.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 text-white shadow-sm">
                <PackageIcon className="size-3.5" />
              </span>
              <div className="flex min-w-0 items-center gap-1.5">
                <h2 className="whitespace-nowrap text-[12px] font-semibold text-foreground">
                  AI 超级中转站
                </h2>
                {items.length > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-1.5 py-px text-micro font-semibold text-amber-600 dark:text-amber-300">
                    {items.length}
                  </span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <input
                ref={fileInputRef}
                data-testid="edge-superhub-file-input"
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  if (event.target.files?.length) {
                    void pushFiles(event.target.files);
                    event.target.value = "";
                  }
                }}
              />
              <button
                type="button"
                disabled={busy}
                data-testid="edge-superhub-upload-btn"
                title="选择图片或文件暂存（支持直接拖入）"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg bg-black/[0.05] px-2 py-1 text-micro font-medium text-foreground hover:bg-black/[0.09] dark:bg-white/[0.08] cursor-pointer"
              >
                <PaperclipIcon className="size-3" />
                + 文件
              </button>
              <button
                type="button"
                disabled={busy}
                title="同步本机剪贴板"
                onClick={() => void handleSyncLocal()}
                className="inline-flex items-center gap-1 rounded-lg bg-black/[0.05] px-2 py-1 text-micro font-medium text-foreground hover:bg-black/[0.09] dark:bg-white/[0.08] cursor-pointer"
              >
                <ClipboardPasteIcon className="size-3" />
                收入
              </button>
              {items.length > 0 && (
                <button
                  type="button"
                  aria-label="清空中转站"
                  onClick={() => {
                    setSelectedIds([]);
                    void clipboard.clear();
                  }}
                  className="grid size-6 place-items-center rounded-lg text-muted-foreground hover:bg-black/5 hover:text-destructive dark:hover:bg-white/10 cursor-pointer"
                >
                  <Trash2Icon className="size-3" />
                </button>
              )}
              <button
                type="button"
                aria-label="收起中转站"
                onClick={() => setOpen(false)}
                className="grid size-6 place-items-center rounded-lg text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10 cursor-pointer"
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
          </div>
          <p className="text-micro text-muted-foreground">
            拖入碎片暂存 · 多选打包一键喂 AI
          </p>
        </div>

      {dragOver && (
        <div className="mb-2 flex items-center justify-center gap-1.5 rounded-2xl border border-dashed border-amber-400 bg-amber-500/10 py-3 text-micro font-medium text-amber-600 dark:text-amber-300">
          <UploadCloudIcon className="size-4" />
          松手即可暂存到 AI 超级中转站
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        {items.length > 0 ? (
          items.map((item) => {
            const checked = selectedIds.includes(item.id);
            const isOtp = item.kind === "otp" || Boolean(item.otpCode);
            const isImage = item.kind === "image";
            const isFile = item.kind === "file";
            const isUrl =
              !isOtp &&
              !isImage &&
              !isFile &&
              (item.kind === "url" || /^https?:\/\/\S+$/i.test(item.text));
            const sizeText = formatBlobSize(item.sizeBytes);
            const intents = classifySuperHubItemIntents(item);
            return (
              <div
                key={item.id}
                data-testid={`edge-superhub-item-${item.id}`}
                className={cn(
                  "rounded-2xl border p-2.5 transition",
                  checked
                    ? "border-primary/50 bg-primary/[0.08]"
                    : "border-white/25 bg-background/70 dark:border-white/10 dark:bg-white/[0.04]",
                )}
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    aria-label={`选择中转条 ${item.id}`}
                    aria-pressed={checked}
                    onClick={() => toggleSelect(item.id)}
                    className="mt-0.5 shrink-0 text-muted-foreground hover:text-primary cursor-pointer"
                  >
                    {checked ? (
                      <CheckSquareIcon className="size-3.5 text-primary" />
                    ) : (
                      <SquareIcon className="size-3.5" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center justify-between gap-1 text-micro text-muted-foreground">
                      <span className="inline-flex items-center gap-1 truncate">
                        {isOtp && (
                          <KeyRoundIcon className="size-2.5 text-amber-500" />
                        )}
                        {isImage && (
                          <ImageIcon className="size-2.5 text-sky-500" />
                        )}
                        {isFile && (
                          <FileIcon className="size-2.5 text-violet-500" />
                        )}
                        {item.sourceDevice || "跨端"} ·{" "}
                        {isOtp
                          ? "验证码"
                          : isImage
                            ? "图片"
                            : isFile
                              ? "文件"
                              : isUrl
                                ? "链接"
                                : "文本"}
                      </span>
                      <button
                        type="button"
                        aria-label={`移除中转条 ${item.id}`}
                        onClick={() => {
                          setSelectedIds((prev) =>
                            prev.filter((id) => id !== item.id),
                          );
                          void clipboard.remove?.(item.id);
                        }}
                        className="text-muted-foreground hover:text-destructive cursor-pointer"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </div>
                    {isImage && item.blobUrl ? (
                      <div className="space-y-1">
                        <img
                          src={item.blobUrl}
                          alt={item.fileName || item.text}
                          className="max-h-24 w-full rounded-xl border border-white/15 object-cover"
                        />
                        <p className="truncate text-micro text-muted-foreground">
                          {item.fileName || item.text}
                          {sizeText ? ` · ${sizeText}` : ""}
                        </p>
                      </div>
                    ) : isFile ? (
                      <div className="flex items-center gap-2 rounded-xl border border-border/50 bg-muted/35 px-2 py-1.5">
                        <FileIcon className="size-4 shrink-0 text-violet-500" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-micro font-medium text-foreground">
                            {item.fileName || item.text}
                          </p>
                          {sizeText && (
                            <p className="text-micro text-muted-foreground">
                              {sizeText}
                            </p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="line-clamp-2 break-all text-micro leading-relaxed text-foreground">
                        {item.text}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1">
                      {item.blobUrl ? (
                        <a
                          href={`${item.blobUrl}?download=1`}
                          download={item.fileName || "superhub-file"}
                          className="inline-flex items-center gap-1 rounded-lg bg-black/[0.05] px-2 py-0.5 text-micro font-medium text-foreground hover:bg-black/[0.09] dark:bg-white/[0.08]"
                        >
                          <DownloadIcon className="size-2.5" />
                          下载
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopy(
                              item.otpCode || item.text,
                              item.otpCode
                                ? `已复制验证码 ${item.otpCode}`
                                : "已复制",
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-black/[0.05] px-2 py-0.5 text-micro font-medium text-foreground hover:bg-black/[0.09] dark:bg-white/[0.08] cursor-pointer"
                        >
                          <ClipboardCopyIcon className="size-2.5" />
                          {item.otpCode ? `复制 ${item.otpCode}` : "复制"}
                        </button>
                      )}
                      {isUrl && (
                        <button
                          type="button"
                          onClick={() => void handleCastUrl(item)}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-500/12 px-2 py-0.5 text-micro font-medium text-sky-600 hover:bg-sky-500/20 dark:text-sky-300 cursor-pointer"
                        >
                          <TvIcon className="size-2.5" />
                          甩电视
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRelayOne(item)}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg bg-primary/12 px-2 py-0.5 text-micro font-semibold text-primary hover:bg-primary/20 cursor-pointer"
                      >
                        <SparklesIcon className="size-2.5" />
                        喂 AI
                      </button>
                    </div>
                    {intents.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1 border-t border-border/40 pt-1.5">
                        {intents.map((chip) => (
                          <button
                            key={chip.id}
                            type="button"
                            data-testid="superhub-intent-chip"
                            onClick={() => handleIntentChip(chip)}
                            className="echo-intent-chip-spring inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-micro font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 cursor-pointer"
                          >
                            <SparklesIcon className="size-2.5" />
                            {chip.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        ) : (
          <div className="rounded-2xl border border-dashed border-border/70 px-3 py-6 text-center text-micro text-muted-foreground">
            把网页链接、文字拖到这里，或从手机端推送剪贴板/验证码即可自动汇聚
          </div>
        )}
      </div>

      {selectedItems.length > 0 && (
        <div
          data-testid="edge-superhub-batch-bar"
          className="mt-2.5 flex items-center justify-between gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-2.5 py-2"
        >
          <span className="text-micro font-semibold text-primary">
            已选 {selectedItems.length} 条
          </span>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {selectedItems.length >= 2 && (
              <>
                <button
                  type="button"
                  onClick={() => handleBatchIntentMode("compare")}
                  className="echo-intent-chip-spring rounded-xl bg-amber-500/15 px-2 py-1 text-micro font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300 cursor-pointer"
                >
                  对比分析
                </button>
                <button
                  type="button"
                  onClick={() => handleBatchIntentMode("archive_nas")}
                  className="echo-intent-chip-spring rounded-xl bg-sky-500/15 px-2 py-1 text-micro font-semibold text-sky-700 hover:bg-sky-500/25 dark:text-sky-300 cursor-pointer"
                >
                  归档 NAS
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleBatchCopy()}
              className="rounded-xl bg-background/85 px-2.5 py-1 text-micro font-medium text-foreground hover:bg-background cursor-pointer"
            >
              合并复制
            </button>
            <button
              type="button"
              onClick={handleBatchRelay}
              className="rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-2.5 py-1 text-micro font-semibold text-white shadow-sm hover:opacity-90 cursor-pointer"
            >
              打包交给 AI
            </button>
          </div>
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-1.5">
        <input
          type="text"
          aria-label="快速暂存到中转站"
          placeholder="快速暂存文字或链接…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) {
              const value = draft;
              setDraft("");
              void pushText(value);
            }
          }}
          className="min-w-0 flex-1 rounded-xl border border-border/70 bg-background/75 px-2.5 py-1.5 text-micro text-foreground outline-none focus:border-primary"
        />
        <button
          type="button"
          disabled={!draft.trim() || busy}
          aria-label="暂存条目"
          onClick={() => {
            const value = draft;
            setDraft("");
            void pushText(value);
          }}
          className="grid size-7 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 cursor-pointer"
        >
          <SendIcon className="size-3.5" />
        </button>
      </div>
    </aside>
    </>
  );
}
