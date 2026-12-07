import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ListChecksIcon,
  Loader2Icon,
  LockKeyholeIcon,
  PlusIcon,
  SparklesIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { LinkedFileReference } from "./messages/linked-file-reference";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

import { writeCoworkBlackboard } from "@/core/cowork/api";
import { coworkQueryKeys } from "@/core/cowork/hooks";
import {
  coordinationRequest,
  type CoordinationMessage,
  type CoordinationSnapshot,
  type CoordinationTask,
} from "@/core/cowork/coordination";
import { unchangedBackoff } from "@/core/utils/poll-backoff";
import { CoordinationBlackboardPanel } from "./collab/coordination-blackboard-panel";
import { CoordinationCanvasPanel } from "./collab/coordination-canvas-panel";
import { CoordinationDagBar } from "./collab/coordination-dag-bar";
import { CoordinationPlanDialog } from "./collab/coordination-plan-dialog";
import { CoordinationTaskCard } from "./collab/coordination-task-card";
import { MemberDeliveryBubbles } from "./collab/member-delivery-bubbles";
import { useCoordinationStream } from "./collab/use-coordination-stream";

const terminal = new Set(["done", "failed", "cancelled"]);

export function CollaborationCoordination({
  threadId,
  members,
}: {
  threadId: string;
  members: { id: string; name: string; owner?: string }[];
}) {
  // The keyed child prevents drafts and expanded state leaking between groups.
  return (
    <CoordinationPanel key={threadId} threadId={threadId} members={members} />
  );
}

function CoordinationPanel({
  threadId,
  members,
}: {
  threadId: string;
  members: { id: string; name: string; owner?: string }[];
}) {
  const client = useQueryClient();
  const key = ["coordination", threadId];
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const show = (event: Event) => {
      if ((event as CustomEvent).detail?.threadId === threadId) setExpanded(true);
    };
    window.addEventListener("echo:open-coordination", show);
    return () => window.removeEventListener("echo:open-coordination", show);
  }, [threadId]);
  const taskNodes = useRef(new Map<string, HTMLElement>());
  const [focusedTask, setFocusedTask] = useState<string>();
  const focusTask = (id: string) => {
    setFocusedTask(id);
    taskNodes.current.get(id)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    taskNodes.current.get(id)?.focus({ preventScroll: true });
  };
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<"tasks" | "canvas" | "blackboard">("tasks");
  const [planOpen, setPlanOpen] = useState(false);
  const [dismissedProposalId, setDismissedProposalId] = useState<string | null>(
    null,
  );
  const [prompt, setPrompt] = useState("");
  const [assignee, setAssignee] = useState(members[0]?.id ?? "");
  const [dependencies, setDependencies] = useState<string[]>([]);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const query = useQuery({
    queryKey: key,
    queryFn: () => coordinationRequest<CoordinationSnapshot>(threadId),
    enabled: threadId !== "new",
    // Five seconds while tasks move, up to twenty while nothing changes.
    refetchInterval: (current) => unchangedBackoff(current, 5000, 20_000),
    refetchIntervalInBackground: false,
  });
  const change = useMutation({
    mutationFn: ({ suffix, body }: { suffix: string; body: unknown }) =>
      coordinationRequest(threadId, suffix, body),
    onSuccess: (_data, variables) => {
      void client.invalidateQueries({ queryKey: key });
      if (variables.suffix.startsWith("/recruitment/")) {
        void client.invalidateQueries({ queryKey: ["cowork"] });
        void client.invalidateQueries({ queryKey: ["collaboration"] });
      }
      if (variables.suffix === "/tasks") {
        setPrompt("");
        setDependencies([]);
        setCreating(false);
        setRequestId(crypto.randomUUID());
      }
    },
  });
  const data = query.data;
  const tasks = useMemo(() => data?.tasks ?? [], [data?.tasks]);
  const visibleTasks = useMemo(() => tasks.filter((t) => !t.dismissed), [tasks]);
  const archivedTasks = useMemo(() => tasks.filter((t) => t.dismissed), [tasks]);
  const activeTaskIds = useMemo(
    () => tasks.filter((t) => !terminal.has(t.status)).map((t) => t.id),
    [tasks],
  );
  const { byTask: liveByTask, nowMs } = useCoordinationStream(
    threadId,
    activeTaskIds,
  );
  const active = visibleTasks.filter((t) => !terminal.has(t.status));
  const pending = (data?.messages ?? []).filter(
    (m) => m.kind === "handoff" && m.state === "pending",
  );
  const failed = visibleTasks.filter((task) => task.status === "failed");
  const delivered = visibleTasks.filter(
    (task) => task.background === true && task.status === "done",
  );
  const proposal = data?.can_manage ? data.recruitment?.find(item => ["pending", "inviting"].includes(item.status)) : undefined;
  const blockers = (data?.messages ?? []).filter(m => m.kind !== "handoff" && m.kind !== "message" && m.state === "pending");
  const blockerByTask = useMemo(() => {
    const map = new Map<string, CoordinationMessage>();
    for (const m of data?.messages ?? []) {
      if (m.kind !== "handoff" && m.kind !== "message" && m.state === "pending") {
        map.set(m.target_id, m);
      }
    }
    return map;
  }, [data?.messages]);
  const handlePinBlackboard = async (task: CoordinationTask) => {
    const snippet = (task.result || "").trim();
    if (!snippet) return;
    try {
      await writeCoworkBlackboard(
        threadId,
        `任务共识:${task.title || task.id.slice(0, 8)}`,
        snippet.slice(0, 800),
      );
      void client.invalidateQueries({
        queryKey: coworkQueryKeys.group(threadId),
      });
      toast.success("已钉选到共享黑板");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "写入共享黑板失败",
      );
    }
  };
  const hasAttention = Boolean(proposal) || delivered.length > 0 || active.length > 0 || pending.length > 0 || failed.length > 0 || blockers.length > 0 || (data?.resources.length ?? 0) > 0;
  const memberName = (id: string) =>
    members.find((m) => m.id === id)?.name ?? id;
  const taskName = (id: string) =>
    tasks.find((t) => t.id === id)?.title ?? "关联任务";
  const resourceNames: Record<string, string> = {
    "device:desktop": "电脑控制",
    "browser:control": "浏览器控制",
  };
  const resourceName = (id: string) => resourceNames[id] ?? id;
  const canAct = (id: string) => {
    const task = tasks.find((t) => t.id === id);
    return (
      data?.can_write !== false &&
      task &&
      (task.actor_id === data?.actor_id ||
        members.find((m) => m.id === task.member_id)?.owner === data?.actor_id)
    );
  };
  if (!expanded && !hasAttention && !query.isError) return null;
  return (
    <section
      className="mt-2 overflow-hidden rounded-xl border border-border/55 bg-card/70 text-xs backdrop-blur-sm"
      aria-label="任务协作"
    >
      {proposal && dismissedProposalId !== proposal.id ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDismissedProposalId(proposal.id);
          }}
        >
          <DialogContent showCloseButton>
            <DialogTitle>人才缺口 · 邀请成员审批</DialogTitle>
            <DialogDescription>优先使用群内成员。请核对以下缺口；同意后，该候选人才会加入当前群聊及其关联项目，并执行列出的任务。</DialogDescription>
            <div className="max-h-[50vh] space-y-3 overflow-auto text-sm">
              <p><strong>现有成员：</strong>{proposal.roster.map(memberName).join("、")}</p>
              <p><strong>能力缺口：</strong>{proposal.reason}</p>
              <p><strong>全局候选：</strong>{memberName(proposal.candidate_id)}</p>
              <p className="whitespace-pre-wrap"><strong>拟承担任务：</strong>{proposal.prompt}</p>
              <p className="text-muted-foreground">加入后可读取本群共享历史与项目上下文；私聊内容不会共享。</p>
            </div>
            {change.isError && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={change.isPending || proposal.status === "inviting"} onClick={() => change.mutate({ suffix: `/recruitment/${proposal.id}`, body: { accept: false } })}>不同意</Button>
              <Button disabled={change.isPending} onClick={() => change.mutate({ suffix: `/recruitment/${proposal.id}`, body: { accept: true } })}>{proposal.status === "inviting" ? "继续已批准的邀请" : "同意邀请并安排任务"}</Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
      {proposal && dismissedProposalId === proposal.id ? (
        <button
          type="button"
          onClick={() => setDismissedProposalId(null)}
          className="flex w-full items-center justify-between gap-2 border-b border-border/50 bg-amber-500/10 px-3 py-1.5 text-left text-xs font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
        >
          <span>待审批成员邀请：{memberName(proposal.candidate_id)}</span>
          <span className="underline">查看并审批</span>
        </button>
      ) : null}
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-muted-foreground transition-colors hover:text-foreground"
        aria-expanded={expanded}
        aria-label="任务协作"
        onClick={() => setExpanded(!expanded)}
      >
        {active.length > 0 ? (
          <Loader2Icon
            className="size-3.5 shrink-0 animate-spin text-primary"
            aria-hidden="true"
          />
        ) : failed.length > 0 ? (
          <AlertCircleIcon
            className="size-3.5 shrink-0 text-destructive"
            aria-hidden="true"
          />
        ) : delivered.length > 0 && blockers.length === 0 ? (
          <CheckCircle2Icon
            className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
        ) : (
          <ListChecksIcon className="size-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate font-medium text-foreground/85">
          {[
            active.length ? `${active.length} 项进行中` : "",
            pending.length ? `${pending.length} 项待交接` : "",
            failed.length ? `${failed.length} 项失败待查看` : "",
            delivered.length ? `${delivered.length} 项已交付` : "",
            blockers.length ? `${blockers.length} 项阻塞待处理` : "",
          ].filter(Boolean).join(" · ") || (query.isError ? "协作记录暂不可用" : (data?.resources.length ?? 0) > 0 ? "协作资源使用中" : "协作记录")}
        </span>
        {(data?.resources.length ?? 0) > 0 && (
          <LockKeyholeIcon className="size-3.5 shrink-0" aria-label="有资源正在使用" />
        )}
        <ChevronDownIcon
          className={`ml-auto size-3.5 shrink-0 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {!expanded && delivered.length > 0 && (
        <MemberDeliveryBubbles tasks={delivered} members={members} />
      )}
      {expanded && (
        <div className="max-h-[420px] space-y-2.5 overflow-auto border-t border-border/45 px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="协作工作区视图"
              className="inline-flex rounded-lg bg-muted/45 p-0.5"
            >
              {(
                [
                  { id: "tasks", label: "任务协作" },
                  { id: "canvas", label: "共享画布" },
                  { id: "blackboard", label: "共享黑板" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    tab === item.id
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPlanOpen(true)}
                disabled={!data?.runner_enabled || data?.can_write === false || !members.length}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-50"
              >
                <SparklesIcon className="size-3" aria-hidden="true" />
                智能分工
              </button>
              {tab === "tasks" && !creating && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-50"
                  disabled={
                    !data?.runner_enabled ||
                    data?.can_write === false ||
                    !members.length
                  }
                  onClick={() => {
                    setAssignee(members[0]?.id ?? "");
                    setCreating(true);
                  }}
                >
                  <PlusIcon className="size-3" />
                  安排任务
                </button>
              )}
            </div>
          </div>
          {tab === "canvas" ? (
            <CoordinationCanvasPanel
              threadId={threadId}
              members={members}
              canWrite={data?.can_write !== false}
              runnerEnabled={Boolean(data?.runner_enabled)}
              onSwitchToTasks={() => setTab("tasks")}
            />
          ) : tab === "blackboard" ? (
            <CoordinationBlackboardPanel
              threadId={threadId}
              canWrite={data?.can_write !== false}
            />
          ) : (
            <>
              <CoordinationDagBar
                tasks={visibleTasks}
                liveByTask={liveByTask}
                nowMs={nowMs}
                members={members}
                onFocusTask={focusTask}
              />
          {query.isPending && <p role="status">正在读取协作记录…</p>}
          {query.isError && (
            <div role="alert">
              协作记录暂不可用{" "}
              <button
                className="underline"
                onClick={() => void query.refetch()}
              >
                重新加载
              </button>
            </div>
          )}
          {data?.resources.map((r) => (
            <p
              key={r.resource}
              className="flex items-center gap-1 text-warning"
            >
              <LockKeyholeIcon className="size-3" />
              {resourceName(r.resource)} 正在使用 · <button className="underline" onClick={() => focusTask(r.task_id)}>{taskName(r.task_id)}</button>
            </p>
          ))}
          {failed.some((task) => canAct(task.id)) && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={change.isPending}
                className="text-muted-foreground underline hover:text-foreground"
                onClick={() => {
                  const ownFailed = failed.filter((task) => canAct(task.id));
                  void Promise.all(
                    ownFailed.map((task) =>
                      change.mutateAsync({
                        suffix: "/receipt",
                        body: { task_id: task.id, action: "dismiss" },
                      }),
                    ),
                  );
                }}
              >
                清空失败项 ({failed.filter((task) => canAct(task.id)).length})
              </button>
            </div>
          )}
          {visibleTasks.length > 0 && (
            <div className="divide-y divide-border/40">
              {visibleTasks.map((task) => (
                <CoordinationTaskCard
                  key={task.id}
                  task={task}
                  live={liveByTask.get(task.id)}
                  nowMs={nowMs}
                  focused={focusedTask === task.id}
                  memberLabel={memberName(task.member_id)}
                  taskName={taskName}
                  canAct={Boolean(canAct(task.id))}
                  canRetry={Boolean(data?.runner_enabled)}
                  isMutating={change.isPending}
                  pendingBlocker={blockerByTask.get(task.id)}
                  onMutate={(body) => change.mutate({ suffix: "/receipt", body })}
                  onPinBlackboard={
                    data?.can_write !== false ? (item) => void handlePinBlackboard(item) : undefined
                  }
                  cardRef={(node) => {
                    if (node) taskNodes.current.set(task.id, node);
                    else taskNodes.current.delete(task.id);
                  }}
                />
              ))}
            </div>
          )}
          {archivedTasks.length > 0 && (
            <details className="pt-1">
              <summary className="cursor-pointer text-muted-foreground">
                已归档记录 ({archivedTasks.length})
              </summary>
              <div className="mt-2 space-y-2 opacity-75">
                {archivedTasks.map((task) => (
                  <CoordinationTaskCard
                    key={task.id}
                    task={task}
                    live={liveByTask.get(task.id)}
                    nowMs={nowMs}
                    focused={focusedTask === task.id}
                    memberLabel={memberName(task.member_id)}
                    taskName={taskName}
                    canAct={Boolean(canAct(task.id))}
                    canRetry={Boolean(data?.runner_enabled)}
                    isMutating={change.isPending}
                    onMutate={(body) =>
                      change.mutate({ suffix: "/receipt", body })
                    }
                    cardRef={(node) => {
                      if (node) taskNodes.current.set(task.id, node);
                      else taskNodes.current.delete(task.id);
                    }}
                  />
                ))}
              </div>
            </details>
          )}
          {(data?.messages ?? [])
            .filter((m) => m.kind !== "message")
            .map((m) => (
              <article key={m.id} className="rounded-lg bg-muted/30 px-2.5 py-2">
                <p className="font-medium">
                  {m.kind === "handoff" ? "任务交接" : "遇到阻塞"} ·{" "}
                  {m.state === "acknowledged" ? "已接收" : "待接收"}
                </p>
                <p className="mt-1 text-muted-foreground">
                  来自 <button className="underline" onClick={() => focusTask(m.source_id)}>{taskName(m.source_id)}</button> → <button className="underline" onClick={() => focusTask(m.target_id)}>{taskName(m.target_id)}</button>
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words">{m.body}</p>
                {m.artifacts.map((a, i) => (
                  <div
                    key={i}
                    className="mt-2 border-l-2 pl-2 text-muted-foreground"
                  >
                    <p className="break-all">
                      <LinkedFileReference path={a.path} /> · {a.version}
                    </p>
                    <p>交付方验证说明：{a.verification}</p>
                  </div>
                ))}
                {m.state === "pending" && canAct(m.target_id) && (
                  <button
                    className="mt-2 rounded-md border border-border/60 bg-background px-2 py-1 text-xs font-medium hover:bg-muted/60"
                    disabled={change.isPending}
                    onClick={() =>
                      change.mutate({
                        suffix: "/receipt",
                        body: {
                          task_id: m.target_id,
                          message_id: m.id,
                          action: "acknowledge",
                        },
                      })
                    }
                  >
                    确认接收
                  </button>
                )}
              </article>
            ))}
          {data?.messages.some((m) => m.kind === "message") && (
            <details>
              <summary className="cursor-pointer text-muted-foreground">
                成员协调消息
              </summary>
              {data.messages
                .filter((m) => m.kind === "message")
                .map((m) => (
                  <p
                    key={m.id}
                    className="mt-2 whitespace-pre-wrap break-words"
                  >
                    {taskName(m.source_id)} → {taskName(m.target_id)}：{m.body}
                  </p>
                ))}
            </details>
          )}
          {data && !tasks.length && (
            <p className="text-muted-foreground">
              还没有协作任务。可为成员安排工作，并指定需要等待的交付。
            </p>
          )}
          {data && !data.runner_enabled && (
            <p role="status" className="text-warning">
              后台执行器暂不可用，恢复后才能安排新任务。
            </p>
          )}
          {creating && (
            <form
              className="space-y-2 rounded-lg bg-muted/25 p-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                change.mutate({
                  suffix: "/tasks",
                  body: {
                    assignee,
                    prompt,
                    request_id: requestId,
                    dependencies,
                  },
                });
              }}
            >
              <label className="block">
                执行成员
                <select
                  className="ml-2 rounded border bg-background p-1"
                  aria-label="执行成员"
                  value={assignee}
                  onChange={(e) => {
                    setAssignee(e.target.value);
                    setRequestId(crypto.randomUUID());
                  }}
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <textarea
                className="w-full resize-y rounded border bg-background p-2"
                required
                maxLength={12000}
                aria-label="任务要求"
                placeholder="描述具体工作和交付要求"
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  setRequestId(crypto.randomUUID());
                }}
              />
              {tasks.filter((t) => !["failed", "cancelled"].includes(t.status))
                .length > 0 && (
                <fieldset>
                  <legend>等待这些任务完成（可选）</legend>
                  {tasks
                    .filter((t) => !["failed", "cancelled"].includes(t.status))
                    .map((t) => (
                      <label key={t.id} className="mt-1 flex gap-2">
                        <input
                          type="checkbox"
                          checked={dependencies.includes(t.id)}
                          onChange={(e) => {
                            setDependencies(
                              e.target.checked
                                ? [...dependencies, t.id]
                                : dependencies.filter((id) => id !== t.id),
                            );
                            setRequestId(crypto.randomUUID());
                          }}
                        />
                        <span className="truncate">{t.title}</span>
                      </label>
                    ))}
                </fieldset>
              )}
              <div className="flex gap-2">
                <button
                  className="rounded bg-primary px-2 py-1 text-primary-foreground"
                  disabled={
                    change.isPending ||
                    !prompt.trim() ||
                    !assignee ||
                    data?.can_write === false ||
                    !data?.runner_enabled
                  }
                >
                  开始任务
                </button>
                <button
                  type="button"
                  className="rounded border px-2 py-1"
                  onClick={() => setCreating(false)}
                >
                  收起
                </button>
              </div>
            </form>
          )}
              {change.isError && (
                <p role="alert" className="text-destructive">
                  {change.error.message}
                </p>
              )}
            </>
          )}
          <CoordinationPlanDialog
            open={planOpen}
            onOpenChange={setPlanOpen}
            threadId={threadId}
            members={members}
            runnerEnabled={Boolean(data?.runner_enabled)}
            canWrite={data?.can_write !== false}
          />
        </div>
      )}
    </section>
  );
}
