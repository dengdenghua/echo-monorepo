import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArchiveIcon,
  CheckIcon,
  ClockIcon,
  FolderGit2Icon,
  InboxIcon,
  Loader2Icon,
  MessageSquareShareIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { AgentAutomationDialog } from "@/components/workspace/automation/agent-automation-dialog";
import {
  AGENT_AUTOMATION_PRESETS,
  cancelAutomationRun,
  deleteAutomation,
  deleteAutomationRun,
  formatScheduleLabel,
  listAutomationRuns,
  listAutomations,
  runAutomationNow,
  updateAutomation,
  updateAutomationRunInbox,
  type AgentAutomation,
  type AgentAutomationPreset,
  type AgentAutomationRun,
  type InboxState,
} from "@/core/automation/agent-automations-api";
import { serviceErrorMessage } from "@/core/utils/service-error";
import { cn } from "@/lib/utils";

const AUTOMATIONS_KEY = ["agent-automations"] as const;
const RUNS_KEY = ["agent-automation-runs"] as const;

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString([], {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusBadge(status: AgentAutomationRun["status"] | string | null): {
  label: string;
  variant: "default" | "secondary" | "destructive" | "outline";
} {
  switch (status) {
    case "running":
      return { label: "运行中", variant: "default" };
    case "completed":
      return { label: "已完成", variant: "secondary" };
    case "failed":
      return { label: "失败", variant: "destructive" };
    case "cancelled":
      return { label: "已停止", variant: "outline" };
    default:
      return { label: "未运行", variant: "outline" };
  }
}

const INBOX_FILTER_TABS: readonly {
  key: "unread" | "all" | "archived";
  label: string;
}[] = [
  { key: "all", label: "收件箱" },
  { key: "unread", label: "未读" },
  { key: "archived", label: "已归档" },
];

interface AgentAutomationsTabProps {
  compact?: boolean;
  onCreateRequest?: () => void;
}

export function AgentAutomationsTab({
  compact = false,
  onCreateRequest,
}: AgentAutomationsTabProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [inboxFilter, setInboxFilter] = useState<"unread" | "all" | "archived">(
    "all",
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AgentAutomation | null>(null);
  const [preset, setPreset] = useState<AgentAutomationPreset | null>(null);

  const autosQuery = useQuery({
    queryKey: AUTOMATIONS_KEY,
    queryFn: () => listAutomations(),
  });

  const runsQuery = useQuery({
    queryKey: [...RUNS_KEY, inboxFilter],
    queryFn: () =>
      listAutomationRuns(inboxFilter === "all" ? undefined : inboxFilter),
    refetchInterval: (query) => {
      const runs = query.state.data?.runs ?? [];
      return runs.some((r) => r.status === "running") ? 3_000 : false;
    },
  });

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: AUTOMATIONS_KEY });
    void qc.invalidateQueries({ queryKey: RUNS_KEY });
  };

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      updateAutomation(id, { enabled }),
    onSuccess: invalidateAll,
    onError: (err) => toast.error(serviceErrorMessage(err)),
  });

  const runMutation = useMutation({
    mutationFn: (id: string) => runAutomationNow(id),
    onSuccess: () => {
      toast.success("已触发后台运行");
      invalidateAll();
    },
    onError: (err) => toast.error(serviceErrorMessage(err)),
  });

  const deleteAutoMutation = useMutation({
    mutationFn: (id: string) => deleteAutomation(id),
    onSuccess: () => {
      toast.success("已删除自动化");
      invalidateAll();
    },
    onError: (err) => toast.error(serviceErrorMessage(err)),
  });

  const inboxMutation = useMutation({
    mutationFn: ({ runId, state }: { runId: string; state: InboxState }) =>
      updateAutomationRunInbox(runId, state),
    onSuccess: invalidateAll,
    onError: (err) => toast.error(serviceErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: (runId: string) => cancelAutomationRun(runId),
    onSuccess: () => {
      toast.success("已停止运行");
      invalidateAll();
    },
    onError: (err) => toast.error(serviceErrorMessage(err)),
  });

  const deleteRunMutation = useMutation({
    mutationFn: (runId: string) => deleteAutomationRun(runId),
    onSuccess: invalidateAll,
    onError: (err) => toast.error(serviceErrorMessage(err)),
  });

  const automations = autosQuery.data?.automations ?? [];
  const summary = autosQuery.data?.summary;
  const runs = runsQuery.data?.runs ?? [];

  const visibleRuns = useMemo(() => {
    if (inboxFilter === "all") {
      return runs.filter((r) => r.inbox_state !== "archived");
    }
    return runs;
  }, [inboxFilter, runs]);

  const openNew = (selectedPreset: AgentAutomationPreset | null = null) => {
    setEditing(null);
    setPreset(selectedPreset);
    if (!selectedPreset && onCreateRequest) {
      onCreateRequest();
      return;
    }
    setDialogOpen(true);
  };

  const openEdit = (item: AgentAutomation) => {
    setPreset(null);
    setEditing(item);
    setDialogOpen(true);
  };

  return (
    <div className="space-y-5">
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <InboxIcon className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">运行收件箱</h3>
            {summary && summary.unread_runs > 0 && (
              <Badge variant="default" className="h-5 px-1.5 text-xs">
                {summary.unread_runs} 未读
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1 rounded-md border border-border p-0.5">
            {INBOX_FILTER_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setInboxFilter(tab.key)}
                className={cn(
                  "rounded px-2 py-0.5 text-xs transition-colors",
                  inboxFilter === tab.key
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {runsQuery.isLoading ? (
          <div className="flex items-center gap-2 rounded-lg border border-border p-4 text-xs text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin" />
            正在加载运行记录…
          </div>
        ) : visibleRuns.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
            {inboxFilter === "archived"
              ? "暂无已归档的自动化运行记录。"
              : "运行结果会自动进入此处，点开即可继续追问或审查代码改动。"}
          </div>
        ) : (
          <div className="space-y-2">
            {visibleRuns.map((run) => {
              const badge = statusBadge(run.status);
              return (
                <article
                  key={run.id}
                  className="rounded-lg border border-border bg-card p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={badge.variant} className="text-xs">
                          {badge.label}
                        </Badge>
                        {run.inbox_state === "unread" && (
                          <span className="size-2 rounded-full bg-primary" />
                        )}
                        <span className="truncate text-sm font-medium">
                          {run.automation_name || run.automation_id}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          · {run.execution_engine || "auto"} ·{" "}
                          {formatTimestamp(run.started_at)}
                        </span>
                      </div>
                      {run.worktree_branch && (
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          <FolderGit2Icon className="size-3.5" />
                          <span className="font-mono">
                            {run.worktree_branch}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {run.status === "running" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() => cancelMutation.mutate(run.id)}
                        >
                          <SquareIcon className="mr-1 size-3" />
                          停止
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
                          className="h-7 px-2 text-xs"
                          onClick={() => {
                            if (run.inbox_state === "unread") {
                              inboxMutation.mutate({
                                runId: run.id,
                                state: "read",
                              });
                            }
                            navigate(
                              `/workspace/realtime/${encodeURIComponent(run.thread_id)}`,
                            );
                          }}
                        >
                          <MessageSquareShareIcon className="mr-1 size-3" />
                          在对话中继续
                        </Button>
                      )}
                      {run.inbox_state === "unread" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          aria-label="标为已读"
                          onClick={() =>
                            inboxMutation.mutate({
                              runId: run.id,
                              state: "read",
                            })
                          }
                        >
                          <CheckIcon className="size-3.5" />
                        </Button>
                      )}
                      {run.inbox_state !== "archived" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          aria-label="归档"
                          onClick={() =>
                            inboxMutation.mutate({
                              runId: run.id,
                              state: "archived",
                            })
                          }
                        >
                          <ArchiveIcon className="size-3.5" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                        aria-label="删除运行记录"
                        onClick={() => deleteRunMutation.mutate(run.id)}
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </div>
                  </div>

                  {run.summary && (
                    <p
                      className={cn(
                        "whitespace-pre-wrap text-xs leading-5 text-muted-foreground",
                        compact ? "line-clamp-3" : "line-clamp-4",
                      )}
                    >
                      {run.summary}
                    </p>
                  )}

                  {run.changed_files.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {run.changed_files.slice(0, 6).map((file) => (
                        <Badge
                          key={file}
                          variant="outline"
                          className="font-mono text-xs"
                        >
                          {file}
                        </Badge>
                      ))}
                      {run.changed_files.length > 6 && (
                        <span className="text-xs text-muted-foreground">
                          +{run.changed_files.length - 6} 个文件
                        </span>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClockIcon className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">定时 Agent 任务</h3>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() => openNew()}
          >
            <PlusIcon className="mr-1 size-3.5" />
            新建自动化
          </Button>
        </div>

        {automations.length === 0 ? (
          <div
            className={cn(
              "grid gap-2.5",
              compact ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2",
            )}
          >
            {AGENT_AUTOMATION_PRESETS.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-col justify-between gap-2 rounded-lg border border-border bg-card p-3"
              >
                <div className="space-y-1">
                  <div className="text-sm font-medium">{tpl.title}</div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {tpl.description}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="font-mono text-xs text-muted-foreground">
                    {formatScheduleLabel({
                      schedule_kind: tpl.schedule_kind,
                      cron_expression: tpl.cron_expression,
                    })}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => openNew(tpl)}
                  >
                    使用模板
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {automations.map((auto) => {
              const lastBadge = statusBadge(auto.last_status);
              return (
                <div
                  key={auto.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {auto.name}
                      </span>
                      <Badge variant="outline" className="text-xs">
                        {formatScheduleLabel(auto)}
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        {auto.execution_engine || "auto"}
                      </Badge>
                      {auto.use_worktree && (
                        <Badge variant="secondary" className="text-xs">
                          Worktree
                        </Badge>
                      )}
                      {auto.last_status && (
                        <Badge variant={lastBadge.variant} className="text-xs">
                          {lastBadge.label}
                        </Badge>
                      )}
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground">
                      {auto.prompt}
                    </p>
                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                      {auto.cwd && (
                        <span className="font-mono truncate max-w-[260px]">
                          {auto.cwd}
                        </span>
                      )}
                      <span>
                        下次运行：{formatTimestamp(auto.next_run_at)}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Switch
                      aria-label={`启用 ${auto.name}`}
                      checked={auto.enabled}
                      onCheckedChange={(checked) =>
                        toggleMutation.mutate({
                          id: auto.id,
                          enabled: checked,
                        })
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={runMutation.isPending}
                      onClick={() => runMutation.mutate(auto.id)}
                    >
                      <PlayIcon className="mr-1 size-3" />
                      立即运行
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      aria-label={`编辑 ${auto.name}`}
                      onClick={() => openEdit(auto)}
                    >
                      <PencilIcon className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                      aria-label={`删除 ${auto.name}`}
                      onClick={() => deleteAutoMutation.mutate(auto.id)}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <AgentAutomationDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        preset={preset}
        onSaved={invalidateAll}
      />
    </div>
  );
}
