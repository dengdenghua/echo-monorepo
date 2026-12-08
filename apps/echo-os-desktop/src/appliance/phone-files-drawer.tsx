import { ArrowDownToLine, FileUp, Files, RefreshCw, X } from "lucide-react";
import type { ExchangeFile } from "./phone-mirror-api";
import { mirrorButtonClass, sizeLabel } from "./phone-mirror-constants";
import { PhoneTransferList } from "./phone-transfer-list";

export function PhoneFilesDrawer({
  deviceId,
  online,
  files,
  totalFiles,
  fileError,
  onClose,
  onStartTransfer,
  onRefreshFiles,
}: {
  deviceId: string;
  online: boolean;
  files: ExchangeFile[];
  totalFiles: number;
  fileError: string;
  onClose: () => void;
  onStartTransfer: (file: File | ExchangeFile, upload: boolean) => void;
  onRefreshFiles: (offset?: number) => Promise<void>;
}) {
  return (
    <aside
      id="phone-files"
      aria-label="文件收发"
      className="absolute inset-y-0 right-0 z-10 w-80 max-w-full overflow-auto border-l border-border bg-card p-4 shadow-xl"
    >
      <div className="flex items-center gap-2 text-sm font-semibold">
        <Files size={17} />
        <span className="flex-1">文件收发</span>
        <button
          className={mirrorButtonClass}
          aria-label="收起文件"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      <p className="mt-2 text-xs leading-6 text-muted-foreground">
        拖入文件发送到手机的 Echo 收发目录。手机上选择文件 → 分享 → Echo
        文件收发，电脑会自动更新列表。
      </p>
      <label
        className={`mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed border-core/30 bg-core/10 p-5 text-xs text-core ${!online ? "opacity-40" : "hover:bg-core/10"}`}
      >
        <FileUp size={24} />
        <span>选择文件或拖到这里</span>
        <span className="text-[12px] text-muted-foreground">
          单文件最大 100 MiB · 校验后完成
        </span>
        <input
          aria-label="发送文件到手机"
          type="file"
          multiple
          className="sr-only"
          disabled={!online}
          onChange={(event) => {
            for (const file of Array.from(event.target.files || []))
              onStartTransfer(file, true);
            event.target.value = "";
          }}
        />
      </label>
      <PhoneTransferList deviceId={deviceId} />
      <div className="mb-3 mt-6 flex items-center justify-between">
        <span className="text-xs font-medium">
          手机收发目录 · {totalFiles} 个文件
        </span>
        <button
          className={mirrorButtonClass}
          disabled={!online}
          aria-label="刷新手机文件"
          onClick={() => void onRefreshFiles()}
        >
          <RefreshCw size={13} />
        </button>
      </div>
      {fileError && (
        <p role="alert" className="mb-3 text-xs text-breach">
          {fileError}
        </p>
      )}
      {!files.length && (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {online ? "目录暂无文件" : "设备连接后显示文件"}
        </p>
      )}
      {files.map((file) => (
        <div
          key={file.name}
          className="flex items-center gap-2 border-b border-border py-3"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs" title={file.name}>
              {file.name}
            </p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              {sizeLabel(file.size)}
            </p>
          </div>
          <button
            className={mirrorButtonClass}
            aria-label={`下载 ${file.name}`}
            disabled={!online}
            onClick={() => void onStartTransfer(file, false)}
          >
            <ArrowDownToLine size={14} />
          </button>
        </div>
      ))}
      {files.length < totalFiles && (
        <button
          className={`${mirrorButtonClass} mt-3`}
          onClick={() => void onRefreshFiles(files.length)}
        >
          加载更多
        </button>
      )}
    </aside>
  );
}
