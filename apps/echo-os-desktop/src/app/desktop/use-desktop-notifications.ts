import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { NativeNotification } from "@/types/electron";
import type { ServiceHealthStatus } from "@/appliance/diagnostics";
import type { CrossScreenHandoff } from "@/core/ambient";
import type { RelayContextToWorkbenchPayload } from "@/appliance/agent-workspace";
import { isDecidableApproval } from "@/appliance/task-approval-consent";
import {
  ACTIVE_TASK_STATUSES,
  FAILED_TASK_STATUSES,
  type EchoTaskProjectionResponse,
} from "@/appliance/task-space";
import { taskStatusView } from "@/appliance/task-presentation";
import type { MacActionableNotificationItem } from "@/appliance/shell/mac-control-center";
import type { DesktopAgentSummary } from "./use-desktop-approvals";

export function useDesktopNotifications({
  notificationsOpen,
  taskProjection,
  waitingApprovalCount,
  desktopAgents,
  serviceHealth,
  incomingTvHandoffs,
  openTaskSpace,
  relayContextToWorkbench,
  handleDismissTvHandoff,
}: {
  notificationsOpen: boolean;
  taskProjection: EchoTaskProjectionResponse | null;
  waitingApprovalCount: number;
  desktopAgents: readonly DesktopAgentSummary[];
  serviceHealth: ServiceHealthStatus | null;
  incomingTvHandoffs: readonly CrossScreenHandoff[];
  openTaskSpace: (taskId?: string) => void;
  relayContextToWorkbench: (payload: RelayContextToWorkbenchPayload) => void;
  handleDismissTvHandoff: (handoffId: string) => void;
}) {
  const [nativeNotifications, setNativeNotifications] = useState<
    NativeNotification[]
  >([]);
  const [dismissedDesktopNotifIds, setDismissedDesktopNotifIds] = useState<
    string[]
  >([]);
  const [notificationServiceAvailable, setNotificationServiceAvailable] =
    useState(false);

  const refreshNativeNotifications = useCallback(async () => {
    const notifications = window.echo?.notifications;
    if (!notifications) {
      setNotificationServiceAvailable(false);
      setNativeNotifications([]);
      return;
    }
    try {
      const result = await notifications.list();
      setNotificationServiceAvailable(result.ok);
      if (result.ok) setNativeNotifications(result.notifications);
    } catch (error) {
      setNotificationServiceAvailable(false);
      console.warn("[echo] native notification refresh failed", error);
    }
  }, []);

  useEffect(() => {
    if (!window.echo?.notifications) return;
    void refreshNativeNotifications();
    const tick = () => {
      // 页面不可见时暂停轮询，回到前台立即补一次，避免后台空转
      if (document.hidden) return;
      void refreshNativeNotifications();
    };
    const timer = window.setInterval(tick, notificationsOpen ? 1_500 : 5_000);
    return () => window.clearInterval(timer);
  }, [notificationsOpen, refreshNativeNotifications]);

  const dismissNativeNotification = useCallback(
    async (notificationId: number) => {
      const notifications = window.echo?.notifications;
      if (!notifications) return;
      const result = await notifications.close(notificationId).catch(() => ({
        ok: false,
        error: "系统通知服务不可用",
      }));
      if (!result.ok) {
        toast.error(result.error || "通知清除失败");
        return;
      }
      setNativeNotifications((current) =>
        current.filter((notification) => notification.id !== notificationId),
      );
    },
    [],
  );

  const dismissDesktopEventNotification = useCallback((id: string) => {
    setDismissedDesktopNotifIds((prev) =>
      prev.includes(id) ? prev : [...prev, id],
    );
  }, []);

  const desktopEventNotifications = useMemo<
    MacActionableNotificationItem[]
  >(() => {
    const dismissed = new Set(dismissedDesktopNotifIds);
    const items: MacActionableNotificationItem[] = [];
    const fallbackNow = new Date().toISOString();

    if (waitingApprovalCount > 0) {
      const approvalId = `approval-queue-${waitingApprovalCount}`;
      if (!dismissed.has(approvalId)) {
        items.push({
          id: approvalId,
          appName: "安全审批",
          summary: `${waitingApprovalCount} 项高风险操作待你批准`,
          body: "打开任务空间确认或拒绝操作授权",
          updatedAt: fallbackNow,
          tone: "amber",
          actionLabel: "打开审批",
          onAction: () => openTaskSpace(),
          onDismiss: () => dismissDesktopEventNotification(approvalId),
        });
      }
    }

    const noteworthyTasks = (taskProjection?.tasks ?? [])
      .filter(
        (task) =>
          isDecidableApproval(task) ||
          task.status === "waiting_approval" ||
          FAILED_TASK_STATUSES.includes(task.status) ||
          ACTIVE_TASK_STATUSES.includes(task.status),
      )
      .slice(0, 4);

    for (const task of noteworthyTasks) {
      const cardId = `task-${task.id}`;
      if (dismissed.has(cardId)) continue;
      const view = taskStatusView(task);
      const needsApproval =
        isDecidableApproval(task) || task.status === "waiting_approval";
      const isFailed = FAILED_TASK_STATUSES.includes(task.status);
      const cleanTitle = task.title.trim();
      const cleanSummary = task.summary?.trim() ?? "";
      const cleanReason = task.terminalReason?.trim() ?? "";
      const dedupedBody =
        cleanReason && cleanReason !== cleanTitle
          ? cleanReason
          : cleanSummary && cleanSummary !== cleanTitle
            ? cleanSummary
            : undefined;
      items.push({
        id: cardId,
        appName:
          desktopAgents.find((agent) => agent.id === task.agentId)?.name ??
          "Echo AI",
        summary: `${view.label} · ${task.title}`,
        body: dedupedBody,
        updatedAt: task.updatedAt || task.startedAt || fallbackNow,
        tone: needsApproval ? "amber" : isFailed ? "rose" : "core",
        actionLabel: "查看任务",
        onAction: () => openTaskSpace(task.id),
        onDismiss: () => dismissDesktopEventNotification(cardId),
      });
    }

    if (
      serviceHealth &&
      (serviceHealth.state === "warning" ||
        serviceHealth.state === "critical" ||
        serviceHealth.alerts.total > 0)
    ) {
      const healthId = `service-health-${serviceHealth.state}-${serviceHealth.alerts.total}`;
      if (!dismissed.has(healthId)) {
        items.push({
          id: healthId,
          appName: "系统诊断",
          summary: `系统服务告警 (${serviceHealth.alerts.total})`,
          body:
            serviceHealth.alerts.codes.length > 0
              ? `告警码：${serviceHealth.alerts.codes.join("、")}`
              : "建议交由工作台诊断修复",
          updatedAt: fallbackNow,
          tone: serviceHealth.state === "critical" ? "rose" : "amber",
          actionLabel: "排查告警",
          onAction: () =>
            relayContextToWorkbench({
              title: "系统服务诊断",
              prompt: `帮我检查系统服务健康告警（共 ${serviceHealth.alerts.total} 项${serviceHealth.alerts.codes.length > 0 ? `：${serviceHealth.alerts.codes.join("、")}` : ""}）`,
            }),
          onDismiss: () => dismissDesktopEventNotification(healthId),
        });
      }
    }

    for (const handoff of incomingTvHandoffs.slice(0, 2)) {
      const handoffCardId = `handoff-${handoff.id}`;
      if (dismissed.has(handoffCardId)) continue;
      items.push({
        id: handoffCardId,
        appName: "跨屏接力",
        summary: handoff.title || "客厅大屏任务接力",
        body: handoff.summary ?? "点击在工作台继续此会话",
        updatedAt: handoff.updatedAt || fallbackNow,
        tone: "emerald",
        actionLabel: "继续处理",
        onAction: () => {
          handleDismissTvHandoff(handoff.id);
          relayContextToWorkbench({
            title: handoff.title || "客厅大屏接力",
            prompt: handoff.summary || handoff.title || "继续客厅大屏会话",
          });
        },
        onDismiss: () => {
          handleDismissTvHandoff(handoff.id);
          dismissDesktopEventNotification(handoffCardId);
        },
      });
    }

    return items;
  }, [
    desktopAgents,
    dismissDesktopEventNotification,
    dismissedDesktopNotifIds,
    handleDismissTvHandoff,
    incomingTvHandoffs,
    openTaskSpace,
    relayContextToWorkbench,
    serviceHealth,
    taskProjection?.tasks,
    waitingApprovalCount,
  ]);

  const clearNativeNotifications = useCallback(async () => {
    setDismissedDesktopNotifIds((prev) =>
      Array.from(
        new Set([...prev, ...desktopEventNotifications.map((item) => item.id)]),
      ),
    );
    const notifications = window.echo?.notifications;
    if (!notifications) return;
    const result = await notifications.clear().catch(() => ({
      ok: false,
      error: "系统通知服务不可用",
    }));
    if (!result.ok) {
      toast.error(result.error || "通知清除失败");
      return;
    }
    setNativeNotifications([]);
  }, [desktopEventNotifications]);

  return {
    nativeNotifications,
    notificationServiceAvailable,
    desktopEventNotifications,
    dismissNativeNotification,
    clearNativeNotifications,
  };
}
