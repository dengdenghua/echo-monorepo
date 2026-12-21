import { useState, type RefObject } from "react";
import {
  AppWindowIcon,
  BotIcon,
  ClipboardIcon,
  Columns2Icon,
  EyeIcon,
  FileTextIcon,
  HardDriveIcon,
  ListChecksIcon,
  SendIcon,
  SparklesIcon,
  ZapIcon,
} from "lucide-react";

import type { InstantDesktopAction } from "@/appliance/intent-actions";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { getBackendBaseURL } from "@/core/config";
import { cn } from "@/lib/utils";
import { MacAppIcon } from "./mac-app-icon";
import { appStatusDescription, type MacShellApp } from "./mac-shell-types";
import type {
  MacSpotlightAgentItem,
  MacSpotlightCommandItem,
  MacSpotlightTaskItem,
  MacSpotlightWindowItem,
  SpotlightClipboardItem,
  SpotlightDriveFileItem,
  SpotlightLocalFileItem,
} from "./mac-spotlight-types";
import type { SpotlightEvalResult } from "./spotlight-evaluator";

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

export function SpotlightResultsList({
  needle,
  trimmedQuery,
  instantAction,
  calcResult,
  matchedWindows,
  matchedCommands,
  matchedAgents,
  filteredApps,
  localFiles,
  driveFiles = [],
  matchedClipboard,
  matchedTasks,
  showAgentFallback,
  hasAnyResults,
  indexByKey,
  clampedActiveIndex,
  activeItemRef,
  onSetActiveIndex,
  onExecuteInstantAction,
  onSubmit,
  onClose,
  onRestoreClipboardEntry,
  onRelayClipboardEntry,
  onOpenLocalFile,
  onOpenQuickLook,
  onOpenDriveQuickLook,
  onSelectDriveFile,
  onSelectAllDriveFiles,
  onDispatchIntent,
}: {
  needle: string;
  trimmedQuery: string;
  instantAction: InstantDesktopAction | null;
  calcResult: SpotlightEvalResult | null;
  matchedWindows: MacSpotlightWindowItem[];
  matchedCommands: MacSpotlightCommandItem[];
  matchedAgents: MacSpotlightAgentItem[];
  filteredApps: MacShellApp[];
  localFiles: SpotlightLocalFileItem[];
  driveFiles?: SpotlightDriveFileItem[];
  matchedClipboard: SpotlightClipboardItem[];
  matchedTasks: MacSpotlightTaskItem[];
  showAgentFallback: boolean;
  hasAnyResults: boolean;
  indexByKey: Map<string, number>;
  clampedActiveIndex: number;
  activeItemRef: RefObject<HTMLButtonElement | null>;
  onSetActiveIndex: (idx: number) => void;
  onExecuteInstantAction?: (action: InstantDesktopAction) => boolean | void;
  onSubmit: () => void;
  onClose: () => void;
  onRestoreClipboardEntry: (text: string) => void;
  onRelayClipboardEntry?: (item: SpotlightClipboardItem) => void;
  onOpenLocalFile: (targetPath: string) => void;
  onOpenQuickLook: (file: SpotlightLocalFileItem) => Promise<void>;
  onOpenDriveQuickLook?: (item: SpotlightDriveFileItem) => Promise<void>;
  onSelectDriveFile?: (item: SpotlightDriveFileItem) => void;
  onSelectAllDriveFiles?: (items: SpotlightDriveFileItem[]) => void;
  onDispatchIntent?: (prompt: string) => void | Promise<unknown>;
}) {
  return (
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
                  if (idx >= 0) onSetActiveIndex(idx);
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
                  if (idx >= 0) onSetActiveIndex(idx);
                }}
                onClick={() => {
                  onRestoreClipboardEntry(calcResult.copyText);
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
                  if (idx >= 0) onSetActiveIndex(idx);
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
                  if (idx >= 0) onSetActiveIndex(idx);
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
                  if (idx >= 0) onSetActiveIndex(idx);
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

      {filteredApps.length > 0 && (
        <>
          <p className="mac-spotlight-heading">
            {needle ? "应用程序" : "常用应用"}
          </p>
          {filteredApps.map((app) => {
            const key = `app:${app.id}`;
            const idx = indexByKey.get(key) ?? -1;
            const isSelected = idx === clampedActiveIndex;
            return (
              <button
                ref={isSelected ? activeItemRef : undefined}
                type="button"
                key={app.id}
                aria-description={appStatusDescription(app)}
                className={cn(
                  "mac-spotlight-result",
                  isSelected && "is-selected",
                )}
                onMouseEnter={() => {
                  if (idx >= 0) onSetActiveIndex(idx);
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
              <div key={key} className="flex min-w-0 items-center gap-1">
                <button
                  ref={isSelected ? activeItemRef : undefined}
                  type="button"
                  data-testid={`spotlight-file-${file.name}`}
                  className={cn(
                    "mac-spotlight-result min-w-0 w-auto flex-1",
                    isSelected && "is-selected",
                  )}
                  onMouseEnter={() => {
                    if (idx >= 0) onSetActiveIndex(idx);
                  }}
                  onClick={() => {
                    onOpenLocalFile(file.path);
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
                    void onOpenQuickLook(file);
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

      {driveFiles.length > 0 && (
        <>
          <div className="flex items-center justify-between gap-2 pr-1">
            <p className="mac-spotlight-heading">企业云盘 · 语义检索</p>
            {driveFiles.length >= 2 && onSelectAllDriveFiles && (
              <button
                type="button"
                data-testid="spotlight-drive-multi-rag"
                onClick={() => {
                  onSelectAllDriveFiles(driveFiles);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/35 bg-indigo-500/12 px-2 py-0.5 text-micro font-medium text-indigo-500 transition hover:bg-indigo-500/20"
              >
                <SparklesIcon className="size-3" aria-hidden />
                <span>多文档联合问答（{driveFiles.length} 份）</span>
              </button>
            )}
          </div>
          {driveFiles.map((item) => {
            const key = `drive:${item.org_id}:${item.space}:${item.scope_id}:${item.rel_path}`;
            const idx = indexByKey.get(key) ?? -1;
            const isSelected = idx === clampedActiveIndex;
            const scorePct =
              typeof item.semantic_score === "number" && item.semantic_score > 0
                ? Math.min(99, Math.round(item.semantic_score * 100))
                : 0;
            const modeLabel =
              item.match_mode === "semantic"
                ? `语义命中${scorePct ? ` · ${scorePct}%` : ""}`
                : item.match_mode === "hybrid"
                  ? `混合 RAG${scorePct ? ` · ${scorePct}%` : ""}`
                  : scorePct
                    ? `企业云盘 · ${scorePct}%`
                    : "企业云盘";
            return (
              <div key={key} className="flex min-w-0 items-center gap-1">
                <button
                  ref={isSelected ? activeItemRef : undefined}
                  type="button"
                  data-testid={`spotlight-drive-${item.file_name}`}
                  className={cn(
                    "mac-spotlight-result min-w-0 w-auto flex-1",
                    isSelected && "is-selected",
                  )}
                  onMouseEnter={() => {
                    if (idx >= 0) onSetActiveIndex(idx);
                  }}
                  onClick={() => {
                    onSelectDriveFile?.(item);
                    onClose();
                  }}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-indigo-400/35 bg-indigo-500/12 text-indigo-500">
                    <HardDriveIcon className="size-5" aria-hidden />
                  </span>
                  <span>
                    <strong>{item.file_name}</strong>
                    <small>
                      {[item.org_name, item.rel_path, item.snippet]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  <span className="mac-result-kind">{modeLabel}</span>
                </button>
                {onOpenDriveQuickLook && (
                  <button
                    type="button"
                    data-testid={`spotlight-drive-preview-${item.file_name}`}
                    aria-label={`快速预览企业云盘 ${item.file_name}`}
                    title="QuickLook 快速预览 (Shift+Space)"
                    onClick={(event) => {
                      event.stopPropagation();
                      void onOpenDriveQuickLook(item);
                    }}
                    className="grid size-9 shrink-0 place-items-center rounded-xl border border-border/60 bg-background/60 text-muted-foreground transition hover:bg-core/12 hover:text-core"
                  >
                    <EyeIcon className="size-4" />
                  </button>
                )}
              </div>
            );
          })}
        </>
      )}

      {matchedClipboard.length > 0 && (
        <div data-testid="spotlight-clipboard-section">
          <p className="mac-spotlight-heading">系统与超级剪贴板</p>
          {matchedClipboard.map((clip) => {
            const key = `clip:${clip.id}`;
            const idx = indexByKey.get(key) ?? -1;
            const isSelected = idx === clampedActiveIndex;
            const sourceLabel =
              clip.source === "cross-device" ? "跨端总线" : "Echo-Shell";
            return (
              <div key={key} className="flex min-w-0 items-center gap-1.5">
                <button
                  ref={isSelected ? activeItemRef : undefined}
                  type="button"
                  data-testid={`spotlight-clip-${clip.id}`}
                  className={cn(
                    "mac-spotlight-result min-w-0 w-auto flex-1",
                    isSelected && "is-selected",
                  )}
                  onMouseEnter={() => {
                    if (idx >= 0) onSetActiveIndex(idx);
                  }}
                  onClick={() => {
                    onRestoreClipboardEntry(clip.text);
                    onClose();
                  }}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-core/25 bg-core/10 text-core">
                    <ClipboardIcon className="size-5" aria-hidden />
                  </span>
                  <span>
                    <strong>{clip.preview}</strong>
                    <small>点击复制 · {sourceLabel}</small>
                  </span>
                  <span className="mac-result-kind">{sourceLabel}</span>
                </button>
                {onRelayClipboardEntry && (
                  <button
                    type="button"
                    data-testid={`spotlight-clip-relay-${clip.id}`}
                    aria-label={`发送剪贴板内容到 Echo 工作台`}
                    title="带入工作台输入框"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRelayClipboardEntry(clip);
                      onClose();
                    }}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-core/30 bg-core/10 px-2.5 text-xs font-medium text-core transition hover:bg-core/20"
                  >
                    <SendIcon className="size-3.5" />
                    发给 Echo
                  </button>
                )}
              </div>
            );
          })}
        </div>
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
                  if (idx >= 0) onSetActiveIndex(idx);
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
            filteredApps.length +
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
                  if (idx >= 0) onSetActiveIndex(idx);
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
  );
}
