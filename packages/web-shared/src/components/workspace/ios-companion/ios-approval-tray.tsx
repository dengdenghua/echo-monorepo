import { CheckIcon, RefreshCwIcon, ShieldAlertIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { untypedApi } from "@/core/api/request";

interface TaskRunApprovalItem {
  approval_version?: string | null;
  task_run?: {
    task_id?: string;
    id?: string;
    status?: string;
    title?: string;
    goal?: string;
    terminal_reason?: string;
    metadata?: {
      approval_tool_name?: string;
      approval_action?: string;
      approval_reason?: string;
      approval_version?: string;
      approval_hold?: {
        tool_name?: string;
        args_preview?: string;
      };
    };
  };
}

interface TaskRunsListResponse {
  items?: TaskRunApprovalItem[];
}

export interface IosPendingApproval {
  taskId: string;
  title: string;
  toolName: string;
  actionPreview: string;
  reason: string;
  approvalVersion: string | null;
}

function toPendingApproval(item: TaskRunApprovalItem): IosPendingApproval | null {
  const run = item.task_run;
  if (!run || run.status !== "waiting_approval") return null;
  const taskId = String(run.task_id || run.id || "").trim();
  if (!taskId) return null;
  const meta = run.metadata;
  const hold = meta?.approval_hold;
  const toolName = String(meta?.approval_tool_name || hold?.tool_name || "action").trim();
  const actionPreview = String(
    hold?.args_preview || meta?.approval_action || run.goal || "",
  ).trim();
  const reason = String(meta?.approval_reason || run.terminal_reason || "").trim();
  const title = String(run.title || run.goal || taskId).trim();
  const versionRaw = String(item.approval_version || meta?.approval_version || "").trim();
  return {
    taskId,
    title,
    toolName,
    actionPreview,
    reason,
    approvalVersion: versionRaw.length === 64 ? versionRaw : null,
  };
}

export function IosApprovalTray({
  onPendingCountChange,
}: {
  onPendingCountChange?: (count: number) => void;
}) {
  const [approvals, setApprovals] = useState<IosPendingApproval[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await untypedApi.get<TaskRunsListResponse>("/api/task-runs", {
        query: { status: "waiting_approval", limit: 50 },
        reason: "load pending host approvals for iOS companion",
      });
      const parsed = (resp?.items ?? [])
        .map(toPendingApproval)
        .filter((item): item is IosPendingApproval => item !== null);
      setApprovals(parsed);
      onPendingCountChange?.(parsed.length);
    } catch {
      // Soft fail cleanly when host offline or unauthenticated.
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    void loadApprovals();
    const timer = window.setInterval(() => {
      void loadApprovals();
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [loadApprovals]);

  const handleDecision = async (item: IosPendingApproval, approved: boolean) => {
    setBusyId(item.taskId);
    try {
      await untypedApi.post(`/api/task-runs/${encodeURIComponent(item.taskId)}/approval-decision`, {
        body: {
          approved,
          reason: approved ? "Approved from iOS Companion" : "Rejected from iOS Companion",
          ...(item.approvalVersion ? { expected_approval_version: item.approvalVersion } : {}),
        },
        reason: "submit iOS remote task approval decision",
      });
      toast.success(approved ? "已批准主机继续执行" : "已拒绝该高危操作");
      await loadApprovals();
    } catch {
      toast.error("审批提交失败，请刷新确认任务状态");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      data-testid="ios-approval-tray"
      className="space-y-2 rounded-xl border border-border bg-card/85 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <ShieldAlertIcon
            className={approvals.length > 0 ? "size-3.5 text-amber-500" : "size-3.5 text-primary"}
            aria-hidden="true"
          />
          <h2 className="font-semibold">高危动作随身审批</h2>
          {approvals.length > 0 ? (
            <Badge
              data-testid="ios-approval-count"
              variant="destructive"
              className="h-4 px-1.5 text-micro"
            >
              {approvals.length}
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-micro"
          disabled={loading}
          onClick={() => void loadApprovals()}
        >
          <RefreshCwIcon className="mr-1 size-3" aria-hidden="true" />
          刷新
        </Button>
      </div>

      {approvals.length === 0 ? (
        <p className="text-micro text-muted-foreground">
          当前主机暂无等待你签批的高危动作。
        </p>
      ) : (
        <ul className="space-y-2">
          {approvals.map((item) => (
            <li
              key={item.taskId}
              data-testid={`ios-approval-item-${item.taskId}`}
              className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-foreground">{item.title}</span>
                <Badge variant="outline" className="shrink-0 text-micro">
                  {item.toolName}
                </Badge>
              </div>
              {item.actionPreview ? (
                <pre className="overflow-x-auto rounded bg-background/80 px-2 py-1 font-mono text-micro text-muted-foreground">
                  {item.actionPreview}
                </pre>
              ) : null}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid={`ios-approval-reject-${item.taskId}`}
                  disabled={busyId === item.taskId}
                  onClick={() => void handleDecision(item, false)}
                  className="h-7 flex-1 text-micro"
                >
                  <XIcon className="mr-1 size-3" aria-hidden="true" />
                  拒绝
                </Button>
                <Button
                  type="button"
                  size="sm"
                  data-testid={`ios-approval-approve-${item.taskId}`}
                  disabled={busyId === item.taskId}
                  onClick={() => void handleDecision(item, true)}
                  className="h-7 flex-1 text-micro"
                >
                  <CheckIcon className="mr-1 size-3" aria-hidden="true" />
                  批准执行
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
