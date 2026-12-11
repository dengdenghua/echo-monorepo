import {
  CheckCircle2Icon,
  CircleDashedIcon,
  GitPullRequestArrowIcon,
  LoaderCircleIcon,
  PlayIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type {
  NarrativeChapter,
  NarrativeContextPack,
  NarrativePipelineRun,
} from "./api";
import { mergePipelineStages } from "./story-model";
import { PanelEmpty, StageStatus } from "./studio-inspector-tabs";

export interface NarrativeAgentCandidate {
  runId: string;
  stageId: string;
  output: string;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  promptChars: number;
  maxPromptChars: number;
  promptTruncated: boolean;
  omittedContextSources: number;
  omittedUpstreamStages: number;
  generatedAt: string;
}

export interface NarrativeAgentMessage {
  runId: string;
  stageId: string;
  kind: "error" | "cancelled";
  message: string;
}

export function PipelineInspectorTab({
  selectedChapter,
  relatedRuns,
  activeContextPack,
  actionKey,
  agentActionKey,
  agentCandidate,
  agentMessage,
  onCreatePipeline,
  onSubmitStage,
  onRunAgentStage,
  onCancelAgentStage,
  onSubmitAgentCandidate,
}: {
  selectedChapter: NarrativeChapter | null;
  relatedRuns: NarrativePipelineRun[];
  activeContextPack: NarrativeContextPack | null;
  actionKey: string;
  agentActionKey: string;
  agentCandidate: NarrativeAgentCandidate | null;
  agentMessage: NarrativeAgentMessage | null;
  onCreatePipeline: () => void;
  onSubmitStage: (run: NarrativePipelineRun, stageId: string) => void;
  onRunAgentStage: (run: NarrativePipelineRun, stageId: string) => void;
  onCancelAgentStage: () => void;
  onSubmitAgentCandidate: (candidate: NarrativeAgentCandidate) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border/60 p-3">
        <p className="text-sm font-medium">六阶段创作流水线</p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          大纲 → 初稿 → 连续性 → 文风 → 修订 →
          编辑审阅。每个阶段必须提交真实产物才会推进。
        </p>
        <Button
          size="sm"
          className="mt-3 w-full"
          onClick={onCreatePipeline}
          disabled={!selectedChapter || actionKey === "pipeline:create"}
        >
          {actionKey === "pipeline:create" ? (
            <LoaderCircleIcon className="size-3.5 animate-spin" />
          ) : (
            <PlayIcon className="size-3.5" />
          )}
          创建流水线
        </Button>
      </div>
      {relatedRuns.map((run) => {
        const stages = mergePipelineStages(run.stages);
        const actionable = stages.find(
          (stage) =>
            !["completed", "submitted", "skipped"].includes(stage.status),
        );
        return (
          <div key={run.id} className="rounded-xl border border-border/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-medium">
                Run {run.id.slice(0, 8)}
              </p>
              <StageStatus status={run.status} />
            </div>
            <div className="mt-3 space-y-2">
              {stages.map((stage, index) => {
                const isActionable =
                  actionable?.id === stage.id &&
                  !["blocked", "failed"].includes(stage.status);
                const stageActionKey = `stage:${run.id}:${stage.id}`;
                const agentStageActionKey = `agent:${run.id}:${stage.id}`;
                const stageCandidate =
                  agentCandidate?.runId === run.id &&
                  agentCandidate.stageId === stage.id
                    ? agentCandidate
                    : null;
                const stageAgentMessage =
                  agentMessage?.runId === run.id &&
                  agentMessage.stageId === stage.id
                    ? agentMessage
                    : null;
                const agentRunning = agentActionKey === agentStageActionKey;
                return (
                  <div
                    key={stage.id}
                    className="rounded-lg bg-muted/35 p-2.5"
                  >
                    <div className="flex items-center gap-2">
                      {stage.status === "completed" ||
                      stage.status === "submitted" ? (
                        <CheckCircle2Icon className="size-3.5 text-core" />
                      ) : (
                        <CircleDashedIcon className="size-3.5 text-muted-foreground" />
                      )}
                      <span className="mr-auto text-xs font-medium">
                        {index + 1}. {stage.name}
                      </span>
                      <StageStatus status={stage.status} />
                    </div>
                    {stage.error ? (
                      <p className="mt-2 text-xs text-breach">{stage.error}</p>
                    ) : null}
                    {isActionable ? (
                      <div className="mt-2 space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          {agentRunning ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs"
                              onClick={onCancelAgentStage}
                            >
                              <XIcon className="size-3" />
                              取消 AI 运行
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() => onRunAgentStage(run, stage.id)}
                              disabled={
                                Boolean(actionKey) ||
                                Boolean(agentActionKey) ||
                                !activeContextPack
                              }
                            >
                              <SparklesIcon className="size-3" />
                              AI 运行当前阶段
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs"
                            onClick={() => onSubmitStage(run, stage.id)}
                            disabled={
                              Boolean(actionKey) || Boolean(agentActionKey)
                            }
                          >
                            {actionKey === stageActionKey ? (
                              <LoaderCircleIcon className="size-3 animate-spin" />
                            ) : (
                              <GitPullRequestArrowIcon className="size-3" />
                            )}
                            提交本阶段产物
                          </Button>
                        </div>
                        {!activeContextPack ? (
                          <p className="text-xs leading-4 text-warning">
                            先构建章节上下文包，才能安全运行 AI 阶段。
                          </p>
                        ) : null}
                        {agentRunning ? (
                          <div
                            className="flex items-center gap-2 rounded-lg border border-border/70 bg-muted/40 p-2 text-xs text-foreground"
                            role="status"
                          >
                            <LoaderCircleIcon className="size-3 animate-spin" />
                            AI 正在生成候选产物，尚未提交……
                          </div>
                        ) : null}
                        {stageAgentMessage ? (
                          <div
                            className={cn(
                              "rounded-lg border p-2 text-xs leading-5",
                              stageAgentMessage.kind === "cancelled"
                                ? "border-border bg-muted/40 text-foreground"
                                : "border-breach/25 bg-breach/10 text-breach",
                            )}
                            role="alert"
                          >
                            {stageAgentMessage.message}
                          </div>
                        ) : null}
                        {stageCandidate ? (
                          <div className="rounded-xl border border-border bg-muted/30 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="flex items-center gap-1.5 text-xs font-medium">
                                <SparklesIcon className="size-3.5 text-muted-foreground" />
                                AI 候选预览
                              </p>
                              <span className="rounded-full bg-warning/10 px-2 py-0.5 text-xs text-warning">
                                尚未提交
                              </span>
                            </div>
                            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/50 bg-background/70 p-2.5 font-sans text-xs leading-5 text-foreground">
                              {stageCandidate.output}
                            </pre>
                            <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs text-muted-foreground">
                              <span>
                                模型：{stageCandidate.model || "未返回"}
                              </span>
                              <span>
                                Token：
                                {stageCandidate.totalTokens ??
                                  `${stageCandidate.inputTokens ?? "?"} + ${stageCandidate.outputTokens ?? "?"}`}
                              </span>
                              <span>
                                提示词：
                                {stageCandidate.promptChars.toLocaleString()} /{" "}
                                {stageCandidate.maxPromptChars.toLocaleString()}{" "}
                                字符
                              </span>
                              <span
                                className={cn(
                                  stageCandidate.promptTruncated &&
                                    "font-medium text-warning",
                                )}
                              >
                                截断审计：
                                {stageCandidate.promptTruncated
                                  ? "已触发"
                                  : "未触发"}
                              </span>
                              <span>
                                省略来源：{stageCandidate.omittedContextSources}
                              </span>
                              <span>
                                省略上游：{stageCandidate.omittedUpstreamStages}
                              </span>
                            </div>
                            <p className="mt-2 text-xs leading-4 text-muted-foreground">
                              这是隔离生成的候选内容，不会自动进入流水线、审核或正典。
                            </p>
                            <Button
                              size="sm"
                              className="mt-2 h-8 w-full text-xs"
                              onClick={() =>
                                onSubmitAgentCandidate(stageCandidate)
                              }
                              disabled={
                                Boolean(actionKey) || Boolean(agentActionKey)
                              }
                            >
                              {actionKey === stageActionKey ? (
                                <LoaderCircleIcon className="size-3 animate-spin" />
                              ) : (
                                <GitPullRequestArrowIcon className="size-3" />
                              )}
                              提交 AI 候选产物
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {!relatedRuns.length ? (
        <PanelEmpty>当前章节还没有流水线运行记录。</PanelEmpty>
      ) : null}
    </div>
  );
}
