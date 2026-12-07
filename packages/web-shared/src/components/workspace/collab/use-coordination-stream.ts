import { useEffect, useState } from "react";
import type { CoordinationStreamEvent } from "@/core/cowork/coordination";

export interface CoordinationLiveState {
  text: string;
  activeTool?: string;
  stage?: string;
  startedAtMs?: number;
  updatedAtMs: number;
  events: { kind: string; label: string; at: number }[];
}

const MAX_TIMELINE_EVENTS = 16;

function isCoordinationStreamDetail(
  value: unknown,
): value is CoordinationStreamEvent {
  return (
    typeof value === "object" &&
    value !== null &&
    "task_id" in value &&
    typeof value.task_id === "string" &&
    "event" in value &&
    typeof value.event === "string"
  );
}

/** Subscribe to real-time `echo:coordination-stream` frames pushed over the room WS. */
export function useCoordinationStream(
  threadId: string | undefined,
  activeTaskIds: readonly string[],
) {
  const [byTask, setByTask] = useState<Map<string, CoordinationLiveState>>(
    () => new Map(),
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setByTask(new Map());
  }, [threadId]);

  useEffect(() => {
    if (!threadId || threadId === "new" || typeof window === "undefined") return;
    const onStream = (rawEvent: Event) => {
      const detail =
        rawEvent instanceof CustomEvent ? rawEvent.detail : undefined;
      if (!isCoordinationStreamDetail(detail)) return;
      if (detail.thread_id && detail.thread_id !== threadId) return;
      const now = Date.now();
      setByTask((prev) => {
        const next = new Map(prev);
        const cur: CoordinationLiveState = next.get(detail.task_id) ?? {
          text: "",
          startedAtMs:
            detail.event === "started" || detail.event === "delta"
              ? now
              : undefined,
          updatedAtMs: now,
          events: [],
        };
        if (detail.event === "started") {
          next.set(detail.task_id, {
            ...cur,
            text: "",
            activeTool: undefined,
            stage: "正在启动…",
            startedAtMs: cur.startedAtMs ?? now,
            updatedAtMs: now,
            events: [
              ...cur.events,
              { kind: "started", label: "开始执行", at: now },
            ].slice(-MAX_TIMELINE_EVENTS),
          });
          return next;
        }
        if (detail.event === "delta" && detail.delta) {
          next.set(detail.task_id, {
            ...cur,
            text: cur.text + detail.delta,
            stage: "正在生成回答",
            startedAtMs: cur.startedAtMs ?? now,
            updatedAtMs: now,
          });
          return next;
        }
        if (detail.event === "tool" && detail.tool_name) {
          const toolDone =
            detail.tool_status === "completed" ||
            detail.tool_status === "failed";
          const label =
            detail.tool_status === "failed"
              ? `工具失败 · ${detail.tool_name}`
              : detail.tool_status === "completed"
                ? `已完成 · ${detail.tool_name}`
                : `调用工具 · ${detail.tool_name}`;
          next.set(detail.task_id, {
            ...cur,
            activeTool: toolDone ? undefined : detail.tool_name,
            stage: label,
            startedAtMs: cur.startedAtMs ?? now,
            updatedAtMs: now,
            events: [...cur.events, { kind: "tool", label, at: now }].slice(
              -MAX_TIMELINE_EVENTS,
            ),
          });
          return next;
        }
        if (detail.event === "stage") {
          next.set(detail.task_id, {
            ...cur,
            stage: detail.stage === "thinking" ? "思考中…" : detail.stage,
            startedAtMs: cur.startedAtMs ?? now,
            updatedAtMs: now,
          });
          return next;
        }
        if (detail.event === "steered" && detail.message) {
          next.set(detail.task_id, {
            ...cur,
            stage: "已注入纠偏指令",
            updatedAtMs: now,
            events: [
              ...cur.events,
              { kind: "steered", label: `纠偏：${detail.message}`, at: now },
            ].slice(-MAX_TIMELINE_EVENTS),
          });
          return next;
        }
        if (
          detail.event === "completed" ||
          detail.event === "failed" ||
          detail.event === "cancelled"
        ) {
          next.set(detail.task_id, {
            ...cur,
            text: detail.result || cur.text,
            activeTool: undefined,
            stage: undefined,
            updatedAtMs: now,
          });
          return next;
        }
        return prev;
      });
    };
    window.addEventListener("echo:coordination-stream", onStream);
    return () =>
      window.removeEventListener("echo:coordination-stream", onStream);
  }, [threadId]);

  const hasActive = activeTaskIds.length > 0;
  useEffect(() => {
    if (!hasActive || typeof window === "undefined") return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActive]);

  return { byTask, nowMs };
}
