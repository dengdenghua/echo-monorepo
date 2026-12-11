import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  ClipboardListIcon,
  LayersIcon,
  MessageSquareIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  TimerIcon,
  UserRoundIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ProjectProgressBars } from "@/components/workspace/projects/project-charts";
import { MetricCard } from "@/components/workspace/projects/project-cockpit-metrics";
import { ProjectExecutionStatus } from "@/components/workspace/projects/project-execution-status";
import { ProjectGovernancePanel } from "@/components/workspace/projects/project-governance-panel";
import { ProjectLifecycleActions } from "@/components/workspace/projects/project-lifecycle-actions";
import { ProjectLifecycleDates } from "@/components/workspace/projects/project-lifecycle-dates";
import {
  STATUS_LABEL,
  STATUS_TONE,
} from "@/components/workspace/projects/project-meta";
import { StandingAuthorizationPanel } from "@/components/workspace/projects/standing-authorization-panel";
import {
  projectActionLabel,
  type ProjectExecution,
} from "@/components/workspace/projects/use-project-execution";
import type { ProjectFull } from "@/core/projects/cockpit-types";
import type { Project } from "@/core/projects/hooks";
import type { PortfolioTotals, ProjectRow } from "@/core/projects/portfolio";
import { ProjectIcon } from "@/core/projects/project-icons";

// Actions that execute the project: unavailable while governance blocks them.
const RUN_ACTIONS = new Set(["run", "tick", "recover_and_run"]);

export function ProjectsEmptyState({
  onCreate,
}: {
  onCreate: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-12 text-center">
      <div className="grid size-16 place-items-center rounded-2xl bg-primary/10 text-primary">
        <ClipboardListIcon className="size-8" />
      </div>
      <div className="max-w-md space-y-2">
        <h2 className="text-xl font-semibold">把目标变成一个项目</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          为项目起个名字，和助手一起拆解里程碑、安排任务并跟进进度。成员和协作设置可以稍后调整。
        </p>
      </div>
      <Button onClick={onCreate}>
        <PlusIcon className="size-4" />
        创建第一个项目
      </Button>
    </div>
  );
}

export function PortfolioOverviewCard({
  totals,
  rows,
  selectedId,
  onSelectProject,
}: {
  totals: PortfolioTotals;
  rows: ProjectRow[];
  selectedId: string | null;
  onSelectProject: (projectId: string) => void;
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
          <span className="flex items-center gap-1.5">
            <LayersIcon className="size-4 text-muted-foreground" />
            项目总览
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-xs font-normal text-muted-foreground">
            <Badge variant="outline" className="text-xs">
              {totals.projects} 个项目
            </Badge>
            <Badge variant="outline" className="text-xs">
              {totals.doneTasks}/{totals.tasks} 任务
            </Badge>
            <Badge
              variant="outline"
              className={`text-xs ${
                totals.overdue > 0
                  ? "border-warning/30 bg-warning/15 text-warning"
                  : ""
              }`}
            >
              逾期 {totals.overdue}
            </Badge>
            <Badge
              variant="outline"
              className={`text-xs ${
                totals.atRisk > 0
                  ? "border-warning/30 bg-warning/15 text-warning"
                  : ""
              }`}
            >
              风险里程碑 {totals.atRisk}
            </Badge>
            <Badge variant="outline" className="text-xs">
              剩余估时 {totals.remainingEstimate}d
            </Badge>
            {totals.unreadable > 0 && (
              <Badge
                variant="outline"
                className="border-breach/30 bg-breach/15 text-xs text-breach"
              >
                {totals.unreadable} 个读取失败
              </Badge>
            )}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ProjectProgressBars
          rows={rows}
          selectedId={selectedId}
          onSelectProject={onSelectProject}
        />
      </CardContent>
    </Card>
  );
}

export function ProjectDetailHeaderCard({
  detail,
  detailCategory,
  runBlock,
  job,
  isRunning,
  openProjectGroupPending,
  onOpenProjectGroup,
  onCancelExecution,
  onProjectDeleted,
  onRefresh,
  onExecuteAction,
}: {
  detail: ProjectFull;
  detailCategory: string | null;
  runBlock: string | null;
  job: ProjectExecution | null | undefined;
  isRunning: boolean;
  openProjectGroupPending: boolean;
  onOpenProjectGroup: (project: Project) => void;
  onCancelExecution: () => void;
  onProjectDeleted: (projectId: string) => void;
  onRefresh: () => void;
  onExecuteAction: (spec: ProjectFull["action_specs"][number]) => void;
}) {
  const pm = detail.pm ?? null;
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ProjectIcon
                icon={detail.project.icon}
                className="size-4 text-muted-foreground"
              />
              <h2 className="text-base font-semibold">
                {detail.project.name || detail.project.id}
              </h2>
              {detailCategory && (
                <Badge variant="outline">{detailCategory}</Badge>
              )}
              <Badge
                variant="outline"
                className={STATUS_TONE[detail.project.status] ?? ""}
              >
                {STATUS_LABEL[detail.project.status] ?? detail.project.status}
              </Badge>
              {detail.project.owner && (
                <Badge
                  variant="outline"
                  className="gap-1 bg-muted/40 text-muted-foreground"
                >
                  <UserRoundIcon className="size-3" />
                  PM · {detail.project.owner}
                </Badge>
              )}
            </div>
            {detail.project.goal && (
              <p className="mt-1 text-sm text-muted-foreground">
                {detail.project.goal}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              disabled={openProjectGroupPending}
              onClick={() => onOpenProjectGroup(detail.project)}
            >
              <MessageSquareIcon className="size-3.5" />
              进入项目群
            </Button>
            <ProjectExecutionStatus
              job={job}
              isRunning={isRunning}
              cancel={onCancelExecution}
            />
            <ProjectLifecycleActions
              project={detail.project}
              onDeleted={onProjectDeleted}
              onChanged={onRefresh}
            />
            {detail.action_specs.map((spec) => (
              <Button
                key={spec.action}
                size="sm"
                className="gap-1.5 text-xs"
                disabled={
                  (!!runBlock || isRunning) && RUN_ACTIONS.has(spec.action)
                }
                title={
                  RUN_ACTIONS.has(spec.action)
                    ? (runBlock ?? undefined)
                    : undefined
                }
                onClick={() => onExecuteAction(spec)}
              >
                {spec.action.startsWith("recover") ? (
                  <RotateCcwIcon className="size-3.5" />
                ) : spec.action === "run" ? (
                  <PlayIcon className="size-3.5" />
                ) : (
                  <ArrowRightIcon className="size-3.5" />
                )}
                {projectActionLabel(spec)}
              </Button>
            ))}
          </div>
        </div>

        <ProjectGovernancePanel
          projectId={detail.project.id}
          governance={detail.governance}
          onChanged={onRefresh}
        />

        <StandingAuthorizationPanel
          projectId={detail.project.id}
          ownerId={detail.project.owner_id}
          phases={detail.milestones}
        />
        <ProjectLifecycleDates project={detail.project} />

        {pm && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium text-foreground">整体进度</span>
              <span>
                {pm.done_tasks}/{pm.total_tasks} 任务 · 剩余估时{" "}
                {pm.remaining_estimate}d / 共 {pm.total_estimate}d
              </span>
            </div>
            <Progress
              value={Math.round(pm.overall_progress * 100)}
              className="h-2"
            />
            <div className="text-right text-xs text-muted-foreground">
              {Math.round(pm.overall_progress * 100)}%
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ProjectRetroCard({
  retro,
}: {
  retro: NonNullable<ProjectFull["retro"]>;
}) {
  return (
    <Card className="border-core/30 bg-core/[0.03]">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-1.5 text-sm">
          <ClipboardListIcon className="size-4 text-core" />
          项目复盘
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MetricCard
            label="交付任务"
            value={`${retro.done_tasks}/${retro.task_count}`}
            icon={<CheckCircle2Icon className="size-4" />}
          />
          <MetricCard
            label="失败/驳回"
            value={`${retro.failed_tasks}/${retro.rejected_tasks}`}
            tone={
              retro.failed_tasks + retro.rejected_tasks > 0 ? "warn" : undefined
            }
            icon={<AlertTriangleIcon className="size-4" />}
          />
          <MetricCard
            label="总重试"
            value={`${retro.attempts_total}`}
            icon={<RefreshCwIcon className="size-4" />}
          />
          <MetricCard
            label="实际耗时"
            value={
              retro.duration_days === null ? "—" : `${retro.duration_days} 天`
            }
            sub={`估时 ${retro.total_estimate}d`}
            icon={<TimerIcon className="size-4" />}
          />
        </div>
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted-foreground">
            阻塞里程碑：
            {retro.blocked_milestones.length > 0
              ? retro.blocked_milestones.join("、")
              : "无"}
          </div>
          <div className="text-xs font-medium text-muted-foreground">建议：</div>
          <ul className="mt-1 space-y-1">
            {retro.recommendations.map((r, i) => (
              <li key={i} className="flex items-start gap-1.5 text-xs">
                <ArrowRightIcon className="mt-0.5 size-3 shrink-0 text-core" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
