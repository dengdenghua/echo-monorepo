import type { ReactNode } from "react";
import { BookOpenIcon, CircleDotIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { NarrativeStageName } from "@/core/narrative";
import { cn } from "@/lib/utils";

import type { NarrativeReviewRequest } from "./api";

export type CreateMode = "project" | "branch" | "chapter" | "scene" | null;

export type GovernanceAction =
  | { kind: "review" }
  | {
      kind: "vote";
      review: NarrativeReviewRequest;
      decision: "approve" | "reject" | "abstain";
    };

export const fieldClass =
  "border-border/70 bg-background/55 shadow-none focus-visible:ring-ring/40";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请稍后重试。";
}

export function agentErrorMessage(error: unknown): string {
  const message = errorMessage(error);
  if (
    /no LLM model configured|ANTHROPIC_API_KEY|custom_models\.json/i.test(
      message,
    )
  ) {
    return "尚未配置可用模型，请先在设置中添加模型后再运行。";
  }
  return message;
}

const NARRATIVE_AGENT_STAGES = new Set<string>([
  "outline",
  "draft",
  "continuity",
  "style",
  "revision",
  "editorial",
]);

export function isNarrativeAgentStage(
  value: string,
): value is NarrativeStageName {
  return NARRATIVE_AGENT_STAGES.has(value);
}

export function pipelineOutputText(output: unknown): string {
  if (typeof output === "string") return output;
  if (output == null) return "";
  try {
    return JSON.stringify(output, null, 2);
  } catch {
    return String(output);
  }
}

export function CandidateBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-warning/20 bg-warning/10 font-medium text-warning",
        compact ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-xs",
      )}
    >
      <CircleDotIcon className={compact ? "size-2.5" : "size-3"} />
      候选态
    </span>
  );
}

export function SurfaceCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card/70 shadow-sm backdrop-blur-xl",
        className,
      )}
    >
      {children}
    </section>
  );
}

export function EmptyPane({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: typeof BookOpenIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center px-8 py-14 text-center">
      <div className="mb-4 grid size-12 place-items-center rounded-2xl border border-border/70 bg-muted/45">
        <Icon className="size-5 text-muted-foreground" />
      </div>
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
        {description}
      </p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Modal({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-border/70 bg-background p-5 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="narrative-modal-title"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="narrative-modal-title" className="text-lg font-semibold">
              {title}
            </h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {description}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="关闭"
          >
            <XIcon className="size-4" />
          </Button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}
