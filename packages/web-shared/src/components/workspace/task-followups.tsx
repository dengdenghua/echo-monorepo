import { objectLike } from "@/core/utils/guards";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Turn } from "@/core/realtime/items";
import {
  FOLLOWUP_EVENT,
  FOLLOWUP_ROUTE_COMMIT_EVENT,
  hasFollowupRouteHandoff,
  finishFollowupRouteHandoff,
  PAUSE_FOLLOWUPS_EVENT,
  STEER_RECEIPT_EVENT,
} from "@/core/threads/task-interaction";
import {
  findProducer,
  referencedOutputs,
  verifyUpstreamOutput,
  type FollowupEntry as Entry,
  type FollowupProducer as Producer,
} from "./followup-dependencies";

const noTurns: readonly Turn[] = [];

export function TaskFollowups(props: {
  threadId: string;
  running: boolean;
  ready: boolean;
  failed: boolean;
  upstreamText?: string;
  turns?: readonly Turn[];
  onSend: (message: { text: string }) => void | boolean;
}) {
  return <Followups key={props.threadId} {...props} />;
}

function Followups({
  threadId,
  running,
  ready,
  failed,
  upstreamText = "",
  turns = noTurns,
  onSend,
}: Parameters<typeof TaskFollowups>[0]) {
  const storageKey = `echo:followups:${threadId}`;
  const [entries, setEntries] = useState<Entry[]>(() => {
    try {
      const value: unknown = JSON.parse(
        sessionStorage.getItem(storageKey) ?? "[]",
      );
      return Array.isArray(value)
        ? value
            .filter(
              (e): e is Entry =>
                typeof e?.id === "string" && typeof e?.text === "string",
            )
            .slice(0, 20)
        : [];
    } catch {
      return [];
    }
  });
  // Restoring a page never authorizes an unattended send.
  const [handoff] = useState(() => hasFollowupRouteHandoff(threadId));
  const [paused, setPaused] = useState(entries.length > 0 && !handoff);
  useEffect(() => {
    if (handoff) finishFollowupRouteHandoff(threadId);
  }, [handoff, threadId]);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [editing, setEditing] = useState<string>();
  const [editText, setEditText] = useState("");
  const [editPaths, setEditPaths] = useState("");
  const [editProducer, setEditProducer] = useState("");
  const head = entries[0];
  const producer = useMemo(
    () => (head?.prerequisites?.length ? findProducer(head, turns) : undefined),
    [head, turns],
  );
  const entriesRef = useRef(entries);
  const upstreamRef = useRef(upstreamText);
  upstreamRef.current = upstreamText;
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const sendRef = useRef(onSend);
  sendRef.current = onSend;
  const previousRunning = useRef(running);
  const eligible = useRef(handoff);
  const resumedAfterFailure = useRef(false);
  const save = (next: Entry[]) => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setError("无法保存待执行消息，请保留草稿后重试。");
      return false;
    }
    entriesRef.current = next;
    setEntries(next);
    setError("");
    return true;
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    // Bind a queued predecessor once it has a server ID. On a later reload
    // the previous page of history may no longer contain its ordering anchor.
    if (
      producer &&
      head?.producer &&
      "text" in head.producer &&
      entriesRef.current[0] === head
    ) {
      saveRef.current([
        { ...head, producer: { turnId: producer.id } },
        ...entriesRef.current.slice(1),
      ]);
    }
  }, [head, producer]);
  useEffect(() => {
    if (failed) {
      setPaused(true);
      eligible.current = false;
      resumedAfterFailure.current = false;
    }
  }, [failed]);
  useEffect(() => {
    const enqueue = (event: Event) => {
      const request = (
        event as CustomEvent<{
          threadId: string;
          text: string;
          accepted: boolean;
        }>
      ).detail;
      if (
        request?.threadId !== threadId ||
        typeof request.text !== "string" ||
        !request.text.trim()
      )
        return;
      if (entriesRef.current.length >= 20) {
        setError("最多保留 20 条待执行消息。");
        return;
      }
      const predecessor = entriesRef.current.at(-1);
      const prior = predecessor?.text ?? upstreamRef.current;
      const latest = turnsRef.current.at(-1);
      const producer: Producer = predecessor
        ? { queuedId: predecessor.id }
        : latest?.status === "inProgress"
          ? { turnId: latest.id }
          : { text: prior, after: latest?.id };
      request.accepted = saveRef.current([
        ...entriesRef.current,
        {
          id: crypto.randomUUID(),
          text: request.text,
          prerequisites: referencedOutputs(prior, request.text),
          producer,
        },
      ]);
      if (request.accepted && !predecessor && running && !failed)
        setPaused(false);
    };
    const pause = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.threadId === threadId) {
        setPaused(true);
        eligible.current = false;
      }
    };
    const prepareRoute = (event: Event) => {
      const detail =
        event instanceof CustomEvent ? objectLike(event.detail) : undefined;
      if (
        detail?.threadId === threadId &&
        entriesRef.current.length &&
        !paused &&
        !failed &&
        !editing
      ) {
        detail.active = true;
      }
    };
    const acknowledge = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.threadId === threadId)
        setReceipt("补充要求已被服务端接收，将在安全节点处理。");
    };
    window.addEventListener(FOLLOWUP_ROUTE_COMMIT_EVENT, prepareRoute);
    window.addEventListener(FOLLOWUP_EVENT, enqueue);
    window.addEventListener(PAUSE_FOLLOWUPS_EVENT, pause);
    window.addEventListener(STEER_RECEIPT_EVENT, acknowledge);
    return () => {
      window.removeEventListener(FOLLOWUP_ROUTE_COMMIT_EVENT, prepareRoute);
      window.removeEventListener(FOLLOWUP_EVENT, enqueue);
      window.removeEventListener(PAUSE_FOLLOWUPS_EVENT, pause);
      window.removeEventListener(STEER_RECEIPT_EVENT, acknowledge);
    };
  }, [threadId, paused, failed, editing, running]);
  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(() => setReceipt(""), 8000);
    return () => clearTimeout(timer);
  }, [receipt]);
  useEffect(() => {
    if (previousRunning.current && !running) eligible.current = true;
    previousRunning.current = running;
    if (
      (failed && !resumedAfterFailure.current) ||
      running ||
      !ready ||
      paused ||
      editing ||
      !eligible.current ||
      !entries.length
    )
      return;
    const entry = entries[0]!;
    const controller = new AbortController();
    const dispatch = async () => {
      try {
        for (const path of entry.prerequisites ?? []) {
          await verifyUpstreamOutput(
            path,
            threadId,
            producer,
            controller.signal,
          );
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        setPaused(true);
        setError(
          cause instanceof Error ? cause.message : "无法核验上游文件，请重试。",
        );
        return;
      }
      if (
        controller.signal.aborted ||
        !eligible.current ||
        entriesRef.current !== entries
      )
        return;
      eligible.current = false;
      const remaining = entries.slice(1).map((next) => {
        if (
          next.producer &&
          "queuedId" in next.producer &&
          next.producer.queuedId === entry.id
        ) {
          return {
            ...next,
            producer: { text: entry.text, after: turnsRef.current.at(-1)?.id },
          };
        }
        return next;
      });
      if (saveRef.current(remaining)) {
        try {
          if (sendRef.current({ text: entry.text }) !== false) return;
        } catch {
          /* Preserve a draft if the mutation boundary rejects it. */
        }
        saveRef.current(entries);
      }
      setPaused(true);
    };
    void dispatch();
    return () => controller.abort();
  }, [running, ready, failed, paused, entries, editing, threadId, producer]);
  if (!entries.length && !error && !receipt) return null;
  return (
    <section
      aria-label="追加要求"
      className="mb-2 space-y-2 rounded-lg border px-3 py-2 text-xs"
    >
      {receipt && (
        <p role="status" className="text-muted-foreground">
          {receipt}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {entries.length > 0 && (
        <>
          <div className="flex items-center gap-2">
            <span className="flex-1">
              待执行 {entries.length} 条 ·{" "}
              {paused ? "已暂停" : "当前回复结束后依次执行"}
            </span>
            <button
              className="underline"
              disabled={!ready}
              onClick={() => {
                if (paused) {
                  eligible.current = !running;
                  resumedAfterFailure.current = true;
                }
                setPaused(!paused);
              }}
            >
              {paused ? "继续队列" : "暂停队列"}
            </button>
          </div>
          <p className="text-muted-foreground">
            保存在当前标签页；停止任务或重新打开页面后需手动继续。
          </p>
          <ol className="max-h-44 space-y-2 overflow-auto">
            {entries.map((entry) => (
              <li key={entry.id} className="flex items-start gap-2">
                {editing === entry.id ? (
                  <div className="flex-1 space-y-1">
                    <textarea
                      aria-label="修改待执行消息"
                      className="w-full rounded border bg-transparent p-2"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                    />
                    <label className="block">
                      依赖文件（每行一个 output/final/ 路径，可留空）
                      <textarea
                        className="block w-full rounded border bg-transparent p-2"
                        value={editPaths}
                        onChange={(event) => setEditPaths(event.target.value)}
                      />
                    </label>
                    {editPaths.trim() && (
                      <label className="block">
                        核验文件所属的上游任务
                        <select
                          className="block w-full rounded border bg-background p-2"
                          value={editProducer}
                          onChange={(event) =>
                            setEditProducer(event.target.value)
                          }
                        >
                          <option value="">保留原上游任务</option>
                          {turns
                            .filter((turn) => turn.status === "completed")
                            .map((turn) => (
                              <option key={turn.id} value={turn.id}>
                                {new Date(turn.startedAt).toLocaleString()} ·{" "}
                                {turn.items
                                  .find((item) => item.type === "userMessage")
                                  ?.text.slice(0, 80) || turn.id}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    <button
                      className="mr-3 underline"
                      disabled={!editText.trim()}
                      onClick={() => {
                        const prerequisites = [
                          ...new Set(
                            editPaths
                              .split("\n")
                              .map((line) => line.trim())
                              .filter(Boolean),
                          ),
                        ];
                        if (
                          prerequisites.some(
                            (path) =>
                              !path.startsWith("output/final/") ||
                              path.includes("\\") ||
                              path
                                .split("/")
                                .some(
                                  (part) =>
                                    !part || part === "." || part === "..",
                                ),
                          )
                        ) {
                          setError("请填写 output/final/ 下的文件路径。");
                          return;
                        }
                        if (
                          save(
                            entries.map((e) =>
                              e.id === entry.id
                                ? {
                                    ...e,
                                    text: editText.trim(),
                                    prerequisites,
                                    producer: editProducer
                                      ? { turnId: editProducer }
                                      : e.producer,
                                  }
                                : e,
                            ),
                          )
                        )
                          setEditing(undefined);
                      }}
                    >
                      保存
                    </button>
                    <button
                      className="underline"
                      onClick={() => setEditing(undefined)}
                    >
                      取消修改
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap break-words">
                      {entry.text}
                      {Boolean(entry.prerequisites?.length) && (
                        <small className="block text-muted-foreground">
                          依赖文件 · {entry.prerequisites!.join("、")}
                        </small>
                      )}
                    </p>
                    <button
                      className="underline"
                      onClick={() => {
                        setEditing(entry.id);
                        setEditText(entry.text);
                        setEditPaths((entry.prerequisites ?? []).join("\n"));
                        setEditProducer("");
                      }}
                    >
                      修改
                    </button>
                    <button
                      className="underline"
                      onClick={() =>
                        save(entries.filter((e) => e.id !== entry.id))
                      }
                    >
                      移除
                    </button>
                  </>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
