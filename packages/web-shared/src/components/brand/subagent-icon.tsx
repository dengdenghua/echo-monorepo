import {
  BugIcon,
  Code2Icon,
  CompassIcon,
  FileTextIcon,
  LayersIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

export type SubagentIconKind =
  | "researcher"
  | "reviewer"
  | "explorer"
  | "debugger"
  | "implementer"
  | "architect"
  | "synthesizer"
  | "virtual";

export const SUBAGENT_ICON_META: Record<
  SubagentIconKind,
  { Icon: LucideIcon; surfaceClass: string; iconClass: string }
> = {
  researcher: {
    Icon: SearchIcon,
    surfaceClass: "bg-sky-500/12 border-sky-500/25",
    iconClass: "text-sky-600 dark:text-sky-400",
  },
  reviewer: {
    Icon: ShieldCheckIcon,
    surfaceClass: "bg-violet-500/12 border-violet-500/25",
    iconClass: "text-violet-600 dark:text-violet-400",
  },
  explorer: {
    Icon: CompassIcon,
    surfaceClass: "bg-teal-500/12 border-teal-500/25",
    iconClass: "text-teal-600 dark:text-teal-400",
  },
  debugger: {
    Icon: BugIcon,
    surfaceClass: "bg-amber-500/12 border-amber-500/25",
    iconClass: "text-amber-600 dark:text-amber-400",
  },
  implementer: {
    Icon: Code2Icon,
    surfaceClass: "bg-blue-500/12 border-blue-500/25",
    iconClass: "text-blue-600 dark:text-blue-400",
  },
  architect: {
    Icon: LayersIcon,
    surfaceClass: "bg-indigo-500/12 border-indigo-500/25",
    iconClass: "text-indigo-600 dark:text-indigo-400",
  },
  synthesizer: {
    Icon: FileTextIcon,
    surfaceClass: "bg-emerald-500/12 border-emerald-500/25",
    iconClass: "text-emerald-600 dark:text-emerald-400",
  },
  virtual: {
    Icon: SparklesIcon,
    surfaceClass: "bg-primary/10 border-primary/20",
    iconClass: "text-primary",
  },
};

const ROLE_ICON_PATTERNS: ReadonlyArray<
  readonly [SubagentIconKind, RegExp]
> = [
  [
    "researcher",
    /(?:research|search|analyst|docs|doc|literature|调研|研究|文档|分析)/i,
  ],
  [
    "reviewer",
    /(?:review|audit|critic|security|verify|check|qa|test|审查|审计|评审|测试)/i,
  ],
  [
    "debugger",
    /(?:debug|bug|fix|diagnos|troubleshoot|incident|调试|排查|修复)/i,
  ],
  [
    "implementer",
    /(?:implement|coder|code|dev|engineer|build|patch|开发|实现|编码)/i,
  ],
  [
    "architect",
    /(?:architect|design|plan|planner|system|架构|设计|规划)/i,
  ],
  ["explorer", /(?:explor|scout|discover|scan|inspect|探索|巡检)/i],
  [
    "synthesizer",
    /(?:synth|write|writer|summar|report|editor|汇总|写作|总结)/i,
  ],
];

export function resolveSubagentIconKind(
  hint?: string | null,
): SubagentIconKind {
  const normalized = hint?.trim();
  if (!normalized) return "virtual";
  for (const [kind, pattern] of ROLE_ICON_PATTERNS) {
    if (pattern.test(normalized)) return kind;
  }
  return "virtual";
}

export function SubagentRoleIconOnly({
  hint,
  className,
}: {
  hint?: string | null;
  className?: string;
}) {
  const kind = resolveSubagentIconKind(hint);
  const { Icon, iconClass } = SUBAGENT_ICON_META[kind];
  return (
    <Icon
      aria-hidden="true"
      data-subagent-icon={kind}
      className={cn(iconClass, className)}
    />
  );
}

const SIZE_BOX: Record<"xs" | "sm" | "md", string> = {
  xs: "size-4",
  sm: "size-5",
  md: "size-8",
};

const SIZE_ICON: Record<"xs" | "sm" | "md", string> = {
  xs: "size-2.5",
  sm: "size-3",
  md: "size-4",
};

export function SubagentRoleGlyph({
  hint,
  className,
  iconClassName,
  size = "sm",
}: {
  hint?: string | null;
  className?: string;
  iconClassName?: string;
  size?: "xs" | "sm" | "md";
}) {
  const kind = resolveSubagentIconKind(hint);
  const { Icon, surfaceClass, iconClass } = SUBAGENT_ICON_META[kind];
  return (
    <span
      aria-hidden="true"
      data-subagent-icon={kind}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md border",
        surfaceClass,
        SIZE_BOX[size],
        className,
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(SIZE_ICON[size], iconClass, iconClassName)}
      />
    </span>
  );
}
