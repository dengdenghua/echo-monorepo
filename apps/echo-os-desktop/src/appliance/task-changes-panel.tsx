import { useEffect, useRef, useState } from "react";
import { RotateCcwIcon } from "lucide-react";
import {
  currentActorId,
  getAuthSessionRevision,
  getToken,
} from "@/core/auth/api";
import { requestHighRiskApproval } from "./approval";
import { desktopActionHref } from "./desktop-actions";
import {
  applyOrganizationPlan,
  isOrganizationPlanId,
  type OrganizationResult,
} from "./file-organization";
import { HighRiskApprovalDialog } from "./high-risk-approval-dialog";
import {
  captureChangesSession,
  changesFileAction,
  fetchTaskChanges,
  previewTaskUndo,
  type TaskChanges,
  type TaskFileChange,
} from "./task-changes";

function ChangesList({ view }: { view: TaskChanges }) {
  const [all, setAll] = useState(false);
  const planned = view.phase === "planned";
  const rows = all ? view.changes : view.changes.slice(0, 8);
  return (
    <div className="mt-2 space-y-2">
      <p className="text-[12px] text-muted-foreground">
        {planned ? "原位置 → 计划位置" : "执行前 → 目前可核验的位置"}
      </p>
      {rows.map((change: TaskFileChange) => {
        const after = planned ? change.plannedAfter : change.after;
        return (
          <div
            key={change.id}
            className="rounded-lg border border-border bg-card px-2 py-2 text-[12px]"
          >
            <p className="break-all text-muted-foreground">
              {change.before.path}
            </p>
            <p className="mt-1 break-all font-medium text-foreground">
              → {after.path ?? (planned ? "待确定" : "暂无法核验")}
            </p>
            <p className="mt-1 text-muted-foreground">
              {change.evidence === "verified"
                ? "已核验移动结果，内容保持一致"
                : change.evidence === "reverted"
                  ? "已撤销，原位置和内容已核验"
                  : change.evidence === "unchanged"
                    ? "未确认执行变更，原文件仍可核验"
                    : change.evidence === "planned"
                      ? change.status === "ready"
                        ? "计划中的移动，尚未执行"
                        : "计划中存在待复核项"
                      : "执行情况待核验"}
            </p>
            {!planned &&
              change.evidence === "uncertain" &&
              change.plannedAfter.path && (
                <p className="mt-1 break-all text-amber-700">
                  计划位置：{change.plannedAfter.path}
                </p>
              )}
          </div>
        );
      })}
      {!all && view.changes.length > rows.length && (
        <button
          type="button"
          className="text-[12px] text-blue-600"
          onClick={() => setAll(true)}
        >
          查看全部 {view.changes.length} 条
        </button>
      )}
    </div>
  );
}

export function TaskChangesPanel({ taskId }: { taskId: string }) {
  const [view, setView] = useState<TaskChanges | null>(null);
  const [undo, setUndo] = useState<TaskChanges | null>(null);
  const [undoApprovalOpen, setUndoApprovalOpen] = useState(false);
  const [undoResult, setUndoResult] = useState<OrganizationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const session = useRef(captureChangesSession());
  const actor = currentActorId();
  const authRevision = getAuthSessionRevision();
  const token = getToken();
  useEffect(() => {
    setUndoResult(null);
  }, [taskId, actor, authRevision, token]);
  useEffect(() => {
    mounted.current = true;
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    session.current = captureChangesSession();
    setView(null);
    setUndo(null);
    setUndoApprovalOpen(false);
    setError(null);
    setLoading(true);
    setBusy(false);
    busyRef.current = false;
    fetchTaskChanges(taskId, request.signal)
      .then((result) => {
        if (!request.signal.aborted && session.current.current())
          setView(result);
      })
      .catch((reason) => {
        if (!request.signal.aborted && session.current.current())
          setError(
            reason instanceof Error ? reason.message : "无法读取变更记录。",
          );
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => {
      mounted.current = false;
      request.abort();
      controller.current?.abort();
    };
  }, [taskId, revision, actor, authRevision, token]);
  const makeUndo = async () => {
    if (!view || undo || busyRef.current || !session.current.current()) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setUndo(null);
    const request = new AbortController();
    controller.current?.abort();
    controller.current = request;
    try {
      const preview = await previewTaskUndo(view, request.signal);
      if (
        !request.signal.aborted &&
        mounted.current &&
        session.current.current()
      )
        setUndo(preview);
    } catch (reason) {
      if (
        !request.signal.aborted &&
        mounted.current &&
        session.current.current()
      )
        setError(
          reason instanceof Error ? reason.message : "无法生成撤销预览。",
        );
    } finally {
      if (!request.signal.aborted && mounted.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };
  const current = session.current.current();
  const visible = current ? view : null;
  const visibleUndo = current ? undo : null;
  const files = visibleUndo ? changesFileAction(visibleUndo) : null;
  const canExecuteUndo = Boolean(
    visibleUndo &&
      isOrganizationPlanId(visibleUndo.planId) &&
      visibleUndo.changes.some((change) => change.status === "ready"),
  );
  const handleExecuteUndo = async (password: string) => {
    if (!visibleUndo?.planId || !isOrganizationPlanId(visibleUndo.planId)) {
      throw new Error("当前撤销预演未绑定有效计划，请刷新重试。");
    }
    const approval = await requestHighRiskApproval(
      "files.organize.undo",
      visibleUndo.planId,
      password,
    );
    const result = await applyOrganizationPlan(
      visibleUndo.planId,
      approval.approvalToken,
    );
    if (!mounted.current || !session.current.current()) return;
    setUndoResult(result);
    setUndoApprovalOpen(false);
    setUndo(null);
    setRevision((value) => value + 1);
  };
  return (
    <section
      aria-label="任务变化记录"
      className="rounded-xl border border-border bg-muted px-3 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">执行变化</h3>
        <button
          type="button"
          className="text-[12px] text-blue-600"
          disabled={loading || busy}
          onClick={() => setRevision((value) => value + 1)}
        >
          刷新变更
        </button>
      </div>
      {loading && (
        <p className="mt-2 text-[12px] text-muted-foreground">
          正在核验操作记录…
        </p>
      )}
      {error && current && (
        <p role="alert" className="mt-2 text-[12px] text-red-700">
          {error}
        </p>
      )}
      {visible && !visible.available && (
        <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
          {visible.reason === "provider_unavailable"
            ? "当前服务无法读取此任务的操作证据。"
            : "此任务尚无可核验的文件变化记录。"}
        </p>
      )}
      {visible?.available && (
        <>
          <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
            {visible.phase === "planned"
              ? "这是已保存的预演计划，尚未执行。执行前仍会重新核验文件与权限。"
              : "记录来自文件服务的执行回执，并重新核验目前的文件位置和内容。"}
          </p>
          <ChangesList
            key={[visible.planId, visible.revision].join(":")}
            view={visible}
          />
          {visible.canPreviewUndo && (
            <button
              type="button"
              onClick={makeUndo}
              disabled={busy || Boolean(visibleUndo)}
              className="mt-3 rounded-lg border border-input bg-card px-2 py-1.5 text-[12px] disabled:opacity-50"
            >
              {busy
                ? "正在生成预览…"
                : visibleUndo
                  ? "撤销预览已生成"
                  : "预览撤销"}
            </button>
          )}
        </>
      )}
      {visibleUndo && (
        <section
          aria-label="撤销预演"
          className="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-2"
        >
          <h4 className="text-xs font-semibold text-blue-800">撤销预演</h4>
          <p className="mt-1 text-[12px] leading-5 text-blue-700">
            仅生成了新计划，尚未移动文件。核对上方计划位置后可直接在本页输入管理员密码执行回滚；冲突项不会直接覆盖。
          </p>
          <ChangesList key={visibleUndo.planId} view={visibleUndo} />
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {canExecuteUndo && (
              <button
                type="button"
                data-testid="task-undo-execute-btn"
                onClick={() => setUndoApprovalOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[12px] font-semibold text-primary-foreground transition hover:opacity-90"
              >
                <RotateCcwIcon className="size-3.5" aria-hidden />
                <span>确认密码并立即回滚</span>
              </button>
            )}
            {files && (
              <a
                href={desktopActionHref(files)}
                className="inline-block text-[12px] text-blue-700"
              >
                在文件管理器查看并确认
              </a>
            )}
          </div>
        </section>
      )}
      {undoResult && current && (
        <div
          role="status"
          data-testid="task-undo-result-banner"
          className="mt-3 rounded-lg border border-core/30 bg-core/10 px-2.5 py-2 text-[12px] text-foreground"
        >
          已执行安全回滚：恢复 {undoResult.counts.moved} 项
          {undoResult.counts.conflicts > 0
            ? ` · ${undoResult.counts.conflicts} 项因冲突保留现状`
            : ""}
          {undoResult.counts.failed > 0
            ? ` · ${undoResult.counts.failed} 项未完成`
            : ""}
        </div>
      )}
      <HighRiskApprovalDialog
        open={undoApprovalOpen}
        title="确认执行文件回滚"
        description="Echo 将严格按照已核验的撤销预演计划，把已移动的文件安全还原回执行前位置，并保留完整审计记录。"
        targetLabel={visibleUndo?.rootPath || visibleUndo?.planId || undefined}
        confirmLabel="验证密码并回滚"
        onCancel={() => setUndoApprovalOpen(false)}
        onConfirm={handleExecuteUndo}
      />
    </section>
  );
}
