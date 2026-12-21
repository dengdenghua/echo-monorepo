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
        <span
          className="flex size-2 shrink-0 rounded-full animate-pulse"
          style={{ backgroundColor: "var(--echo-wallpaper-accent, #22d3ee)" }}
        />
        <span
          className="hidden shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-micro font-medium sm:inline-flex"
          style={{
            backgroundColor:
              "color-mix(in srgb, var(--echo-wallpaper-accent, #0ea5e9) 14%, transparent)",
            color:
              "color-mix(in srgb, var(--echo-wallpaper-accent, #0369a1) 88%, var(--foreground))",
          }}
        >
          <SparklesIcon className="size-3 shrink-0" aria-hidden />
          <span>{whisper.eyebrow.replace(/^主动感知\s*·\s*/, "") || whisper.eyebrow}</span>
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
          {whisper.title}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          data-testid="proactive-whisper-execute"
          onClick={() => onExecute(whisper)}
          style={{
            borderColor:
              "color-mix(in srgb, var(--echo-wallpaper-accent, #0ea5e9) 38%, transparent)",
            backgroundColor:
              "color-mix(in srgb, var(--echo-wallpaper-accent, #0ea5e9) 15%, transparent)",
            color:
              "color-mix(in srgb, var(--echo-wallpaper-accent, #0369a1) 90%, var(--foreground))",
          }}
          className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-micro font-semibold transition-opacity hover:opacity-85"
        >
          <ZapIcon className="size-3" aria-hidden />
          <span>{whisper.actionLabel}</span>
        </button>
        <button
          type="button"
          data-testid="proactive-whisper-edit"
          onClick={() => onEdit(whisper)}
          className="inline-flex items-center gap-1 rounded-full border border-border/80 px-2 py-1 text-micro font-medium text-foreground/85 transition-colors hover:bg-foreground/[0.06]"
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
