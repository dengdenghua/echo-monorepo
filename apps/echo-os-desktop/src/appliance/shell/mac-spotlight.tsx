import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";
import { toast } from "sonner";

import { fetchCrossDeviceClipboard } from "@/appliance/super-device-clipboard";
import {
  resolveInstantDesktopAction,
  type InstantDesktopAction,
} from "@/appliance/intent-actions";
import {
  previewOrgDriveFile,
  searchAllOrgDriveFiles,
} from "@/core/organizations/api";
import { formatDriveReferenceMention } from "@/core/organizations/drive-mention";
import { SpotlightQuickLookModal } from "./mac-spotlight-quicklook";
import { SpotlightResultsList } from "./mac-spotlight-results";
import type {
  MacSpotlightAgentItem,
  MacSpotlightCommandItem,
  MacSpotlightTaskItem,
  MacSpotlightWindowItem,
  SpotlightClipboardItem,
  SpotlightDriveFileItem,
  SpotlightFilePreview,
  SpotlightLocalFileItem,
} from "./mac-spotlight-types";
import type { MacShellApp } from "./mac-shell-types";
import { evaluateSpotlightExpression } from "./spotlight-evaluator";

export type {
  MacSpotlightAgentItem,
  MacSpotlightCommandItem,
  MacSpotlightTaskItem,
  MacSpotlightWindowItem,
};

export function MacSpotlight({
  open,
  query,
  apps,
  windows = [],
  quickCommands = [],
  agents = [],
  recentTasks = [],
  onQueryChange,
  onClose,
  onSubmit,
  onExecuteInstantAction,
  onDispatchIntent,
  onSelectDriveFile,
  onSelectAllDriveFiles,
  onRelayClipboardItem,
}: {
  open: boolean;
  query: string;
  apps: MacShellApp[];
  windows?: MacSpotlightWindowItem[];
  quickCommands?: MacSpotlightCommandItem[];
  agents?: MacSpotlightAgentItem[];
  recentTasks?: MacSpotlightTaskItem[];
  onQueryChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  onExecuteInstantAction?: (action: InstantDesktopAction) => boolean | void;
  onDispatchIntent?: (prompt: string) => void | Promise<unknown>;
  onSelectDriveFile?: (item: SpotlightDriveFileItem) => void;
  onSelectAllDriveFiles?: (items: SpotlightDriveFileItem[]) => void;
  onRelayClipboardItem?: (item: SpotlightClipboardItem) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLowerCase();
  const [localFiles, setLocalFiles] = useState<SpotlightLocalFileItem[]>([]);
  const [driveFiles, setDriveFiles] = useState<SpotlightDriveFileItem[]>([]);
  const [clipHistory, setClipHistory] = useState<SpotlightClipboardItem[]>([]);
  const [quickLookFile, setQuickLookFile] =
    useState<SpotlightLocalFileItem | null>(null);
  const [quickLookPreview, setQuickLookPreview] =
    useState<SpotlightFilePreview | null>(null);
  const [quickLookLoading, setQuickLookLoading] = useState(false);

  const openQuickLook = async (file: SpotlightLocalFileItem) => {
    setQuickLookFile(file);
    setQuickLookPreview(null);
    const readFilePreview = (
      window as unknown as {
        echo?: {
          desktop?: {
            readFilePreview?: (targetPath: string) => Promise<SpotlightFilePreview>;
          };
        };
      }
    ).echo?.desktop?.readFilePreview;
    if (!readFilePreview) {
      setQuickLookPreview({
        ok: true,
        kind: "meta",
        name: file.name,
        path: file.path,
      });
      return;
    }
    setQuickLookLoading(true);
    try {
      const res = await readFilePreview(file.path);
      setQuickLookPreview(res);
    } catch (err) {
      setQuickLookPreview({
        ok: false,
        error: err instanceof Error ? err.message : "预览读取失败",
      });
    } finally {
      setQuickLookLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setQuickLookFile(null);
      setQuickLookPreview(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !quickLookFile) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setQuickLookFile(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, quickLookFile]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const echo = (
      window as unknown as {
        echo?: {
          clipboard?: { getHistory?: () => Promise<SpotlightClipboardItem[]> };
        };
      }
    ).echo;
    let cancelled = false;
    void Promise.allSettled([
      echo?.clipboard?.getHistory ? echo.clipboard.getHistory() : Promise.resolve([]),
      fetchCrossDeviceClipboard().catch(() => null),
    ]).then(([nativeRes, busRes]) => {
      if (cancelled) return;
      const merged: SpotlightClipboardItem[] = [];
      const seenText = new Set<string>();
      const pushUnique = (item: SpotlightClipboardItem) => {
        const norm = item.text.trim();
        if (!norm || seenText.has(norm)) return;
        seenText.add(norm);
        merged.push(item);
      };
      if (nativeRes.status === "fulfilled" && Array.isArray(nativeRes.value)) {
        for (const entry of nativeRes.value) {
          pushUnique({
            id: entry.id,
            text: entry.text,
            preview: entry.preview || entry.text.slice(0, 120),
            source: entry.source || "echo-shell",
            updatedAt: entry.updatedAt,
          });
        }
      }
      if (busRes.status === "fulfilled" && busRes.value && Array.isArray(busRes.value.items)) {
        for (const entry of busRes.value.items) {
          const text = String(entry.text || entry.fileName || "").trim();
          if (!text) continue;
          pushUnique({
            id: `bus-${entry.id}`,
            text,
            preview: text.replace(/\s+/g, " ").slice(0, 120),
            source: "cross-device",
            updatedAt: entry.updatedAt,
          });
        }
      }
      setClipHistory(merged.slice(0, 6));
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !trimmedQuery || typeof window === "undefined") {
      setLocalFiles([]);
      return;
    }
    const echo = (
      window as unknown as {
        echo?: {
          desktop?: {
            searchFiles?: (
              q: string,
              opts?: { limit?: number; includeContent?: boolean },
            ) => Promise<SpotlightLocalFileItem[]>;
          };
        };
      }
    ).echo;
    if (!echo?.desktop?.searchFiles) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void echo.desktop
        ?.searchFiles?.(trimmedQuery, { limit: 8, includeContent: true })
        .then((items) => {
          if (!cancelled && Array.isArray(items)) setLocalFiles(items);
        })
        .catch(() => {});
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, trimmedQuery]);

  const instantAction = useMemo(
    () => (trimmedQuery ? resolveInstantDesktopAction(trimmedQuery) : null),
    [trimmedQuery],
  );
  const calcResult = useMemo(
    () => (trimmedQuery ? evaluateSpotlightExpression(trimmedQuery) : null),
    [trimmedQuery],
  );
  const matchedWindows = useMemo(() => {
    if (!needle) return windows.slice(0, 4);
    return windows
      .filter((win) =>
        `${win.title} ${win.subtitle ?? ""}`.toLowerCase().includes(needle),
      )
      .slice(0, 5);
  }, [needle, windows]);
  const matchedCommands = useMemo(() => {
    if (!needle) return quickCommands.slice(0, 5);
    return quickCommands
      .filter((cmd) =>
        `${cmd.label} ${cmd.subtitle ?? ""} ${cmd.keywords ?? ""} ${cmd.shortcut ?? ""}`
          .toLowerCase()
          .includes(needle),
      )
      .slice(0, 6);
  }, [needle, quickCommands]);
  const matchedAgents = useMemo(() => {
    if (!needle) return agents.slice(0, 4);
    return agents
      .filter((agent) =>
        `${agent.id} ${agent.name} ${agent.description ?? ""}`
          .toLowerCase()
          .includes(needle),
      )
      .slice(0, 5);
  }, [agents, needle]);
  const filtered = useMemo(() => {
    if (!needle) return apps.slice(0, 5);
    return apps
      .filter((app) =>
        `${app.name} ${app.subtitle ?? ""}`.toLowerCase().includes(needle),
      )
      .slice(0, 6);
  }, [apps, needle]);
  const matchedTasks = useMemo(() => {
    if (!needle) return recentTasks.slice(0, 3);
    return recentTasks
      .filter((task) =>
        `${task.title} ${task.agentName ?? ""} ${task.statusLabel}`
          .toLowerCase()
          .includes(needle),
      )
      .slice(0, 5);
  }, [needle, recentTasks]);
  const matchedClipboard = useMemo(() => {
    if (!needle || needle === "剪贴板" || needle === "clipboard" || needle === "cb") {
      return clipHistory.slice(0, 4);
    }
    return clipHistory
      .filter((item) => item.text.toLowerCase().includes(needle))
      .slice(0, 4);
  }, [clipHistory, needle]);
  const showAgentFallback = Boolean(
    trimmedQuery.length >= 2 && onDispatchIntent,
  );

  const openLocalFile = (targetPath: string) => {
    const echo = (
      window as unknown as {
        echo?: { desktop?: { openItem?: (path: string) => Promise<unknown> } };
      }
    ).echo;
    void echo?.desktop?.openItem?.(targetPath);
  };

  const restoreClipboardEntry = (text: string) => {
    const echo = (
      window as unknown as {
        echo?: {
          clipboard?: { writeText?: (val: string) => Promise<unknown> };
        };
      }
    ).echo;
    void echo?.clipboard?.writeText?.(text);
    void navigator.clipboard?.writeText?.(text).catch(() => {});
    toast.success("已复制到剪贴板");
  };

  const openDriveQuickLook = async (item: SpotlightDriveFileItem) => {
    setQuickLookFile({
      name: item.file_name,
      path: `${item.org_name || "企业云盘"} / ${item.rel_path}`,
    });
    setQuickLookPreview(null);
    setQuickLookLoading(true);
    try {
      const res = await previewOrgDriveFile(item.org_id, {
        drive_id: item.drive_id,
        space: item.space,
        scope_id: item.scope_id,
        path: item.rel_path,
      });
      setQuickLookPreview({
        ok: true,
        kind: res.kind === "text" ? "text" : "meta",
        name: res.name,
        path: res.path,
        sizeBytes: res.size,
        text: res.content,
        truncated: res.truncated,
      });
    } catch (err) {
      setQuickLookPreview({
        ok: false,
        error: err instanceof Error ? err.message : "预览读取失败",
      });
    } finally {
      setQuickLookLoading(false);
    }
  };

  useEffect(() => {
    if (!open || trimmedQuery.length < 2) {
      setDriveFiles([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchAllOrgDriveFiles(
        { q: trimmedQuery, mode: "hybrid", limit: 6 },
        controller.signal,
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          const hits = Array.isArray(res?.hits) ? res.hits : [];
          setDriveFiles(
            hits.map((h) => ({
              org_id: h.org_id || "",
              org_name: h.org_name || "",
              drive_id: h.drive_id || "builtin",
              space: h.space,
              scope_id: h.scope_id || "",
              rel_path: h.rel_path,
              file_name: h.file_name,
              snippet: h.snippet || "",
              match_mode: h.match_mode,
              semantic_score: h.semantic_score,
              local_root: h.local_root,
            })),
          );
        })
        .catch(() => {
          if (!controller.signal.aborted) setDriveFiles([]);
        });
    }, 140);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, trimmedQuery]);

  const navigableEntries = useMemo(() => {
    const entries: Array<{
      key: string;
      run: () => void;
      previewFile?: SpotlightLocalFileItem;
      previewDriveFile?: SpotlightDriveFileItem;
    }> = [];
    if (instantAction) {
      entries.push({
        key: "instant",
        run: () => {
          if (onExecuteInstantAction) {
            onExecuteInstantAction(instantAction);
          } else {
            onSubmit();
          }
        },
      });
    }
    if (calcResult) {
      entries.push({
        key: "calc",
        run: () => restoreClipboardEntry(calcResult.copyText),
      });
    }
    for (const win of matchedWindows) {
      entries.push({ key: `win:${win.id}`, run: win.onFocus });
    }
    for (const cmd of matchedCommands) {
      entries.push({ key: `cmd:${cmd.id}`, run: cmd.onRun });
    }
    for (const agent of matchedAgents) {
      entries.push({ key: `agent:${agent.id}`, run: agent.onSelect });
    }
    for (const app of filtered) {
      entries.push({ key: `app:${app.id}`, run: app.onOpen });
    }
    for (const file of localFiles) {
      entries.push({
        key: `file:${file.path}`,
        run: () => openLocalFile(file.path),
        previewFile: file,
      });
    }
    for (const dfile of driveFiles) {
      entries.push({
        key: `drive:${dfile.org_id}:${dfile.space}:${dfile.scope_id}:${dfile.rel_path}`,
        run: () => {
          if (onSelectDriveFile) {
            onSelectDriveFile(dfile);
          } else {
            const refTag = formatDriveReferenceMention(
              {
                org_id: dfile.org_id,
                drive_id: dfile.drive_id,
                space: dfile.space,
                scope_id: dfile.scope_id,
                path: dfile.rel_path,
              },
              dfile.file_name,
            );
            void onDispatchIntent?.(
              `请读取并分析企业云盘文件 ${refTag} 「${dfile.rel_path}」，提炼核心要点与可执行建议。`,
            );
          }
        },
        previewDriveFile: dfile,
      });
    }
    for (const clip of matchedClipboard) {
      entries.push({
        key: `clip:${clip.id}`,
        run: () => restoreClipboardEntry(clip.text),
      });
    }
    for (const task of matchedTasks) {
      entries.push({ key: `task:${task.id}`, run: task.onOpen });
    }
    if (showAgentFallback) {
      entries.push({
        key: "agent-fallback",
        run: () => {
          void onDispatchIntent?.(trimmedQuery);
        },
      });
    }
    return entries;
  }, [
    calcResult,
    driveFiles,
    filtered,
    instantAction,
    localFiles,
    matchedAgents,
    matchedClipboard,
    matchedCommands,
    matchedTasks,
    matchedWindows,
    onDispatchIntent,
    onExecuteInstantAction,
    onSelectDriveFile,
    onSubmit,
    showAgentFallback,
    trimmedQuery,
  ]);

  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    setActiveIndex(0);
  }, [open, trimmedQuery]);

  const clampedActiveIndex =
    navigableEntries.length > 0
      ? Math.min(activeIndex, navigableEntries.length - 1)
      : -1;

  const indexByKey = useMemo(
    () => new Map(navigableEntries.map((entry, idx) => [entry.key, idx])),
    [navigableEntries],
  );

  useEffect(() => {
    if (!open || clampedActiveIndex < 0) return;
    activeItemRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [clampedActiveIndex, open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;
  const hasAnyResults = navigableEntries.length > 0;

  return (
    <div
      className="mac-overlay mac-spotlight-overlay"
      data-desktop-interactive
      onPointerDown={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="全局指挥中心"
        data-testid="spotlight-command-hub"
        className="mac-spotlight"
        data-liquid-surface="thick"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="mac-spotlight-input-row">
          <SearchIcon className="mac-spotlight-search-icon" />
          <input
            ref={inputRef}
            aria-label="搜索应用、系统指令或任务"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") {
                if (quickLookFile) {
                  event.preventDefault();
                  event.stopPropagation();
                  setQuickLookFile(null);
                  return;
                }
                onClose();
                return;
              }
              if (
                quickLookFile &&
                (event.key === " " || event.code === "Space")
              ) {
                event.preventDefault();
                setQuickLookFile(null);
                return;
              }
              if (
                (event.key === " " || event.code === "Space") &&
                (event.shiftKey || event.ctrlKey)
              ) {
                const activeEntry =
                  clampedActiveIndex >= 0
                    ? navigableEntries[clampedActiveIndex]
                    : undefined;
                if (activeEntry?.previewFile) {
                  event.preventDefault();
                  void openQuickLook(activeEntry.previewFile);
                  return;
                }
                if (activeEntry?.previewDriveFile) {
                  event.preventDefault();
                  void openDriveQuickLook(activeEntry.previewDriveFile);
                  return;
                }
              }
              if (event.key === "ArrowDown") {
                if (navigableEntries.length === 0) return;
                event.preventDefault();
                setActiveIndex((prev) => (prev + 1) % navigableEntries.length);
                return;
              }
              if (event.key === "ArrowUp") {
                if (navigableEntries.length === 0) return;
                event.preventDefault();
                setActiveIndex(
                  (prev) =>
                    (prev - 1 + navigableEntries.length) %
                    navigableEntries.length,
                );
                return;
              }
              if (event.key === "Enter") {
                const activeEntry =
                  clampedActiveIndex >= 0
                    ? navigableEntries[clampedActiveIndex]
                    : undefined;
                if (activeEntry) {
                  event.preventDefault();
                  activeEntry.run();
                  onClose();
                  return;
                }
                onSubmit();
              }
            }}
            placeholder="搜索应用、系统指令或直接交代 Echo 任务…"
            className="mac-spotlight-input"
          />
          <kbd className="mac-keycap">esc</kbd>
        </div>

        <SpotlightResultsList
          needle={needle}
          trimmedQuery={trimmedQuery}
          instantAction={instantAction}
          calcResult={calcResult}
          matchedWindows={matchedWindows}
          matchedCommands={matchedCommands}
          matchedAgents={matchedAgents}
          filteredApps={filtered}
          localFiles={localFiles}
          driveFiles={driveFiles}
          matchedClipboard={matchedClipboard}
          matchedTasks={matchedTasks}
          showAgentFallback={showAgentFallback}
          hasAnyResults={hasAnyResults}
          indexByKey={indexByKey}
          clampedActiveIndex={clampedActiveIndex}
          activeItemRef={activeItemRef}
          onSetActiveIndex={setActiveIndex}
          onExecuteInstantAction={onExecuteInstantAction}
          onSubmit={onSubmit}
          onClose={onClose}
          onRestoreClipboardEntry={restoreClipboardEntry}
          onRelayClipboardEntry={onRelayClipboardItem}
          onOpenLocalFile={openLocalFile}
          onOpenQuickLook={openQuickLook}
          onOpenDriveQuickLook={openDriveQuickLook}
          onSelectDriveFile={(item) => {
            if (onSelectDriveFile) {
              onSelectDriveFile(item);
            } else {
              const refTag = formatDriveReferenceMention(
                {
                  org_id: item.org_id,
                  drive_id: item.drive_id,
                  space: item.space,
                  scope_id: item.scope_id,
                  path: item.rel_path,
                },
                item.file_name,
              );
              void onDispatchIntent?.(
                `请读取并分析企业云盘文件 ${refTag} 「${item.rel_path}」，提炼核心要点与可执行建议。`,
              );
            }
          }}
          onSelectAllDriveFiles={(items) => {
            if (onSelectAllDriveFiles) {
              onSelectAllDriveFiles(items);
              return;
            }
            const tags = items
              .map((item) =>
                formatDriveReferenceMention(
                  {
                    org_id: item.org_id,
                    drive_id: item.drive_id,
                    space: item.space,
                    scope_id: item.scope_id,
                    path: item.rel_path,
                  },
                  item.file_name,
                ),
              )
              .join("、");
            void onDispatchIntent?.(
              `请跨文档综合分析以下企业云盘资料：${tags}，提取共性结论、冲突点与可执行建议。`,
            );
          }}
          onDispatchIntent={onDispatchIntent}
        />

        <footer className="mac-spotlight-footer">
          <span>↑↓ 导航 · Return 执行 · Shift+Space 预览</span>
          <span>Ctrl+K / Ctrl+Space 呼出全局指挥中心</span>
        </footer>

        {quickLookFile && (
          <SpotlightQuickLookModal
            file={quickLookFile}
            preview={quickLookPreview}
            loading={quickLookLoading}
            onOpenFile={openLocalFile}
            onClosePreview={() => setQuickLookFile(null)}
            onCloseSpotlight={onClose}
          />
        )}
      </section>
    </div>
  );
}
