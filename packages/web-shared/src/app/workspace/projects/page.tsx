"use client";

/**
 * 项目管理 · PM 驾驶舱（Project OS 的真实项目管理视图）
 *
 * 这一层回答 PM 每天真正会问的问题，而不只是「有哪些项目」：
 *   - 今天要处理：跨全部项目聚合逾期 / 今日到期 / 有风险里程碑（置顶）
 *   - 项目列表：搜索 + 筛选 + 进度 / 健康度 / 逾期徽标（窄屏为横向切换条）
 *   - 项目整体进度 / 剩余估时 / 生命周期时间戳
 *   - 里程碑时间轴（甘特，含今日基准线）
 *   - 里程碑健康度（正常 / 有风险 / 已逾期 / 阻塞 / 完成）
 *   - 风险与阻塞、下一步动作（按优先级排序）、人员指派、里程碑估时
 *   - 完工项目复盘（交付数 / 失败数 / 重试 / 估时 / 耗时 / 建议）
 *
 * 数据来源（全部只读）：
 *   - GET /api/projects            项目列表（导航，恒定可用）
 *   - GET /api/projects/portfolio  跨项目汇总（今天要处理 / 项目总览）
 *   - GET /api/projects/{id}       单项目模型 project + milestones + tasks + pm + retro + action_specs
 *
 * 降级约定：portfolio 是「锦上添花」的聚合接口，它失败时页面必须仍然可用 ——
 * 因此列表退回元数据行、聚合块整体不渲染，且不弹 alert、不打断既有错误态。
 */

import type { ProjectFull, ProjectSummary } from "@/core/projects/cockpit-types";
import {
  ProjectLoadFailure,
  ProjectRequestError,
  traceIdFromResponse,
  withTraceId,
} from "@/components/workspace/projects/project-request-feedback";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams, useNavigate } from "react-router-dom";
import { PlusIcon, RefreshCwIcon } from "lucide-react";
import { toast } from "sonner";

import { EchoAPIError, untypedApi } from "@/core/api/request";
import { Button } from "@/components/ui/button";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { SidebarCollapseButton } from "@/components/workspace/sidebar-collapse-button";
import { useI18n } from "@/core/i18n/hooks";
import { useCollapsibleSidebar } from "@/hooks/use-collapsible-sidebar";
import { CreateProjectDialog } from "@/components/workspace/create-project-dialog";
import {
  type Project,
  useEnsureProjectHome,
  usePortfolio,
} from "@/core/projects/hooks";
import { projectCategoryLabel } from "@/core/projects/project-categories";
import {
  type ProjectRow,
  type ProjectStatusFilter,
  buildTodayQueue,
  portfolioTotals,
  projectRowFromSummary,
  toProjectRow,
} from "@/core/projects/portfolio";
import { TodayQueuePanel } from "@/components/workspace/projects/today-queue";
import { ProjectSwitcher } from "@/components/workspace/projects/project-switcher";
import { useProjectExecution } from "@/components/workspace/projects/use-project-execution";
import { governanceRunBlock } from "@/components/workspace/projects/project-governance-panel";

import {
  PortfolioOverviewCard,
  ProjectDetailHeaderCard,
  ProjectRetroCard,
  ProjectsEmptyState,
} from "./project-cockpit-sections";
import { ProjectPmDashboard } from "./project-pm-dashboard";

const PROJECT_ACTION_ERROR_MESSAGE = "操作失败，请稍后重试。";

async function fetchProjectJson<T>(path: string, reason: string): Promise<T> {
  let traceId: string | null = null;
  try {
    return await untypedApi.get<T>(path, {
      reason,
      errorMessage: (failure) => {
        traceId = traceIdFromResponse({
          headers: failure.headers ?? new Headers(),
        });
        return `HTTP ${failure.status}`;
      },
    });
  } catch (err) {
    if (err instanceof EchoAPIError) throw new ProjectRequestError(traceId);
    throw err;
  }
}

export default function ProjectsPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const ensureProjectHome = useEnsureProjectHome();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(
    searchParams.get("project"),
  );
  useEffect(() => {
    const id = searchParams.get("project");
    if (id) setSelectedId(id);
  }, [searchParams]);
  const [createOpen, setCreateOpen] = useState(false);
  const { open: listOpen, toggle: toggleList } = useCollapsibleSidebar(
    "echo:projects-list-open.v1",
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ProjectStatusFilter>("all");
  const [highlightMilestone, setHighlightMilestone] = useState<string | null>(
    null,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  // 「今天」在一次挂载内固定：跨零点时重新打开页面即可刷新，避免同一屏内
  // 分组在渲染过程中跳变。
  const [nowMs] = useState(() => Date.now());

  const projectsQuery = useQuery<ProjectSummary[]>({
    queryKey: ["projects"],
    queryFn: async () => {
      const data = await fetchProjectJson<
        ProjectSummary[] | { projects?: ProjectSummary[] } | null
      >("/api/projects", "Fetch project summaries list");
      if (Array.isArray(data)) return data;
      if (data && Array.isArray(data.projects)) return data.projects;
      return [];
    },
  });

  const projects = useMemo(
    () => projectsQuery.data ?? [],
    [projectsQuery.data],
  );
  useEffect(() => {
    if (!selectedId && projects.length > 0) {
      const first = projects[0];
      if (first) setSelectedId(first.id);
    }
  }, [projects, selectedId]);

  const portfolioQuery = usePortfolio(projects.length > 0);
  const portfolio = useMemo(
    () => portfolioQuery.data ?? [],
    [portfolioQuery.data],
  );
  // 只有真的拿到非空聚合数据时才渲染跨项目区块：接口失败或返回空时，页面
  // 退回「单项目视图 + 元数据列表」，不显示任何「今天没有逾期」之类的假结论。
  const portfolioReady = portfolioQuery.isSuccess && portfolio.length > 0;

  const rows = useMemo<ProjectRow[]>(
    () =>
      portfolioReady
        ? portfolio.map(toProjectRow)
        : projects.map(projectRowFromSummary),
    [portfolioReady, portfolio, projects],
  );

  const totals = useMemo(() => portfolioTotals(portfolio), [portfolio]);
  const todayQueue = useMemo(
    () => buildTodayQueue(portfolio, nowMs),
    [portfolio, nowMs],
  );

  const detailQuery = useQuery<ProjectFull>({
    queryKey: ["project", selectedId],
    queryFn: () =>
      fetchProjectJson<ProjectFull>(
        `/api/projects/${encodeURIComponent(selectedId!)}`,
        "Fetch selected project detail",
      ),
    enabled: !!selectedId,
  });

  const detail = detailQuery.data;
  const detailCategory = projectCategoryLabel(
    detail?.project.category,
    t.createProjectDialog,
  );
  const runBlock = governanceRunBlock(detail?.governance);
  const pm = detail?.pm ?? null;
  const retro = detail?.retro ?? null;

  const refresh = () => {
    void detailQuery.refetch();
    void projectsQuery.refetch();
    void portfolioQuery.refetch();
  };
  const { job, isRunning, executeAction, cancelExecution } =
    useProjectExecution({
      projectId: selectedId,
      refresh,
      errorMessage: (failure) =>
        withTraceId(
          PROJECT_ACTION_ERROR_MESSAGE,
          traceIdFromResponse({ headers: failure.headers ?? new Headers() }),
        ),
    });

  const syncSelectedProject = (projectId: string | null) => {
    setSelectedId(projectId);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (projectId) next.set("project", projectId);
        else next.delete("project");
        return next;
      },
      { replace: true },
    );
  };

  const handleProjectDeleted = (projectId: string) => {
    syncSelectedProject(projects.find((p) => p.id !== projectId)?.id ?? null);
    refresh();
  };

  const selectProject = (projectId: string) => {
    syncSelectedProject(projectId);
    setHighlightMilestone(null);
    scrollRef.current?.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const focusMilestone = (milestoneId: string) => {
    setHighlightMilestone(milestoneId);
    const target = document.getElementById(`milestone-${milestoneId}`);
    target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  };

  const openProjectGroup = (project: Project) => {
    ensureProjectHome.mutate(project, {
      onSuccess: ({ threadId }) =>
        void navigate(`/workspace/realtime/${encodeURIComponent(threadId)}`, {
          state: { openProjectWorkbench: true },
        }),
      onError: () => toast.error("项目工作群打开失败，请重试"),
    });
  };

  return (
    <WorkspaceContainer className="!p-0 md:!px-0">
      <WorkspaceBody className="!p-0">
        <div className="flex h-full w-full min-h-0 flex-col items-stretch">
          {/* Header */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-4 md:px-6 md:py-5">
            <div className="flex min-w-0 items-center gap-3">
              {projects.length > 0 ? (
                <SidebarCollapseButton
                  open={listOpen}
                  onToggle={toggleList}
                  sectionLabel={t.sidebar.navProjects}
                  className="hidden md:inline-flex"
                  testId="projects-sidebar-toggle"
                />
              ) : null}
              <div className="min-w-0 space-y-1">
                <h1 className="text-ui-title font-semibold tracking-tight">
                  {t.sidebar.navProjects}
                </h1>
                <p className="text-ui text-muted-foreground">
                  规划里程碑，跟进风险与团队进度
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5 text-ui text-foreground"
                onClick={() => setCreateOpen(true)}
              >
                <PlusIcon className="size-3.5" />
                新建项目
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="gap-1.5 text-ui text-muted-foreground"
                onClick={refresh}
              >
                <RefreshCwIcon className="size-3.5" />
                刷新
              </Button>
            </div>
          </header>

          {projectsQuery.isLoading ? (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
              加载中…
            </div>
          ) : projectsQuery.isError ? (
            <ProjectLoadFailure
              error={projectsQuery.error}
              onRetry={() => void projectsQuery.refetch()}
              className="flex-1"
            />
          ) : projects.length === 0 ? (
            <ProjectsEmptyState onCreate={() => setCreateOpen(true)} />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              <ProjectSwitcher
                rows={rows}
                selectedId={selectedId}
                onSelect={selectProject}
                query={query}
                onQueryChange={setQuery}
                filter={filter}
                onFilterChange={setFilter}
                className={!listOpen ? "md:hidden" : undefined}
              />

              {/* Main PM view */}
              <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto">
                <div className="mx-auto max-w-5xl space-y-4 p-4">
                  {/* 今天要处理（跨项目，置顶） */}
                  {portfolioReady && (
                    <TodayQueuePanel
                      queue={todayQueue}
                      onSelectProject={selectProject}
                    />
                  )}

                  {/* 项目总览（跨项目，≥2 个项目才有比较意义） */}
                  {portfolioReady && rows.length > 1 && (
                    <PortfolioOverviewCard
                      totals={totals}
                      rows={rows}
                      selectedId={selectedId}
                      onSelectProject={selectProject}
                    />
                  )}

                  {detailQuery.isLoading ? (
                    <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
                      加载中…
                    </div>
                  ) : detailQuery.isError ? (
                    <ProjectLoadFailure
                      error={detailQuery.error}
                      onRetry={() => void detailQuery.refetch()}
                      className="h-40"
                    />
                  ) : detail ? (
                    <>
                      <ProjectDetailHeaderCard
                        detail={detail}
                        detailCategory={detailCategory}
                        runBlock={runBlock}
                        job={job}
                        isRunning={isRunning}
                        openProjectGroupPending={ensureProjectHome.isPending}
                        onOpenProjectGroup={openProjectGroup}
                        onCancelExecution={() => void cancelExecution()}
                        onProjectDeleted={handleProjectDeleted}
                        onRefresh={refresh}
                        onExecuteAction={executeAction}
                      />

                      {pm && (
                        <ProjectPmDashboard
                          pm={pm}
                          nowMs={nowMs}
                          highlightMilestone={highlightMilestone}
                          onFocusMilestone={focusMilestone}
                        />
                      )}

                      {retro && <ProjectRetroCard retro={retro} />}
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </div>
        <CreateProjectDialog open={createOpen} onOpenChange={setCreateOpen} />
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}
