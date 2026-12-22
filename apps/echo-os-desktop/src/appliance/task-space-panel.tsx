import { useEffect, useMemo, useRef, useState } from "react";
import {
  BotIcon,
  CheckCircle2Icon,
  Loader2Icon,
  RefreshCwIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { TaskApprovalDialog } from "./task-approval-dialog";
import {
  APPROVAL_SESSION_CHANGED,
  APPROVAL_SESSION_CHANGED_AFTER_SUBMIT,
  approvalDecisionErrorMessage,
  type ApprovalConsent,
  assertApprovalConsent,
  approvalConsentSessionCurrent,
  captureApprovalConsent,
} from "./task-approval-consent";
import {
  TASK_FILTERS,
  TaskCard,
  type TaskFilter,
  matchesTaskFilter,
} from "./task-space-card";
import { TaskDetailDrawer } from "./task-space-detail-drawer";
import {
  ResumeConfirmDialog,
  TakeoverConfirmDialog,
} from "./task-space-dialogs";
import {
  SystemAppFrame,
  SystemAppLightsSpacer,
  useInSystemAppWindow,
  SystemAppTrafficLights,
} from "@/appliance/system-app-window";
import type {
  EchoTaskProjection,
  EchoTaskProjectionResponse,
} from "@/appliance/task-space";

export function TaskSpacePanel({
  open,
  projection,
  loading,
  error,
  onClose,
  onRefresh,
  onOpenWorkspace,
  onTakeover,
  onResumeExecution,
  onApprovalDecision,
  onRerun,
  focusTaskRequest,
}: {
  open: boolean;
  projection: EchoTaskProjectionResponse | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onOpenWorkspace: (task?: EchoTaskProjection, artifact?: string) => void;
  onTakeover: (taskId: string, reason: string) => Promise<unknown>;
  onResumeExecution: (taskId: string, reason: string) => Promise<unknown>;
  onApprovalDecision: (
    taskId: string,
    approved: boolean,
    reason: string,
    expectedApprovalVersion?: string,
  ) => Promise<unknown>;
  /** 以原任务目标重新运行；成功后由它负责刷新任务投影。 */
  onRerun?: (task: EchoTaskProjection) => Promise<unknown>;
  /** 从桌面任务卡片跳转过来时要展开的任务；每次请求是一个新对象。 */
  focusTaskRequest?: { taskId: string } | null;
}) {
  const inWindow = useInSystemAppWindow();
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [takeoverCandidate, setTakeoverCandidate] =
    useState<EchoTaskProjection | null>(null);
  const [resumeCandidate, setResumeCandidate] =
    useState<EchoTaskProjection | null>(null);
  const [approvalCandidate, setApprovalCandidate] =
    useState<ApprovalConsent | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const tasks = useMemo(
    () =>
      (projection?.tasks ?? []).filter((task) =>
        matchesTaskFilter(task, filter),
      ),
    [filter, projection?.tasks],
  );
  const selectedTask =
    projection?.tasks.find((task) => task.id === selectedTaskId) ?? null;

  useEffect(() => {
    if (open) return;
    setSelectedTaskId(null);
    setTakeoverCandidate(null);
    setResumeCandidate(null);
    setApprovalCandidate(null);
    setActionError(null);
    setActionMessage(null);
  }, [open]);

  useEffect(() => {
    if (!open || !focusTaskRequest) return;
    setFilter("all");
    setSelectedTaskId(focusTaskRequest.taskId);
  }, [focusTaskRequest, open]);

  useEffect(() => {
    // 窗口形态由窗口管理器负责焦点与关闭，Esc 不关闭整个应用。
    if (!open || inWindow) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    const focusHandle = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(focusHandle);
    };
  }, [inWindow, onClose, open]);

  if (!open) return null;

  const confirmTakeover = async () => {
    if (!takeoverCandidate || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await onTakeover(
        takeoverCandidate.id,
        "设备管理员从 Echo 任务空间接管中断任务",
      );
      setActionMessage(
        "任务租约已接管。Agent 会重新核验检查点，再允许恢复执行。",
      );
      setTakeoverCandidate(null);
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "无法接管任务");
      setTakeoverCandidate(null);
    } finally {
      setActionBusy(false);
    }
  };

  const confirmResumeExecution = async () => {
    if (!resumeCandidate || actionBusy) return;
    const task = resumeCandidate;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await onResumeExecution(
        task.id,
        "设备管理员从 Echo 任务空间确认恢复检查点执行",
      );
      setResumeCandidate(null);
      onOpenWorkspace(task);
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : "无法恢复任务执行",
      );
      setResumeCandidate(null);
    } finally {
      setActionBusy(false);
    }
  };

  const confirmApprovalDecision = async () => {
    if (!approvalCandidate || actionBusy) return;
    const { task, approved } = approvalCandidate;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const version = assertApprovalConsent(
        approvalCandidate,
        projection?.tasks ?? [],
      );
      await onApprovalDecision(
        task.id,
        approved,
        `设备管理员${approved ? "批准" : "拒绝"}任务操作`,
        version,
      );
      if (approvalConsentSessionCurrent(approvalCandidate))
        setActionMessage(
          approved
            ? "操作已批准，任务将继续执行。"
            : "操作已拒绝，任务已停止等待。",
        );
      else setActionError(APPROVAL_SESSION_CHANGED_AFTER_SUBMIT);
    } catch (reason) {
      setActionError(
        !approvalConsentSessionCurrent(approvalCandidate)
          ? APPROVAL_SESSION_CHANGED
          : reason instanceof Error
            ? approvalDecisionErrorMessage(reason.message)
            : "无法提交审批决定",
      );
    } finally {
      setApprovalCandidate(null);
      setActionBusy(false);
    }
  };

  const rerunTask = async (task: EchoTaskProjection) => {
    if (!onRerun || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await onRerun(task);
      setActionMessage("已重新运行。新的任务已开始，会出现在列表顶部。");
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : "无法重新运行这个任务",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const counts = projection?.counts;
  return (
    <SystemAppFrame
      label="Echo 任务空间"
      onClose={onClose}
      overlayClassName="fixed inset-0 z-[88] flex items-center justify-center bg-scrim/18 p-4 backdrop-blur-[2px]"
      className="relative flex h-[min(720px,calc(100vh-64px))] w-[min(920px,calc(100vw-32px))] flex-col overflow-hidden rounded-[22px] border border-border bg-background/94 text-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-3xl"
      windowClassName="relative flex size-full flex-col overflow-hidden bg-background text-foreground"
    >
      <header className="flex h-12 shrink-0 items-center border-b border-border bg-card/70 px-4">
        <div className="flex gap-2">
          {inWindow ? (
            <SystemAppLightsSpacer />
          ) : (
            <SystemAppTrafficLights
              closeLabel="关闭任务空间"
              onClose={onClose}
              closeButtonRef={closeButtonRef}
            />
          )}
        </div>
        <div
          id="echo-task-space-title"
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-sm font-medium text-muted-foreground"
        >
          任务空间
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            aria-label="刷新任务"
            className="grid size-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted/70"
          >
            <RefreshCwIcon
              className={cn("size-4", loading && "animate-spin")}
            />
          </button>
          <button
            type="button"
            onClick={() => onOpenWorkspace()}
            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/85"
          >
            打开工作台
          </button>
        </div>
      </header>

      <div className="grid shrink-0 grid-cols-3 gap-3 border-b border-border px-5 py-4 sm:grid-cols-7">
        {(
          [
            ["全部", counts?.total ?? 0, "text-foreground"],
            ["进行中", counts?.active ?? 0, "text-core"],
            ["待确认", counts?.waitingApproval ?? 0, "text-warning"],
            ["已暂停", counts?.paused ?? 0, "text-muted-foreground"],
            ["待恢复", counts?.recoveryNeeded ?? 0, "text-warning"],
            ["异常", Math.max(0, (counts?.failed ?? 0) - (counts?.recoveryNeeded ?? 0)), "text-breach"],
            ["完成", counts?.completed ?? 0, "text-core"],
          ] satisfies Array<[string, number, string]>
        ).map(([label, value, color]) => (
          <div
            key={label}
            className="rounded-xl bg-card/75 px-3 py-2 text-center shadow-sm"
          >
            <div className={cn("text-lg font-semibold", color)}>
              {counts ? value : "—"}
            </div>
            <div className="text-[12px] text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>

      <nav className="flex shrink-0 gap-1 border-b border-border px-5 py-2.5">
        {TASK_FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            aria-pressed={filter === item.id}
            className={cn(
              "rounded-lg px-3 py-1.5 text-xs transition",
              filter === item.id
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
          >
            {item.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <span
            className={cn(
              "size-2 rounded-full",
              projection?.auditIntegrity.ok === false
                ? "bg-breach"
                : projection?.auditIntegrity.ok === true
                  ? "bg-core"
                  : "bg-muted-foreground/50",
            )}
          />
          审计链
        </div>
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {error && (
          <div
            role="alert"
            className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-breach/30 bg-breach/10 px-4 py-3 text-xs text-breach"
          >
            <span className="min-w-0">{error}</span>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="shrink-0 rounded-lg border border-breach/30 bg-card/80 px-2.5 py-1.5 font-medium text-breach transition hover:bg-card disabled:cursor-wait disabled:opacity-60"
            >
              {loading ? "读取中…" : "重试读取"}
            </button>
          </div>
        )}
        {!projection?.available && !loading ? (
          <div className="grid h-full place-items-center text-center">
            <div>
              <BotIcon className="mx-auto size-9 text-muted-foreground" />
              <p className="mt-3 text-sm font-medium text-muted-foreground">
                {error ? "任务服务暂时不可用" : "任务服务正在初始化"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {error
                  ? "请检查 Agent 服务状态，或点击上方“重试读取”。"
                  : "Echo 会直接读取 Echo Agent 的真实 TaskSupervisor，不创建副本。"}
              </p>
            </div>
          </div>
        ) : loading && !projection ? (
          <div className="grid h-full place-items-center text-muted-foreground">
            <Loader2Icon className="size-7 animate-spin" />
          </div>
        ) : tasks.length === 0 ? (
          <div className="grid h-full place-items-center text-center">
            <div>
              <CheckCircle2Icon className="mx-auto size-9 text-core" />
              <p className="mt-3 text-sm font-medium text-muted-foreground">
                当前没有这类任务
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                新的 Agent 任务会自动出现在这里。
              </p>
            </div>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {tasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                selected={selectedTaskId === task.id}
                onSelect={() => {
                  setSelectedTaskId(task.id);
                  setActionError(null);
                  setActionMessage(null);
                }}
              />
            ))}
          </div>
        )}
      </div>

      {selectedTask && (
        <TaskDetailDrawer
          task={selectedTask}
          busy={actionBusy}
          actionError={actionError}
          actionMessage={actionMessage}
          onClose={() => setSelectedTaskId(null)}
          onOpenWorkspace={(artifact) =>
            artifact
              ? onOpenWorkspace(selectedTask, artifact)
              : onOpenWorkspace(selectedTask)
          }
          onRequestTakeover={() => setTakeoverCandidate(selectedTask)}
          onRequestResume={() => setResumeCandidate(selectedTask)}
          onRequestApproval={(approved) =>
            setApprovalCandidate(captureApprovalConsent(selectedTask, approved))
          }
          onRequestRerun={
            onRerun ? () => void rerunTask(selectedTask) : undefined
          }
        />
      )}

      {approvalCandidate && (
        <TaskApprovalDialog
          consent={approvalCandidate}
          busy={actionBusy}
          onCancel={() => setApprovalCandidate(null)}
          onConfirm={() => void confirmApprovalDecision()}
        />
      )}

      {takeoverCandidate && (
        <TakeoverConfirmDialog
          task={takeoverCandidate}
          busy={actionBusy}
          onCancel={() => setTakeoverCandidate(null)}
          onConfirm={() => void confirmTakeover()}
        />
      )}

      {resumeCandidate && (
        <ResumeConfirmDialog
          task={resumeCandidate}
          busy={actionBusy}
          onCancel={() => setResumeCandidate(null)}
          onConfirm={() => void confirmResumeExecution()}
        />
      )}
    </SystemAppFrame>
  );
}
