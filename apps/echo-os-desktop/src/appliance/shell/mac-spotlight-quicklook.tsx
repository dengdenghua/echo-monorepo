import { XIcon } from "lucide-react";

import type {
  SpotlightFilePreview,
  SpotlightLocalFileItem,
} from "./mac-spotlight-types";

export function SpotlightQuickLookModal({
  file,
  preview,
  loading,
  onOpenFile,
  onClosePreview,
  onCloseSpotlight,
}: {
  file: SpotlightLocalFileItem;
  preview: SpotlightFilePreview | null;
  loading: boolean;
  onOpenFile: (targetPath: string) => void;
  onClosePreview: () => void;
  onCloseSpotlight: () => void;
}) {
  return (
    <div
      data-testid="spotlight-quicklook-modal"
      className="mt-2 rounded-2xl border border-border bg-background/95 p-3 shadow-lg"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/60 pb-2">
        <div className="min-w-0">
          <strong className="block truncate text-xs font-semibold text-foreground">
            {file.name}
          </strong>
          <span className="block truncate text-[10px] text-muted-foreground">
            {file.path}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenFile(file.path);
              onCloseSpotlight();
            }}
            className="rounded-lg bg-core/12 px-2 py-1 text-[11px] font-medium text-core hover:bg-core/20"
          >
            打开文件
          </button>
          <button
            type="button"
            data-testid="spotlight-quicklook-close"
            aria-label="关闭快速预览"
            onClick={onClosePreview}
            className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      </div>
      {loading ? (
        <p className="py-4 text-center text-xs text-muted-foreground">
          正在加载 QuickLook 预览…
        </p>
      ) : preview?.ok === false ? (
        <p className="py-3 text-xs text-breach">
          {preview.error || "无法预览该文件"}
        </p>
      ) : preview?.kind === "text" ? (
        <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-muted/45 p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
          {preview.text || "(空文本)"}
        </pre>
      ) : preview?.kind === "image" && preview.dataUrl ? (
        <div className="flex justify-center rounded-xl bg-muted/30 p-2">
          <img
            src={preview.dataUrl}
            alt={file.name}
            className="max-h-52 max-w-full rounded-lg object-contain"
          />
        </div>
      ) : (
        <p className="py-2 text-xs text-muted-foreground">
          文件大小：{preview?.sizeBytes ?? 0} B ·
          点击右上角“打开文件”使用系统默认应用查看
        </p>
      )}
    </div>
  );
}
