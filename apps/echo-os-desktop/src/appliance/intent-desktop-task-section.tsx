import type { PointerEvent as ReactPointerEvent } from "react";
import { ListChecksIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConcurrentOrchestrationStrip } from "./intent/concurrent-orchestration-strip";
import type {
  DesktopMode,
  DesktopTheme,
} from "./intent/intent-surface-helpers";
import { IntentTaskCard } from "./intent/intent-task-card";
import type { EchoTaskProjection } from "./task-space";

interface IntentDesktopTaskSectionProps {
  mode: DesktopMode;
  backgroundSuppressed: boolean;
  theme: DesktopTheme;
  desktopTasks: readonly EchoTaskProjection[];
  visibleCards: readonly EchoTaskProjection[];
  overflowCount: number;
  tasksDefined: boolean;
  tasksAvailable: boolean;
  stagedHubCount: number;
  cardPositions: Record<string, { x: number; y: number }>;
  activeDraggingCard: string | null;
  agentLabel: (agentId: string | null | undefined) => string;
  onCardDragStart: (
    e: ReactPointerEvent<HTMLDivElement>,
    cardId: string,
  ) => void;
  onPinToPip: (task: EchoTaskProjection) => void;
  onHideTask: (task: EchoTaskProjection) => void;
  onOpenTask: (task: EchoTaskProjection, artifact?: string) => void;
  onOpenTaskSpace?: (taskId?: string) => void;
  onRequestApprovalDecision?: (
    task: EchoTaskProjection,
    approved: boolean,
  ) => void;
  onHandoffTaskToTV?: (task: EchoTaskProjection) => void;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
  onOpenSuperHub?: () => void;
}

export function IntentDesktopTaskSection({
  mode,
  backgroundSuppressed,
  theme,
  desktopTasks,
  visibleCards,
  overflowCount,
  tasksDefined,
  tasksAvailable,
  stagedHubCount,
  cardPositions,
  activeDraggingCard,
  agentLabel,
  onCardDragStart,
  onPinToPip,
  onHideTask,
  onOpenTask,
  onOpenTaskSpace,
  onRequestApprovalDecision,
  onHandoffTaskToTV,
  onOpenEphemeralResult,
  onOpenSuperHub,
}: IntentDesktopTaskSectionProps) {
  return (
    <div
      className={cn(
        "w-full max-w-[780px] xl:max-w-[880px] flex-col items-center gap-3.5 px-1 pb-6 [@media(max-height:760px)]:gap-2.5",
        mode === "pure" || backgroundSuppressed
          ? "pointer-events-none invisible absolute inset-x-5 top-0 z-10 mx-auto flex translate-y-3 opacity-0 transition-opacity duration-75"
          : "pointer-events-none relative z-20 mt-4 flex shrink-0 transition-[opacity,transform] duration-200 ease-out [@media(max-height:760px)]:mt-2.5",
      )}
      aria-hidden={mode === "pure" || backgroundSuppressed || undefined}
    >
      {mode === "workspace" && !backgroundSuppressed && (
        <div className="pointer-events-auto flex w-full justify-center">
          <ConcurrentOrchestrationStrip
            tasks={desktopTasks}
            theme={theme}
            stagedHubCount={stagedHubCount}
            agentLabel={agentLabel}
            onRequestApprovalDecision={onRequestApprovalDecision}
            onOpenTask={onOpenTask}
            onOpenTaskSpace={onOpenTaskSpace}
            onOpenSuperHub={onOpenSuperHub}
          />
        </div>
      )}
      {visibleCards.length > 0 && (
        <div className="grid w-full gap-3.5 xl:grid-cols-2">
          {visibleCards.map((task) => (
            <IntentTaskCard
              key={task.id}
              task={task}
              theme={theme}
              cardPosition={cardPositions[task.id] || { x: 0, y: 0 }}
              isDragging={activeDraggingCard === task.id}
              agentLabel={agentLabel(task.agentId)}
              onCardDragStart={onCardDragStart}
              onPinToPip={onPinToPip}
              onHideTask={onHideTask}
              onOpenTask={onOpenTask}
              onOpenTaskSpace={onOpenTaskSpace}
              onRequestApprovalDecision={onRequestApprovalDecision}
              onHandoffTaskToTV={onHandoffTaskToTV}
              onOpenEphemeralResult={onOpenEphemeralResult}
            />
          ))}
        </div>
      )}

      {overflowCount > 0 && onOpenTaskSpace && (
        <button
          type="button"
          onClick={() => onOpenTaskSpace()}
          className="pointer-events-auto rounded-full bg-card/70 px-4 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur-md transition-colors hover:bg-card hover:text-foreground"
        >
          还有 {overflowCount} 个任务 · 打开任务空间 →
        </button>
      )}

      {tasksDefined &&
        visibleCards.length === 0 &&
        (tasksAvailable ? (
          <div
            data-testid="desktop-task-empty"
            className={cn(
              "intent-task-empty pointer-events-auto mt-0.5 flex max-w-fit items-center gap-2 rounded-full border-0 bg-transparent px-2 py-1 text-micro shadow-none opacity-85 transition-opacity hover:opacity-100",
              theme === "theme-white"
                ? "text-foreground/85"
                : "text-white/85",
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <ListChecksIcon
              className="size-3.5 shrink-0 opacity-80"
              aria-hidden
            />
            <span className="font-medium">现在没有需要你关注的任务</span>
            {onOpenTaskSpace && (
              <>
                <span aria-hidden className="h-3 w-px bg-current/25" />
                <button
                  type="button"
                  onClick={() => onOpenTaskSpace()}
                  className="intent-task-empty-link font-semibold transition-colors hover:underline"
                >
                  查看全部任务
                </button>
              </>
            )}
          </div>
        ) : (
          <div
            data-testid="desktop-task-empty"
            className={cn(
              "pointer-events-auto mt-2 flex max-w-fit flex-wrap items-center justify-center gap-2.5 rounded-full border px-4 py-2 text-xs backdrop-blur-xl",
              theme === "theme-white"
                ? "border-border bg-card/70 text-foreground"
                : "border-border bg-card/60 text-foreground",
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <ListChecksIcon
              className="size-3.5 shrink-0 text-warning"
              aria-hidden
            />
            <span className="font-semibold">任务服务暂时不可用</span>
            <span className="text-muted-foreground">
              稍后会自动重试；已有任务不会丢失。
            </span>
          </div>
        ))}
    </div>
  );
}
