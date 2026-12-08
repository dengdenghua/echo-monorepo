import {
  BookOpenIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleDotIcon,
  GitBranchIcon,
  LibraryIcon,
  LoaderCircleIcon,
  PlusIcon,
  PlugZapIcon,
  RefreshCwIcon,
  ScrollTextIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { dispatchNarrativeStage } from "@/core/narrative";
import type { NarrativeStageName } from "@/core/narrative";
import { cn } from "@/lib/utils";

import type { NarrativePipelineRun } from "./api";
import { StoryEditorPane } from "./studio-editor-pane";
import {
  CreateNarrativeItemModal,
  IntegrationsModal,
} from "./studio-modals";
import {
  CanonCommitDialog,
  GovernanceActionDialog,
  StudioInspector,
} from "./studio-panels";
import {
  agentErrorMessage,
  CandidateBadge,
  EmptyPane,
  isNarrativeAgentStage,
  pipelineOutputText,
  SurfaceCard,
} from "./studio-primitives";
import { useNarrativeStudio } from "./use-narrative-studio";

function isCancelledAgentRun(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; name?: unknown };
  return candidate.code === "aborted" || candidate.name === "AbortError";
}

export default function NarrativePage() {
  const studio = useNarrativeStudio();
  const {
    status,
    projects,
    activeProjectId,
    setActiveProjectId,
    workspace,
    extensions,
    selectedBranchId,
    setSelectedBranchId,
    selectedChapterId,
    setSelectedChapterId,
    selectedSceneId,
    setSelectedSceneId,
    inspectorTab,
    setInspectorTab,
    createMode,
    setCreateMode,
    loadingProjects,
    loadingWorkspace,
    loadingExtensions,
    busy,
    saving,
    actionKey,
    agentActionKey,
    setAgentActionKey,
    agentCandidate,
    setAgentCandidate,
    agentMessage,
    setAgentMessage,
    error,
    setError,
    notice,
    setNotice,
    activeContextPack,
    commitReview,
    setCommitReview,
    governanceAction,
    setGovernanceAction,
    integrationsOpen,
    setIntegrationsOpen,
    agentAbortRef,
    agentExecutionRef,
    selectedChapter,
    selectedScene,
    volumes,
    editorDirty,
    activeBranch,
  } = studio;

  async function runAgentStage(run: NarrativePipelineRun, stageId: string) {
    if (
      !workspace ||
      !selectedChapter ||
      !activeContextPack ||
      !isNarrativeAgentStage(stageId)
    ) {
      setAgentMessage({
        runId: run.id,
        stageId,
        kind: "error",
        message: activeContextPack
          ? "当前阶段不是受支持的叙事智能体阶段。"
          : "请先构建章节上下文包，再运行 AI 阶段。",
      });
      return;
    }

    agentAbortRef.current?.abort();
    const controller = new AbortController();
    agentAbortRef.current = controller;
    const executionId = agentExecutionRef.current + 1;
    agentExecutionRef.current = executionId;
    const key = `agent:${run.id}:${stageId}`;
    setAgentActionKey(key);
    setAgentCandidate(null);
    setAgentMessage(null);
    setError("");

    const goal =
      selectedScene?.goal.trim() ||
      selectedChapter.summary.trim() ||
      studio.draftTitle.trim() ||
      `完成${selectedScene ? "场景" : "章节"}《${selectedScene?.title || selectedChapter.title}》的${stageId}阶段`;
    const completedUpstreamStages = run.stages
      .filter(
        (stage) =>
          ["completed", "submitted"].includes(stage.status) &&
          isNarrativeAgentStage(stage.id) &&
          pipelineOutputText(stage.output).trim(),
      )
      .map((stage) => ({
        stage: stage.id as NarrativeStageName,
        status: stage.status,
        output: pipelineOutputText(stage.output),
      }));

    try {
      const result = await dispatchNarrativeStage({
        project: {
          id: workspace.project.id,
          title: workspace.project.title,
          premise: workspace.project.premise,
          language: workspace.project.language,
        },
        run: { id: run.id },
        stage: stageId,
        goal,
        contextPack: {
          id: activeContextPack.id,
          label: `${selectedChapter.title} · 章节上下文`,
          sources: activeContextPack.sources
            .filter((source) => source.included)
            .map((source) => ({
              reference: source.reference,
              kind: source.kind,
              title: source.title,
              excerpt: source.excerpt,
              truncated: source.truncated,
              origin: "project",
            })),
        },
        completedUpstreamStages,
        signal: controller.signal,
      });
      if (agentExecutionRef.current !== executionId) return;
      setAgentCandidate({
        runId: run.id,
        stageId,
        output: result.output,
        model: result.metadata.model,
        inputTokens: result.metadata.usage.inputTokens,
        outputTokens: result.metadata.usage.outputTokens,
        totalTokens: result.metadata.usage.totalTokens,
        promptChars: result.promptAudit.promptChars,
        maxPromptChars: result.promptAudit.maxPromptChars,
        promptTruncated: result.promptAudit.truncated,
        omittedContextSources: result.promptAudit.omittedContextSources,
        omittedUpstreamStages: result.promptAudit.omittedUpstreamStages,
        generatedAt: new Date().toISOString(),
      });
      setNotice("AI 候选产物已生成，确认提交前不会推进流水线");
    } catch (nextError) {
      if (agentExecutionRef.current !== executionId) return;
      const cancelled = isCancelledAgentRun(nextError, controller.signal);
      setAgentMessage({
        runId: run.id,
        stageId,
        kind: cancelled ? "cancelled" : "error",
        message: cancelled
          ? "AI 运行已取消，未产生或提交任何内容。"
          : `AI 阶段运行失败：${agentErrorMessage(nextError)}`,
      });
    } finally {
      if (agentExecutionRef.current === executionId) {
        agentAbortRef.current = null;
        setAgentActionKey("");
      }
    }
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-auto">
      <header className="sticky top-0 z-20 border-b border-border/55 bg-background/85 px-4 py-3 backdrop-blur-xl md:px-6">
        <div className="mx-auto flex w-full max-w-[1720px] flex-wrap items-center gap-3">
          <div className="mr-auto flex min-w-0 items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-muted text-foreground">
              <BookOpenIcon className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-semibold">叙事工坊</h1>
                <CandidateBadge compact />
              </div>
              <p className="truncate text-xs text-muted-foreground">
                通用叙事引擎 · ECHO 是首个可导入世界包
              </p>
            </div>
          </div>

          {projects.length ? (
            <select
              className="h-9 max-w-56 rounded-lg border border-border/70 bg-background px-3 text-sm outline-none focus:border-ring"
              value={activeProjectId}
              onChange={(event) => {
                setActiveProjectId(event.target.value);
                setSelectedChapterId("");
                setSelectedSceneId("");
                setNotice("");
              }}
              aria-label="选择叙事项目"
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.title}
                </option>
              ))}
            </select>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIntegrationsOpen(true)}
          >
            <PlugZapIcon className="size-4" />
            MCP · {status?.packaged_skills?.length ?? 3} 个技能
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCreateMode("project")}
          >
            <PlusIcon className="size-4" />
            新建项目
          </Button>
          <Button
            size="sm"
            onClick={() => void studio.importEcho()}
            disabled={!workspace || busy}
          >
            {busy ? (
              <LoaderCircleIcon className="size-4 animate-spin" />
            ) : (
              <SparklesIcon className="size-4" />
            )}
            导入 ECHO
          </Button>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1720px] flex-1 flex-col p-3 md:p-5">
        {error ? (
          <div className="mb-3 flex items-start justify-between gap-4 rounded-xl border border-breach/25 bg-breach/10 px-4 py-3 text-sm text-breach">
            <span>{error}</span>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              onClick={() => setError("")}
            >
              <XIcon className="size-3.5" />
            </Button>
          </div>
        ) : null}
        {notice ? (
          <div className="mb-3 flex items-center justify-between gap-4 rounded-xl border border-core/20 bg-core/[0.08] px-4 py-2.5 text-sm text-core">
            <span className="flex items-center gap-2">
              <CheckIcon className="size-4" />
              {notice}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              onClick={() => setNotice("")}
            >
              <XIcon className="size-3.5" />
            </Button>
          </div>
        ) : null}

        {loadingProjects ? (
          <div className="grid flex-1 place-items-center">
            <LoaderCircleIcon className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : !projects.length ? (
          <SurfaceCard className="my-auto">
            <EmptyPane
              icon={LibraryIcon}
              title="建立第一个叙事项目"
              description="项目是题材无关的容器。创建后会自动获得 main 候选分支，你可以从零开始，也可以导入 ECHO 世界资料。"
              action={
                <Button onClick={() => setCreateMode("project")}>
                  <PlusIcon className="size-4" />
                  新建项目
                </Button>
              }
            />
          </SurfaceCard>
        ) : loadingWorkspace || !workspace ? (
          <div className="grid flex-1 place-items-center">
            <LoaderCircleIcon className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="grid min-h-[720px] flex-1 gap-3 xl:grid-cols-[240px_minmax(360px,1fr)_320px] 2xl:grid-cols-[280px_minmax(440px,1fr)_360px]">
            <SurfaceCard className="flex min-h-0 flex-col">
              <div className="border-b border-border/60 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
                      Story map
                    </p>
                    <h2 className="mt-1 truncate text-sm font-semibold">
                      {activeBranch?.name || "故事结构"}
                    </h2>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    onClick={() =>
                      void studio.refreshWorkspace(workspace.project.id)
                    }
                    aria-label="刷新"
                  >
                    <RefreshCwIcon className="size-3.5" />
                  </Button>
                </div>
                <select
                  className="mt-3 h-9 w-full rounded-lg border border-border/70 bg-background px-2.5 text-sm"
                  value={selectedBranchId}
                  onChange={(event) => {
                    setSelectedBranchId(event.target.value);
                    setSelectedChapterId("");
                    setSelectedSceneId("");
                  }}
                >
                  {workspace.branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCreateMode("branch")}
                  >
                    <GitBranchIcon className="size-3.5" />
                    分支
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCreateMode("chapter")}
                    disabled={!selectedBranchId}
                  >
                    <PlusIcon className="size-3.5" />
                    章节
                  </Button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-auto px-2 py-3">
                {!volumes.length ? (
                  <EmptyPane
                    icon={ScrollTextIcon}
                    title="这个分支还没有章节"
                    description="创建第一章，开始组织卷、章节和场景。"
                    action={
                      <Button
                        size="sm"
                        onClick={() => setCreateMode("chapter")}
                      >
                        <PlusIcon className="size-4" />
                        创建第一章
                      </Button>
                    }
                  />
                ) : (
                  volumes.map((volume) => (
                    <div key={volume.id} className="mb-3">
                      <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                        {volume.title}
                      </div>
                      <div className="space-y-1">
                        {volume.chapters.map((chapter) => (
                          <div key={chapter.id}>
                            <button
                              type="button"
                              className={cn(
                                "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted/60",
                                selectedChapterId === chapter.id &&
                                  !selectedSceneId &&
                                  "bg-core/10 text-core",
                              )}
                              onClick={() => {
                                setSelectedChapterId(chapter.id);
                                setSelectedSceneId("");
                              }}
                            >
                              <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                              <span className="truncate">
                                <span className="mr-2 text-xs text-muted-foreground">
                                  {String(chapter.ordinal).padStart(2, "0")}
                                </span>
                                {chapter.title}
                              </span>
                            </button>
                            {chapter.scenes.length ? (
                              <div className="ml-5 border-l border-border/60 pl-2">
                                {chapter.scenes.map((scene) => (
                                  <button
                                    key={scene.id}
                                    type="button"
                                    className={cn(
                                      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted/55 hover:text-foreground",
                                      selectedSceneId === scene.id &&
                                        "bg-core/10 text-core",
                                    )}
                                    onClick={() => {
                                      setSelectedChapterId(chapter.id);
                                      setSelectedSceneId(scene.id);
                                    }}
                                  >
                                    <CircleDotIcon className="size-2.5 shrink-0" />
                                    <span className="truncate">
                                      场景 {scene.ordinal} · {scene.title}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </SurfaceCard>

            <StoryEditorPane
              selectedChapter={selectedChapter}
              selectedScene={selectedScene}
              editorDirty={editorDirty}
              saving={saving}
              draftTitle={studio.draftTitle}
              onChangeDraftTitle={studio.setDraftTitle}
              draftSummary={studio.draftSummary}
              onChangeDraftSummary={studio.setDraftSummary}
              draftBody={studio.draftBody}
              onChangeDraftBody={studio.setDraftBody}
              draftGoal={studio.draftGoal}
              onChangeDraftGoal={studio.setDraftGoal}
              draftConflict={studio.draftConflict}
              onChangeDraftConflict={studio.setDraftConflict}
              draftOutcome={studio.draftOutcome}
              onChangeDraftOutcome={studio.setDraftOutcome}
              activeContextPack={activeContextPack}
              buildingContext={actionKey === "context:build"}
              onBuildContextPack={(tokenBudget) =>
                void studio.buildContextPack(tokenBudget)
              }
              onSaveEditor={() => void studio.saveEditor()}
              onCreateChapter={() => setCreateMode("chapter")}
              onCreateScene={() => setCreateMode("scene")}
            />

            <SurfaceCard className="flex min-h-[620px] flex-col xl:min-h-0">
              <StudioInspector
                tab={inspectorTab}
                onTabChange={setInspectorTab}
                project={workspace.project}
                worldPacks={workspace.worldPacks}
                stateChanges={workspace.stateChanges}
                selectedChapter={selectedChapter}
                selectedScene={selectedScene}
                extensions={extensions}
                activeContextPack={activeContextPack}
                loading={loadingExtensions}
                actionKey={actionKey}
                agentActionKey={agentActionKey}
                agentCandidate={agentCandidate}
                agentMessage={agentMessage}
                onRetry={() =>
                  void studio.refreshExtensions(workspace.project.id)
                }
                onImportWorldPack={() => void studio.importEcho()}
                onCreatePipeline={() => void studio.startPipeline()}
                onSubmitStage={(run, stageId) =>
                  void studio.submitStage(run, stageId)
                }
                onRunAgentStage={(run, stageId) =>
                  void runAgentStage(run, stageId)
                }
                onCancelAgentStage={studio.cancelAgentStage}
                onSubmitAgentCandidate={(candidate) =>
                  void studio.submitAgentCandidate(candidate)
                }
                onCreateReview={() => setGovernanceAction({ kind: "review" })}
                onVote={(review, decision) =>
                  setGovernanceAction({ kind: "vote", review, decision })
                }
                onRequestCommit={setCommitReview}
              />
            </SurfaceCard>
          </div>
        )}
      </div>

      {createMode ? (
        <CreateNarrativeItemModal
          createMode={createMode}
          busy={busy}
          projectTitle={studio.projectTitle}
          onChangeProjectTitle={studio.setProjectTitle}
          projectPremise={studio.projectPremise}
          onChangeProjectPremise={studio.setProjectPremise}
          projectLanguage={studio.projectLanguage}
          onChangeProjectLanguage={studio.setProjectLanguage}
          branchName={studio.branchName}
          onChangeBranchName={studio.setBranchName}
          branchPurpose={studio.branchPurpose}
          onChangeBranchPurpose={studio.setBranchPurpose}
          newTitle={studio.newTitle}
          onChangeNewTitle={studio.setNewTitle}
          newSummary={studio.newSummary}
          onChangeNewSummary={studio.setNewSummary}
          onClose={() => setCreateMode(null)}
          onSubmit={(event) => void studio.submitCreate(event)}
        />
      ) : null}

      {governanceAction ? (
        <GovernanceActionDialog
          title={
            governanceAction.kind === "review"
              ? "确认提交正典审核"
              : governanceAction.decision === "approve"
                ? "确认投出赞成票"
                : "确认投出反对票"
          }
          description={
            governanceAction.kind === "review"
              ? "将为当前候选修订创建真实审核记录；它不会直接进入正典。"
              : `这张票将记录到审核“${governanceAction.review.title}”，提交后由服务端重新计算 quorum 与通过率。`
          }
          confirmLabel={
            governanceAction.kind === "review" ? "确认提交审核" : "确认投票"
          }
          busy={Boolean(actionKey)}
          onClose={() => {
            if (!actionKey) setGovernanceAction(null);
          }}
          onConfirm={() => {
            if (governanceAction.kind === "review") {
              void studio.submitReview();
            } else {
              void studio.castReviewVote(
                governanceAction.review,
                governanceAction.decision,
              );
            }
          }}
        />
      ) : null}

      {integrationsOpen ? (
        <IntegrationsModal
          status={status}
          onClose={() => setIntegrationsOpen(false)}
        />
      ) : null}

      {commitReview ? (
        <CanonCommitDialog
          review={commitReview}
          busy={actionKey === `commit:${commitReview.id}`}
          onClose={() => {
            if (!actionKey) setCommitReview(null);
          }}
          onConfirm={(actor, rationale) =>
            void studio.confirmCanonCommit(actor, rationale)
          }
        />
      ) : null}

      <div className="pointer-events-none fixed bottom-3 left-1/2 z-30 hidden -translate-x-1/2 items-center gap-2 rounded-full border border-border/70 bg-background/85 px-3 py-1.5 text-xs text-muted-foreground shadow-lg backdrop-blur md:flex">
        <span
          className={cn(
            "size-1.5 rounded-full",
            status?.ready ? "bg-core" : "bg-warning",
          )}
        />
        Narrative Engine {status?.version || "0.1"} · candidate only
      </div>
    </div>
  );
}
