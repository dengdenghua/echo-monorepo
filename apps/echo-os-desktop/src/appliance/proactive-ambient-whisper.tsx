"use client";

import {
  PencilLineIcon,
  RefreshCwIcon,
  SparklesIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";

import type { DesktopTheme } from "@/appliance/intent-desktop-surface";
import type { ProactiveWhisper } from "@/appliance/proactive-ambient-engine";
import { cn } from "@/lib/utils";

export function ProactiveAmbientWhisper({
  whisper,
  theme = "theme-glass",
  refreshing = false,
  onExecute,
  onEdit,
  onDismiss,
  onRefreshInsights,
}: {
  whisper: ProactiveWhisper | null;
  theme?: DesktopTheme;
  refreshing?: boolean;
  onExecute: (whisper: ProactiveWhisper) => void;
  onEdit: (whisper: ProactiveWhisper) => void;
  onDismiss: (whisper: ProactiveWhisper) => void;
  onRefreshInsights?: () => void;
}) {
  if (!whisper) return null;

  return (
    <aside
      data-testid="proactive-ambient-whisper"
      data-desktop-interactive
      aria-label="主动环境智能提案"
      className={cn(
        "mt-2.5 flex w-full max-w-2xl items-center justify-between gap-2 rounded-2xl border px-3 py-1.5 text-left backdrop-blur-2xl transition-all",
        theme === "theme-white"
          ? "border-white/70 bg-white/58 text-foreground shadow-[0_8px_22px_-10px_rgba(12,28,52,0.12)]"
          : "border-white/14 bg-card/66 text-foreground shadow-[0_12px_28px_-14px_rgba(0,0,0,0.48)]",
      )}
    >
      <div
        className="flex min-w-0 flex-1 items-center gap-2"
        title={`${whisper.eyebrow} · ${whisper.title} — ${whisper.detail}`}
      >
        <span className="flex size-2 shrink-0 rounded-full bg-cyan-400 animate-pulse" />
        <span className="hidden shrink-0 items-center gap-1 rounded-full bg-core/10 px-2 py-0.5 text-[10.5px] font-medium text-cyan-700 sm:inline-flex dark:text-cyan-300">
          <SparklesIcon className="size-3 shrink-0" aria-hidden />
          <span>{whisper.eyebrow}</span>
        </span>
        <span className="min-w-0 truncate text-xs font-semibold text-foreground">
          {whisper.title}
        </span>
        {whisper.detail && (
          <span className="hidden min-w-0 truncate text-[11px] text-muted-foreground md:inline">
            · {whisper.detail}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          data-testid="proactive-whisper-execute"
          onClick={() => onExecute(whisper)}
          className="inline-flex items-center gap-1 rounded-full border border-core/35 bg-core/12 px-2.5 py-1 text-[11px] font-semibold text-core transition-colors hover:bg-core/20 dark:border-cyan-400/35 dark:bg-cyan-400/15 dark:text-cyan-200"
        >
          <ZapIcon className="size-3" aria-hidden />
          <span>{whisper.actionLabel}</span>
        </button>
        <button
          type="button"
          data-testid="proactive-whisper-edit"
          onClick={() => onEdit(whisper)}
          className="inline-flex items-center gap-1 rounded-full border border-border/80 px-2 py-1 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-foreground/[0.06]"
        >
          <PencilLineIcon className="size-3" aria-hidden />
          <span>微调</span>
        </button>
        {onRefreshInsights && (
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefreshInsights}
            aria-label="刷新主动洞察"
            title="根据最近真实活动生成新提案"
            className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-45"
          >
            <RefreshCwIcon
              className={cn("size-3.5", refreshing && "animate-spin")}
            />
          </button>
        )}
        <button
          type="button"
          data-testid="proactive-whisper-dismiss"
          onClick={() => onDismiss(whisper)}
          aria-label="12 小时内不再提醒此提案"
          title="12 小时内暂不提醒"
          className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
    </aside>
  );
}
