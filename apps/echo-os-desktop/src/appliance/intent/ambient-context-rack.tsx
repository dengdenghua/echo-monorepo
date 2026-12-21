"use client";

import {
  HistoryIcon,
  LayersIcon,
  PencilLineIcon,
  RotateCcwIcon,
  SparklesIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";

import type { DesktopTheme } from "@/appliance/intent-desktop-surface";
import type { ProactiveWhisper } from "@/appliance/proactive-ambient-engine";
import { cn } from "@/lib/utils";

function categoryIcon(category: ProactiveWhisper["category"]) {
  if (category === "superhub") return LayersIcon;
  if (category === "rollback") return RotateCcwIcon;
  if (category === "continuity") return HistoryIcon;
  return SparklesIcon;
}

/**
 * 情境自驱续接卡带：在空白或轻量桌面下动态浮现中转站暂存、近期可回滚改动与上次意图续接卡片。
 */
export function AmbientContextRack({
  cards,
  theme = "theme-white",
  onExecute,
  onEdit,
  onInspectTask,
  onDismiss,
}: {
  cards: readonly ProactiveWhisper[];
  theme?: DesktopTheme;
  onExecute: (card: ProactiveWhisper) => void;
  onEdit: (card: ProactiveWhisper) => void;
  onInspectTask?: (taskId: string) => void;
  onDismiss: (card: ProactiveWhisper) => void;
}) {
  if (cards.length === 0) return null;

  return (
    <section
      data-testid="ambient-context-rack"
      data-desktop-interactive
      aria-label="情境续接建议"
      className="mt-2 flex w-full max-w-2xl flex-wrap items-center justify-center gap-1.5 text-left"
      onClick={(e) => e.stopPropagation()}
    >
      {cards.slice(0, 3).map((card) => {
        const Icon = categoryIcon(card.category);
        return (
          <article
            key={card.id}
            data-testid={`ambient-context-card-${card.category}`}
            title={`${card.eyebrow} · ${card.title}${card.detail ? ` — ${card.detail}` : ""}`}
            className={cn(
              "group inline-flex max-w-full items-center gap-1.5 rounded-full border py-1 pl-2.5 pr-1.5 backdrop-blur-xl transition-all hover:-translate-y-0.5",
              theme === "theme-white"
                ? "border-white/75 bg-white/62 text-foreground shadow-[0_6px_18px_-10px_rgba(12,28,52,0.14)] hover:bg-white/78"
                : "border-white/14 bg-card/66 text-foreground shadow-[0_10px_24px_-12px_rgba(0,0,0,0.48)] hover:bg-card/82",
            )}
          >
            <Icon
              className="size-3.5 shrink-0"
              style={{ color: "var(--echo-wallpaper-accent, var(--color-core))" }}
              aria-hidden
            />
            <span className="max-w-[18rem] truncate text-micro font-medium text-foreground sm:max-w-[22rem]">
              {card.title}
            </span>
            <button
              type="button"
              data-testid={`ambient-card-action-${card.category}`}
              onClick={() => {
                if (card.category === "rollback" && card.taskId && onInspectTask) {
                  onInspectTask(card.taskId);
                  return;
                }
                onExecute(card);
              }}
              style={{
                borderColor:
                  "color-mix(in srgb, var(--echo-wallpaper-accent, #0ea5e9) 36%, transparent)",
                backgroundColor:
                  "color-mix(in srgb, var(--echo-wallpaper-accent, #0ea5e9) 14%, transparent)",
                color:
                  "color-mix(in srgb, var(--echo-wallpaper-accent, #0369a1) 90%, var(--foreground))",
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-semibold transition-opacity hover:opacity-85"
            >
              {card.category === "rollback" ? (
                <RotateCcwIcon className="size-3" aria-hidden />
              ) : (
                <ZapIcon className="size-3" aria-hidden />
              )}
              <span>{card.actionLabel}</span>
            </button>
            {card.category !== "rollback" && (
              <button
                type="button"
                aria-label={`微调 ${card.title}`}
                title="填入意图栏微调"
                onClick={() => onEdit(card)}
                className="shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
              >
                <PencilLineIcon className="size-3" aria-hidden />
              </button>
            )}
            <button
              type="button"
              aria-label={`忽略 ${card.title}`}
              title="12 小时内暂不提醒"
              onClick={() => onDismiss(card)}
              className="shrink-0 rounded-full p-1 text-muted-foreground opacity-70 transition hover:bg-foreground/[0.08] hover:text-foreground hover:opacity-100"
            >
              <XIcon className="size-3" />
            </button>
          </article>
        );
      })}
    </section>
  );
}
