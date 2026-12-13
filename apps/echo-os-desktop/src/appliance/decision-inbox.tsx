import { useEffect, useRef, useState } from "react";
import {
  ClockAlertIcon,
  InboxIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { SystemAppFrame, SystemAppLightsSpacer } from "./system-app-window";
import {
  APPROVAL_SESSION_CHANGED,
  APPROVAL_SESSION_CHANGED_AFTER_SUBMIT,
  APPROVAL_EXPIRED,
  APPROVAL_EXPIRED_DETAIL,
  APPROVAL_TASK_INTERRUPTED,
  APPROVAL_UNVERIFIABLE,
  approvalDeadlineReached,
  approvalDeadlineText,
  approvalDecisionErrorMessage,
  type ApprovalConsent,
  assertApprovalConsent,
  approvalConsentSessionCurrent,
  captureApprovalConsent,
  dismissExpiredApproval,
  isDecidableApproval,
  isExpiredApproval,
  isInterruptedApproval,
  readDismissedExpiredApprovals,
} from "./task-approval-consent";
import { TaskApprovalDialog, approvalOperation } from "./task-approval-dialog";
import type {
  EchoTaskProjection,
  EchoTaskProjectionResponse,
} from "./task-space";

const RECENT_EXPIRY_MS = 24 * 60 * 60 * 1000;

function reviewPriority(task: EchoTaskProjection, now: number) {
  if (
    !task.approval?.version ||
    isInterruptedApproval(task) ||
    approvalDeadlineReached(task, now)
  )
    return Number.MAX_SAFE_INTEGER;
  const deadline = Date.parse(task.approval.expiresAt ?? "");
  return Number.isFinite(deadline) ? deadline : Number.MAX_SAFE_INTEGER - 1;
}

/** 近 24 小时内因任务时限失效、且没被移除的审批。 */
export function recentExpiredApprovals(
  tasks: readonly EchoTaskProjection[],
  dismissed: readonly string[],
  now = Date.now(),
): EchoTaskProjection[] {
  return tasks.filter((task) => {
    if (!isExpiredApproval(task) || dismissed.includes(task.id)) return false;
    const at = Date.parse(
      task.approvalExpired?.expiredAt ?? task.updatedAt ?? "",
    );
    return !Number.isFinite(at) || now - at <= RECENT_EXPIRY_MS;
  });
}

export function DecisionInbox({
  projection,
  loading,
  error,
  onClose,
  onRefresh,
  onOpenTask,
  onDecision,
  onRerun,
}: {
  projection: EchoTaskProjectionResponse | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onOpenTask: (task: EchoTaskProjection) => void;
  /** 提交审批决定；成功后由它负责刷新任务投影。 */
  onDecision: (
    id: string,
    approved: boolean,
    reason: string,
    version?: string,
  ) => Promise<unknown>;
  /** 以原任务目标启动一次新的运行；成功后由它负责刷新任务投影。 */
  onRerun?: (task: EchoTaskProjection) => Promise<unknown>;
}) {
  const [consent, setConsent] = useState<ApprovalConsent | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const now = Date.now();
  const waiting = (projection?.tasks ?? [])
    .filter(isDecidableApproval)
    .sort((a, b) => reviewPriority(a, now) - reviewPriority(b, now));
  const [dismissed, setDismissed] = useState<string[]>(
    readDismissedExpiredApprovals,
  );
  const expired = recentExpiredApprovals(projection?.tasks ?? [], dismissed);
  const [, setClock] = useState(0);
  useEffect(() => {
    // Keep "还剩 N 分钟" honest while the inbox stays open.
    const timer = window.setInterval(
      () => setClock((tick) => tick + 1),
      30_000,
    );
    return () => window.clearInterval(timer);
  }, []);
  const rerun = async (task: EchoTaskProjection) => {
    if (!onRerun || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    setMessage(null);
    try {
      await onRerun(task);
      if (!alive.current) return;
      setDismissed(dismissExpiredApproval(task.id));
      setMessage("已重新运行，新的任务会出现在任务空间");
    } catch (reason) {
      if (alive.current)
        setActionError(
          reason instanceof Error ? reason.message : "无法重新运行这个任务",
        );
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const dismiss = (task: EchoTaskProjection) => {
    setDismissed(dismissExpiredApproval(task.id));
  };
  const confirm = async () => {
    if (!consent || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    setMessage(null);
    try {
      const version = assertApprovalConsent(consent, projection?.tasks ?? []);
      if (!projection?.available || error) {
        throw new Error("无法核对最新审批状态，请刷新后重新确认。");
      }
      await onDecision(
        consent.task.id,
        consent.approved,
        `设备管理员从审批收件箱${consent.approved ? "批准" : "拒绝"}任务操作`,
        version,
      );
      if (!alive.current) return;
      if (approvalConsentSessionCurrent(consent))
        setMessage(consent.approved ? "操作已批准" : "操作已拒绝");
      else setActionError(APPROVAL_SESSION_CHANGED_AFTER_SUBMIT);
    } catch (reason) {
      if (alive.current)
        setActionError(
          !approvalConsentSessionCurrent(consent)
            ? APPROVAL_SESSION_CHANGED
            : reason instanceof Error
              ? approvalDecisionErrorMessage(reason.message)
              : "无法提交审批决定",
        );
    } finally {
      busyRef.current = false;
      if (alive.current) {
        setBusy(false);
        setConsent(null);
      }
    }
  };
  return (
    <SystemAppFrame
      label="审批收件箱"
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 grid place-items-center bg-scrim/30 p-6"
      className="relative flex h-full min-h-0 flex-col bg-background"
      windowClassName="relative flex h-full min-h-0 flex-col bg-background"
    >
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
        <SystemAppLightsSpacer />
        <ShieldCheckIcon className="size-4 text-warning" />
        <h1 className="flex-1 text-sm font-semibold">审批收件箱</h1>
        <button
          type="button"
          aria-label="刷新审批"
          onClick={onRefresh}
          disabled={busy}
          className="grid size-11 place-items-center rounded-lg"
        >
          <RefreshCwIcon className="size-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [overflow-wrap:anywhere] sm:p-4">
        <p className="mb-4 text-xs text-muted-foreground">
          查看 Agent 当前请求，逐项确认后继续原任务。
        </p>
        {(error || actionError) && (
          <p role="alert" className="mb-3 text-sm text-breach">
            {actionError || error}
          </p>
        )}
        {message && (
          <p role="status" className="mb-3 text-sm text-core">
            {message}
          </p>
        )}
        {!projection?.available ? (
          <p role="status" className="text-sm text-muted-foreground">
            {loading ? "正在读取审批…" : "任务服务暂时不可用"}
          </p>
        ) : waiting.length === 0 && expired.length === 0 ? (
          <div className="grid place-items-center py-16 text-center">
            <InboxIcon
              aria-hidden
              className="size-10 text-muted-foreground"
              strokeWidth={1.4}
            />
            <p className="mt-3 text-sm font-medium text-foreground">
              当前没有等待确认的操作
            </p>
            <p className="mt-1 max-w-80 text-xs text-muted-foreground">
              现在无需处理。Agent 需要你确认时会暂停任务，请求会出现在这里。
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {waiting.map((task) => (
              <li
                key={task.id}
                className="rounded-xl border border-border bg-card p-4"
              >
                <h2 className="text-sm font-semibold">{task.title}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {approvalOperation(task)}
                </p>
                <p className="mt-2 line-clamp-3 text-sm">
                  {task.approval?.reason || "任务需要人工确认"}
                </p>
                {approvalDeadlineText(task.approval?.expiresAt) && (
                  <p className="mt-2 text-xs text-warning">
                    {approvalDeadlineText(task.approval?.expiresAt)}
                  </p>
                )}
                {!task.approval?.version && (
                  <p className="mt-2 text-xs text-warning">
                    {APPROVAL_UNVERIFIABLE}
                  </p>
                )}
                {isInterruptedApproval(task) && (
                  <p className="mt-2 text-xs text-warning">
                    {APPROVAL_TASK_INTERRUPTED}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenTask(task)}
                    className="mr-auto min-h-11 text-xs text-core"
                  >
                    打开原任务
                  </button>
                  {[false, true].map((approved) => (
                    <button
                      key={String(approved)}
                      type="button"
                      disabled={
                        busy ||
                        Boolean(error) ||
                        approvalDeadlineReached(task, now) ||
                        !task.approval?.version ||
                        isInterruptedApproval(task)
                      }
                      onClick={() => {
                        setActionError(null);
                        setMessage(null);
                        setConsent(captureApprovalConsent(task, approved));
                      }}
                      className="min-h-11 rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-40"
                    >
                      {approved ? "批准操作" : "拒绝操作"}
                    </button>
                  ))}
                </div>
              </li>
            ))}
            {expired.map((task) => (
              <li
                key={`expired:${task.id}`}
                className="rounded-xl border border-border bg-card p-4"
              >
                <p className="flex items-center gap-1.5 text-xs font-medium text-warning">
                  <ClockAlertIcon aria-hidden className="size-3.5" />
                  {APPROVAL_EXPIRED}
                </p>
                <h2 className="mt-1.5 text-sm font-semibold">{task.title}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {approvalOperation({
                    ...task,
                    approval: {
                      required: false,
                      tool: task.approvalExpired?.tool ?? null,
                      // The request no longer waits: name the operation only.
                      action: null,
                      reason: task.approvalExpired?.reason ?? null,
                    },
                  })}
                </p>
                <p className="mt-2 text-sm">{APPROVAL_EXPIRED_DETAIL}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenTask(task)}
                    className="mr-auto min-h-11 text-xs text-core"
                  >
                    打开原任务
                  </button>
                  <button
                    type="button"
                    onClick={() => dismiss(task)}
                    disabled={busy}
                    className="min-h-11 rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-40"
                  >
                    不再显示
                  </button>
                  {onRerun && (
                    <button
                      type="button"
                      onClick={() => void rerun(task)}
                      disabled={busy || !task.canRerun}
                      title={
                        task.canRerun ? undefined : "任务收尾后可以重新运行"
                      }
                      className="min-h-11 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-40"
                    >
                      重新运行
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {consent && (
        <TaskApprovalDialog
          consent={consent}
          busy={busy}
          onCancel={() => setConsent(null)}
          onConfirm={() => void confirm()}
        />
      )}
    </SystemAppFrame>
  );
}
