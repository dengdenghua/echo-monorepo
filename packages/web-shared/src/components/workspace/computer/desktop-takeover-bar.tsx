import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MonitorIcon, OctagonXIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { emergencyStopComputer, getComputerStatus } from "@/core/computer/api";

export function DesktopTakeoverBar() {
  const qc = useQueryClient();
  const statusQuery = useQuery({
    queryKey: ["computer", "status"],
    queryFn: () => getComputerStatus(),
    retry: false,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return false;
      return data.lease?.held || (data.pending_count ?? 0) > 0 ? 2500 : false;
    },
  });

  const emergencyMutation = useMutation({
    mutationFn: () => emergencyStopComputer(),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["computer", "status"] });
      const last = res.last_completed_action?.summary;
      toast.success(
        last
          ? `已暂停并接管桌面（已清空 ${res.cleared_pending} 个待执行动作 · 最后完成步：${last}）`
          : `已暂停并接管桌面（已清空 ${res.cleared_pending} 个待执行动作）`,
      );
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "接管桌面失败"),
  });

  const lease = statusQuery.data?.lease;
  const pendingCount = statusQuery.data?.pending_count ?? 0;
  if (!lease?.held && pendingCount === 0) return null;

  const owner = lease?.owner_label || lease?.owner_id || "助手";
  const waiters = lease?.waiters ?? [];
  const waiterText =
    waiters.length > 0
      ? ` · ${waiters.map((w) => w.owner_label || w.owner_id).join("、")} 等待桌面`
      : "";
  const lastCompleted = lease?.last_completed_action?.summary;

  return (
    <div
      className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs"
      data-testid="desktop-takeover-bar"
      role="status"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <MonitorIcon
          className="size-3.5 shrink-0 text-warning"
          aria-hidden="true"
        />
        <span className="truncate font-medium text-foreground">
          {lease?.held ? `${owner} 正在操作桌面${waiterText}` : `桌面待确认队列（${pendingCount}）`}
        </span>
        {lastCompleted && (
          <span className="hidden truncate text-[11px] text-muted-foreground sm:inline">
            · 上一步：{lastCompleted}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          variant="destructive"
          className="h-6 px-2 text-[11px]"
          disabled={emergencyMutation.isPending}
          onClick={() => emergencyMutation.mutate()}
        >
          <OctagonXIcon className="mr-1 size-3" />
          暂停并接管
        </Button>
      </div>
    </div>
  );
}
