import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";

import {
  resolveInstantDesktopAction,
  type InstantDesktopAction,
} from "@/appliance/intent-actions";
import { SpotlightQuickLookModal } from "./mac-spotlight-quicklook";
import { SpotlightResultsList } from "./mac-spotlight-results";
import type {
  MacSpotlightAgentItem,
  MacSpotlightCommandItem,
  MacSpotlightTaskItem,
  MacSpotlightWindowItem,
  SpotlightClipboardItem,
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
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const trimmedQuery = query.trim();
  const needle = trimmedQuery.toLowerCase();
  const [localFiles, setLocalFiles] = useState<SpotlightLocalFileItem[]>([]);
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
    if (!echo?.clipboard?.getHistory) return;
    let cancelled = false;
    void echo.clipboard
      .getHistory()
      .then((items) => {
        if (!cancelled && Array.isArray(items)) setClipHistory(items);
      })
      .catch(() => {});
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
    if (!needle) return clipHistory.slice(0, 3);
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
  };

  const navigableEntries = useMemo(() => {
    const entries: Array<{
      key: string;
      run: () => void;
      previewFile?: SpotlightLocalFileItem;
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
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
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
          onOpenLocalFile={openLocalFile}
          onOpenQuickLook={openQuickLook}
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
