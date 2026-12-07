import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppWindowIcon,
  BotIcon,
  ClipboardIcon,
  Columns2Icon,
  EyeIcon,
  FileTextIcon,
  ListChecksIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";

interface SpotlightLocalFileItem {
  name: string;
  path: string;
  folder?: string;
  kind?: "file" | "dir";
  matchKind?: "name" | "content";
  snippet?: string;
}

interface SpotlightFilePreview {
  ok?: boolean;
  kind?: "text" | "image" | "meta";
  name?: string;
  path?: string;
  sizeBytes?: number;
  text?: string;
  truncated?: boolean;
  dataUrl?: string;
  error?: string;
}

interface SpotlightClipboardItem {
  id: string;
  text: string;
  preview: string;
  source?: string;
}

import {
  resolveInstantDesktopAction,
  type InstantDesktopAction,
} from "@/appliance/intent-actions";
import { evaluateSpotlightExpression } from "./spotlight-evaluator";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { getBackendBaseURL } from "@/core/config";
import { cn } from "@/lib/utils";
import { MacAppIcon } from "./mac-app-icon";
import type { MacShellApp } from "./mac-shell-types";

export interface MacSpotlightWindowItem {
  id: string;
  title: string;
  subtitle?: string;
  minimized?: boolean;
  focused?: boolean;
  onFocus: () => void;
}

export interface MacSpotlightCommandItem {
  id: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  onRun: () => void;
}

export interface MacSpotlightAgentItem {
  id: string;
  name: string;
  description?: string | null;
  avatarUrl?: string | null;
  onSelect: () => void;
}

export interface MacSpotlightTaskItem {
  id: string;
  title: string;
  statusLabel: string;
  agentName?: string;
  onOpen: () => void;
}

function resolveSpotlightAgentAvatarSrc(url?: string | null): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return withAgentAvatarVersion(trimmed);
  }
  if (trimmed.startsWith("/api/") || trimmed.startsWith("api/")) {
    const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return withAgentAvatarVersion(`${getBackendBaseURL()}${path}`);
  }
  return withAgentAvatarVersion(trimmed);
}

function SpotlightAgentAvatar({
  name,
  avatarUrl,
}: {
  name: string;
  avatarUrl?: string | null;
}) {
  const src = resolveSpotlightAgentAvatarSrc(avatarUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <span className="grid size-10 shrink-0 place-items-center rounded-full border border-border/60 bg-muted text-foreground/80">
        <BotIcon className="size-5" aria-hidden />
      </span>
    );
  }
  return (
    <span className="relative inline-flex size-10 shrink-0 overflow-hidden rounded-full border border-border/60 bg-muted">
      <img
        src={src}
        alt={name}
        className="size-full object-cover"
        decoding="async"
        onError={() => setFailedSrc(src)}
      />
    </span>
  );
}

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
  const [quickLookFile, setQuickLookFile] = useState<SpotlightLocalFileItem | null>(null);
  const [quickLookPreview, setQuickLookPreview] = useState<SpotlightFilePreview | null>(null);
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
      setQuickLookPreview({ ok: true, kind: "meta", name: file.name, path: file.path });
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
        echo?: { clipboard?: { writeText?: (val: string) => Promise<unknown> } };
      }
    ).echo;
    void echo?.clipboard?.writeText?.(text);
    void navigator.clipboard?.writeText?.(text).catch(() => {});
  };

  const navigableEntries = useMemo(() => {
    const entries: Array<{ key: string; run: () => void; previewFile?: SpotlightLocalFileItem }> = [];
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
      entries.push({ key: `clip:${clip.id}`, run: () => restoreClipboardEntry(clip.text) });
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
        <div className="mac-spotlight-results">
          {instantAction && (
            <>
              <p className="mac-spotlight-heading">瞬时直达</p>
              {(() => {
                const idx = indexByKey.get("instant") ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    data-testid="spotlight-instant-result"
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      if (onExecuteInstantAction) {
                        onExecuteInstantAction(instantAction);
                      } else {
                        onSubmit();
                      }
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-amber-400/35 bg-amber-500/15 text-amber-400">
                      <ZapIcon className="size-5" />
                    </span>
                    <span>
                      <strong>{instantAction.label}</strong>
                      <small>零等待瞬时执行 · OS 级控制</small>
                    </span>
                    <span className="mac-result-kind">瞬时直达</span>
                  </button>
                );
              })()}
            </>
          )}

          {calcResult && (
            <>
              <p className="mac-spotlight-heading">
                {calcResult.kind === "unit" ? "单位换算" : "即时计算器"}
              </p>
              {(() => {
                const idx = indexByKey.get("calc") ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    data-testid="spotlight-calc-result"
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      restoreClipboardEntry(calcResult.copyText);
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-core/30 bg-core/12 text-core font-mono text-base font-bold">
                      =
                    </span>
                    <span>
                      <strong>{calcResult.formatted}</strong>
                      <small>
                        {calcResult.expression} · {calcResult.subtitle}
                      </small>
                    </span>
                    <span className="mac-result-kind">
                      {calcResult.kind === "unit" ? "换算" : "计算"}
                    </span>
                  </button>
                );
              })()}
            </>
          )}

          {matchedWindows.length > 0 && (
            <>
              <p className="mac-spotlight-heading">已打开窗口</p>
              {matchedWindows.map((win) => {
                const key = `win:${win.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-window-${win.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      win.onFocus();
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border/60 bg-background/70 text-foreground/85">
                      <AppWindowIcon className="size-5" aria-hidden />
                    </span>
                    <span>
                      <strong>{win.title}</strong>
                      <small>
                        {win.subtitle ||
                          (win.minimized ? "已最小化 · 点击恢复" : "点击聚焦")}
                      </small>
                    </span>
                    <span className="mac-result-kind">
                      {win.focused ? "当前窗口" : "窗口"}
                    </span>
                  </button>
                );
              })}
            </>
          )}

          {matchedCommands.length > 0 && (
            <>
              <p className="mac-spotlight-heading">办公快捷命令</p>
              {matchedCommands.map((cmd) => {
                const key = `cmd:${cmd.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-command-${cmd.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      cmd.onRun();
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
                      <Columns2Icon className="size-5" aria-hidden />
                    </span>
                    <span>
                      <strong>{cmd.label}</strong>
                      <small>{cmd.subtitle || "办公工作区与窗口控制"}</small>
                    </span>
                    <span className="mac-result-kind">
                      {cmd.shortcut || "命令"}
                    </span>
                  </button>
                );
              })}
            </>
          )}

          {matchedAgents.length > 0 && (
            <>
              <p className="mac-spotlight-heading">Agent 团队</p>
              {matchedAgents.map((agent) => {
                const key = `agent:${agent.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-agent-${agent.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      agent.onSelect();
                      onClose();
                    }}
                  >
                    <SpotlightAgentAvatar
                      name={agent.name}
                      avatarUrl={agent.avatarUrl}
                    />
                    <span>
                      <strong>{agent.name}</strong>
                      <small>{agent.description || "在工作台中发起对话"}</small>
                    </span>
                    <span className="mac-result-kind">Agent</span>
                  </button>
                );
              })}
            </>
          )}

          {filtered.length > 0 && (
            <>
              <p className="mac-spotlight-heading">
                {needle ? "应用程序" : "常用应用"}
              </p>
              {filtered.map((app) => {
                const key = `app:${app.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    key={app.id}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      app.onOpen();
                      onClose();
                    }}
                  >
                    <MacAppIcon
                      icon={app.icon}
                      gradient={app.gradient}
                      iconUrl={app.iconUrl}
                      appId={app.id}
                      state={app.iconState ?? (app.running ? "active" : "default")}
                    />
                    <span>
                      <strong>{app.name}</strong>
                      <small>{app.subtitle || "应用程序"}</small>
                    </span>
                    <span className="mac-result-kind">应用程序</span>
                  </button>
                );
              })}
            </>
          )}

          {localFiles.length > 0 && (
            <>
              <p className="mac-spotlight-heading">本机文件</p>
              {localFiles.map((file) => {
                const key = `file:${file.path}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <div key={key} className="flex items-center gap-1">
                    <button
                      ref={isSelected ? activeItemRef : undefined}
                      type="button"
                      data-testid={`spotlight-file-${file.name}`}
                      className={cn(
                        "mac-spotlight-result flex-1",
                        isSelected && "is-selected",
                      )}
                      onMouseEnter={() => {
                        if (idx >= 0) setActiveIndex(idx);
                      }}
                      onClick={() => {
                        openLocalFile(file.path);
                        onClose();
                      }}
                    >
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border/60 bg-background/70 text-foreground/85">
                        <FileTextIcon className="size-5" aria-hidden />
                      </span>
                      <span>
                        <strong>{file.name}</strong>
                        <small>
                          {file.matchKind === "content" && file.snippet
                            ? `${file.folder ? `${file.folder} · ` : ""}${file.snippet}`
                            : file.folder
                              ? `${file.folder} · ${file.path}`
                              : file.path}
                        </small>
                      </span>
                      <span className="mac-result-kind">
                        {file.matchKind === "content"
                          ? "内容命中"
                          : file.kind === "dir"
                            ? "文件夹"
                            : "文件"}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid={`spotlight-preview-btn-${file.name}`}
                      aria-label={`快速预览 ${file.name}`}
                      title="QuickLook 快速预览 (Shift+Space)"
                      onClick={(event) => {
                        event.stopPropagation();
                        void openQuickLook(file);
                      }}
                      className="grid size-9 shrink-0 place-items-center rounded-xl border border-border/60 bg-background/60 text-muted-foreground transition hover:bg-core/12 hover:text-core"
                    >
                      <EyeIcon className="size-4" />
                    </button>
                  </div>
                );
              })}
            </>
          )}

          {matchedClipboard.length > 0 && (
            <>
              <p className="mac-spotlight-heading">剪贴板历史</p>
              {matchedClipboard.map((clip) => {
                const key = `clip:${clip.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-clip-${clip.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      restoreClipboardEntry(clip.text);
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-core/25 bg-core/10 text-core">
                      <ClipboardIcon className="size-5" aria-hidden />
                    </span>
                    <span>
                      <strong>{clip.preview}</strong>
                      <small>点击重新复制到剪贴板</small>
                    </span>
                    <span className="mac-result-kind">剪贴板</span>
                  </button>
                );
              })}
            </>
          )}

          {matchedTasks.length > 0 && (
            <>
              <p className="mac-spotlight-heading">最近任务</p>
              {matchedTasks.map((task) => {
                const key = `task:${task.id}`;
                const idx = indexByKey.get(key) ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    key={key}
                    type="button"
                    data-testid={`spotlight-task-${task.id}`}
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      task.onOpen();
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-core/25 bg-core/10 text-core">
                      <ListChecksIcon className="size-5" aria-hidden />
                    </span>
                    <span>
                      <strong>{task.title}</strong>
                      <small>
                        {[task.agentName, task.statusLabel]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <span className="mac-result-kind">{task.statusLabel}</span>
                  </button>
                );
              })}
            </>
          )}

          {showAgentFallback && (
            <>
              {matchedWindows.length +
                matchedCommands.length +
                matchedAgents.length +
                filtered.length +
                matchedTasks.length >
                0 && <p className="mac-spotlight-heading">智能体直达</p>}
              {(() => {
                const idx = indexByKey.get("agent-fallback") ?? -1;
                const isSelected = idx === clampedActiveIndex;
                return (
                  <button
                    ref={isSelected ? activeItemRef : undefined}
                    type="button"
                    data-testid="spotlight-agent-fallback"
                    className={cn(
                      "mac-spotlight-result",
                      isSelected && "is-selected",
                    )}
                    onMouseEnter={() => {
                      if (idx >= 0) setActiveIndex(idx);
                    }}
                    onClick={() => {
                      void onDispatchIntent?.(trimmedQuery);
                      onClose();
                    }}
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-cyan-400/35 bg-cyan-500/15 text-cyan-400">
                      <SparklesIcon className="size-5" />
                    </span>
                    <span>
                      <strong>交给 Echo 处理：“{trimmedQuery}”</strong>
                      <small>派发至后台智能体执行并实时同步状态</small>
                    </span>
                    <span className="mac-result-kind">AI 意图</span>
                  </button>
                );
              })()}
            </>
          )}

          {!hasAnyResults && (
            <div className="mac-spotlight-empty">没有找到匹配的项目</div>
          )}
        </div>
        <footer className="mac-spotlight-footer">
          <span>↑↓ 导航 · Return 执行 · Shift+Space 预览</span>
          <span>Ctrl+K / Ctrl+Space 呼出全局指挥中心</span>
        </footer>
        {quickLookFile && (
          <div
            data-testid="spotlight-quicklook-modal"
            className="mt-2 rounded-2xl border border-border bg-background/95 p-3 shadow-lg"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/60 pb-2">
              <div className="min-w-0">
                <strong className="block truncate text-xs font-semibold text-foreground">
                  {quickLookFile.name}
                </strong>
                <span className="block truncate text-[10px] text-muted-foreground">
                  {quickLookFile.path}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    openLocalFile(quickLookFile.path);
                    onClose();
                  }}
                  className="rounded-lg bg-core/12 px-2 py-1 text-[11px] font-medium text-core hover:bg-core/20"
                >
                  打开文件
                </button>
                <button
                  type="button"
                  data-testid="spotlight-quicklook-close"
                  aria-label="关闭快速预览"
                  onClick={() => setQuickLookFile(null)}
                  className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-foreground/10"
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            </div>
            {quickLookLoading ? (
              <p className="py-4 text-center text-xs text-muted-foreground">正在加载 QuickLook 预览…</p>
            ) : quickLookPreview?.ok === false ? (
              <p className="py-3 text-xs text-breach">{quickLookPreview.error || "无法预览该文件"}</p>
            ) : quickLookPreview?.kind === "text" ? (
              <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-muted/45 p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
                {quickLookPreview.text || "(空文本)"}
              </pre>
            ) : quickLookPreview?.kind === "image" && quickLookPreview.dataUrl ? (
              <div className="flex justify-center rounded-xl bg-muted/30 p-2">
                <img
                  src={quickLookPreview.dataUrl}
                  alt={quickLookFile.name}
                  className="max-h-52 max-w-full rounded-lg object-contain"
                />
              </div>
            ) : (
              <p className="py-2 text-xs text-muted-foreground">
                文件大小：{quickLookPreview?.sizeBytes ?? 0} B · 点击右上角“打开文件”使用系统默认应用查看
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
