import {
  AlertTriangleIcon,
  LoaderCircleIcon,
  PackageSearchIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import type {
  NarrativeChapter,
  NarrativeContextPack,
  NarrativeExtensions,
  NarrativePipelineRun,
  NarrativeProject,
  NarrativeReviewRequest,
  NarrativeScene,
  NarrativeStateChange,
  NarrativeWorldPack,
  ReviewVoteInput,
} from "./api";
import { contextBudgetUsage } from "./story-model";
import {
  CanonInspectorTab,
  ContinuityInspectorTab,
  WorldInspectorTab,
} from "./studio-inspector-tabs";
import {
  PipelineInspectorTab,
  type NarrativeAgentCandidate,
  type NarrativeAgentMessage,
} from "./studio-pipeline-tab";

export type {
  NarrativeAgentCandidate,
  NarrativeAgentMessage,
} from "./studio-pipeline-tab";

export type InspectorTab = "world" | "continuity" | "pipeline" | "canon";

const EMPTY_EXTENSIONS: NarrativeExtensions = {
  arcs: [],
  entities: [],
  relationships: [],
  foreshadows: [],
  contextPacks: [],
  pipelineRuns: [],
  reviewRequests: [],
  canonCommits: [],
  warnings: [],
};

export function ContextPackPreview({
  pack,
  loading,
  onBuild,
}: {
  pack: NarrativeContextPack | null;
  loading: boolean;
  onBuild: (tokenBudget: number) => void;
}) {
  const [budget, setBudget] = useState(12_000);
  const usage = contextBudgetUsage(pack);
  return (
    <div className="border-b border-border/60 bg-muted/15 px-4 py-3 md:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <p className="flex items-center gap-2 text-xs font-medium">
            <PackageSearchIcon className="size-3.5 text-muted-foreground" />
            章节上下文包
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            只引用可追溯的世界资料、事实与连续性状态
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Token 预算
          <Input
            aria-label="上下文 Token 预算"
            type="number"
            min={1000}
            max={100000}
            step={1000}
            value={budget}
            onChange={(event) => setBudget(Number(event.target.value) || 1000)}
            className="h-8 w-24 bg-background text-xs"
          />
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onBuild(budget)}
          disabled={loading}
        >
          {loading ? (
            <LoaderCircleIcon className="size-3.5 animate-spin" />
          ) : (
            <SparklesIcon className="size-3.5" />
          )}
          {pack ? "重新构建" : "构建上下文"}
        </Button>
      </div>
      {pack ? (
        <div className="mt-3 rounded-xl border border-border/60 bg-background/60 p-3">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {usage.used.toLocaleString()} / {usage.budget.toLocaleString()}{" "}
              tokens
            </span>
            <span>
              {pack.sources.filter((source) => source.included).length} 个来源
            </span>
            {pack.omitted_count ? <span>省略 {pack.omitted_count}</span> : null}
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full transition-[width]",
                usage.overBudget ? "bg-breach" : "bg-core",
              )}
              style={{ width: `${usage.percentage}%` }}
            />
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {pack.sources.slice(0, 6).map((source, index) => (
              <div
                key={`${source.id || source.reference}-${index}`}
                className={cn(
                  "min-w-0 rounded-lg bg-muted/40 p-2 text-xs",
                  !source.included && "opacity-55",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{source.title}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {source.tokens} t
                  </span>
                </div>
                <p className="mt-1 truncate text-muted-foreground">
                  {source.kind} · {source.reference || "内部引用"}
                  {source.truncated ? " · 已截断" : ""}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface StudioInspectorProps {
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  project: NarrativeProject;
  worldPacks: NarrativeWorldPack[];
  stateChanges: NarrativeStateChange[];
  selectedChapter: NarrativeChapter | null;
  selectedScene: NarrativeScene | null;
  extensions: NarrativeExtensions | null;
  activeContextPack: NarrativeContextPack | null;
  loading: boolean;
  actionKey: string;
  agentActionKey: string;
  agentCandidate: NarrativeAgentCandidate | null;
  agentMessage: NarrativeAgentMessage | null;
  onRetry: () => void;
  onImportWorldPack: () => void;
  onCreatePipeline: () => void;
  onSubmitStage: (run: NarrativePipelineRun, stageId: string) => void;
  onRunAgentStage: (run: NarrativePipelineRun, stageId: string) => void;
  onCancelAgentStage: () => void;
  onSubmitAgentCandidate: (candidate: NarrativeAgentCandidate) => void;
  onCreateReview: () => void;
  onVote: (
    review: NarrativeReviewRequest,
    decision: ReviewVoteInput["decision"],
  ) => void;
  onRequestCommit: (review: NarrativeReviewRequest) => void;
}

export function StudioInspector({
  tab,
  onTabChange,
  project,
  worldPacks,
  stateChanges,
  selectedChapter,
  selectedScene,
  extensions: rawExtensions,
  activeContextPack,
  loading,
  actionKey,
  agentActionKey,
  agentCandidate,
  agentMessage,
  onRetry,
  onImportWorldPack,
  onCreatePipeline,
  onSubmitStage,
  onRunAgentStage,
  onCancelAgentStage,
  onSubmitAgentCandidate,
  onCreateReview,
  onVote,
  onRequestCommit,
}: StudioInspectorProps) {
  const extensions = rawExtensions ?? EMPTY_EXTENSIONS;
  const selectedTargetId = selectedScene?.id || selectedChapter?.id || "";
  const relatedRuns = useMemo(
    () =>
      extensions.pipelineRuns.filter(
        (run) =>
          (!selectedChapter || run.chapter_id === selectedChapter.id) &&
          (!selectedScene ||
            !run.scene_id ||
            run.scene_id === selectedScene.id),
      ),
    [extensions.pipelineRuns, selectedChapter, selectedScene],
  );
  const relatedReviews = extensions.reviewRequests.filter(
    (review) => !selectedTargetId || review.target_id === selectedTargetId,
  );
  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: "world", label: "世界" },
    { id: "continuity", label: "连续性" },
    { id: "pipeline", label: "流水线" },
    { id: "canon", label: "正典" },
  ];

  return (
    <>
      <div className="grid grid-cols-4 border-b border-border/60 p-1.5">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onTabChange(item.id)}
            className={cn(
              "rounded-lg px-1 py-2 text-xs font-medium text-muted-foreground transition-colors",
              tab === item.id && "bg-muted text-foreground",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {loading && !rawExtensions ? (
          <div className="grid min-h-52 place-items-center">
            <LoaderCircleIcon className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            {extensions.warnings.length ? (
              <div className="mb-3 rounded-xl border border-border bg-muted/40 p-3 text-xs leading-5 text-foreground">
                <div className="flex items-center gap-2 font-medium">
                  <AlertTriangleIcon className="size-3.5" />
                  部分增强数据暂不可用
                </div>
                <p className="mt-1 line-clamp-2 text-muted-foreground">
                  {extensions.warnings.join("；")}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-1 h-7"
                  onClick={onRetry}
                >
                  <RefreshCwIcon className="size-3" />
                  重试
                </Button>
              </div>
            ) : null}

            {tab === "world" ? (
              <WorldInspectorTab
                worldPacks={worldPacks}
                extensions={extensions}
                onImportWorldPack={onImportWorldPack}
              />
            ) : null}

            {tab === "continuity" ? (
              <ContinuityInspectorTab
                activeContextPack={activeContextPack}
                stateChanges={stateChanges}
              />
            ) : null}

            {tab === "pipeline" ? (
              <PipelineInspectorTab
                selectedChapter={selectedChapter}
                relatedRuns={relatedRuns}
                activeContextPack={activeContextPack}
                actionKey={actionKey}
                agentActionKey={agentActionKey}
                agentCandidate={agentCandidate}
                agentMessage={agentMessage}
                onCreatePipeline={onCreatePipeline}
                onSubmitStage={onSubmitStage}
                onRunAgentStage={onRunAgentStage}
                onCancelAgentStage={onCancelAgentStage}
                onSubmitAgentCandidate={onSubmitAgentCandidate}
              />
            ) : null}

            {tab === "canon" ? (
              <CanonInspectorTab
                project={project}
                selectedTargetId={selectedTargetId}
                relatedReviews={relatedReviews}
                canonCommits={extensions.canonCommits}
                actionKey={actionKey}
                onCreateReview={onCreateReview}
                onVote={onVote}
                onRequestCommit={onRequestCommit}
              />
            ) : null}
          </>
        )}
      </div>
    </>
  );
}

export { CanonCommitDialog, GovernanceActionDialog } from "./studio-dialogs";
