import { useState } from "react";
import {
  ArchiveIcon,
  ChevronRightIcon,
  HelpCircleIcon,
  Loader2Icon,
  MessageSquarePlusIcon,
  MonitorIcon,
  PinIcon,
  RotateCcwIcon,
  SendIcon,
} from "lucide-react";
import { emitAgentWorkbenchFocus } from "@/components/workspace/agent-workbench-events";
import { eventBus } from "@/core/events/event-bus";
import type {
  CoordinationMessage,
  CoordinationTask,
} from "@/core/cowork/coordination";
import { useChatRehypePlugins } from "@/core/rehype";
import { formatStreamElapsed } from "@/core/realtime/stream-vitals";
import { MarkdownContent } from "../messages/markdown-content";
import type { CoordinationLiveState } from "./use-coordination-stream";

const STATUS_LABELS: Record<string, string> = {
  pending: "排队中",
  working: "执行中",
  waiting: "等待交付",
  done: "已完成",
  failed: "执行失败",
  cancelled: "已取消",
};

const TERMINAL = new Set(["done", "failed", "cancelled"]);

function parseBlockerOptions(body: string): string[] {
  const options: string[] = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^(?:[1-4][.、)\s]+|[-*]\s+)(.+)$/);
    const choice = match?.[1]?.trim();
    if (choice && choice.length <= 40) {
      options.push(choice);
    }
    if (options.length >= 4) break;
  }
  return options;
}

function elapsedLabel(
  task: CoordinationTask,
  live: CoordinationLiveState | undefined,
  nowMs: number,
): string | null {
  if (TERMINAL.has(task.status)) return null;
  const startMs =
    live?.startedAtMs ??
    (typeof task.created_at === "number" && task.created_at > 0
      ? task.created_at * 1000
      : undefined);
  if (!startMs) return null;
  return formatStreamElapsed(Math.max(0, nowMs - startMs));
}

function toWorkbenchStatus(
  status: string,
): "running" | "done" | "error" | "waiting" {
  if (status === "done") return "done";
  if (status === "failed" || status === "cancelled") return "error";
  if (status === "working") return "running";
  return "waiting";
}

export function CoordinationTaskCard({
  task,
  live,
  nowMs,
  focused,
  memberLabel,
  taskName,
  canAct,
  canRetry,
  isMutating,
  pendingBlocker,
  onMutate,
  onPinBlackboard,
  cardRef,
}: {
  task: CoordinationTask;
  live?: CoordinationLiveState;
  nowMs: number;
  focused: boolean;
  memberLabel: string;
  taskName: (id: string) => string;
  canAct: boolean;
  canRetry: boolean;
  isMutating: boolean;
  pendingBlocker?: CoordinationMessage;
  onMutate: (body: Record<string, unknown>) => void;
  onPinBlackboard?: (task: CoordinationTask) => void;
  cardRef?: (node: HTMLElement | null) => void;
}) {
  const rehypePlugins = useChatRehypePlugins({ splitWords: false });
  const [steeringOpen, setSteeringOpen] = useState(false);
  const [steerInput, setSteerInput] = useState("");
  const [clarifyInput, setClarifyInput] = useState("");
  const isTerminal = TERMINAL.has(task.status);
  const isWorking = task.status === "working" || task.status === "pending";
  const elapsed = elapsedLabel(task, live, nowMs);
  const streamText = live?.text?.trim() ? live.text : "";
  const finalResult = task.result?.trim() || "";
  const displayResult = isTerminal ? finalResult || streamText : streamText;

  const openWorkbench = () => {
    emitAgentWorkbenchFocus({
      agentId: task.member_id,
      agent: {
        id: task.member_id,
        name: memberLabel,
        profileId: task.member_id,
        role: "cowork",
        status: toWorkbenchStatus(task.status),
        task: task.title,
        summary: displayResult || undefined,
      },
      tab: "agent",
      view: "screen",
    });
  };

  const shareToComposer = () => {
    if (!finalResult) return;
    eventBus.emit("composer:insert-mention", {
      text: `引用 **${memberLabel}** 的交付结果（${task.title}）：\n\n${finalResult}`,
      submit: false,
    });
  };

  return (
    <article
      tabIndex={-1}
      ref={cardRef}
      className={`py-2.5 transition-colors first:pt-1 last:pb-1 ${
        focused ? "rounded-lg bg-primary/5 px-2 ring-1 ring-primary/30" : ""
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`size-1.5 shrink-0 rounded-full ${
            task.status === "done"
              ? "bg-emerald-500"
              : task.status === "failed"
                ? "bg-destructive"
                : isWorking
                  ? "animate-pulse bg-primary"
                  : "bg-muted-foreground/45"
          }`}
        />
        <span
          className="line-clamp-1 min-w-0 flex-1 font-medium text-foreground"
          title={task.title}
        >
          {task.title}
        </span>
        <span className="shrink-0 text-[11px] text-muted-foreground">
          {memberLabel}
        </span>
        <span
          className={`inline-flex shrink-0 items-center gap-1 text-[11px] ${
            task.status === "failed"
              ? "text-destructive"
              : isWorking
                ? "text-primary"
                : "text-muted-foreground/80"
          }`}
        >
          {isWorking && (
            <Loader2Icon className="size-3 animate-spin" aria-hidden="true" />
          )}
          {STATUS_LABELS[task.status] ?? task.status}
          {elapsed ? ` · ${elapsed}` : ""}
        </span>
        {!isTerminal && live?.stage && (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground">
            {live.stage}
          </span>
        )}
      </div>

      {task.waiting_for.length > 0 && (
        <p className="mt-1 pl-3.5 text-[11px] text-warning">
          等待：{task.waiting_for.map(taskName).join("、")}
        </p>
      )}

      {!isTerminal && streamText && (
        <div className="mt-1.5 rounded-lg bg-muted/35 px-2.5 py-2">
          <MarkdownContent
            content={streamText}
            isLoading
            rehypePlugins={rehypePlugins}
            className="text-xs"
          />
        </div>
      )}

      {isTerminal && displayResult && (
        <details
          className="group/details mt-1.5 pl-3.5"
          open={task.status === "done" && Boolean(live?.text)}
        >
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[11px] font-medium text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              className="size-3 transition-transform duration-150 group-open/details:rotate-90"
              aria-hidden="true"
            />
            查看结果
          </summary>
          <div className="mt-1.5 rounded-lg bg-muted/35 px-2.5 py-2">
            {task.status === "failed" ? (
              <p className="whitespace-pre-wrap break-words text-destructive">
                {displayResult}
              </p>
            ) : (
              <MarkdownContent
                content={displayResult}
                isLoading={false}
                rehypePlugins={rehypePlugins}
                className="text-xs"
              />
            )}
          </div>
        </details>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1 pl-2 text-[11px] text-muted-foreground">
        {task.background !== false && (
          <button
            type="button"
            onClick={openWorkbench}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <MonitorIcon className="size-3" aria-hidden="true" />
            在工作台查看
          </button>
        )}

        {task.status === "done" && finalResult && (
          <>
            <button
              type="button"
              onClick={shareToComposer}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <SendIcon className="size-3" aria-hidden="true" />
              发到对话
            </button>
            {onPinBlackboard && (
              <button
                type="button"
                onClick={() => onPinBlackboard(task)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted/60 hover:text-foreground"
              >
                <PinIcon className="size-3" aria-hidden="true" />
                钉选到黑板
              </button>
            )}
          </>
        )}

        {task.background !== false && !isTerminal && canAct && (
          <>
            <button
              type="button"
              onClick={() => setSteeringOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted/60 hover:text-foreground"
            >
              <MessageSquarePlusIcon className="size-3" aria-hidden="true" />
              补充要求
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted/60 hover:text-foreground"
              disabled={isMutating}
              onClick={() => onMutate({ task_id: task.id, action: "cancel" })}
            >
              取消任务
            </button>
          </>
        )}

        {(task.status === "failed" || task.status === "cancelled") &&
          canAct &&
          canRetry && (
            <button
              type="button"
              disabled={isMutating}
              onClick={() => onMutate({ task_id: task.id, action: "retry" })}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-primary transition-colors hover:bg-primary/10"
            >
              <RotateCcwIcon className="size-3" aria-hidden="true" />
              重试
            </button>
          )}

        {isTerminal && canAct && !task.dismissed && (
          <button
            type="button"
            disabled={isMutating}
            onClick={() => onMutate({ task_id: task.id, action: "dismiss" })}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <ArchiveIcon className="size-3" aria-hidden="true" />
            {task.status === "failed" ? "清除" : "归档"}
          </button>
        )}
      </div>

      {pendingBlocker && !isTerminal && (
        <div
          className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs"
          role="region"
          aria-label="成员请求澄清"
        >
          <p className="flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300">
            <HelpCircleIcon className="size-3.5 shrink-0" aria-hidden="true" />
            需要你确认后继续
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-foreground/90">
            {pendingBlocker.body}
          </p>
          {canAct && (
            <>
              {parseBlockerOptions(pendingBlocker.body).length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {parseBlockerOptions(pendingBlocker.body).map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      disabled={isMutating}
                      onClick={() =>
                        onMutate({
                          task_id: task.id,
                          message_id: pendingBlocker.id,
                          action: "clarify_reply",
                          message: choice,
                        })
                      }
                      className="rounded border border-amber-500/40 bg-background px-2 py-0.5 text-xs font-medium hover:bg-amber-500/15 disabled:opacity-50"
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              )}
              <form
                className="mt-1.5 flex gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  const msg = clarifyInput.trim();
                  if (!msg) return;
                  onMutate({
                    task_id: task.id,
                    message_id: pendingBlocker.id,
                    action: "clarify_reply",
                    message: msg,
                  });
                  setClarifyInput("");
                }}
              >
                <input
                  type="text"
                  value={clarifyInput}
                  onChange={(event) => setClarifyInput(event.target.value)}
                  placeholder="澄清或选择后继续…"
                  aria-label="澄清答复"
                  className="min-w-0 flex-1 rounded border bg-background px-2 py-1 text-xs"
                />
                <button
                  type="submit"
                  disabled={isMutating || !clarifyInput.trim()}
                  className="rounded bg-amber-600 px-2 py-1 text-xs text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  回复并继续
                </button>
              </form>
            </>
          )}
        </div>
      )}

      {steeringOpen && !isTerminal && canAct && (
        <form
          className="mt-2 flex gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            const msg = steerInput.trim();
            if (!msg) return;
            onMutate({ task_id: task.id, action: "steer", message: msg });
            setSteerInput("");
            setSteeringOpen(false);
          }}
        >
          <input
            type="text"
            value={steerInput}
            onChange={(event) => setSteerInput(event.target.value)}
            placeholder="输入追加要求或纠偏指令…"
            aria-label="追加要求"
            className="min-w-0 flex-1 rounded border bg-background px-2 py-1 text-xs"
          />
          <button
            type="submit"
            disabled={isMutating || !steerInput.trim()}
            className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground disabled:opacity-50"
          >
            发送
          </button>
        </form>
      )}
    </article>
  );
}
