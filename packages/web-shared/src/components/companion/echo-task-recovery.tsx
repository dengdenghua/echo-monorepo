import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  fetchTaskRecoveryQueue,
  takeoverTaskRun,
} from "@/core/agent-trace/api";
import type { AgentTraceTaskRecoveryQueueItem } from "@/core/agent-trace/types";
import {
  companionCopy,
  type CompanionCopy,
} from "@/core/i18n/locales/companion";
import type { Turn } from "@/core/realtime/items";
import { resumeTaskExecution } from "@/core/tasks/recovery-api";
import { classifyPauseRequest } from "@/core/notification/attention";
import { getTask } from "@/core/tasks/api";

export function EchoTaskRecovery({
  threadId,
  turns,
  locale,
  onOpenArtifact,
}: {
  threadId: string;
  turns: readonly Turn[];
  locale: string;
  onOpenArtifact?: (path: string) => void;
}) {
  const queue = useQuery({
    queryKey: ["echo-task-recovery", threadId],
    queryFn: () => fetchTaskRecoveryQueue({ threadId, limit: 32 }),
    refetchOnReconnect: "always",
    staleTime: 0,
  });
  const rows =
    queue.data?.items.filter(
      (item) =>
        item.thread_id === threadId &&
        item.has_checkpoint &&
        (item.can_resume ||
          item.can_takeover ||
          item.status === "waiting_approval"),
    ) ?? [];
  if (!rows.length) return null;
  return (
    <div className="max-h-40 space-y-1 overflow-y-auto">
      {rows.map((item) => {
        const turn = [...turns]
          .reverse()
          .find(
            (t) =>
              t.taskId === item.task_id ||
              t.objectiveId === item.task_id ||
              t.id === item.task_id,
          );
        const checkpoint =
          item.resume_checkpoint_id ??
          item.latest_checkpoint_id ??
          item.checkpoint_id;
        return (
          <RecoveryRow
            key={`${item.task_id}:${checkpoint}`}
            item={item}
            checkpoint={checkpoint}
            turn={turn}
            copy={companionCopy(locale)}
            refresh={() => queue.refetch()}
            onOpenArtifact={onOpenArtifact}
          />
        );
      })}
    </div>
  );
}

function RecoveryRow({
  item,
  checkpoint,
  turn,
  copy,
  refresh,
  onOpenArtifact,
}: {
  item: AgentTraceTaskRecoveryQueueItem;
  checkpoint: string | number | null | undefined;
  turn?: Turn;
  copy: CompanionCopy;
  refresh: () => Promise<unknown>;
  onOpenArtifact?: (path: string) => void;
}) {
  const request = useRef<string | null>(null);
  const sending = useRef(false);
  const [tookOver, setTookOver] = useState(false);
  const [state, setState] = useState<"ready" | "sending" | "accepted">("ready");
  const [error, setError] = useState("");
  const needsTakeover = item.can_takeover && !tookOver;
  const canResume = item.can_resume && item.status !== "waiting_approval";
  const record = useQuery({
    queryKey: ["echo-checkpoint-progress", item.task_id, checkpoint],
    queryFn: () => getTask(item.task_id),
    staleTime: 30000,
    retry: false,
  });
  async function continueTask() {
    if (sending.current || state === "accepted") return;
    sending.current = true;
    request.current ??= crypto.randomUUID();
    setState("sending");
    setError("");
    try {
      if (needsTakeover) {
        await takeoverTaskRun(item.task_id);
        setTookOver(true);
      }
      if (!canResume) {
        setState("accepted");
        await refresh();
        return;
      }
      const response = await resumeTaskExecution(item.task_id, request.current);
      if (
        !response.accepted ||
        response.thread_id !== item.thread_id ||
        response.task_id !== item.task_id
      )
        throw new Error(copy.statusLabels.failed);
      setState("accepted");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.statusLabels.failed);
      setState("ready");
    } finally {
      sending.current = false;
    }
  }
  const phases = turn?.workbenchSnapshot?.phases ?? turn?.phases ?? [];
  const todo =
    turn?.items.filter((i) => i.type === "todo-list").at(-1)?.plan ?? [];
  const lastDone =
    phases.filter((phase) => phase.status === "done").at(-1)?.title ??
    todo.filter((t) => t.status === "completed").at(-1)?.title;
  const next =
    phases.find(
      (phase) =>
        phase.status === "waiting_approval" || phase.status === "running",
    )?.title ??
    todo.find((t) => t.status === "in_progress" || t.status === "blocked")
      ?.title;
  const saved = record.data?.last_checkpoint;
  const files =
    turn?.items.flatMap((i) =>
      i.type === "artifact" && i.status === "completed" && i.path ? [i] : [],
    ) ?? [];
  const expired =
    item.pause_reason === "approval_timeout" ||
    item.pause_reason === "approval_expired" ||
    (item.pause_reason === "approval_required" &&
      classifyPauseRequest({
        reason: "approval_required",
        note: item.pause_detail ?? "",
      })?.reason === "approval_timeout");
  return (
    <section className="rounded-lg border border-border-subtle bg-card px-3 py-2 text-xs">
      <p className="font-medium">
        {item.title ||
          turn?.items.find((i) => i.type === "userMessage")?.text ||
          item.task_id}
      </p>
      <p className="mt-1 text-muted-foreground">
        {[
          copy.savedCheckpoint(String(checkpoint ?? "")).trim(),
          lastDone && `✓ ${lastDone}`,
          next,
          expired && copy.approvalExpired,
          item.pause_detail,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {saved && (
        <p className="mt-1 text-muted-foreground">
          {copy.recordedSteps(saved.steps_count)}
        </p>
      )}
      {onOpenArtifact &&
        files.map((file) => (
          <button
            key={file.id}
            type="button"
            className="mr-2 break-all underline"
            onClick={() => onOpenArtifact(file.path)}
          >
            {file.title || file.path}
          </button>
        ))}
      {(canResume || needsTakeover) && (
        <button
          type="button"
          onClick={continueTask}
          disabled={state !== "ready"}
          className="mt-1.5 rounded border px-2 py-1 font-medium hover:bg-muted disabled:opacity-70"
        >
          {state === "accepted"
            ? copy.recoveryRequested
            : needsTakeover
              ? canResume
                ? copy.takeOverAndResume
                : copy.takeOverTask
              : copy.resumeCheckpoint}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-1 text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
