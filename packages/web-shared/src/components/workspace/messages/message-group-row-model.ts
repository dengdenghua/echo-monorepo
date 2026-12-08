import { BrainIcon, SparklesIcon, WrenchIcon } from "lucide-react";
import type { ComponentType } from "react";

import { automationTargetFrom, toolResources } from "@/core/automation/references";
import { type useI18n } from "@/core/i18n/hooks";
import { type useToolEffects } from "@/core/observability/tool-effects-context";
import { type StepRunState } from "../agent-run-status";
import {
  aggregateIconName,
  getActionDisplay,
  getActionIcon,
} from "./action-display";
import { extractFactSummary } from "./fact-summary";
import {
  compactToolTarget,
  dedupeTimelineChunks,
  formatFactSummary,
  isPublicCompactEvidenceTarget,
  isTeamCallToolName,
  publicProcessText,
  subagentIdentityFromArgs,
} from "./message-group-evidence";
import {
  formatThinkingDuration,
  summarizeActionGroup,
  summarizeCompactExecutionTargets,
  summarizeCurrentStep,
  summarizeReasoningGroup,
  type CoTStep,
  type CoTToolCallStep,
  type TimelineItem,
} from "./message-group-timeline";
import { projectToolNarrative } from "./narrative-block";
import {
  localizedActionVerb,
  localizedAggregateVerb,
} from "./process-step-display";
import { readableToolOutput, stepDetailText } from "./process-step-detail";

export interface SubagentIdentity {
  name: string;
  icon?: string | null;
  avatarUrl?: string;
}

export type WorkbenchTab =
  | "agent"
  | "terminal"
  | "browser"
  | "diff"
  | "artifacts";

export type ToolEffectReceipt =
  | (ReturnType<typeof useToolEffects>["receiptsByCallId"] extends ReadonlyMap<
      string,
      infer V
    >
      ? V
      : never)
  | NonNullable<CoTToolCallStep["effectReceipt"]>;

export interface TimelineRowModel {
  isThinking: boolean;
  liveThinkingText: string;
  liveThinkingStreamActive: boolean;
  liveExecOutput: string;
  stepDetail: string | null;
  liveExecStreamActive: boolean;
  isAggregatedGroup: boolean;
  groupedTargetSummary: string | null;
  count: number;
  groupDurationMs: number;
  hasStoredDuration: boolean;
  isDeepThinking: boolean;
  actionVerb: string;
  actionObject: string;
  ActionIcon: ComponentType<{ className?: string }>;
  factSummaryText: string | null;
  actionWorkbenchTab: WorkbenchTab;
  isSubagentRow: boolean;
  subagentIdentity: SubagentIdentity | null;
  owningSubagent: SubagentIdentity | null;
  summary: string;
  workbenchEventId: string | undefined;
  effectReceipt: ToolEffectReceipt | undefined;
  needsEffectReview: boolean;
  workbenchOpenEventId: string | undefined;
  processEventDetail: string;
  processEventSummary: string;
  thinkingDisclosureLabel: string;
  hasThinkingDetail: boolean;
  rowKey: string;
  resourceInput: Record<string, unknown> | undefined;
  resourceOutput: string | Record<string, unknown> | unknown[] | undefined;
  hasResources: boolean;
}

export interface BuildTimelineRowModelParams {
  item: Exclude<TimelineItem, { type: "commentary" }>;
  step: CoTStep;
  state: StepRunState;
  isLastOverall: boolean;
  isLiveTimeline: boolean;
  isCurrentlyThinking: boolean;
  isLoading: boolean;
  codeMode: boolean;
  suppressSubagentRows: boolean;
  timelineItems: TimelineItem[];
  compactExecutionCoverage: Map<string, TimelineItem[]>;
  receiptsByCallId: ReadonlyMap<string, ToolEffectReceipt>;
  subagentByParentItemId: Map<string, SubagentIdentity>;
  keyPrefix: string;
  t: ReturnType<typeof useI18n>["t"];
}

/**
 * Derives display metadata, summaries, effect receipts, and subagent
 * attribution for a non-commentary compact timeline row. Returns null when
 * subagent rows are suppressed.
 */
export function buildTimelineRowModel({
  item,
  step,
  state,
  isLastOverall,
  isLiveTimeline,
  isCurrentlyThinking,
  isLoading,
  codeMode,
  suppressSubagentRows,
  timelineItems,
  compactExecutionCoverage,
  receiptsByCallId,
  subagentByParentItemId,
  keyPrefix,
  t,
}: BuildTimelineRowModelParams): TimelineRowModel | null {
  const isThinking = item.type === "reasoningGroup";
  // Latest reasoning step's full text — streams token-by-token as
  // messages update, so the live window below renders typewriter-style.
  const liveThinkingText =
    item.type === "reasoningGroup"
      ? (item.steps[item.steps.length - 1]?.reasoning ?? "").trim()
      : "";
  // While the latest thought is still streaming, the live window below
  // carries the full text; hide the row's truncated summary so the two
  // don't duplicate. Public narration uses a separate commentary item.
  const liveThinkingStreamActive =
    isThinking &&
    isLastOverall &&
    isCurrentlyThinking &&
    Boolean(liveThinkingText);
  // Latest shell execution's live stdout (realtime-adapter mirrors
  // commandExecution.aggregatedOutput into tool_call.args.output).
  const liveExecOutput =
    step.type === "toolCall" && typeof step.args.output === "string"
      ? readableToolOutput(step.args.output)
      : "";
  const stepDetail =
    item.type === "toolCall" && step.type === "toolCall"
      ? stepDetailText(step)
      : null;
  // Show the typewriter output window only while the latest step is
  // actually running; once it settles the window folds back to the row.
  const liveExecStreamActive =
    Boolean(liveExecOutput) &&
    isLastOverall &&
    isLiveTimeline &&
    isLoading &&
    state === "running";
  const isAggregatedGroup = item.type === "aggregatedToolGroup";

  const coveredItems = compactExecutionCoverage.get(item.id) ?? [item];
  const groupedTargetSummary =
    summarizeCompactExecutionTargets(coveredItems) ??
    (isAggregatedGroup
      ? summarizeCompactExecutionTargets(item.items)
      : null);
  const concreteTargetSummary =
    item.type === "toolCall" ? compactToolTarget(item.step) : null;
  const count = isAggregatedGroup
    ? item.count
    : coveredItems.reduce(
        (total, coveredItem) =>
          total +
          (coveredItem.type === "toolCall" ||
          coveredItem.type === "commentary"
            ? 1
            : coveredItem.type === "aggregatedToolGroup"
              ? coveredItem.count
              : coveredItem.steps.length),
        0,
      );
  // Stored thinking duration from the backend (reasoning_duration_ms).
  // Only present for completed reasoning items; undefined for legacy
  // data — in that case hasStoredDuration stays false and the badge
  // is suppressed on replay so we never fabricate a number.
  const groupDurationMs = isThinking
    ? coveredItems.reduce<number>((total, coveredItem) => {
        if (coveredItem.type !== "reasoningGroup") return total;
        return (
          total +
          coveredItem.steps.reduce<number>(
            (sum, s) => sum + (typeof s.durationMs === "number" ? s.durationMs : 0),
            0,
          )
        );
      }, 0)
    : 0;
  const hasStoredDuration = isThinking
    ? coveredItems.some(
        (coveredItem) =>
          coveredItem.type === "reasoningGroup" &&
          coveredItem.steps.some((s) => typeof s.durationMs === "number"),
      )
    : false;
  // Deep-thinking heuristic per spec §思考块加耗时: distinguish deep vs
  // normal thinking via duration, step count, and total content length.
  // Deep thinking shows a SparklesIcon; normal shows a BrainIcon.
  // Optimized thresholds to avoid false positives:
  // - Duration ≥15s AND steps ≥5 (sustained deep reasoning)
  // - OR steps ≥15 (many reasoning steps)
  // - OR total content ≥3000 chars (substantial reasoning chain)
  const totalSteps = isThinking
    ? coveredItems.reduce(
        (sum, coveredItem) =>
          sum +
          (coveredItem.type === "reasoningGroup" ? coveredItem.steps.length : 0),
        0,
      )
    : 0;
  const totalContentLength = isThinking
    ? coveredItems.reduce(
        (sum, coveredItem) =>
          sum +
          (coveredItem.type === "reasoningGroup"
            ? coveredItem.steps.reduce(
                (stepSum, s) => stepSum + (s.reasoning?.length ?? 0),
                0,
              )
            : 0),
        0,
      )
    : 0;
  const isDeepThinking = isThinking
    ? groupDurationMs >= 10_000 || // a single long native thinking block
      (groupDurationMs >= 15_000 && totalSteps >= 5) ||
      totalSteps >= 15 ||
      totalContentLength >= 3000
    : false;

  // Use action-display for human-readable verb + icon
  let actionVerb: string;
  let actionObject: string;
  let ActionIcon: ComponentType<{ className?: string }>;
  let factSummaryText: string | null = null;
  let actionWorkbenchTab: WorkbenchTab = "agent";

  if (isAggregatedGroup) {
    actionVerb = localizedAggregateVerb(item.aggregateKind, item.count, t);
    actionObject = "";
    ActionIcon = getActionIcon(aggregateIconName(item.aggregateKind));
    factSummaryText = null;
    switch (item.aggregateKind) {
      case "file_write":
        actionWorkbenchTab = "diff";
        break;
      case "command":
        actionWorkbenchTab = "terminal";
        break;
      case "web_search":
      case "browser":
        actionWorkbenchTab = "browser";
        break;
      default:
        actionWorkbenchTab = "agent";
    }
  } else if (item.type === "toolCall") {
    const display = getActionDisplay(item.step.name, item.step.args);
    const narrative = projectToolNarrative({
      id: item.step.id ?? item.id,
      toolName: item.step.name,
      args: item.step.args,
      result: item.step.result,
      phaseId: item.step.phaseId,
      state,
    });
    actionVerb = localizedActionVerb(display, t);
    actionObject = narrative.object ?? "";
    ActionIcon = getActionIcon(display.iconName);
    actionWorkbenchTab = narrative.evidenceRefs[0]?.tab ?? display.workbenchTab;
    // 事实摘要：仅当该行单独代表一个工具调用且结果可提取时附加
    factSummaryText =
      coveredItems.length === 1
        ? formatFactSummary(
            narrative.fact ??
              extractFactSummary(item.step.name, item.step.result),
            t,
          )
        : null;
  } else if (item.type === "actionCallbackGroup") {
    actionVerb = summarizeActionGroup(item, t);
    actionObject = "";
    ActionIcon = WrenchIcon;
    factSummaryText = null;
    actionWorkbenchTab = "agent";
  } else {
    // reasoningGroup: actionVerb not used in isThinking display path
    actionVerb = "";
    actionObject = "";
    ActionIcon = isDeepThinking ? SparklesIcon : BrainIcon;
    factSummaryText = null;
    actionWorkbenchTab = "agent";
  }

  const isSubagentRow =
    !isThinking &&
    ((item.type === "toolCall" && isTeamCallToolName(item.step.name)) ||
      (isAggregatedGroup && item.aggregateKind === "teammate"));

  const subagentIdentity = isSubagentRow
    ? subagentIdentityFromArgs(
        isAggregatedGroup
          ? (item.items[0]?.step.args ?? {})
          : item.type === "toolCall"
            ? item.step.args
            : {},
      )
    : null;
  const owningSubagent = (() => {
    if (isSubagentRow) return null;
    const parentIds = isAggregatedGroup
      ? item.items
          .map((child) => child.step.parentItemId)
          .filter((id): id is string => Boolean(id))
      : item.type === "toolCall"
        ? item.step.parentItemId
          ? [item.step.parentItemId]
          : []
        : [];
    if (parentIds.length === 0) return null;
    const first = parentIds[0]!;
    if (parentIds.every((id) => id === first)) {
      return subagentByParentItemId.get(first) ?? null;
    }
    return null;
  })();

  // Hide both subagent tool calls AND their child operations
  if (suppressSubagentRows && (isSubagentRow || owningSubagent)) {
    return null;
  }

  const summary =
    item.type === "reasoningGroup"
      ? isDeepThinking
        ? // Deep thinking: show "深度思考 · 思考了 X · N 条"
          hasStoredDuration
          ? `${t.messageGrouping.deepThinking ?? "深度思考"} · ${t.messageGrouping.thoughtFor ?? "思考了"} ${formatThinkingDuration(groupDurationMs)} · ${count} 条`
          : `${t.messageGrouping.deepThinking ?? "深度思考"} · ${count} 条`
        : summarizeReasoningGroup(item, t)
      : item.type === "actionCallbackGroup"
        ? summarizeActionGroup(item, t)
        : isAggregatedGroup
          ? [actionVerb, groupedTargetSummary].filter(Boolean).join(" · ")
          : (groupedTargetSummary ??
            concreteTargetSummary ??
            (actionObject ? `${actionVerb} ${actionObject}` : actionVerb));
  const workbenchEventId = isAggregatedGroup
    ? item.items[item.items.length - 1]?.step.id
    : item.type === "toolCall"
      ? item.step.id
      : step.messageId;
  // 外部副作用待复核凭据。聚合组也必须解析:叙事化时间线会把工具调用
  // 聚合成一行,若只在非聚合分支取凭据,indeterminate 的写文件/网络动作
  // 就再也不会亮出待复核标记 —— 这是安全可见性,不能被聚合吞掉。
  const resolveReceipt = (toolStep: CoTToolCallStep) =>
    toolStep.effectReceipt ??
    (toolStep.id ? receiptsByCallId.get(toolStep.id) : undefined);
  const effectReceipt = isAggregatedGroup
    ? (item.items
        .map((toolItem) => resolveReceipt(toolItem.step))
        .find((receipt) => receipt?.state === "indeterminate") ?? undefined)
    : item.type === "toolCall"
      ? (item.step.effectReceipt ??
        (workbenchEventId
          ? receiptsByCallId.get(workbenchEventId)
          : undefined))
      : undefined;
  const needsEffectReview = effectReceipt?.state === "indeterminate";
  // 待复核时工作台要落到出问题的那一次调用,而不是聚合组的代表事件,
  // 否则用户点开徽标看到的是同组里某个无关的只读调用。
  const effectReceiptCallId = effectReceipt
    ? "call_id" in effectReceipt
      ? effectReceipt.call_id
      : effectReceipt.callId
    : undefined;
  const workbenchOpenEventId =
    (needsEffectReview ? effectReceiptCallId : undefined) ?? workbenchEventId;
  const processEventDetail = dedupeTimelineChunks(
    isAggregatedGroup
      ? item.items.map((toolItem) =>
          publicProcessText(summarizeCurrentStep(toolItem.step, t)),
        )
      : coveredItems.flatMap((coveredItem) =>
          coveredItem.type === "reasoningGroup"
            ? coveredItem.steps
                .map((reasoningStep) =>
                  publicProcessText(reasoningStep.reasoning ?? ""),
                )
                .filter(Boolean)
            : coveredItem.type === "actionCallbackGroup"
              ? coveredItem.steps
                  .map((actionStep) =>
                    publicProcessText(actionStep.actionText),
                  )
                  .filter(Boolean)
              : coveredItem.type === "aggregatedToolGroup"
                ? coveredItem.items.map((toolItem) =>
                    publicProcessText(summarizeCurrentStep(toolItem.step, t)),
                  )
                : coveredItem.type === "toolCall"
                  ? [
                      publicProcessText(
                        summarizeCurrentStep(coveredItem.step, t),
                      ),
                    ]
                  : [publicProcessText(coveredItem.step.commentary)],
        ),
  ).join("\n");
  const processEventSummary = publicProcessText(summary);
  // Wording-based internal reasoning (no structured phase, no native
  // duration, no public checkpoint counterpart) is self-talk: mute it to
  // a "思考过程" label with the content behind the disclosure toggle,
  // instead of presenting the raw notes as public progress. Trace-based
  // and code-mode reasoning keep their compact content summary.
  const isWordingInternal =
    isThinking &&
    !codeMode &&
    !isDeepThinking &&
    !isLiveTimeline &&
    !hasStoredDuration &&
    // A single message's internal self-talk (all chunks share one
    // message id) is muted; a chain of distinct reasoning messages or
    // structured reasoning keeps its content summary.
    new Set(item.steps.map((s) => s.messageId).filter(Boolean)).size === 1 &&
    item.steps.every((s) => !s.phaseId) &&
    !timelineItems.some((tl) => tl.type === "commentary");
  const thinkingDisclosureLabel = isDeepThinking
    ? t.messageGrouping.deepThinking
    : isWordingInternal
      ? (t.messageGrouping.thinkingProcess ?? "思考过程")
      : processEventSummary || summary;
  const hasThinkingDetail =
    isThinking &&
    !isLiveTimeline &&
    Boolean(processEventDetail.trim()) &&
    processEventDetail.trim() !== thinkingDisclosureLabel.trim();

  const rowKey = isAggregatedGroup
    ? `${keyPrefix}-agg-${item.items[0]?.id ?? item.aggregateKind}`
    : `${keyPrefix}-${item.id}`;
  const resourceInput = item.type === "toolCall" ? item.step.args : undefined;
  const resourceOutput =
    item.type === "toolCall" && automationTargetFrom(item.step.result)
      ? item.step.result
      : undefined;
  const hasResources = toolResources(resourceInput, resourceOutput).some(
    (resource) =>
      resource.kind !== "file" || isPublicCompactEvidenceTarget(resource.path),
  );

  return {
    isThinking,
    liveThinkingText,
    liveThinkingStreamActive,
    liveExecOutput,
    stepDetail,
    liveExecStreamActive,
    isAggregatedGroup,
    groupedTargetSummary,
    count,
    groupDurationMs,
    hasStoredDuration,
    isDeepThinking,
    actionVerb,
    actionObject,
    ActionIcon,
    factSummaryText,
    actionWorkbenchTab,
    isSubagentRow,
    subagentIdentity,
    owningSubagent,
    summary,
    workbenchEventId,
    effectReceipt,
    needsEffectReview,
    workbenchOpenEventId,
    processEventDetail,
    processEventSummary,
    thinkingDisclosureLabel,
    hasThinkingDetail,
    rowKey,
    resourceInput,
    resourceOutput,
    hasResources,
  };
}
