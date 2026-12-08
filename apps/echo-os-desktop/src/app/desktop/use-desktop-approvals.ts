import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  APPROVAL_SESSION_CHANGED,
  APPROVAL_SESSION_CHANGED_AFTER_SUBMIT,
  APPROVAL_TASK_INTERRUPTED,
  APPROVAL_UNVERIFIABLE,
  approvalConsentSessionCurrent,
  approvalDecisionErrorMessage,
  assertApprovalConsent,
  captureApprovalConsent,
  isDecidableApproval,
  isInterruptedApproval,
  pendingApprovalCount,
  type ApprovalConsent,
} from "@/appliance/task-approval-consent";
import {
  ACTIVE_TASK_STATUSES,
  FAILED_TASK_STATUSES,
  decideEchoTaskApproval,
  type EchoTaskProjection,
  type EchoTaskProjectionResponse,
} from "@/appliance/task-space";
import { taskStatusView } from "@/appliance/task-presentation";
import type { DynamicPillLiveTask } from "@/appliance/shell/mac-dynamic-pill";

export interface DesktopAgentSummary {
  id: string;
  name: string;
  icon?: string;
  avatarUrl?: string;
  description?: string;
}

export function useDesktopApprovals({
  isDeviceOperator,
  taskProjection,
  refreshTaskProjection,
  openTaskSpace,
  desktopAgents,
}: {
  isDeviceOperator: boolean;
  taskProjection: EchoTaskProjectionResponse | null;
  refreshTaskProjection: () => void;
  openTaskSpace: (taskId?: string) => void;
  desktopAgents: readonly DesktopAgentSummary[];
}) {
  const [desktopApprovalConsent, setDesktopApprovalConsent] =
    useState<ApprovalConsent | null>(null);
  const [desktopApprovalBusy, setDesktopApprovalBusy] = useState(false);
  const desktopApprovalBusyRef = useRef(false);
  const desktopMountedRef = useRef(true);

  useEffect(() => {
    desktopMountedRef.current = true;
    return () => {
      desktopMountedRef.current = false;
    };
  }, []);

  const activeTaskCount = taskProjection?.counts.active ?? 0;
  const decidableApprovalCount = pendingApprovalCount(taskProjection);
  const waitingApprovalCount =
    decidableApprovalCount > 0
      ? decidableApprovalCount
      : (taskProjection?.counts.waitingApproval ?? 0);

  const dynamicPillLiveTasks = useMemo<DynamicPillLiveTask[]>(() => {
    const tasks = taskProjection?.tasks ?? [];
    return tasks
      .filter(
        (task) =>
          isDecidableApproval(task) ||
          task.status === "waiting_approval" ||
          ACTIVE_TASK_STATUSES.includes(task.status) ||
          FAILED_TASK_STATUSES.includes(task.status),
      )
      .slice(0, 5)
      .map((task) => {
        const view = taskStatusView(task);
        const agentName =
          desktopAgents.find((agent) => agent.id === task.agentId)?.name ??
          task.agentId ??
          undefined;
        const needsApproval =
          isDecidableApproval(task) || task.status === "waiting_approval";
        const tone: DynamicPillLiveTask["tone"] = needsApproval
          ? "amber"
          : FAILED_TASK_STATUSES.includes(task.status)
            ? "rose"
            : "core";
        return {
          id: task.id,
          title: task.title,
          statusLabel: view.label,
          agentName,
          tone,
          needsApproval,
        };
      });
  }, [desktopAgents, taskProjection?.tasks]);

  const handleRequestDesktopApprovalDecision = useCallback(
    (task: EchoTaskProjection, approved: boolean) => {
      if (!isDeviceOperator) {
        toast.info("请由设备管理员确认该操作");
        return;
      }
      if (isInterruptedApproval(task)) {
        toast.error(APPROVAL_TASK_INTERRUPTED);
        openTaskSpace(task.id);
        return;
      }
      if (!isDecidableApproval(task)) {
        openTaskSpace(task.id);
        return;
      }
      if (!task.approval?.version) {
        toast.error(APPROVAL_UNVERIFIABLE);
        return;
      }
      setDesktopApprovalConsent(captureApprovalConsent(task, approved));
    },
    [isDeviceOperator, openTaskSpace],
  );

  const confirmDesktopApproval = useCallback(async () => {
    if (!desktopApprovalConsent || desktopApprovalBusyRef.current) return;
    const consent = desktopApprovalConsent;
    desktopApprovalBusyRef.current = true;
    setDesktopApprovalBusy(true);
    try {
      const version = assertApprovalConsent(
        consent,
        taskProjection?.tasks ?? [],
      );
      await decideEchoTaskApproval(
        consent.task.id,
        consent.approved,
        `设备管理员从桌面${consent.approved ? "批准" : "拒绝"}任务操作`,
        version,
      );
      refreshTaskProjection();
      if (!desktopMountedRef.current) return;
      if (approvalConsentSessionCurrent(consent)) {
        toast.success(consent.approved ? "操作已批准" : "操作已拒绝");
      } else {
        toast.error(APPROVAL_SESSION_CHANGED_AFTER_SUBMIT);
      }
    } catch (reason) {
      if (desktopMountedRef.current) {
        toast.error(
          !approvalConsentSessionCurrent(consent)
            ? APPROVAL_SESSION_CHANGED
            : reason instanceof Error
              ? approvalDecisionErrorMessage(reason.message)
              : "无法提交审批决定",
        );
      }
    } finally {
      desktopApprovalBusyRef.current = false;
      if (desktopMountedRef.current) {
        setDesktopApprovalBusy(false);
        setDesktopApprovalConsent(null);
      }
    }
  }, [desktopApprovalConsent, refreshTaskProjection, taskProjection?.tasks]);

  return {
    desktopApprovalConsent,
    setDesktopApprovalConsent,
    desktopApprovalBusy,
    activeTaskCount,
    decidableApprovalCount,
    waitingApprovalCount,
    dynamicPillLiveTasks,
    handleRequestDesktopApprovalDecision,
    confirmDesktopApproval,
  };
}
