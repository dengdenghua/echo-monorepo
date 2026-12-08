/**
 * Echo OS NAS 文件管理器(原生路线)。
 *
 * 浏览宿主存储、拖放上传、下载/复制、删除→回收站、回收站恢复/清空。
 * 删除一律走回收站(硬约束),物理删除仅"清空回收站"一条显式路径。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  DatabaseIcon,
  FolderIcon,
  FolderSyncIcon,
  Grid2X2Icon,
  Link2Icon,
  ListIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  Trash2Icon,
  UploadCloudIcon,
} from "lucide-react";

import {
  copyEntry,
  downloadFile,
  emptyTrash,
  FileServiceUnavailableError,
  FolderNotFoundError,
  listDir,
  listTrash,
  restoreTrash,
  trashEntry,
  uploadFile,
  ResumableUploadController,
  type FileEntry,
  type TrashEntry,
} from "@/appliance/files";
import { requestHighRiskApproval } from "@/appliance/approval";
import { resolveAgentAppUrl } from "@/appliance/agent-workspace";
import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import { FileOrganizationPanel } from "@/appliance/file-organization-panel";
import { FileSharePanel } from "@/appliance/file-share-panel";
import { LocalTimeMachineBar } from "@/appliance/local-time-machine-bar";
import { revealFileRequest } from "@/appliance/desktop-actions";
import type { DesktopAgentContext } from "./desktop-agent-context";
import {
  SystemAppTrafficLights,
  useInSystemAppWindow,
} from "@/appliance/system-app-window";
import { cn } from "@/lib/utils";
import {
  answerStorage,
  searchStorage,
  type StorageHit,
} from "@/appliance/storage";
import { FileListBody } from "./file-manager-list";
import {
  AiDocPanel,
  Breadcrumb,
  FINDER_TARGET_LABELS,
  FinderSidebar,
  siblingCopyPath,
  TransferBanner,
  type FinderSidebarTarget,
  type TransferState,
} from "./file-manager-panels";
import { QuickLookModal, useFileQuickLook } from "./file-manager-quicklook";

export function FileManager({
  openRequest,
  initialShowTrash = false,
  onAskAgent,
  onClose,
  onOpenSettings,
  onOpenSystemFiles,
}: {
  openRequest?: { path: string; selectedPath?: string } | null;
  initialShowTrash?: boolean;
  onAskAgent?: (context: DesktopAgentContext) => void;
  onClose: () => void;
  onOpenSettings?: () => void;
  onOpenSystemFiles?: () => void;
}) {
  const inWindow = useInSystemAppWindow();
  const finderRootRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryRequest = useRef(0);
  const uploadControlRef = useRef<ResumableUploadController | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const [path, setPath] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const selectedRow = useRef<HTMLLIElement>(null);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileServiceUnavailable, setFileServiceUnavailable] = useState(false);
  const [missingFolder, setMissingFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [transfer, setTransfer] = useState<TransferState | null>(null);
  const [showTrash, setShowTrash] = useState(initialShowTrash);
  const [sidebarTarget, setSidebarTarget] =
    useState<FinderSidebarTarget>("nas");
  const [trash, setTrash] = useState<TrashEntry[]>([]);
  const [emptyApprovalOpen, setEmptyApprovalOpen] = useState(false);
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [organizationPath, setOrganizationPath] = useState<string | null>(null);
  const [showSharePanel, setShowSharePanel] = useState(false);
  const [aiQuery, setAiQuery] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResults, setAiResults] = useState<{
    answer?: string;
    hits: StorageHit[];
    unavailable: boolean;
    message?: string;
  } | null>(null);

  useEffect(() => {
    if (!openRequest) return;
    setPath(openRequest.path);
    setSelectedPath(openRequest.selectedPath ?? null);
    setOrganizationPath(null);
    setSidebarTarget("nas");
    setShowTrash(false);
  }, [openRequest]);

  useEffect(() => {
    selectedRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [entries, selectedPath]);

  useEffect(() => {
    if (initialShowTrash) {
      setShowTrash(true);
      setSidebarTarget("nas");
      // 文件窗口常驻：上一个目录的读取错误不能带进回收站视图。
      setError(null);
    }
  }, [initialShowTrash]);

  const quickLook = useFileQuickLook({
    entries,
    selectedPath,
    setSelectedPath,
    showSharePanel,
    organizationPath,
    emptyApprovalOpen,
    showTrash,
    isNasTarget: sidebarTarget === "nas",
    finderRootRef,
  });

  const refresh = useCallback(() => {
    const request = ++directoryRequest.current;
    setLoading(true);
    setError(null);
    setMissingFolder(null);
    listDir(path)
      .then((r) => {
        if (request !== directoryRequest.current) return;
        setEntries(r.entries);
        setFileServiceUnavailable(false);
      })
      .catch((e) => {
        if (request !== directoryRequest.current) return;
        if (e instanceof FolderNotFoundError) {
          setEntries([]);
          setFileServiceUnavailable(false);
          setMissingFolder(e.path);
          return;
        }
        if (e instanceof FileServiceUnavailableError) {
          setEntries([]);
          setFileServiceUnavailable(true);
          return;
        }
        setFileServiceUnavailable(false);
        setError(e instanceof Error ? e.message : "读取失败");
      })
      .finally(() => {
        if (request === directoryRequest.current) setLoading(false);
      });
  }, [path]);

  useEffect(() => {
    if (!showTrash && sidebarTarget === "nas") refresh();
    return () => {
      directoryRequest.current += 1;
    };
  }, [refresh, showTrash, sidebarTarget, openRequest]);

  const selectSidebarTarget = (target: FinderSidebarTarget) => {
    setSidebarTarget(target);
    setShowTrash(false);
    setPath("");
    setEntries([]);
    setError(null);
    setFileServiceUnavailable(false);
  };

  const refreshTrash = useCallback(() => {
    listTrash()
      .then((r) => setTrash(r.entries))
      .catch(() => setTrash([]));
  }, []);

  useEffect(() => {
    if (showTrash) refreshTrash();
  }, [showTrash, refreshTrash]);

  const onDelete = async (entry: FileEntry) => {
    setBusy(`delete:${entry.path}`);
    try {
      await trashEntry(entry.path);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "删除失败");
    } finally {
      setBusy(null);
    }
  };

  const onUpload = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || showTrash || fileServiceUnavailable) return;
      setError(null);
      const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
      let completedBytes = 0;
      const control = new ResumableUploadController();
      uploadControlRef.current = control;
      try {
        for (const file of files) {
          setTransfer({ kind: "upload", name: file.name, percent: 0 });
          await uploadFile(
            path,
            file,
            (progress) => {
              const currentBytes = progress.total > 0 ? progress.loaded : 0;
              const percent =
                totalBytes > 0
                  ? Math.round(
                      ((completedBytes + currentBytes) / totalBytes) * 100,
                    )
                  : progress.percent;
              setTransfer((current) => ({
                kind: "upload",
                name: file.name,
                percent: Math.min(100, percent),
                paused: current?.paused,
              }));
            },
            { control },
          );
          completedBytes += file.size;
        }
        refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "上传失败");
      } finally {
        uploadControlRef.current = null;
        setTransfer(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [fileServiceUnavailable, path, refresh, showTrash],
  );

  const onDownload = async (entry: FileEntry) => {
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setBusy(`download:${entry.path}`);
    setError(null);
    setTransfer({ kind: "download", name: entry.name, percent: 0 });
    try {
      await downloadFile(
        entry.path,
        entry.name,
        (progress) => {
          setTransfer({
            kind: "download",
            name: entry.name,
            percent: progress.percent,
          });
        },
        { signal: controller.signal },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "下载失败");
    } finally {
      downloadAbortRef.current = null;
      setBusy(null);
      setTransfer(null);
    }
  };

  const onCopy = async (entry: FileEntry) => {
    setBusy(`copy:${entry.path}`);
    setError(null);
    try {
      await copyEntry(entry.path, siblingCopyPath(entry));
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "复制失败");
    } finally {
      setBusy(null);
    }
  };

  const onRestore = async (id: string) => {
    setBusy(id);
    try {
      await restoreTrash(id);
      refreshTrash();
    } finally {
      setBusy(null);
    }
  };

  const onEmpty = () => setEmptyApprovalOpen(true);

  const confirmEmpty = async (password: string) => {
    setBusy("__empty__");
    try {
      const approval = await requestHighRiskApproval(
        "files.trash.empty",
        "recycle-bin",
        password,
      );
      await emptyTrash(approval.approvalToken);
      refreshTrash();
      setEmptyApprovalOpen(false);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      ref={finderRootRef}
      className={inWindow ? "relative size-full" : "absolute inset-0 z-[70]"}
      data-desktop-interactive
    >
      {!inWindow && (
        <button
          type="button"
          className="absolute inset-0 bg-transparent"
          onClick={onClose}
          aria-label="关闭文件管理器"
        />
      )}
      <section
        aria-label={inWindow ? "文件" : undefined}
        className={cn("mac-finder-window", inWindow && "is-in-window")}
        data-liquid-surface={inWindow ? undefined : "ultra-thick"}
      >
        <header className="mac-finder-toolbar">
          <div className="mac-finder-traffic">
            <button
              type="button"
              onClick={() => setShowSharePanel(true)}
              disabled={
                showTrash ||
                sidebarTarget !== "nas" ||
                entries.find((entry) => entry.path === selectedPath)?.kind !==
                  "file"
              }
              aria-label="分享所选文件"
              title="创建或管理外部分享链接"
            >
              <Link2Icon />
            </button>
            {/* 窗口形态由系统提供红绿灯。 */}
            {!inWindow && (
              <SystemAppTrafficLights closeLabel="关闭" onClose={onClose} />
            )}
          </div>
          <div className="mac-finder-navigation">
            <button
              type="button"
              onClick={() => setPath("")}
              disabled={!path || showTrash || sidebarTarget !== "nas"}
              aria-label="后退"
            >
              <ArrowLeftIcon />
            </button>
            <button type="button" disabled aria-label="前进">
              <ArrowRightIcon />
            </button>
          </div>
          <div className="mac-finder-location">
            {showTrash ? (
              <h2>
                <Trash2Icon />
                回收站
              </h2>
            ) : sidebarTarget === "nas" ? (
              <Breadcrumb path={path} onNavigate={setPath} />
            ) : (
              <h2>
                <FolderIcon />
                {FINDER_TARGET_LABELS[sidebarTarget]}
              </h2>
            )}
          </div>
          <div className="mac-finder-actions">
            <button
              type="button"
              aria-label="整理此目录"
              title="按年月整理此目录的发票"
              disabled={
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable ||
                loading ||
                busy !== null
              }
              onClick={() => setOrganizationPath(path)}
            >
              <FolderSyncIcon />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable ||
                transfer?.kind === "upload"
              }
              aria-label="上传文件"
              title="上传文件"
            >
              <UploadCloudIcon />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(event) =>
                void onUpload(Array.from(event.currentTarget.files ?? []))
              }
            />
            <span className="mac-finder-toolbar-divider" aria-hidden="true" />
            <button type="button" aria-label="图标显示">
              <Grid2X2Icon />
            </button>
            <button type="button" aria-label="列表显示" className="is-active">
              <ListIcon />
            </button>
            <span className="mac-finder-toolbar-divider" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                if (!onAskAgent) {
                  setShowAiPanel((value) => !value);
                  return;
                }
                const selected = entries.find(
                  (entry) => entry.path === selectedPath,
                );
                onAskAgent({
                  app: "files",
                  kind:
                    selected?.kind === "dir" || !selected
                      ? "directory"
                      : "file",
                  path: selected?.path ?? path,
                });
              }}
              disabled={
                !!onAskAgent &&
                (showTrash ||
                  sidebarTarget !== "nas" ||
                  fileServiceUnavailable ||
                  loading)
              }
              className={showAiPanel ? "is-active" : ""}
              aria-label={onAskAgent ? "交给 Agent" : "AI 问答"}
              title={onAskAgent ? "将选中对象或当前目录交给 Agent" : "AI 问答"}
            >
              <MessageSquareIcon />
            </button>
            <button
              type="button"
              onClick={() =>
                window.open(
                  resolveAgentAppUrl("/workspace/storage"),
                  "_blank",
                  "noopener,noreferrer",
                )
              }
              aria-label="文件管家"
              title="在文件管家中管理文档库"
            >
              <DatabaseIcon />
            </button>
            <button
              type="button"
              onClick={() => {
                setSidebarTarget("nas");
                setPath("");
                setError(null);
                setShowTrash((value) => !value);
              }}
              className={showTrash ? "is-active" : ""}
              aria-label={showTrash ? "返回文件" : "回收站"}
            >
              <Trash2Icon />
            </button>
            <button type="button" aria-label="更多">
              <MoreHorizontalIcon />
            </button>
          </div>
        </header>

        <div className="mac-finder-main">
          <FinderSidebar
            sidebarTarget={sidebarTarget}
            onSelectTarget={selectSidebarTarget}
            onOpenSystemFiles={onOpenSystemFiles}
          />

          <div
            className="mac-finder-content"
            onDragOver={(event) => {
              if (
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable
              )
                return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              setDragActive(true);
            }}
            onDragLeave={(event) => {
              const next = event.relatedTarget;
              if (
                !(next instanceof Node) ||
                !event.currentTarget.contains(next)
              ) {
                setDragActive(false);
              }
            }}
            onDrop={(event) => {
              if (
                showTrash ||
                sidebarTarget !== "nas" ||
                fileServiceUnavailable
              )
                return;
              event.preventDefault();
              setDragActive(false);
              void onUpload(Array.from(event.dataTransfer.files));
            }}
          >
            {showAiPanel && (
              <AiDocPanel
                query={aiQuery}
                onQueryChange={setAiQuery}
                loading={aiLoading}
                results={aiResults}
                onSearch={async (q, mode) => {
                  setAiLoading(true);
                  setAiResults(null);
                  try {
                    if (mode === "answer") {
                      const r = await answerStorage(q);
                      setAiResults({
                        answer: r.answer,
                        hits: r.citations || [],
                        unavailable: !r.available,
                        message: r.error,
                      });
                    } else {
                      const r = await searchStorage(q);
                      setAiResults({
                        hits: r.hits,
                        unavailable: !r.available,
                        message: r.message || r.error,
                      });
                    }
                  } finally {
                    setAiLoading(false);
                  }
                }}
              />
            )}

            {error && <div className="mac-finder-error">{error}</div>}

            {transfer && (
              <TransferBanner
                transfer={transfer}
                setTransfer={setTransfer}
                uploadControlRef={uploadControlRef}
                downloadAbortRef={downloadAbortRef}
              />
            )}

            <div
              className={`mac-finder-list${dragActive ? " is-drop-target" : ""}`}
            >
              <FileListBody
                showTrash={showTrash}
                trash={trash}
                busy={busy}
                onRestore={onRestore}
                onEmpty={onEmpty}
                sidebarTarget={sidebarTarget}
                onOpenSystemFiles={onOpenSystemFiles}
                loading={loading}
                fileServiceUnavailable={fileServiceUnavailable}
                onRefresh={refresh}
                onOpenSettings={onOpenSettings}
                missingFolder={missingFolder}
                onNavigateRoot={() => setPath("")}
                entries={entries}
                selectedPath={selectedPath}
                selectedRow={selectedRow}
                onSelectPath={setSelectedPath}
                onNavigateDir={setPath}
                onQuickLook={quickLook.setQuickLookEntry}
                onDownload={onDownload}
                onCopy={onCopy}
                onDelete={onDelete}
              />
              {dragActive && (
                <div className="mac-finder-drop-overlay">
                  <UploadCloudIcon />
                  <strong>松开以上传到 {path || "NAS"}</strong>
                  <span>重名文件不会被覆盖</span>
                </div>
              )}
            </div>
            <LocalTimeMachineBar />
            <footer className="mac-finder-status">
              {sidebarTarget !== "nas"
                ? "本地位置"
                : fileServiceUnavailable
                  ? "NAS 服务未连接"
                  : showTrash
                    ? `${trash.length} 个项目`
                    : `${entries.length} 个项目`}
              <span>
                {sidebarTarget !== "nas"
                  ? "等待系统文件桥接"
                  : fileServiceUnavailable
                    ? "等待配置"
                    : "本地安全存储"}
              </span>
            </footer>
          </div>
        </div>
      </section>
      <HighRiskApprovalDialog
        open={emptyApprovalOpen}
        title="永久清空回收站？"
        description={`将永久删除回收站中的 ${trash.length} 个项目，此操作无法撤销。`}
        targetLabel="回收站 · 物理删除"
        confirmLabel="永久删除"
        destructive
        onCancel={() => setEmptyApprovalOpen(false)}
        onConfirm={confirmEmpty}
      />
      {organizationPath !== null && (
        <FileOrganizationPanel
          key={organizationPath}
          path={organizationPath}
          onClose={() => setOrganizationPath(null)}
          onChanged={refresh}
          onReveal={(target) => {
            const request = revealFileRequest(target);
            if (!request) return;
            setOrganizationPath(null);
            setShowTrash(false);
            setSidebarTarget("nas");
            setSelectedPath(request.selectedPath);
            if (request.path === path) refresh();
            else setPath(request.path);
          }}
        />
      )}
      {showSharePanel && (
        <FileSharePanel
          selected={
            entries.find((entry) => entry.path === selectedPath) ?? null
          }
          onClose={() => setShowSharePanel(false)}
        />
      )}
      {quickLook.quickLookEntry && (
        <QuickLookModal
          entry={quickLook.quickLookEntry}
          loading={quickLook.quickLookLoading}
          error={quickLook.quickLookError}
          text={quickLook.quickLookText}
          objectUrl={quickLook.quickLookObjectUrl}
          onClose={() => quickLook.setQuickLookEntry(null)}
          onDownload={onDownload}
        />
      )}
    </div>
  );
}
