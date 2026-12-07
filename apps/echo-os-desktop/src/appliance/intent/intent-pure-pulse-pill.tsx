import { SparklesIcon, XIcon } from "lucide-react";

import { taskHeadline } from "@/appliance/task-presentation";
import {
  FAILED_TASK_STATUSES,
  type EchoTaskProjection,
} from "@/appliance/task-space";
import { cn } from "@/lib/utils";
import type { DesktopTheme } from "./intent-surface-helpers";

export interface IntentPureStatusBarProps {
  theme: DesktopTheme;
  purePulseTask: EchoTaskProjection | null;
  ephemeralReadyTask?: EchoTaskProjection | null;
  agentLabel: (agentId: string | null | undefined) => string;
  onRequestApprovalDecision?: (
    task: EchoTaskProjection,
    approved: boolean,
  ) => void;
  onOpenTask?: (task: EchoTaskProjection, artifact?: string) => void;
  onOpenTaskSpace?: (taskId?: string) => void;
  onExitPureMode: () => void;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
  onDismissEphemeralResult?: (taskId: string) => void;
}

export function IntentPureStatusBar({
  theme,
  purePulseTask,
  ephemeralReadyTask,
  agentLabel,
  onRequestApprovalDecision,
  onOpenTask,
  onOpenTaskSpace,
  onExitPureMode,
  onOpenEphemeralResult,
  onDismissEphemeralResult,
}: IntentPureStatusBarProps) {
  if (purePulseTask) {
    return (
      <div
        data-testid="pure-live-pulse"
        data-desktop-interactive
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "mb-3 inline-flex max-w-full flex-wrap items-center justify-center gap-2 rounded-full border px-3.5 py-1.5 text-xs backdrop-blur-2xl transition-all",
          theme === "theme-white"
            ? "border-white/75 bg-white/72 text-foreground shadow-[0_8px_24px_-8px_rgba(12,28,52,0.18)]"
            : "border-white/16 bg-card/76 text-foreground shadow-[0_12px_28px_-10px_rgba(0,0,0,0.55)]",
        )}
      >
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            purePulseTask.displayStatus === "waiting_approval"
              ? "bg-warning animate-pulse"
              : FAILED_TASK_STATUSES.includes(purePulseTask.displayStatus)
                ? "bg-breach"
                : "bg-core animate-pulse",
          )}
        />
        <span className="max-w-[28rem] sm:max-w-[34rem] truncate font-medium">
          {purePulseTask.displayStatus === "waiting_approval"
            ? `需要授权 · ${purePulseTask.title}`
            : FAILED_TASK_STATUSES.includes(purePulseTask.displayStatus)
              ? `需要处理 · ${purePulseTask.title}`
              : `${agentLabel(purePulseTask.agentId)} 进行中 · ${purePulseTask.title}`}
        </span>
        {purePulseTask.displayStatus === "waiting_approval" ? (
          <div className="flex shrink-0 items-center gap-1">
            {onRequestApprovalDecision &&
              purePulseTask.approval?.required !== false &&
              !purePulseTask.leaseHealth?.recoveryNeeded && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestApprovalDecision(purePulseTask, true)
                    }
                    className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    批准
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestApprovalDecision(purePulseTask, false)
                    }
                    className="rounded-full border border-breach/35 bg-breach/10 px-2.5 py-0.5 text-[11px] font-semibold text-breach transition-colors hover:bg-breach/20"
                  >
                    拒绝
                  </button>
                </>
              )}
            {onOpenTaskSpace && (
              <button
                type="button"
                onClick={() => onOpenTaskSpace(purePulseTask.id)}
                className="rounded-full border border-warning/35 bg-warning/15 px-2.5 py-0.5 text-[11px] font-semibold text-warning transition-colors hover:bg-warning/25"
              >
                查看
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (purePulseTask.threadId && onOpenTask) {
                onOpenTask(purePulseTask);
              } else if (onOpenTaskSpace) {
                onOpenTaskSpace(purePulseTask.id);
              } else {
                onExitPureMode();
              }
            }}
            className="rounded-full bg-core/15 px-2.5 py-0.5 text-[11px] font-semibold text-core transition-colors hover:bg-core/25"
          >
            查看
          </button>
        )}
      </div>
    );
  }

  if (ephemeralReadyTask && onOpenEphemeralResult) {
    return (
      <div
        data-testid="pure-ephemeral-ready-pill"
        data-desktop-interactive
        className={cn(
          "mb-3 flex max-w-full flex-wrap items-center justify-center gap-2 rounded-full border px-3 py-1.5 text-xs backdrop-blur-xl",
          theme === "theme-white"
            ? "border-white/75 bg-white/72 text-foreground shadow-[0_8px_24px_-8px_rgba(12,28,52,0.16)]"
            : "border-white/16 bg-card/72 text-foreground shadow-[0_12px_28px_-10px_rgba(0,0,0,0.45)]",
        )}
      >
        <span className="size-2 shrink-0 rounded-full bg-emerald-400" />
        <SparklesIcon className="size-3.5 shrink-0 text-core" aria-hidden />
        <span className="max-w-[260px] truncate font-medium">
          {`结果已就绪 · ${ephemeralReadyTask.title || taskHeadline(ephemeralReadyTask)}`}
        </span>
        <button
          type="button"
          data-testid="pure-ephemeral-open-btn"
          onClick={() => onOpenEphemeralResult(ephemeralReadyTask)}
          className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
        >
          展开微界面
        </button>
        {onDismissEphemeralResult && (
          <button
            type="button"
            data-testid="pure-ephemeral-dismiss-btn"
            onClick={() => onDismissEphemeralResult(ephemeralReadyTask.id)}
            aria-label="阅后即散"
            title="阅后即散"
            className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground dark:hover:bg-white/12"
          >
            <XIcon className="size-3" aria-hidden />
          </button>
        )}
      </div>
    );
  }

  return null;
}
