import { ArrowRightIcon, CheckCircle2Icon, ClockIcon, Loader2Icon } from "lucide-react";
import type { CoordinationTask } from "@/core/cowork/coordination";
import type { CoordinationLiveState } from "./use-coordination-stream";

function memberDisplay(
  memberId: string,
  members: { id: string; name: string }[],
): string {
  return members.find((m) => m.id === memberId)?.name ?? memberId;
}

/** Compact multi-agent execution & dependency DAG summary bar. */
export function CoordinationDagBar({
  tasks,
  liveByTask,
  nowMs,
  members,
  onFocusTask,
}: {
  tasks: CoordinationTask[];
  liveByTask: ReadonlyMap<string, CoordinationLiveState>;
  nowMs: number;
  members: { id: string; name: string }[];
  onFocusTask: (taskId: string) => void;
}) {
  if (tasks.length < 2 && !tasks.some((t) => t.status === "working" || t.waiting_for.length > 0)) {
    return null;
  }
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const totalCount = tasks.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const working = tasks.filter((t) => t.status === "working" || t.status === "pending");
  const waiting = tasks.filter((t) => t.waiting_for.length > 0);
  const byId = new Map(tasks.map((t) => [t.id, t]));

  return (
    <div
      data-testid="coordination-dag-bar"
      className="space-y-1.5 text-xs"
    >
      <div className="flex items-center gap-2.5">
        <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-foreground">
          {working.length > 0 ? (
            <Loader2Icon
              className="size-3 animate-spin text-primary"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2Icon
              className="size-3 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          )}
          <span>
            已完成 {doneCount}/{totalCount}
          </span>
        </span>
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary/80 transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
          {pct}%
        </span>
      </div>
      {(working.length > 0 || waiting.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {working.map((task) => {
            const live = liveByTask.get(task.id);
            const startMs =
              live?.startedAtMs ??
              (typeof task.created_at === "number" && task.created_at > 0
                ? task.created_at * 1000
                : undefined);
            const secs = startMs
              ? Math.max(0, Math.floor((nowMs - startMs) / 1000))
              : null;
            return (
              <button
                key={task.id}
                type="button"
                onClick={() => onFocusTask(task.id)}
                className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary hover:bg-primary/15"
              >
                <Loader2Icon className="size-2.5 animate-spin" aria-hidden="true" />
                <span>{memberDisplay(task.member_id, members)}</span>
                {live?.stage ? (
                  <span className="max-w-32 truncate text-muted-foreground">
                    · {live.stage}
                  </span>
                ) : null}
                {secs !== null ? <span>{secs}s</span> : null}
              </button>
            );
          })}
          {waiting.map((task) => {
            const depTitles = task.waiting_for
              .map((depId) => memberDisplay(byId.get(depId)?.member_id ?? depId, members))
              .join("、");
            return (
              <button
                key={task.id}
                type="button"
                onClick={() => onFocusTask(task.id)}
                className="inline-flex items-center gap-1 rounded-md bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <ClockIcon className="size-2.5" aria-hidden="true" />
                <span>{depTitles}</span>
                <ArrowRightIcon className="size-2.5" aria-hidden="true" />
                <span>{memberDisplay(task.member_id, members)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
