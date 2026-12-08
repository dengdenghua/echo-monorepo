import { useState, type MutableRefObject } from "react";
import {
  AppWindowIcon,
  ChevronRightIcon,
  Clock3Icon,
  DatabaseIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  HardDriveIcon,
  HomeIcon,
  Loader2Icon,
  MessageSquareIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SearchIcon,
  Trash2Icon,
  UploadCloudIcon,
  XIcon,
} from "lucide-react";

import type {
  FileEntry,
  ResumableUploadController,
  TrashEntry,
} from "@/appliance/files";
import type { StorageHit } from "@/appliance/storage";

export type FinderSidebarTarget =
  | "recent"
  | "applications"
  | "home"
  | "desktop"
  | "downloads"
  | "nas";

export const FINDER_TARGET_LABELS: Record<FinderSidebarTarget, string> = {
  recent: "最近使用",
  applications: "应用程序",
  home: "个人",
  desktop: "桌面",
  downloads: "下载",
  nas: "NAS",
};

export type TransferState = {
  kind: "upload" | "download";
  name: string;
  percent: number;
  paused?: boolean;
};

export function siblingCopyPath(entry: FileEntry): string {
  const slash = entry.path.lastIndexOf("/");
  const parent = slash >= 0 ? entry.path.slice(0, slash + 1) : "";
  const name = slash >= 0 ? entry.path.slice(slash + 1) : entry.path;
  if (entry.kind === "dir") return `${parent}${name} 副本`;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return `${parent}${name} 副本`;
  return `${parent}${name.slice(0, dot)} 副本${name.slice(dot)}`;
}

export function Breadcrumb({
  path,
  onNavigate,
}: {
  path: string;
  onNavigate: (p: string) => void;
}) {
  const parts = path ? path.split("/") : [];
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto text-sm">
      <button
        type="button"
        onClick={() => onNavigate("")}
        className="shrink-0 rounded-md px-2 py-0.5 font-medium text-foreground transition hover:bg-foreground/8"
      >
        NAS
      </button>
      {parts.map((part, i) => {
        const sub = parts.slice(0, i + 1).join("/");
        return (
          <span key={sub} className="flex shrink-0 items-center gap-1">
            <ChevronRightIcon className="size-3.5 text-muted-foreground" />
            <button
              type="button"
              onClick={() => onNavigate(sub)}
              className="rounded-md px-2 py-0.5 text-foreground transition hover:bg-foreground/8"
            >
              {part}
            </button>
          </span>
        );
      })}
    </div>
  );
}

export function FinderSidebar({
  sidebarTarget,
  onSelectTarget,
  onOpenSystemFiles,
}: {
  sidebarTarget: FinderSidebarTarget;
  onSelectTarget: (target: FinderSidebarTarget) => void;
  onOpenSystemFiles?: () => void;
}) {
  return (
    <aside className="mac-finder-sidebar">
      {/* 本机位置由宿主系统管理：只有接入系统文件管理器时才列出，
          点进去能打开系统文件；网页会话里只显示 NAS。 */}
      {onOpenSystemFiles && (
        <>
          <p>个人收藏</p>
          <button
            type="button"
            className={sidebarTarget === "recent" ? "is-selected" : ""}
            onClick={() => onSelectTarget("recent")}
          >
            <Clock3Icon className="text-muted-foreground" />
            最近使用
          </button>
          <button
            type="button"
            className={sidebarTarget === "applications" ? "is-selected" : ""}
            onClick={() => onSelectTarget("applications")}
          >
            <AppWindowIcon className="text-muted-foreground" />
            应用程序
          </button>
          <button
            type="button"
            className={sidebarTarget === "home" ? "is-selected" : ""}
            onClick={() => onSelectTarget("home")}
          >
            <HomeIcon className="text-muted-foreground" />
            个人
          </button>
          <button
            type="button"
            className={sidebarTarget === "desktop" ? "is-selected" : ""}
            onClick={() => onSelectTarget("desktop")}
          >
            <FolderIcon className="text-muted-foreground" />
            桌面
          </button>
          <button
            type="button"
            className={sidebarTarget === "downloads" ? "is-selected" : ""}
            onClick={() => onSelectTarget("downloads")}
          >
            <DownloadIcon className="text-muted-foreground" />
            下载
          </button>
        </>
      )}
      <p>位置</p>
      {onOpenSystemFiles && (
        <button type="button" onClick={onOpenSystemFiles}>
          <HardDriveIcon />
          Echo HD
        </button>
      )}
      <button
        type="button"
        className={sidebarTarget === "nas" ? "is-selected" : ""}
        onClick={() => onSelectTarget("nas")}
      >
        <DatabaseIcon />
        NAS
      </button>
    </aside>
  );
}

export function TransferBanner({
  transfer,
  setTransfer,
  uploadControlRef,
  downloadAbortRef,
}: {
  transfer: TransferState;
  setTransfer: React.Dispatch<React.SetStateAction<TransferState | null>>;
  uploadControlRef: MutableRefObject<ResumableUploadController | null>;
  downloadAbortRef: MutableRefObject<AbortController | null>;
}) {
  return (
    <div className="mac-finder-transfer" role="status">
      {transfer.kind === "upload" ? <UploadCloudIcon /> : <DownloadIcon />}
      <span>
        {transfer.kind === "upload" ? "正在上传" : "正在下载"} · {transfer.name}
      </span>
      <div className="mac-finder-transfer-progress">
        <i style={{ width: `${transfer.percent}%` }} />
      </div>
      <strong>{transfer.percent > 0 ? `${transfer.percent}%` : "…"}</strong>
      {transfer.kind === "upload" && (
        <div className="mac-finder-transfer-actions">
          <button
            type="button"
            className="rounded-md p-1 text-muted-foreground hover:bg-foreground/8"
            aria-label={transfer.paused ? "继续上传" : "暂停上传"}
            onClick={() => {
              const control = uploadControlRef.current;
              if (!control) return;
              if (control.isPaused) control.resume();
              else control.pause();
              setTransfer((current) =>
                current ? { ...current, paused: control.isPaused } : current,
              );
            }}
          >
            {transfer.paused ? (
              <PlayIcon className="size-3.5" />
            ) : (
              <PauseIcon className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            className="rounded-md p-1 text-muted-foreground hover:bg-breach/10 hover:text-breach"
            aria-label="取消上传"
            onClick={() => uploadControlRef.current?.cancel()}
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      )}
      {transfer.kind === "download" && (
        <div className="mac-finder-transfer-actions">
          <button
            type="button"
            className="rounded-md p-1 text-muted-foreground hover:bg-breach/10 hover:text-breach"
            aria-label="取消下载"
            onClick={() => downloadAbortRef.current?.abort()}
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function AiDocPanel({
  query,
  onQueryChange,
  loading,
  results,
  onSearch,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  loading: boolean;
  results: {
    answer?: string;
    hits: StorageHit[];
    unavailable: boolean;
    message?: string;
  } | null;
  onSearch: (q: string, mode: "search" | "answer") => Promise<void>;
}) {
  const [mode, setMode] = useState<"search" | "answer">("search");
  return (
    <div className="border-b border-foreground/20 bg-background/60 px-5 py-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <SearchIcon className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && query.trim() && !loading) {
                void onSearch(query.trim(), mode);
              }
            }}
            placeholder="问我关于你文档库的问题…"
            className="h-8 w-full rounded-lg border border-border bg-card pl-8 pr-3 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-core/30"
          />
        </div>
        <button
          type="button"
          onClick={() => setMode(mode === "search" ? "answer" : "search")}
          className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition hover:bg-background"
          title={mode === "search" ? "切换为智能回答" : "切换为仅检索"}
        >
          {mode === "search" ? "检索" : "回答"}
        </button>
        <button
          type="button"
          disabled={!query.trim() || loading}
          onClick={() => void onSearch(query.trim(), mode)}
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-50"
        >
          {loading ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <MessageSquareIcon className="size-3.5" />
          )}
          {loading ? "思考中…" : mode === "search" ? "检索" : "问答"}
        </button>
      </div>

      {results && (
        <div className="mt-3 space-y-2">
          {results.unavailable && (
            <div className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
              {results.message ||
                "本地文档库未运行。请先启动 Echo Storage 服务。"}
            </div>
          )}
          {results.answer && (
            <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs leading-relaxed text-foreground">
              <span className="mb-1 block text-[12px] font-medium text-muted-foreground">
                回答
              </span>
              {results.answer}
            </div>
          )}
          {results.hits.length > 0 && (
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-card p-2">
              <div className="mb-1 text-[12px] font-medium text-muted-foreground">
                {results.answer ? "引用来源" : "检索结果"}
              </div>
              <ul className="space-y-1.5">
                {results.hits.map((hit, i) => (
                  <li
                    key={`${hit.path}-${i}`}
                    className="rounded-md bg-background px-2 py-1.5 text-xs"
                  >
                    <div className="font-medium text-foreground">
                      {hit.title || hit.path}
                    </div>
                    {hit.snippet && (
                      <div className="mt-0.5 line-clamp-2 text-muted-foreground">
                        {hit.snippet}
                      </div>
                    )}
                    {hit.path && (
                      <div className="mt-0.5 text-[12px] text-muted-foreground">
                        {hit.path}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!results.unavailable &&
            results.hits.length === 0 &&
            !results.answer && (
              <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
                未找到相关文档。
              </div>
            )}
        </div>
      )}
    </div>
  );
}

export function TrashView({
  trash,
  busy,
  onRestore,
  onEmpty,
}: {
  trash: TrashEntry[];
  busy: string | null;
  onRestore: (id: string) => void;
  onEmpty: () => void;
}) {
  if (trash.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        回收站是空的
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {trash.length} 项 · 恢复回原位置,或永久删除
        </p>
        <button
          type="button"
          onClick={onEmpty}
          disabled={busy === "__empty__"}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-breach px-2.5 text-xs font-medium text-primary-foreground transition hover:bg-breach disabled:opacity-50"
        >
          {busy === "__empty__" ? (
            <Loader2Icon className="size-3 animate-spin" />
          ) : (
            <Trash2Icon className="size-3" />
          )}
          清空回收站
        </button>
      </div>
      <ul className="grid grid-cols-1 gap-1">
        {trash.map((entry) => (
          <li
            key={entry.id}
            className="flex items-center gap-3 rounded-xl px-3 py-2 transition hover:bg-foreground/5"
          >
            {entry.kind === "dir" ? (
              <FolderIcon className="size-5 shrink-0 text-muted-foreground" />
            ) : (
              <FileIcon className="size-5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 truncate text-sm">
              {entry.name}
              <span className="ml-2 text-xs text-muted-foreground">
                {entry.original}
              </span>
            </span>
            <button
              type="button"
              onClick={() => onRestore(entry.id)}
              disabled={busy === entry.id}
              title="恢复"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-card px-2 text-xs text-muted-foreground transition hover:bg-background disabled:opacity-50"
            >
              {busy === entry.id ? (
                <Loader2Icon className="size-3 animate-spin" />
              ) : (
                <RotateCcwIcon className="size-3" />
              )}
              恢复
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
