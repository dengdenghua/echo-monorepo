import { swallow } from "@/core/utils/log";
import { isAIMessage, type AIMessage, type Message } from "@/core/api/types";
import { type useI18n } from "@/core/i18n/hooks";
import {
  extractContentFromMessage,
  findToolCallResult,
  isProcessPrelude,
} from "@/core/messages/utils";
import { isApprovalRequest } from "@/components/workspace/tool-approval-card";

import { type StepRunState } from "../agent-run-status";
import { getActionDisplay, type ActionAggregateKind } from "./action-display";
import { isToolResultError } from "./fact-summary";
import { localizedAggregateVerb } from "./process-step-display";
import { isExecutionTimelineItem } from "./timeline-pipeline";
import { assignTimelineRoles, type TimelineRole } from "./timeline-role";
import { stripTraceLabelPrefixes } from "./trace-labels";
import {
  RAW_PUBLIC_TOOL_CALLBACK_RE,
  compactReasoningSummary,
  compactToolTargets,
  dedupeTimelineChunks,
  extractDescFromArgs,
  extractSafeContextFromArgs,
  extractTeamCallTarget,
  isFileArtifactEvidence,
  isHiddenTimelineToolName,
  normalizePublicTimelineChunk,
  publicActionTextFromTraceTool,
  publicProcessText,
  teammateLabelFromArgs,
  timelineNarrativeFingerprint,
} from "./message-group-evidence";

interface GenericCoTStep<T extends string = string> {
  id?: string;
  messageId?: string;
  type: T;
  iteration?: number;
  phaseId?: string;
  parentItemId?: string;
  progressSequence?: number;
  timelineSequence?: number;
  role?: TimelineRole;
  inferred?: boolean;
}

interface CoTReasoningStep extends GenericCoTStep<"reasoning"> {
  reasoning: string | null;
  durationMs?: number;
  groundingMessage?: Message;
}

interface CoTActionCallbackStep extends GenericCoTStep<"actionCallback"> {
  actionText: string;
}

interface CoTCommentaryStep extends GenericCoTStep<"commentary"> {
  commentary: string;
  groundingMessage?: Message;
}

export interface CoTToolCallStep extends GenericCoTStep<"toolCall"> {
  name: string;
  args: Record<string, unknown>;
  result?: string | Record<string, unknown> | unknown[];
  resultReceived?: boolean;
  effectReceipt?: NonNullable<
    NonNullable<AIMessage["tool_calls"]>[number]["effectReceipt"]
  >;
}

export type CoTStep =
  | CoTReasoningStep
  | CoTActionCallbackStep
  | CoTCommentaryStep
  | CoTToolCallStep;

export interface ReasoningStepGroupItem {
  id: string;
  type: "reasoningGroup";
  steps: CoTReasoningStep[];
  role?: TimelineRole;
  inferred?: boolean;
}

export interface ToolCallTimelineItem {
  id: string;
  type: "toolCall";
  step: CoTToolCallStep;
  role?: TimelineRole;
  inferred?: boolean;
}

export interface ActionCallbackGroupItem {
  id: string;
  type: "actionCallbackGroup";
  steps: CoTActionCallbackStep[];
  role?: TimelineRole;
  inferred?: boolean;
}

export interface CommentaryTimelineItem {
  id: string;
  type: "commentary";
  step: CoTCommentaryStep;
  role?: TimelineRole;
  inferred?: boolean;
}

export interface AggregatedToolGroupTimelineItem {
  id: string;
  type: "aggregatedToolGroup";
  aggregateKind: ActionAggregateKind;
  count: number;
  phaseId?: string;
  items: ToolCallTimelineItem[];
  role?: TimelineRole;
  inferred?: boolean;
}

export type TimelineItem =
  | ReasoningStepGroupItem
  | ActionCallbackGroupItem
  | CommentaryTimelineItem
  | ToolCallTimelineItem
  | AggregatedToolGroupTimelineItem;

export type DelegationSummary = {
  firstId: string;
  count: number;
  label: string;
};

export function buildDelegationSummary(
  items: TimelineItem[],
): Map<string, DelegationSummary> {
  const byTarget = new Map<string, DelegationSummary>();
  const byId = new Map<string, DelegationSummary>();
  for (const item of items) {
    const label = delegationLabel(item);
    if (!label) continue;
    const existing = byTarget.get(label);
    const summary = existing ?? { firstId: item.id, count: 0, label };
    summary.count +=
      item.type === "aggregatedToolGroup"
        ? item.count
        : item.type === "actionCallbackGroup"
          ? item.steps.length
          : 1;
    byTarget.set(label, summary);
    byId.set(item.id, summary);
  }
  return byId;
}

function delegationLabel(item: TimelineItem): string | null {
  if (item.type === "aggregatedToolGroup") {
    if (item.aggregateKind !== "teammate") return null;
    return teammateLabelFromArgs(item.items[0]?.step.args ?? {});
  }
  if (item.type === "toolCall") {
    if (
      getActionDisplay(item.step.name, item.step.args).aggregateKind !==
      "teammate"
    ) {
      return null;
    }
    return teammateLabelFromArgs(item.step.args);
  }
  if (item.type === "actionCallbackGroup") {
    const text = item.steps.map((step) => step.actionText).join(" ");
    if (!/委派任务|delegate|teammate|subagent|call_agent/i.test(text)) {
      return null;
    }
    const match = text.match(/(?:给|to)\s+([^\n,，]+)/i);
    return match?.[1]?.trim() || "other";
  }
  return null;
}

export function hasVisibleMessageGroupContent(
  messages: Message[],
  _t?: ReturnType<typeof useI18n>["t"],
): boolean {
  return convertToSteps(messages).length > 0;
}

export function groupConsecutiveReasoningSteps(
  steps: CoTStep[],
): TimelineItem[] {
  const items: TimelineItem[] = [];
  let currentGroup: ReasoningStepGroupItem | null = null;
  let currentActionGroup: ActionCallbackGroupItem | null = null;

  const flushReasoningGroup = () => {
    if (currentGroup) items.push(currentGroup);
    currentGroup = null;
  };
  const flushActionGroup = () => {
    if (currentActionGroup) items.push(currentActionGroup);
    currentActionGroup = null;
  };

  for (const step of steps) {
    if (step.type === "commentary") {
      flushReasoningGroup();
      flushActionGroup();
      items.push({
        id: `${step.id ?? "commentary"}-${items.length}`,
        type: "commentary",
        step,
        role: step.role,
        inferred: step.inferred,
      });
      continue;
    }
    if (step.type === "reasoning") {
      flushActionGroup();
      if (!currentGroup) {
        currentGroup = {
          id: `${step.id ?? "reasoning"}-group`,
          type: "reasoningGroup",
          steps: [],
          role: step.role,
          inferred: step.inferred,
        };
      } else if (
        step.phaseId &&
        currentGroup.steps[0]?.phaseId &&
        step.phaseId !== currentGroup.steps[0].phaseId
      ) {
        flushReasoningGroup();
        currentGroup = {
          id: `${step.id ?? "reasoning"}-group`,
          type: "reasoningGroup",
          steps: [],
          role: step.role,
          inferred: step.inferred,
        };
      }
      currentGroup.steps.push(step);
      continue;
    }

    if (step.type === "actionCallback") {
      flushReasoningGroup();
      if (!currentActionGroup) {
        currentActionGroup = {
          id: `${step.id ?? "action"}-group`,
          type: "actionCallbackGroup",
          steps: [],
          role: step.role,
          inferred: step.inferred,
        };
      }
      currentActionGroup.steps.push(step);
      continue;
    }

    flushReasoningGroup();
    flushActionGroup();
    items.push({
      id: `${step.messageId ?? step.id ?? "tool"}-${items.length}`,
      type: "toolCall",
      step,
      role: step.role,
      inferred: step.inferred,
    });
  }

  flushReasoningGroup();
  flushActionGroup();
  return items;
}

export function executionCoverageByVisibleItem(
  allItems: TimelineItem[],
  visibleItems: TimelineItem[],
): Map<string, TimelineItem[]> {
  const positionByItem = new Map(
    allItems.map((item, index) => [item, index] as const),
  );
  const visibleExecution = visibleItems
    .filter(isExecutionTimelineItem)
    .map((item) => {
      const coveredItems =
        item.type === "aggregatedToolGroup" ? item.items : [item];
      const positions = coveredItems
        .map(
          (covered) => positionByItem.get(covered) ?? Number.MAX_SAFE_INTEGER,
        )
        .sort((a, b) => a - b);
      return {
        item,
        startIdx: positions[0] ?? Number.MAX_SAFE_INTEGER,
        endIdx: positions[positions.length - 1] ?? Number.MAX_SAFE_INTEGER,
      };
    })
    .sort((a, b) => a.startIdx - b.startIdx);
  if (visibleExecution.length === 0) return new Map();

  const coverage = new Map<string, TimelineItem[]>(
    visibleExecution.map(({ item }) => [item.id, []]),
  );
  for (const item of allItems.filter(isExecutionTimelineItem)) {
    const itemIndex = positionByItem.get(item) ?? Number.MAX_SAFE_INTEGER;
    const anchor =
      visibleExecution.find(
        ({ startIdx, endIdx }) => itemIndex >= startIdx && itemIndex <= endIdx,
      ) ??
      visibleExecution.find(({ startIdx }) => startIdx >= itemIndex) ??
      visibleExecution[visibleExecution.length - 1]!;
    coverage.get(anchor.item.id)!.push(item);
  }
  return coverage;
}

export function timelineItemMessageId(item: TimelineItem): string | undefined {
  if (item.type === "toolCall" || item.type === "commentary") {
    return item.step.messageId;
  }
  if (item.type === "aggregatedToolGroup") {
    return item.items[0]?.step.messageId;
  }
  return item.steps[0]?.messageId;
}

export function summarizeCompactExecutionTargets(
  items: TimelineItem[],
): string | null {
  if (items.length < 2 || !items.every((item) => item.type === "toolCall")) {
    return null;
  }
  const targets = Array.from(
    new Set(
      items
        .flatMap((item) => compactToolTargets(item.step))
        .filter((target): target is string => Boolean(target)),
    ),
  );
  if (targets.length < 2) return null;
  const artifactTargets = targets.filter(isFileArtifactEvidence);
  const sourceTargets = artifactTargets.length >= 2 ? artifactTargets : targets;
  const visibleTargets = sourceTargets.slice(-3);
  const hiddenCount = sourceTargets.length - visibleTargets.length;
  return `${visibleTargets.join(" · ")}${hiddenCount > 0 ? ` +${hiddenCount}` : ""}`;
}

export function lastTimelineStep(item: TimelineItem): CoTStep {
  if (item.type === "toolCall" || item.type === "commentary") return item.step;
  if (item.type === "aggregatedToolGroup")
    return item.items[item.items.length - 1]!.step;
  return item.steps[item.steps.length - 1]!;
}

export function timelineItemLinkageId(item: TimelineItem): string {
  if (item.type === "toolCall") return item.step.id ?? item.id;
  if (item.type === "aggregatedToolGroup") return item.id;
  const step = lastTimelineStep(item);
  return step.messageId ?? step.id ?? item.id;
}

function stepText(step: CoTStep): string {
  if (step.type === "reasoning") return step.reasoning ?? "";
  if (step.type === "actionCallback") return step.actionText;
  if (step.type === "commentary") return step.commentary;
  const argsText = JSON.stringify(step.args ?? {});
  return `${step.name}\n${argsText}`;
}

export function runStateForCurrentStep(
  step: CoTStep,
  isLoading: boolean,
): StepRunState {
  if (stepHasError(step)) return "error";
  if (stepIsWaiting(step)) return "waiting";
  if (step.type === "toolCall" && step.resultReceived) return "done";
  if (isLoading) return "running";
  return "done";
}

export function stepHasError(step: CoTStep): boolean {
  if (step.type !== "toolCall") return false;
  return isToolResultError(step.result);
}

export function stepIsWaiting(step: CoTStep): boolean {
  if (step.type === "toolCall") {
    const name = step.name.toLowerCase();
    if (name === "ask_clarification" || name === "ask_user_question") {
      return true;
    }
    if (typeof step.result === "string" && isApprovalRequest(step.result)) {
      return true;
    }
    if (typeof step.result === "object" && step.result !== null) {
      const record = step.result as Record<string, unknown>;
      return (
        record.status === "waiting" ||
        record.status === "waiting_approval" ||
        record.requires_approval === true
      );
    }
    return false;
  }
  return /(?:\b(?:awaiting|waiting)(?:\s+for)?\s+(?:approval|confirmation|the\s+user|user\s+(?:input|reply))\b|\bapproval\s+(?:needed|required|pending)\b|待(?:用户)?确认|等待(?:用户)?(?:确认|审批|回复|输入)|审批中)/i.test(
    stepText(step),
  );
}

export function summarizeCurrentStep(
  step: CoTStep,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (step.type === "reasoning") {
    return compactReasoningSummary(
      stripTraceLabelPrefixes(step.reasoning ?? ""),
      96,
      t,
    );
  }
  if (step.type === "actionCallback") {
    return compactReasoningSummary(
      stripTraceLabelPrefixes(step.actionText),
      96,
      t,
    );
  }
  if (step.type === "commentary") {
    return compactReasoningSummary(step.commentary, 120, t);
  }
  const publicAction = publicActionTextFromTraceTool(
    step.name,
    extractSafeContextFromArgs(step.args) ?? extractTeamCallTarget(step.args),
    t,
  );
  return (
    publicAction ??
    extractDescFromArgs(step.args) ??
    t.messageGrouping.runAction
  );
}

export function summarizeReasoningGroup(
  group: ReasoningStepGroupItem,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const text = [...group.steps]
    .reverse()
    .map((step) => step.reasoning ?? "")
    .find((value) => value.trim());
  return compactReasoningSummary(stripTraceLabelPrefixes(text), 120, t);
}

export function summarizeActionGroup(
  group: ActionCallbackGroupItem,
  t: ReturnType<typeof useI18n>["t"],
): string {
  const text = [...group.steps]
    .reverse()
    .map((step) => step.actionText)
    .find((value) => value.trim());
  const normalized = stripTraceLabelPrefixes(text).trim();
  const rawToolName = normalized.match(RAW_PUBLIC_TOOL_CALLBACK_RE)?.[1];
  if (rawToolName) {
    const publicAction = publicActionTextFromTraceTool(
      rawToolName,
      undefined,
      t,
    );
    if (publicAction) return publicAction;
  }
  return compactReasoningSummary(normalized, 96, t);
}

export function formatThinkingDuration(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs}ms`;
  const seconds = durationMs / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return remainingSeconds > 0
    ? `${minutes}m ${remainingSeconds}s`
    : `${minutes}m`;
}

export function summarizeCollapsedPhase(
  phaseItems: TimelineItem[],
  t: ReturnType<typeof useI18n>["t"],
): string {
  let phaseName: string | null = null;
  for (const item of phaseItems) {
    if (item.type === "commentary") {
      const text = publicProcessText(item.step.commentary);
      if (text.trim()) {
        phaseName = compactReasoningSummary(text, 32, t);
        break;
      }
    }
  }

  const kindCounts = new Map<ActionAggregateKind, number>();
  for (const item of phaseItems) {
    if (item.type === "aggregatedToolGroup") {
      kindCounts.set(
        item.aggregateKind,
        (kindCounts.get(item.aggregateKind) ?? 0) + item.count,
      );
    } else if (item.type === "toolCall") {
      const display = getActionDisplay(item.step.name, item.step.args);
      kindCounts.set(
        display.aggregateKind,
        (kindCounts.get(display.aggregateKind) ?? 0) + 1,
      );
    }
  }

  const statsKinds: ActionAggregateKind[] = [
    "file_read",
    "file_write",
    "command",
    "web_search",
  ];
  const statsParts: string[] = [];
  for (const kind of statsKinds) {
    const count = kindCounts.get(kind);
    if (count) {
      statsParts.push(localizedAggregateVerb(kind, count, t));
    }
    if (statsParts.length >= 2) break;
  }

  const parts = [phaseName, ...statsParts].filter(Boolean);
  if (parts.length > 0) return parts.join(" · ");
  const actionItemCount = phaseItems.filter(
    (item) => item.type === "toolCall" || item.type === "aggregatedToolGroup",
  ).length;
  if (actionItemCount > 0) {
    return t.message.completedThings(actionItemCount);
  }
  return t.message.completedSteps(phaseItems.length);
}

function extractLegacyReasoningSummary(message: Message): string | null {
  if (message.type !== "ai") return null;
  const additional = message.additional_kwargs;
  const direct = additional?.public_reasoning_summary;
  if (typeof direct === "string" && direct.trim()) return direct.trim();

  const echo = additional?.echo;
  if (typeof echo === "object" && echo !== null) {
    const nested = (echo as Record<string, unknown>).public_reasoning_summary;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return null;
}

function extractRawReasoningContent(message: Message): string | null {
  if (message.type !== "ai") return null;
  const raw = message.additional_kwargs?.reasoning_content;
  let text: string | null = null;
  if (typeof raw === "string" && raw.trim()) {
    text = raw.trim();
  } else if (Array.isArray(raw)) {
    const joined = raw
      .filter(
        (part): part is string =>
          typeof part === "string" && Boolean(part.trim()),
      )
      .join("\n");
    text = joined.trim() || null;
  }
  if (!text) return null;
  return stripReactProtocolBlocks(text);
}

const REACT_BLOCK_START_RE =
  /^\s*(?:Thought|Action|Observation|Final Answer|Tool|Tool Result)\s*:/;

function stripReactProtocolBlocks(text: string): string | null {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let inProtocolBlock = false;
  for (const line of lines) {
    if (REACT_BLOCK_START_RE.test(line)) {
      inProtocolBlock = !/^\s*Thought\s*:/.test(line);
      if (!inProtocolBlock) {
        kept.push(line);
      }
      continue;
    }
    if (inProtocolBlock) continue;
    kept.push(line);
  }
  const joined = kept.join("\n").trim();
  return joined || null;
}

export function convertToSteps(messages: Message[]): CoTStep[] {
  const steps: CoTStep[] = [];
  const seenReasoningNarrative = new Set<string>();
  const seenCommentaryNarrative = new Set<string>();
  const seenToolCallIds = new Set<string>();
  const publicProgressMessageIds = new Set<string>();
  for (const message of messages) {
    if (
      message.type === "ai" &&
      message.additional_kwargs?.public_progress === true &&
      message.id
    ) {
      publicProgressMessageIds.add(message.id);
    }
  }
  let iteration = 1;
  let lastStepType: "reasoning" | "toolCall" | null = null;
  let deferredPrelude: { message: Message; commentary: string } | null = null;
  const durationAssignedForMessage = new Set<string>();

  const pushReasoningStep = (
    message: Message,
    reasoning: string,
    idSuffix = "reasoning",
    groundingMessage?: Message,
  ) => {
    if (!reasoning.trim()) return;
    const fingerprint = timelineNarrativeFingerprint(reasoning);
    if (!fingerprint || seenReasoningNarrative.has(fingerprint)) return;
    seenReasoningNarrative.add(fingerprint);
    if (lastStepType === "toolCall") {
      iteration++;
    }
    const durationMs =
      (typeof message.id !== "string" ||
        !durationAssignedForMessage.has(message.id)) &&
      typeof message.additional_kwargs?.reasoning_duration_ms === "number" &&
      Number.isFinite(message.additional_kwargs.reasoning_duration_ms)
        ? message.additional_kwargs.reasoning_duration_ms
        : undefined;
    if (durationMs !== undefined && typeof message.id === "string") {
      durationAssignedForMessage.add(message.id);
    }
    steps.push({
      id: `${message.id}-${idSuffix}`,
      messageId: message.id,
      type: "reasoning",
      reasoning,
      phaseId:
        typeof message.additional_kwargs?.phase_id === "string"
          ? message.additional_kwargs.phase_id
          : undefined,
      parentItemId:
        typeof message.additional_kwargs?.parent_item_id === "string"
          ? message.additional_kwargs.parent_item_id
          : undefined,
      progressSequence:
        typeof message.additional_kwargs?.progress_sequence === "number"
          ? message.additional_kwargs.progress_sequence
          : undefined,
      timelineSequence:
        typeof message.additional_kwargs?.timeline_sequence === "number"
          ? message.additional_kwargs.timeline_sequence
          : undefined,
      durationMs,
      groundingMessage,
      iteration,
    });
    lastStepType = "reasoning";
  };

  const pushCommentaryStep = (
    message: Message,
    commentary: string,
    idSuffix = "commentary",
  ) => {
    const publicCommentary = publicProcessText(commentary);
    const fingerprint = timelineNarrativeFingerprint(publicCommentary);
    if (
      !publicCommentary ||
      !fingerprint ||
      seenCommentaryNarrative.has(fingerprint)
    ) {
      return;
    }
    seenCommentaryNarrative.add(fingerprint);
    steps.push({
      id: `${message.id}-${idSuffix}`,
      messageId: message.id,
      type: "commentary",
      commentary: publicCommentary,
      phaseId:
        typeof message.additional_kwargs?.phase_id === "string"
          ? message.additional_kwargs.phase_id
          : undefined,
      parentItemId:
        typeof message.additional_kwargs?.parent_item_id === "string"
          ? message.additional_kwargs.parent_item_id
          : undefined,
      progressSequence:
        typeof message.additional_kwargs?.progress_sequence === "number"
          ? message.additional_kwargs.progress_sequence
          : undefined,
      timelineSequence:
        typeof message.additional_kwargs?.timeline_sequence === "number"
          ? message.additional_kwargs.timeline_sequence
          : undefined,
      groundingMessage: Array.isArray(message.additional_kwargs?.grounding)
        ? message
        : undefined,
      iteration,
    });
    lastStepType = "reasoning";
  };

  const flushDeferredPrelude = () => {
    if (!deferredPrelude) return;
    pushCommentaryStep(
      deferredPrelude.message,
      deferredPrelude.commentary,
      "process-prelude",
    );
    deferredPrelude = null;
  };

  const toToolCallStep = (
    message: Message,
    toolCall: NonNullable<AIMessage["tool_calls"]>[number],
  ): CoTToolCallStep => {
    const step: CoTToolCallStep = {
      id: toolCall.id,
      messageId: message.id,
      type: "toolCall",
      name: toolCall.name,
      args: toolCall.args,
      iteration,
      phaseId: toolCall.phaseId ?? undefined,
      parentItemId: toolCall.parentItemId ?? undefined,
      timelineSequence: toolCall.timelineSequence ?? undefined,
      effectReceipt: toolCall.effectReceipt ?? undefined,
    };
    const toolCallId = toolCall.id;
    if (toolCallId) {
      step.resultReceived = messages.some(
        (candidate) =>
          candidate.type === "tool" && candidate.tool_call_id === toolCallId,
      );
      const toolCallResult = findToolCallResult(toolCallId, messages);
      if (toolCallResult) {
        try {
          const json = JSON.parse(toolCallResult);
          step.result = json;
        } catch (e) {
          swallow(e);
          step.result = toolCallResult;
        }
      }
    }
    return step;
  };

  for (
    let messageIndex = 0;
    messageIndex < messages.length;
    messageIndex += 1
  ) {
    const message = messages[messageIndex]!;
    if (isAIMessage(message)) {
      if (isProcessPrelude(message, messageIndex, messages)) {
        const commentary = extractContentFromMessage(message);
        if (commentary.trim()) deferredPrelude = { message, commentary };
        continue;
      }
      const tc = message.tool_calls;
      const visibleToolCalls = (tc ?? []).filter((toolCall) => {
        if (isHiddenTimelineToolName(toolCall.name)) return false;
        if (!toolCall.id) return true;
        if (seenToolCallIds.has(toolCall.id)) return false;
        seenToolCallIds.add(toolCall.id);
        return true;
      });
      const legacyReasoning = extractLegacyReasoningSummary(message);
      const rawReasoning = extractRawReasoningContent(message);
      const isPublicProgress =
        message.additional_kwargs?.public_progress === true;
      const reasoningText = rawReasoning || legacyReasoning;
      const reasoningIsLegacySummary =
        !rawReasoning && Boolean(legacyReasoning);
      const reasoningChunks = dedupeTimelineChunks(
        reasoningText
          ? splitReasoningIntoTimelineChunks(reasoningText)
              .map((chunk) => normalizePublicTimelineChunk(chunk))
              .filter((chunk): chunk is string => Boolean(chunk?.trim()))
          : [],
      );

      if (isPublicProgress) {
        flushDeferredPrelude();
        for (const toolCall of visibleToolCalls) {
          steps.push(toToolCallStep(message, toolCall));
          lastStepType = "toolCall";
        }
        const commentary = publicProcessText(
          extractContentFromMessage(message),
        );
        const commentaryFingerprint = commentary
          ? timelineNarrativeFingerprint(commentary)
          : "";
        for (let index = 0; index < reasoningChunks.length; index += 1) {
          const reasoningChunk = reasoningChunks[index];
          if (
            reasoningChunk &&
            !(
              reasoningIsLegacySummary &&
              commentaryFingerprint &&
              timelineNarrativeFingerprint(reasoningChunk) ===
                commentaryFingerprint
            )
          ) {
            pushReasoningStep(message, reasoningChunk, `reasoning-${index}`);
          }
        }
        if (
          commentary &&
          commentaryFingerprint &&
          !seenCommentaryNarrative.has(commentaryFingerprint)
        ) {
          seenCommentaryNarrative.add(commentaryFingerprint);
          steps.push({
            id: `${message.id}-commentary`,
            messageId: message.id,
            type: "commentary",
            commentary,
            phaseId:
              typeof message.additional_kwargs?.phase_id === "string"
                ? message.additional_kwargs.phase_id
                : undefined,
            parentItemId:
              typeof message.additional_kwargs?.parent_item_id === "string"
                ? message.additional_kwargs.parent_item_id
                : undefined,
            progressSequence:
              typeof message.additional_kwargs?.progress_sequence === "number"
                ? message.additional_kwargs.progress_sequence
                : undefined,
            timelineSequence:
              typeof message.additional_kwargs?.timeline_sequence === "number"
                ? message.additional_kwargs.timeline_sequence
                : undefined,
            groundingMessage: Array.isArray(
              message.additional_kwargs?.grounding,
            )
              ? message
              : undefined,
            iteration,
          });
          lastStepType = "reasoning";
        }
        continue;
      }

      const maxStepCount = Math.max(
        reasoningChunks.length,
        visibleToolCalls.length,
      );
      for (let index = 0; index < maxStepCount; index += 1) {
        const reasoningChunk = reasoningChunks[index];
        if (reasoningChunk) {
          pushReasoningStep(message, reasoningChunk, `reasoning-${index}`);
        }
        const tool_call = visibleToolCalls[index];
        if (reasoningChunk || tool_call) flushDeferredPrelude();
        if (!tool_call) continue;
        const step = toToolCallStep(message, tool_call);
        steps.push(step);
        lastStepType = "toolCall";
      }
    }
  }
  return assignTimelineRoles(steps, { publicProgressMessageIds });
}

function splitReasoningIntoTimelineChunks(reasoning: string): string[] {
  const trimmed = reasoning.trim();
  if (!trimmed) return [];

  const paragraphChunks = trimmed
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  if (paragraphChunks.length > 1) return paragraphChunks;

  return trimmed
    .split(
      /(?<=[.!?。！？])\s+(?=(?:Now|Let me|The |This |I |We |继续|现在|接下来|然后)\b)/,
    )
    .map((chunk) => chunk.trim())
    .filter(Boolean);
}
