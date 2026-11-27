/**
 * The 环境 and 上下文 sections of the chat header's status menu
 * (workspace-context-menu.tsx): where this conversation runs, how full the
 * model context is, and manual compression with its progress.
 */
import { CheckIcon, CopyIcon, Loader2Icon, MinimizeIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  ContextUsageDetails,
  compactTokenCount,
  contextUsage,
  type ContextWindowSegment,
} from "@/components/workspace/chat-input-box/context-usage-details";
import {
  shortenPath,
  WorkLocationIcon,
} from "@/components/workspace/work-location-picker";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { WorkLocation } from "@/core/execution/work-location";
import { useI18n } from "@/core/i18n/hooks";
import { sessionStatusCopy } from "@/core/i18n/locales/session-status";
import type { ExecutionEngine } from "@/core/realtime/execution-policy";
import { cn } from "@/lib/utils";

/** Usage at which the auto-compaction line turns amber. */
const AUTO_COMPACT_HINT_PERCENT = 75;

/** The runtime compacts on its own at about 90% of the window
 * (runtime/memory/threads/compaction.compaction_trigger_tokens). */
const AUTO_COMPACT_AT = 0.9;

/** CompactionPolicy.keep_recent as wired in
 * runtime/platform/ui/_app_routers_extra.py: these turns always stay verbatim,
 * so a shorter thread has nothing to fold. */
export const KEEP_RECENT_TURNS = 12;

const ENGINE_NAMES: Record<ExecutionEngine, string> = {
  echo: "Echo",
  codex: "Codex",
  opencode: "OpenCode",
  codebuddy: "CodeBuddy",
  antigravity: "Antigravity CLI (AGY)",
  dsh: "DeepSeek Harness (DSH)",
  acp: "ACP Harness",
  gemini: "Google Gemini",
};

/** What the page knows about the model context (use-thread-timeline.tsx). */
export interface SessionContextStatus {
  contextTokens: number;
  maxContextTokens: number;
  contextSegments: ContextWindowSegment[];
  isCompressingContext: boolean;
  onCompressContext?: () => void | Promise<void>;
  /** ``null`` while the model is chosen per turn (自动). */
  modelLabel: string | null;
  /** User turns so far; compression needs more than KEEP_RECENT_TURNS. */
  turnCount: number;
  /** The total comes from the measured request, not a text estimate. */
  measured: boolean;
}

export interface SessionEnvironment {
  workLocation: WorkLocation;
  /** The conversation's folder; empty means the personal space. */
  folder: string;
  engine: ExecutionEngine;
  modelLabel: string | null;
}

function useElapsedSeconds(running: boolean): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    setSeconds(0);
    const startedAt = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [running]);
  return seconds;
}

function formatModelDisplay(
  engine: ExecutionEngine,
  modelLabel: string | null,
  autoLabel: string,
): string {
  if (!modelLabel) return autoLabel;
  const prefix = `${engine}/`;
  if (modelLabel.toLowerCase().startsWith(prefix)) {
    return modelLabel.slice(prefix.length) || modelLabel;
  }
  return modelLabel;
}

function CopyFolderButton({
  folder,
  copyLabel,
  copiedLabel,
}: {
  folder: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const label = copied ? copiedLabel : copyLabel;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void navigator.clipboard?.writeText(folder);
        setCopied(true);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {copied ? (
        <CheckIcon className="size-3 text-core" aria-hidden="true" />
      ) : (
        <CopyIcon className="size-3" aria-hidden="true" />
      )}
    </button>
  );
}

function EnvironmentRow({
  label,
  value,
  hint,
  icon,
  mono = false,
  trailing,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: ReactNode;
  mono?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-2 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        className="flex min-w-0 items-center gap-1.5 text-foreground"
        title={hint ?? value}
      >
        {icon}
        <span className={cn("truncate", mono && "font-mono text-xs")}>
          {value}
        </span>
        {trailing}
      </span>
    </div>
  );
}

function locationName(location: WorkLocation, localLabel: string): string {
  if (location.kind === "node") {
    const node = location.label || location.node_id;
    const space = location.workspace_name ?? location.workspace_id;
    return space ? `${node} · ${space}` : node;
  }
  if (location.kind === "remote") {
    return location.label || (location.transport === "wsl" ? "WSL" : "SSH");
  }
  return localLabel;
}

export function SessionEnvironmentRows({
  environment,
}: {
  environment: SessionEnvironment;
}) {
  const { t, locale } = useI18n();
  const copy = sessionStatusCopy(locale);
  const { workLocation, folder, engine, modelLabel } = environment;
  const location = locationName(workLocation, t.workLocation.local);
  const folderDisplay = folder ? shortenPath(folder) : t.codeMode.personalSpace;
  return (
    <div className="space-y-0.5 rounded-xl bg-muted/40 px-2 py-1.5">
      <EnvironmentRow
        label={copy.workspace}
        value={`${location} · ${folderDisplay}`}
        hint={folder ? `${location} · ${folder}` : `${location} · ${t.codeMode.personalSpace}`}
        icon={
          <WorkLocationIcon
            location={workLocation}
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        }
        trailing={
          folder ? (
            <CopyFolderButton
              folder={folder}
              copyLabel={copy.copyPath}
              copiedLabel={copy.pathCopied}
            />
          ) : null
        }
      />
      <EnvironmentRow label={copy.engine} value={ENGINE_NAMES[engine]} />
      <EnvironmentRow
        label={copy.model}
        value={formatModelDisplay(engine, modelLabel, copy.autoModel)}
        hint={modelLabel ?? copy.autoModel}
        mono={Boolean(modelLabel)}
      />
    </div>
  );
}

export function SessionContextSection({
  status,
  inMenu = true,
}: {
  status: SessionContextStatus;
  inMenu?: boolean;
}) {
  const { locale } = useI18n();
  const copy = sessionStatusCopy(locale);
  const {
    contextTokens,
    maxContextTokens,
    contextSegments,
    isCompressingContext,
    onCompressContext,
    turnCount,
  } = status;
  const elapsed = useElapsedSeconds(isCompressingContext);
  const tooFewTurns = turnCount <= KEEP_RECENT_TURNS;
  const { percentage } = contextUsage(contextTokens, maxContextTokens);
  const untilAutoCompact = Math.max(
    0,
    Math.round(maxContextTokens * AUTO_COMPACT_AT) - contextTokens,
  );
  const compressDisabled =
    isCompressingContext || tooFewTurns || contextTokens <= 0;
  const compressTitle = tooFewTurns
    ? copy.compressAfterTurns(KEEP_RECENT_TURNS)
    : copy.compressHint;
  const compressClass = cn(
    "inline-flex h-6.5 shrink-0 items-center gap-1 rounded-lg border px-1.5 text-xs transition-colors focus:bg-muted",
    tooFewTurns && !isCompressingContext
      ? "border-border/60 font-normal text-muted-foreground"
      : "border-border-default bg-background font-medium text-foreground shadow-2xs hover:bg-muted",
    inMenu
      ? "data-[disabled]:opacity-60"
      : "disabled:cursor-not-allowed disabled:opacity-60",
  );
  const compressContent = (
    <>
      {isCompressingContext ? (
        <Loader2Icon
          className="size-3.5 animate-spin"
          aria-hidden="true"
        />
      ) : (
        <MinimizeIcon className="size-3.5" aria-hidden="true" />
      )}
      {isCompressingContext ? copy.compressing(elapsed) : copy.compress}
    </>
  );
  return (
    <div className="px-1" data-testid="session-status-context">
      <ContextUsageDetails
        contextTokens={contextTokens}
        maxContextTokens={maxContextTokens}
        segments={contextSegments}
        showHeader={false}
        showBreakdown={contextSegments.length > 1}
      />
      {/* How much room is left, beside the action that makes more. */}
      <div className="mt-2 flex min-h-7 flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <span
          data-testid="session-status-auto-compact"
          className={cn(
            "min-w-0 truncate text-xs",
            percentage >= AUTO_COMPACT_HINT_PERCENT
              ? "text-warning"
              : "text-muted-foreground",
          )}
        >
          {untilAutoCompact > 0
            ? copy.untilAutoCompact(compactTokenCount(untilAutoCompact))
            : copy.autoCompactSoon}
        </span>
        {onCompressContext ? (
          inMenu ? (
            // A menu item, so arrow keys reach it; it keeps the menu open so the
            // progress stays in view.
            <DropdownMenuItem
              data-testid="session-status-compress"
              onSelect={(event) => {
                event.preventDefault();
                void onCompressContext();
              }}
              disabled={compressDisabled}
              aria-busy={isCompressingContext}
              title={compressTitle}
              className={compressClass}
            >
              {compressContent}
            </DropdownMenuItem>
          ) : (
            <button
              type="button"
              data-testid="session-status-compress"
              onClick={() => void onCompressContext()}
              disabled={compressDisabled}
              aria-busy={isCompressingContext}
              title={compressTitle}
              className={compressClass}
            >
              {compressContent}
            </button>
          )
        ) : null}
      </div>
      {onCompressContext && tooFewTurns && !isCompressingContext ? (
        <p className="mt-1 text-xs text-muted-foreground/85">
          {copy.compressProgressTurns(turnCount, KEEP_RECENT_TURNS)}
        </p>
      ) : null}
    </div>
  );
}
