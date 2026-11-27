import {
  AppWindowIcon,
  BookOpenIcon,
  CalculatorIcon,
  CpuIcon,
  FileTextIcon,
  HeartPulseIcon,
  ScaleIcon,
  SparklesIcon,
  TimerIcon,
  WalletIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

import { isMiniAppPost } from "./square-data";
import type { SquarePost } from "./square-types";

interface CoverTheme {
  icon: LucideIcon;
  surface: string;
  orb: string;
  badge: string;
}

const KEYWORD_THEMES: ReadonlyArray<{ pattern: RegExp; theme: CoverTheme }> = [
  {
    pattern: /番茄|专注|计时|pomodoro|timer|focus/i,
    theme: {
      icon: TimerIcon,
      surface:
        "bg-gradient-to-br from-rose-500/18 via-orange-500/12 to-amber-500/20 dark:from-rose-500/25 dark:via-orange-500/15 dark:to-amber-500/22",
      orb: "bg-rose-500/20 dark:bg-rose-400/20",
      badge: "border-rose-500/25 bg-background/85 text-rose-600 dark:text-rose-300",
    },
  },
  {
    pattern: /记账|房贷|预算|理财|汇率|calc|ledger|budget|loan|finance/i,
    theme: {
      icon: WalletIcon,
      surface:
        "bg-gradient-to-br from-emerald-500/18 via-teal-500/12 to-cyan-500/18 dark:from-emerald-500/25 dark:via-teal-500/15 dark:to-cyan-500/20",
      orb: "bg-emerald-500/20 dark:bg-emerald-400/20",
      badge:
        "border-emerald-500/25 bg-background/85 text-emerald-700 dark:text-emerald-300",
    },
  },
  {
    pattern: /bmi|体重|健康|饮水|睡眠|健身|health|water|fitness/i,
    theme: {
      icon: HeartPulseIcon,
      surface:
        "bg-gradient-to-br from-sky-500/18 via-cyan-500/12 to-indigo-500/18 dark:from-sky-500/25 dark:via-cyan-500/15 dark:to-indigo-500/20",
      orb: "bg-sky-500/20 dark:bg-sky-400/20",
      badge: "border-sky-500/25 bg-background/85 text-sky-700 dark:text-sky-300",
    },
  },
  {
    pattern: /口算|数学|题库|背单词|学习|测验|quiz|math|study|word/i,
    theme: {
      icon: BookOpenIcon,
      surface:
        "bg-gradient-to-br from-indigo-500/18 via-violet-500/12 to-blue-500/18 dark:from-indigo-500/25 dark:via-violet-500/15 dark:to-blue-500/20",
      orb: "bg-indigo-500/20 dark:bg-indigo-400/20",
      badge:
        "border-indigo-500/25 bg-background/85 text-indigo-700 dark:text-indigo-300",
    },
  },
  {
    pattern: /换算|单位|计算器|ratio|unit|convert/i,
    theme: {
      icon: ScaleIcon,
      surface:
        "bg-gradient-to-br from-amber-500/18 via-yellow-500/12 to-orange-500/18 dark:from-amber-500/25 dark:via-yellow-500/15 dark:to-orange-500/20",
      orb: "bg-amber-500/20 dark:bg-amber-400/20",
      badge:
        "border-amber-500/25 bg-background/85 text-amber-700 dark:text-amber-300",
    },
  },
  {
    pattern: /自动|工作流|workflow|automation|cron/i,
    theme: {
      icon: WorkflowIcon,
      surface:
        "bg-gradient-to-br from-violet-500/18 via-purple-500/12 to-fuchsia-500/18 dark:from-violet-500/25 dark:via-purple-500/15 dark:to-fuchsia-500/20",
      orb: "bg-violet-500/20 dark:bg-violet-400/20",
      badge:
        "border-violet-500/25 bg-background/85 text-violet-700 dark:text-violet-300",
    },
  },
];

const TOPIC_THEMES: Record<string, CoverTheme> = {
  efficiency: {
    icon: SparklesIcon,
    surface:
      "bg-gradient-to-br from-blue-500/18 via-indigo-500/12 to-violet-500/18 dark:from-blue-500/24 dark:via-indigo-500/15 dark:to-violet-500/22",
    orb: "bg-blue-500/20 dark:bg-blue-400/20",
    badge: "border-blue-500/25 bg-background/85 text-blue-700 dark:text-blue-300",
  },
  life: {
    icon: CalculatorIcon,
    surface:
      "bg-gradient-to-br from-teal-500/18 via-emerald-500/12 to-lime-500/16 dark:from-teal-500/24 dark:via-emerald-500/15 dark:to-lime-500/18",
    orb: "bg-teal-500/20 dark:bg-teal-400/20",
    badge: "border-teal-500/25 bg-background/85 text-teal-700 dark:text-teal-300",
  },
  learning: {
    icon: BookOpenIcon,
    surface:
      "bg-gradient-to-br from-violet-500/18 via-indigo-500/12 to-sky-500/18 dark:from-violet-500/24 dark:via-indigo-500/15 dark:to-sky-500/22",
    orb: "bg-violet-500/20 dark:bg-violet-400/20",
    badge:
      "border-violet-500/25 bg-background/85 text-violet-700 dark:text-violet-300",
  },
  automation: {
    icon: WorkflowIcon,
    surface:
      "bg-gradient-to-br from-purple-500/18 via-fuchsia-500/12 to-pink-500/16 dark:from-purple-500/24 dark:via-fuchsia-500/15 dark:to-pink-500/20",
    orb: "bg-purple-500/20 dark:bg-purple-400/20",
    badge:
      "border-purple-500/25 bg-background/85 text-purple-700 dark:text-purple-300",
  },
  device: {
    icon: CpuIcon,
    surface:
      "bg-gradient-to-br from-slate-500/18 via-zinc-500/12 to-stone-500/18 dark:from-slate-500/25 dark:via-zinc-500/16 dark:to-stone-500/22",
    orb: "bg-slate-500/20 dark:bg-slate-400/20",
    badge:
      "border-slate-500/25 bg-background/85 text-slate-700 dark:text-slate-300",
  },
};

function resolveTheme(post: SquarePost): CoverTheme {
  const signal = `${post.title} ${post.tag} ${post.app_ref}`.trim();
  for (const entry of KEYWORD_THEMES) {
    if (entry.pattern.test(signal)) return entry.theme;
  }
  const byTopic = TOPIC_THEMES[post.topic];
  if (byTopic) return byTopic;
  return {
    icon: isMiniAppPost(post) ? AppWindowIcon : FileTextIcon,
    surface:
      "bg-gradient-to-br from-core/16 via-muted to-accent/20 dark:from-core/22 dark:via-muted/80 dark:to-accent/25",
    orb: "bg-core/15",
    badge: "border-border-subtle bg-background/85 text-foreground",
  };
}

/** Semantic gradient & icon fallback cover for coverless mini-apps and posts. */
export function SquareSemanticCover({
  post,
  className,
}: {
  post: SquarePost;
  className?: string;
}) {
  const theme = resolveTheme(post);
  const Icon = theme.icon;

  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative flex h-full w-full items-center justify-center overflow-hidden",
        theme.surface,
        className,
      )}
    >
      <div
        className={cn(
          "pointer-events-none absolute -right-8 -top-8 size-28 rounded-full blur-2xl",
          theme.orb,
        )}
      />
      <div
        className={cn(
          "pointer-events-none absolute -bottom-8 -left-8 size-24 rounded-full blur-2xl",
          theme.orb,
        )}
      />
      <div
        className={cn(
          "relative flex size-12 items-center justify-center rounded-xl border shadow-xs backdrop-blur-xs transition-transform duration-200 group-hover:scale-105",
          theme.badge,
        )}
      >
        <Icon strokeWidth={1.65} className="size-6" />
      </div>
    </div>
  );
}
