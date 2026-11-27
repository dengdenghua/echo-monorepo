import { CrosshairIcon, ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { authHeader } from "@/appliance/auth";
import { analyzeTaskSentinel } from "@/core/ambient";
import {
  captureComputerScreen,
  captureComputerWindowPreview,
  getComputerStatus,
  type AutomationTarget,
} from "@/core/computer/api";
import { cn } from "@/lib/utils";
import type { ApprovalConsent } from "./task-approval-consent";
import { approvalOperation } from "./task-presentation";

export { approvalOperation };

type PendingControlRect = {
  x?: number | null;
  y?: number | null;
  width?: number | null;
  height?: number | null;
  left?: number | null;
  top?: number | null;
  right?: number | null;
  bottom?: number | null;
};

type PendingComputerActivityItem = {
  action?: {
    action?: string;
    x?: number;
    y?: number;
    text?: string;
    matched_control?: {
      name?: string | null;
      control_type?: string | null;
      rect?: PendingControlRect | null;
    } | null;
    automation_target?: AutomationTarget | null;
  };
  risk?: { level?: string; reason?: string };
};

type ApprovalVisualPreview = {
  dataUrl: string;
  actionName: string;
  riskLevel: string;
  point: { x: number; y: number } | null;
  pointPct: { x: number; y: number } | null;
  boxPct: { left: number; top: number; width: number; height: number } | null;
  controlLabel: string | null;
  targetLabel: string | null;
};

function computeBoxPercentages(
  rect: PendingControlRect | null | undefined,
  screenWidth: number,
  screenHeight: number,
): ApprovalVisualPreview["boxPct"] {
  if (!rect || screenWidth <= 0 || screenHeight <= 0) return null;
  const left =
    typeof rect.left === "number"
      ? rect.left
      : typeof rect.x === "number"
        ? rect.x
        : null;
  const top =
    typeof rect.top === "number"
      ? rect.top
      : typeof rect.y === "number"
        ? rect.y
        : null;
  const width =
    typeof rect.width === "number"
      ? rect.width
      : typeof rect.right === "number" && left !== null
        ? rect.right - left
        : null;
  const height =
    typeof rect.height === "number"
      ? rect.height
      : typeof rect.bottom === "number" && top !== null
        ? rect.bottom - top
        : null;
  if (
    left === null ||
    top === null ||
    width === null ||
    height === null ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return {
    left: Math.max(0, Math.min(100, (left / screenWidth) * 100)),
    top: Math.max(0, Math.min(100, (top / screenHeight) * 100)),
    width: Math.max(1, Math.min(100, (width / screenWidth) * 100)),
    height: Math.max(1, Math.min(100, (height / screenHeight) * 100)),
  };
}

export function TaskApprovalDialog({
  consent,
  busy,
  onCancel,
  onConfirm,
}: {
  consent: ApprovalConsent;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [visualPreview, setVisualPreview] =
    useState<ApprovalVisualPreview | null>(null);
  useEffect(() => {
    const previous = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  useEffect(() => {
    // 提交中按钮被禁用会让焦点掉到 body；把焦点留在对话框里，Tab 才不会跑到背后的窗口。
    const dialog = dialogRef.current;
    if (busy && dialog && !dialog.contains(document.activeElement))
      dialog.focus();
  }, [busy]);

  const approvalTool = consent.task.approval?.tool;
  const approvalAction = consent.task.approval?.action;
  const isGuiTool =
    /(?:computer|browser|mouse|keyboard|screen|click|type|echo_computer)/i.test(
      `${approvalTool ?? ""} ${approvalAction ?? ""}`,
    );

  useEffect(() => {
    setVisualPreview(null);
    if (!isGuiTool || typeof fetch !== "function") return;
    let cancelled = false;

    const loadVisualPreview = async () => {
      try {
        const [activityResult, statusResult] = await Promise.allSettled([
          fetch("/api/computer/activity?limit=10", {
            headers: authHeader(),
          }).then((res) =>
            res.ok
              ? (res.json() as Promise<{
                  pending_actions?: PendingComputerActivityItem[];
                }>)
              : null,
          ),
          getComputerStatus(),
        ]);
        if (cancelled) return;
        const activityBody =
          activityResult.status === "fulfilled" ? activityResult.value : null;
        const pending = activityBody?.pending_actions?.[0];
        const pendingAction = pending?.action;
        if (!pendingAction) return;

        const target = pendingAction.automation_target ?? null;
        let dataUrl = "";
        if (target?.kind === "desktop_window") {
          const preview = await captureComputerWindowPreview(target).catch(
            () => null,
          );
          if (preview?.ok && typeof preview.data_url === "string") {
            dataUrl = preview.data_url;
          }
        }
        if (!dataUrl) {
          const shot = await captureComputerScreen().catch(() => null);
          if (shot?.ok && shot.data_url) {
            dataUrl = shot.data_url;
          }
        }
        if (cancelled || !dataUrl) return;

        const screen =
          statusResult.status === "fulfilled"
            ? statusResult.value?.screen
            : undefined;
        const screenW = Number(screen?.width || 0);
        const screenH = Number(screen?.height || 0);
        const hasPoint =
          typeof pendingAction.x === "number" &&
          typeof pendingAction.y === "number";
        const point = hasPoint
          ? { x: pendingAction.x!, y: pendingAction.y! }
          : null;
        const pointPct =
          point && screenW > 0 && screenH > 0
            ? {
                x: Math.max(0, Math.min(100, (point.x / screenW) * 100)),
                y: Math.max(0, Math.min(100, (point.y / screenH) * 100)),
              }
            : null;
        const ctrl = pendingAction.matched_control;
        const controlLabel = ctrl?.name
          ? `${ctrl.name}${ctrl.control_type ? ` (${ctrl.control_type})` : ""}`
          : null;
        const targetLabel = target?.title
          ? `${target.app_name ? `${target.app_name} · ` : ""}${target.title}`
          : null;

        setVisualPreview({
          dataUrl,
          actionName: pendingAction.action || approvalAction || "action",
          riskLevel: pending.risk?.level || "medium",
          point,
          pointPct,
          boxPct: computeBoxPercentages(ctrl?.rect, screenW, screenH),
          controlLabel,
          targetLabel,
        });
      } catch {
        // Leave text approval intact if visual telemetry is unavailable.
      }
    };

    void loadVisualPreview();
    return () => {
      cancelled = true;
    };
  }, [approvalAction, isGuiTool]);

  const reason = consent.task.approval?.reason;
  const sentinel = analyzeTaskSentinel(consent.task);
  return (
    <div className="absolute inset-0 z-30 grid place-items-center bg-slate-950/30 p-5 backdrop-blur-sm">
      <section
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-label="确认审批决定"
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (!busy) onCancel();
          }
          if (event.key === "Tab") {
            const buttons =
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                "button:not(:disabled)",
              );
            const first = buttons[0],
              last = buttons[buttons.length - 1];
            if (!first) {
              event.preventDefault();
            } else if (
              event.shiftKey &&
              (document.activeElement === first ||
                document.activeElement === event.currentTarget)
            ) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        }}
        className={cn(
          "w-full rounded-2xl border border-border bg-card p-5 shadow-2xl outline-none",
          visualPreview ? "max-w-md" : "max-w-sm",
        )}
      >
        <div className="flex items-start gap-3">
          <ShieldCheckIcon className="size-8 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-foreground">
              {consent.approved ? "批准这个操作？" : "拒绝这个操作？"}
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {consent.task.title}
            </p>
            <p className="text-xs leading-5 text-muted-foreground">
              {approvalOperation(consent.task)}
            </p>
            {reason && (
              <p className="text-xs leading-5 text-muted-foreground">
                {reason}
              </p>
            )}
            {visualPreview && (
              <div
                data-testid="approval-visual-preview"
                className="mt-3 overflow-hidden rounded-xl border border-rose-500/35 bg-slate-950/90"
              >
                <div className="flex items-center justify-between gap-2 border-b border-white/10 px-2.5 py-1.5 text-[11px] text-slate-200">
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                    <CrosshairIcon className="size-3.5 shrink-0 text-rose-400" />
                    <span className="truncate">
                      {visualPreview.targetLabel || "GUI 视觉定位预演"}
                    </span>
                  </span>
                  <span className="shrink-0 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                    {visualPreview.actionName} · {visualPreview.riskLevel}
                  </span>
                </div>
                <div className="relative aspect-video w-full overflow-hidden">
                  <img
                    src={visualPreview.dataUrl}
                    alt="待审批操作视觉预演"
                    className="size-full object-contain"
                  />
                  {visualPreview.boxPct && (
                    <div
                      aria-hidden
                      style={{
                        left: `${visualPreview.boxPct.left}%`,
                        top: `${visualPreview.boxPct.top}%`,
                        width: `${visualPreview.boxPct.width}%`,
                        height: `${visualPreview.boxPct.height}%`,
                      }}
                      className="pointer-events-none absolute rounded border-2 border-rose-500 bg-rose-500/15 shadow-[0_0_14px_rgba(244,63,94,0.45)]"
                    />
                  )}
                  {visualPreview.pointPct && (
                    <div
                      data-testid="approval-target-reticle"
                      aria-hidden
                      style={{
                        left: `${visualPreview.pointPct.x}%`,
                        top: `${visualPreview.pointPct.y}%`,
                      }}
                      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                    >
                      <span className="block size-5 animate-ping rounded-full bg-rose-500/50" />
                      <span className="absolute left-1/2 top-1/2 block size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-rose-500 shadow" />
                    </div>
                  )}
                </div>
                {(visualPreview.controlLabel || visualPreview.point) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-2.5 py-1 text-[11px] text-slate-300">
                    {visualPreview.controlLabel && (
                      <span className="truncate">
                        控件：{visualPreview.controlLabel}
                      </span>
                    )}
                    {visualPreview.point && (
                      <span className="font-mono text-rose-200">
                        ({visualPreview.point.x}, {visualPreview.point.y})
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
            {(sentinel.level === "tainted" || sentinel.level === "guarded") && (
              <div
                data-testid="sentinel-approval-badge"
                className={cn(
                  "mt-3 rounded-xl border px-3 py-2 text-xs leading-5",
                  sentinel.level === "tainted"
                    ? "border-breach/40 bg-breach/10 text-breach"
                    : "border-warning/35 bg-warning/10 text-warning",
                )}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <ShieldAlertIcon className="size-3.5 shrink-0" aria-hidden />
                  <span>{sentinel.badgeLabel}</span>
                </div>
                <p className="mt-0.5 text-[11px] leading-4 opacity-90">
                  {sentinel.reason}
                </p>
              </div>
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            ref={cancelRef}
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-border px-3 py-2 text-xs"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={cn(
              "rounded-lg px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60",
              // Approve is the view's one monochrome primary action; reject is a breach.
              consent.approved ? "bg-primary" : "bg-breach",
            )}
          >
            {busy ? "提交中…" : "确认"}
          </button>
        </div>
      </section>
    </div>
  );
}
