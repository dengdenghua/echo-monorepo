import {
  ActivityIcon,
  AlertTriangleIcon,
  CalendarRangeIcon,
  ListChecksIcon,
  TimerIcon,
  UserRoundIcon,
  UsersIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  EstimateStack,
  HealthDonut,
} from "@/components/workspace/projects/project-charts";
import {
  EmptyHint,
  MetricCard,
  healthIcon,
} from "@/components/workspace/projects/project-cockpit-metrics";
import {
  HEALTH_LABEL,
  HEALTH_TONE,
  PRIORITY_TONE,
  fmtDate,
} from "@/components/workspace/projects/project-meta";
import { traceIdFromDetail } from "@/components/workspace/projects/project-request-feedback";
import { ProjectTimeline } from "@/components/workspace/projects/project-timeline";
import type { PmeReport } from "@/core/projects/cockpit-types";
import { countHealth, estimateRows } from "@/core/projects/portfolio";

function safeRiskDetail(risk: PmeReport["risks"][number]): string {
  if (risk.type === "milestone") {
    return "里程碑存在阻塞或延期，请检查相关任务状态。";
  }
  if (risk.health === "overdue") {
    return "任务已逾期，请重新评估排期。";
  }
  if (risk.health === "blocked" || risk.health === "failed") {
    return "任务执行失败或受阻，请检查配置后重试。";
  }
  return "任务状态需要关注，请检查任务详情。";
}

export function ProjectPmDashboard({
  pm,
  nowMs,
  highlightMilestone,
  onFocusMilestone,
}: {
  pm: PmeReport;
  nowMs: number;
  highlightMilestone: string | null;
  onFocusMilestone: (milestoneId: string) => void;
}) {
  return (
    <>
      {/* Metrics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label="整体进度"
          value={`${Math.round(pm.overall_progress * 100)}%`}
          sub={`${pm.done_tasks}/${pm.total_tasks} 任务`}
          icon={<ActivityIcon className="size-4" />}
        />
        <MetricCard
          label="剩余估时"
          value={`${pm.remaining_estimate}d`}
          sub={`总估时 ${pm.total_estimate}d`}
          icon={<TimerIcon className="size-4" />}
        />
        <MetricCard
          label="风险"
          value={`${pm.risks.length}`}
          sub={`${pm.blockers.length} 个阻塞里程碑 · ${pm.overdue.reduce(
            (sum, group) => sum + group.tasks.length,
            0,
          )} 个逾期任务`}
          tone={pm.risks.length > 0 ? "warn" : undefined}
          icon={<AlertTriangleIcon className="size-4" />}
        />
        <MetricCard
          label="下一步动作"
          value={`${pm.next_actions.length}`}
          sub="就绪待办（按优先级）"
          icon={<ListChecksIcon className="size-4" />}
        />
      </div>

      {/* 里程碑时间轴（甘特） */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-1.5 text-sm">
            <CalendarRangeIcon className="size-4 text-muted-foreground" />
            里程碑时间轴
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ProjectTimeline
            milestones={pm.milestones}
            now={nowMs}
            onSelectMilestone={onFocusMilestone}
          />
        </CardContent>
      </Card>

      {/* Milestones */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-sm">
            <span>里程碑健康度</span>
            {pm.milestones.length > 0 && (
              <span className="text-xs font-normal text-muted-foreground">
                共 {pm.milestones.length} 个 · 剩余估时 {pm.remaining_estimate}
                d
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {pm.milestones.length === 0 && (
            <div className="text-sm text-muted-foreground">
              还没有里程碑 —— 先点「运行」让引擎拆解计划。
            </div>
          )}
          {pm.milestones.length > 0 && (
            <div className="grid gap-3 lg:grid-cols-[auto_minmax(0,1fr)]">
              <div className="rounded-lg border bg-card/50 p-3 lg:w-52">
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  健康度分布
                </div>
                <HealthDonut
                  counts={countHealth(pm.milestones.map((m) => m.health))}
                />
              </div>
              <div className="space-y-3">
                {pm.milestones.map((m) => (
                  <div
                    key={m.id}
                    id={`milestone-${m.id}`}
                    className={`rounded-lg border bg-card/50 p-3 transition-shadow ${
                      highlightMilestone === m.id
                        ? "ring-2 ring-primary/40"
                        : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{m.name}</span>
                        <Badge
                          variant="outline"
                          className={`gap-1 text-xs ${HEALTH_TONE[m.health] ?? ""}`}
                        >
                          {healthIcon(m.health)}
                          {HEALTH_LABEL[m.health] ?? m.health}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={`text-xs ${PRIORITY_TONE[m.priority] ?? ""}`}
                        >
                          优先级 {m.priority}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span>
                          {m.done}/{m.total} 任务
                        </span>
                        {m.due_at && (
                          <span className="inline-flex items-center gap-1">
                            <CalendarRangeIcon className="size-3" />
                            截止 {fmtDate(m.due_at)}
                          </span>
                        )}
                        {m.planned_start && (
                          <span>计划 {fmtDate(m.planned_start)}</span>
                        )}
                        <span>剩余 {m.remaining_estimate}d</span>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Progress
                        value={Math.round(m.progress * 100)}
                        className="h-1.5 flex-1"
                      />
                      <span className="w-10 text-right text-xs text-muted-foreground">
                        {Math.round(m.progress * 100)}%
                      </span>
                    </div>
                    {m.overdue_tasks.length > 0 && (
                      <div className="mt-3 space-y-2 border-t border-warning/30 pt-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-warning">
                          <TimerIcon className="size-3" />
                          逾期任务 · {m.overdue_tasks.length}
                        </div>
                        {m.overdue_tasks.map((o) => (
                          <div
                            key={o.id}
                            className="rounded-lg bg-warning/[0.07] px-3 py-2"
                          >
                            <div className="text-xs leading-relaxed text-warning">
                              {o.goal}
                            </div>
                            <div className="mt-1 flex items-center gap-1 text-xs text-warning">
                              <CalendarRangeIcon className="size-3" />
                              截止 {fmtDate(o.due_at)} · 已逾期
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Risks & Next actions */}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <AlertTriangleIcon className="size-4 text-breach" />
              风险与阻塞
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {pm.risks.length === 0 && (
              <EmptyHint text="暂无风险。下次运行前检查里程碑依赖与指派，可以提前暴露阻塞。" />
            )}
            {pm.risks.map((r, i) => {
              const traceId = traceIdFromDetail(r.detail);
              return (
                <div
                  key={`${r.type}-${i}`}
                  className="flex items-start gap-2 rounded-md border bg-card/50 px-2.5 py-2 text-xs"
                >
                  <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  <div className="min-w-0">
                    <div className="font-medium">
                      {r.type === "milestone" ? r.milestone : r.task}
                    </div>
                    <div className="text-muted-foreground">
                      {safeRiskDetail(r)}
                    </div>
                    {traceId && (
                      <div className="mt-0.5 text-muted-foreground">
                        追踪 ID：<code>{traceId}</code>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <ListChecksIcon className="size-4 text-muted-foreground" />
              下一步动作
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {pm.next_actions.length === 0 && (
              <EmptyHint text="当前没有就绪任务。点「运行」让引擎推进，或到项目群里补充任务描述。" />
            )}
            {pm.next_actions.map((a) => (
              <div
                key={a.task_id}
                className="flex items-start gap-2 rounded-md border bg-card/50 px-2.5 py-2 text-xs"
              >
                <Badge
                  variant="outline"
                  className={`mt-0.5 shrink-0 text-xs ${PRIORITY_TONE[a.priority] ?? ""}`}
                >
                  {a.priority}
                </Badge>
                <div className="min-w-0">
                  <div className="font-medium">{a.task}</div>
                  <div className="text-muted-foreground">
                    {a.milestone}
                    {a.estimate > 0 && ` · 估时 ${a.estimate}d`}
                    {a.due_at && ` · 截止 ${fmtDate(a.due_at)}`}
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Assignments + Estimate stack */}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <UsersIcon className="size-4 text-muted-foreground" />
              人员指派
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {Object.keys(pm.assignments).length === 0 && (
              <EmptyHint text="暂无指派。任务会在执行时按角色路由，也可以在项目群里指定负责人。" />
            )}
            {Object.entries(pm.assignments).map(([who, taskIds]) => (
              <div
                key={who}
                className="flex items-center justify-between rounded-md border bg-card/50 px-2.5 py-2 text-xs"
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <UserRoundIcon className="size-3.5 text-muted-foreground" />
                  {who}
                </span>
                <span className="text-muted-foreground">
                  {taskIds.length} 个任务
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-sm">
              <span>里程碑估时</span>
              <span className="text-xs font-normal text-muted-foreground">
                已完成 / 剩余
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <EstimateStack rows={estimateRows(pm.milestones)} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
