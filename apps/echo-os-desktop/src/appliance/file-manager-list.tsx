import type { RefObject } from "react";
import {
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  FolderIcon,
  HardDriveIcon,
  Loader2Icon,
  Trash2Icon,
} from "lucide-react";

import { formatSize, type FileEntry, type TrashEntry } from "@/appliance/files";
import {
  FINDER_TARGET_LABELS,
  TrashView,
  type FinderSidebarTarget,
} from "./file-manager-panels";

export function FileListBody({
  showTrash,
  trash,
  busy,
  onRestore,
  onEmpty,
  sidebarTarget,
  onOpenSystemFiles,
  loading,
  fileServiceUnavailable,
  onRefresh,
  onOpenSettings,
  missingFolder,
  onNavigateRoot,
  entries,
  selectedPath,
  selectedRow,
  onSelectPath,
  onNavigateDir,
  onQuickLook,
  onDownload,
  onCopy,
  onDelete,
}: {
  showTrash: boolean;
  trash: TrashEntry[];
  busy: string | null;
  onRestore: (id: string) => void;
  onEmpty: () => void;
  sidebarTarget: FinderSidebarTarget;
  onOpenSystemFiles?: () => void;
  loading: boolean;
  fileServiceUnavailable: boolean;
  onRefresh: () => void;
  onOpenSettings?: () => void;
  missingFolder: string | null;
  onNavigateRoot: () => void;
  entries: FileEntry[];
  selectedPath: string | null;
  selectedRow: RefObject<HTMLLIElement | null>;
  onSelectPath: (path: string) => void;
  onNavigateDir: (path: string) => void;
  onQuickLook: (entry: FileEntry) => void;
  onDownload: (entry: FileEntry) => Promise<void>;
  onCopy: (entry: FileEntry) => Promise<void>;
  onDelete: (entry: FileEntry) => Promise<void>;
}) {
  if (showTrash) {
    return (
      <TrashView
        trash={trash}
        busy={busy}
        onRestore={onRestore}
        onEmpty={onEmpty}
      />
    );
  }
  if (sidebarTarget !== "nas") {
    return (
      <div className="mac-finder-empty mac-finder-local-empty" role="status">
        <FolderIcon
          className="size-14 text-muted-foreground"
          strokeWidth={1.25}
        />
        <strong>{FINDER_TARGET_LABELS[sidebarTarget]}</strong>
        <span>
          此位置由宿主系统管理，当前桌面会话未接入本地文件桥接。
        </span>
        {onOpenSystemFiles && (
          <button
            type="button"
            onClick={onOpenSystemFiles}
            className="mt-3 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-foreground/5"
          >
            打开系统文件
          </button>
        )}
      </div>
    );
  }
  if (loading) {
    return (
      <div className="mac-finder-empty">
        <Loader2Icon className="size-5 animate-spin" />
      </div>
    );
  }
  if (fileServiceUnavailable) {
    return (
      <div className="mac-finder-empty" role="status">
        <HardDriveIcon
          className="size-14 text-muted-foreground"
          strokeWidth={1.25}
        />
        <strong>NAS 文件服务尚未启用</strong>
        <span>完成存储配置后即可浏览、上传和管理此设备上的文件。</span>
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-foreground/5"
          >
            重试连接
          </button>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90"
            >
              打开系统设置
            </button>
          )}
        </div>
      </div>
    );
  }
  if (missingFolder) {
    return (
      <div className="mac-finder-empty" role="status">
        <FolderIcon
          className="size-14 text-muted-foreground"
          strokeWidth={1.25}
        />
        <strong>找不到这个文件夹</strong>
        <span>“{missingFolder}”可能尚未创建，或已被移动。</span>
        <button
          type="button"
          onClick={onNavigateRoot}
          className="mt-3 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-foreground/5"
        >
          返回 NAS
        </button>
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <div className="mac-finder-empty">
        <FolderIcon
          className="size-14 text-muted-foreground"
          strokeWidth={1.25}
        />
        <strong>此文件夹为空</strong>
        <span>拖移文件到此处即可存储在 NAS 中</span>
      </div>
    );
  }

  return (
    <ul className="mac-finder-table">
      <li className="mac-finder-table-head">
        <span>名称</span>
        <span>大小</span>
        <span>种类</span>
      </li>
      {entries.map((entry) => (
        <li
          key={entry.path}
          className="group"
          ref={selectedPath === entry.path ? selectedRow : undefined}
          data-selected={selectedPath === entry.path || undefined}
          style={
            selectedPath === entry.path
              ? { backgroundColor: "rgba(59, 130, 246, 0.16)" }
              : undefined
          }
        >
          <button
            type="button"
            aria-pressed={selectedPath === entry.path}
            onClick={() => onSelectPath(entry.path)}
            onDoubleClick={() => {
              if (entry.kind === "dir") onNavigateDir(entry.path);
              else void onDownload(entry);
            }}
          >
            {entry.kind === "dir" ? (
              <FolderIcon className="text-muted-foreground" />
            ) : (
              <FileIcon className="text-muted-foreground" />
            )}
            <span>{entry.name}</span>
          </button>
          <span>{entry.kind === "file" ? formatSize(entry.size) : "--"}</span>
          <span>{entry.kind === "dir" ? "文件夹" : "文稿"}</span>
          <div className="mac-finder-row-actions">
            {entry.kind === "file" && (
              <button
                type="button"
                onClick={() => {
                  onSelectPath(entry.path);
                  onQuickLook(entry);
                }}
                disabled={busy !== null}
                title="空格键快速预览"
                aria-label={`预览 ${entry.name}`}
              >
                <EyeIcon />
              </button>
            )}
            {entry.kind === "file" && (
              <button
                type="button"
                onClick={() => void onDownload(entry)}
                disabled={busy !== null}
                title="下载"
                aria-label={`下载 ${entry.name}`}
              >
                {busy === `download:${entry.path}` ? (
                  <Loader2Icon className="animate-spin" />
                ) : (
                  <DownloadIcon />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => void onCopy(entry)}
              disabled={busy !== null}
              title="复制副本"
              aria-label={`复制 ${entry.name}`}
            >
              {busy === `copy:${entry.path}` ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <CopyIcon />
              )}
            </button>
            <button
              type="button"
              onClick={() => void onDelete(entry)}
              disabled={busy !== null}
              title="移入回收站"
              aria-label={`删除 ${entry.name}`}
              className="mac-finder-delete"
            >
              {busy === `delete:${entry.path}` ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <Trash2Icon />
              )}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
