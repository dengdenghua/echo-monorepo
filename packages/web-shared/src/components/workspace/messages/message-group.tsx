import { useViewportAwareLiveWindowHeight } from "./use-live-window-height";
import { type Message } from "@/core/api/types";
import {
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react";
import {
  useEffect,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
  type RefObject,
  type ReactNode,
} from "react";

import { ChainOfThought } from "@/components/ai-elements/chain-of-thought";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import {
  STREAMING_TYPE_PRESETS,
  useStreamingTextBuffer,
} from "@/hooks/use-streaming-text-buffer";
import { useConversationDetailLevel } from "./use-conversation-detail-level";
import {
  agentRunStatusLightClass,
  agentRunStatusLightPulseClass,
} from "../agent-run-status";
import { useI18n } from "@/core/i18n/hooks";
import { useToolEffects } from "@/core/observability/tool-effects-context";
import {
  extractContentFromMessage,
  hasToolCalls,
  isLikelyFinalAnswerContent,
} from "@/core/messages/utils";
import { useRehypeSplitWordsIntoSpans } from "@/core/rehype";
import {
  activateTimelineItem,
  getTimelineLinkageState,
  subscribeTimelineLinkage,
} from "@/core/threads/timeline-linkage";
import { cn } from "@/lib/utils";

import { emitOpenAgentWorkbench } from "../agent-workbench-events";
import { FlipDisplay } from "../flip-display";

import { AgentAvatar } from "./agent-message-header";
import { ClarificationChoiceCard } from "./clarification-choice-card";
import { extractFactSummary } from "./fact-summary";
import { GroundingChip } from "./grounding-chip";
import { ToolResourceReferences } from "./tool-resource-references";
import {
  automationTargetFrom,
  toolResources,
} from "@/core/automation/references";
import { MarkdownContent } from "./markdown-content";
import { InteractiveMessages } from "./interactive-messages";
import { ThreadMetaContext } from "./context";
import { hasNativeQuestionnaire } from "./questionnaire-form";
import { isAnswerContent } from "./timeline-role";
import {
  getActionDisplay,
  getActionIcon,
  aggregateIconName,
} from "./action-display";
import {
  buildCompactTimelineItems,
  isExecutionTimelineItem,
} from "./timeline-pipeline";
import { projectToolNarrative } from "./narrative-block";
import {
  localizedActionVerb,
  localizedAggregateVerb,
  stepEvidenceTab,
} from "./process-step-display";
import {
  ProcessStepDetail,
  readableToolOutput,
  stepDetailText,
} from "./process-step-detail";
import { formatProcessReplayLabel } from "./process-replay-label";
import { readProcessChoice, saveProcessChoice } from "@/core/threads/conversation-view-state";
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
  buildDelegationSummary,
  convertToSteps,
  executionCoverageByVisibleItem,
  formatThinkingDuration,
  groupConsecutiveReasoningSteps,
  lastTimelineStep,
  runStateForCurrentStep,
  stepHasError,
  stepIsWaiting,
  summarizeActionGroup,
  summarizeCollapsedPhase,
  summarizeCompactExecutionTargets,
  summarizeCurrentStep,
  summarizeReasoningGroup,
  timelineItemLinkageId,
  timelineItemMessageId,
  type CoTToolCallStep,
  type TimelineItem,
} from "./message-group-timeline";

export { selectCompactTimelineItems } from "./timeline-pipeline";
export {
  convertToSteps,
  groupConsecutiveReasoningSteps,
  hasVisibleMessageGroupContent,
  timelineItemMessageId,
  type ActionCallbackGroupItem,
  type AggregatedToolGroupTimelineItem,
  type CommentaryTimelineItem,
  type CoTStep,
  type ReasoningStepGroupItem,
  type TimelineItem,
  type ToolCallTimelineItem,
} from "./message-group-timeline";

const AUTO_COLLAPSE_PROCESS_STEP_COUNT = 8;

function formatDuration(ms: number): string {
  const roundedSeconds = Math.round(ms / 1000);
  if (roundedSeconds < 60) return `${(ms / 1000).toFixed(1)}s`;
  const minutes = Math.floor(roundedSeconds / 60);
  const remainingSeconds = roundedSeconds % 60;
  return `${minutes}m${remainingSeconds}s`;
}

/**
 * Smoothly glide a live stream window to the newest content instead of
 * snapping. Each typewriter tick calls this with the latest display text;
 * the scroll animates in a few rAF steps so long streams read like a
 * capped sliding window (newest line entering at the bottom) rather than a
 * jump. User scroll-away still pauses the stick.
 */
function useSmoothStickToBottom(
  ref: RefObject<HTMLDivElement | null>,
  stickToBottomRef: MutableRefObject<boolean>,
  trigger: string,
): MutableRefObject<boolean> {
  const targetRef = useRef(0);
  const animationRef = useRef<number | null>(null);
  const autoScrollingRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || !stickToBottomRef.current) return;
    targetRef.current = Math.max(0, el.scrollHeight - el.clientHeight);
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      autoScrollingRef.current = true;
      el.scrollTop = targetRef.current;
      autoScrollingRef.current = false;
      return;
    }
    if (typeof requestAnimationFrame !== "function") {
      autoScrollingRef.current = true;
      el.scrollTop = targetRef.current;
      autoScrollingRef.current = false;
      return;
    }
    // A token update only moves the destination. Keep one animation alive so
    // 40ms text ticks cannot repeatedly cancel an ~80ms scroll transition.
    if (animationRef.current !== null) return;
    const follow = () => {
      const current = ref.current;
      if (!current || !stickToBottomRef.current) {
        autoScrollingRef.current = false;
        animationRef.current = null;
        return;
      }
      // Recompute both directions. A live block usually grows, but it can
      // shrink when a provisional trace is replaced or normalised. Keeping
      // the old larger target makes browsers clamp scrollTop while this loop
      // continues chasing an unreachable position forever.
      targetRef.current = Math.max(
        0,
        current.scrollHeight - current.clientHeight,
      );
      const distance = targetRef.current - current.scrollTop;
      autoScrollingRef.current = true;
      if (Math.abs(distance) <= 1) {
        current.scrollTop = targetRef.current;
        autoScrollingRef.current = false;
        animationRef.current = null;
        return;
      }
      current.scrollTop += distance * 0.45;
      animationRef.current = requestAnimationFrame(follow);
    };
    animationRef.current = requestAnimationFrame(follow);
  }, [ref, stickToBottomRef, trigger]);

  useEffect(
    () => () => {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }
    },
    [],
  );

  return autoScrollingRef;
}

const LIVE_STREAM_WINDOW_MAX_HEIGHT_PX = 128;

export function getLiveStreamWindowHeight(naturalHeight: number): number {
  return Math.min(
    LIVE_STREAM_WINDOW_MAX_HEIGHT_PX,
    Math.max(0, Math.ceil(naturalHeight)),
  );
}

/**
 * Live typewriter window for the in-flight extended thinking.
 *
 * Reasoning can run for thousands of characters. Letting it grow in document
 * flow pushed the answer far down the transcript, so the window is capped at
 * a fixed height and scrolls internally: newest text enters at the bottom
 * (waterfall), history stays reachable by scrolling up. Scrolling away pauses
 * follow-mode until the reader returns to the bottom.
 */
function LiveThinkingWindow({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  // Typewriter buffer: reveal the stream at a fixed tick rate instead of
  // flashing every delta. Full text appears instantly for
  // prefers-reduced-motion users. See STREAMING_TYPE_PRESETS.liveThinking
  // for the cadence rationale.
  const displayText = useStreamingTextBuffer({
    targetText: text,
    ...STREAMING_TYPE_PRESETS.liveThinking,
  });

  const autoScrollingRef = useSmoothStickToBottom(
    ref,
    stickToBottomRef,
    displayText,
  );
  const windowHeight = useViewportAwareLiveWindowHeight(
    ref,
    contentRef,
    displayText,
  );

  const handleScroll = () => {
    const el = ref.current;
    if (!el || autoScrollingRef.current) return;
    stickToBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  return (
    <div
      ref={ref}
      onScroll={handleScroll}
      className="live-thinking-window mt-1 ml-4 max-h-32 min-w-0 max-w-full overflow-x-hidden overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] border-l-2 border-foreground/15 bg-transparent px-1 pl-3 text-[13px] leading-6 text-muted-foreground"
      data-height-policy="inner-content-capped-history-frozen"
      data-testid="live-thinking-stream"
      style={{ height: windowHeight }}
    >
      <div
        ref={contentRef}
        className="py-1.5"
        data-testid="live-thinking-content"
      >
        {displayText}
      </div>
    </div>
  );
}

/**
 * Live typewriter window for the in-flight execution output (shell stdout).
 * Same buffer + stick-to-bottom behaviour as LiveThinkingWindow, but monospace
 * since it renders command output. Appears only while the latest step is
 * still running; once it settles, the window folds away back to the summary
 * row ("fold only after the stream finishes").
 */
function LiveExecWindow({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const displayText = useStreamingTextBuffer({
    targetText: text,
    ...STREAMING_TYPE_PRESETS.finalAnswer,
  });

  const autoScrollingRef = useSmoothStickToBottom(
    ref,
    stickToBottomRef,
    displayText,
  );
  const windowHeight = useViewportAwareLiveWindowHeight(
    ref,
    contentRef,
    displayText,
    224,
  );

  const handleScroll = () => {
    const el = ref.current;
    if (!el || autoScrollingRef.current) return;
    stickToBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  return (
    <div
      ref={ref}
      onScroll={handleScroll}
      className="ml-4 mt-1 min-w-0 max-w-full max-h-56 overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-r-md border-l-2 border-foreground/15 bg-muted/20 px-3 font-mono text-[13px] leading-6 text-foreground/85 [tab-size:4]"
      data-height-policy="inner-content-capped-history-frozen"
      data-testid="live-exec-stream"
      style={{ height: windowHeight }}
    >
      <div ref={contentRef} className="py-1.5" data-testid="live-exec-content">
        {displayText}
      </div>
    </div>
  );
}

export function MessageGroup({
  className,
  externalClarificationContent,
  enableClarificationActions = false,
  messages,
  isLoading = false,
  keepOpen = false,
  codeMode = false,
  suppressSubagentRows = false,
  collapseCompletedProcess = false,
  delegationContent,
}: {
  className?: string;
  externalClarificationContent?: string | null;
  enableClarificationActions?: boolean;
  messages: Message[];
  isLoading?: boolean;
  keepOpen?: boolean;
  // Code mode auto-expands only while the turn is live. Once a turn is saved,
  // historical work logs fold behind a compact replay disclosure.
  codeMode?: boolean;
  /** A turn-level Agent cluster card already owns delegation lifecycle UI. */
  suppressSubagentRows?: boolean;
  /** Main transcript folds completed process; detail views remain expanded. */
  collapseCompletedProcess?: boolean;
  /** Cards keyed by the real delegation call, in execution order. */
  delegationContent?: ReadonlyMap<string, ReactNode>;
}) {
  const { t, locale } = useI18n();
  const { receiptsByCallId } = useToolEffects();
  // Conversation detail level (Settings → Appearance → 对话细节级别):
  // low = hide thinking/tool/intermediate rows (final answer only),
  // medium (default) = collapse rows, high = expand them by default.
  const detailConfig = useConversationDetailLevel();
  // Keep the live turn focused on the current frame. Older steps move behind
  // a replay disclosure so streaming never becomes a long historical pile.
  const isLiveTimeline = isLoading || keepOpen;
  const threadMeta = useContext(ThreadMetaContext);
  const processStorageThread = threadMeta?.threadId ?? "";
  const processStorageGroup = messages[0]?.id ?? "";
  const storedProcessChoice = useMemo(
    () => readProcessChoice(processStorageThread, processStorageGroup),
    [processStorageThread, processStorageGroup],
  );
  const steps = useMemo(() => convertToSteps(messages), [messages]);
  const replayDurationMs = useMemo(() => {
    for (const message of messages) {
      if (message.type !== "ai") continue;
      const duration = message.additional_kwargs?.turn_duration_ms;
      if (
        typeof duration === "number" &&
        Number.isFinite(duration) &&
        duration >= 0
      ) {
        return duration;
      }
    }
    return null;
  }, [messages]);
  const shouldAutoCollapseProcess =
    detailConfig.autoCollapseToolCalls &&
    ((collapseCompletedProcess &&
      steps.some((step) => step.type === "toolCall")) ||
      steps.length > AUTO_COLLAPSE_PROCESS_STEP_COUNT) &&
    !messages.some(
      (message) =>
        message.type === "ai" &&
        message.additional_kwargs?.response_state === "interrupted",
    ) &&
    !steps.some((step) => stepHasError(step) || stepIsWaiting(step));
  const [processReplayOpen, setProcessReplayOpen] = useState(
    storedProcessChoice ?? (isLiveTimeline || !shouldAutoCollapseProcess),
  );
  const processWasLiveRef = useRef(isLiveTimeline);
  const processReplayChoiceRef = useRef<boolean | null>(storedProcessChoice);
  useEffect(() => {
    if (isLiveTimeline && !processWasLiveRef.current && processReplayChoiceRef.current === null) {
      // The same group can become live again after hydration/reconnection.
      // Only a new group gets a fresh default; never erase a reader's choice.
      setProcessReplayOpen(true);
    } else if (
      !isLiveTimeline &&
      processWasLiveRef.current &&
      processReplayChoiceRef.current === null
    ) {
      setProcessReplayOpen(!shouldAutoCollapseProcess);
    }
    processWasLiveRef.current = isLiveTimeline;
  }, [isLiveTimeline, shouldAutoCollapseProcess, processStorageThread, processStorageGroup]);
  const [expandedAggregatedGroups, setExpandedAggregatedGroups] = useState<
    Record<string, boolean>
  >({});
  // While streaming, phases default to collapsed (only the active phase expands);
  // `expandedHistoryPhases[phaseId]=true` overrides to expand a collapsed phase.
  // After streaming ends, phases default to expanded per spec §当前帧聚焦;
  // `collapsedHistoryPhases[phaseId]=true` overrides to collapse an expanded phase.
  const [expandedHistoryPhases, setExpandedHistoryPhases] = useState<
    Record<string, boolean>
  >({});
  const [collapsedHistoryPhases, setCollapsedHistoryPhases] = useState<
    Record<string, boolean>
  >({});
  // Inline expansion for thinking rows: default collapsed (summary only).
  const [expandedThinkingRows, setExpandedThinkingRows] = useState<
    Record<string, boolean>
  >({});
  const thinkingStartTimeRef = useRef<number | null>(null);
  const [thinkingElapsedMs, setThinkingElapsedMs] = useState(0);
  // Map parentItemId -> subagent identity so that child tool rows (searches,
  // reads, edits) spawned by a teammate can show the teammate's avatar.
  const subagentByParentItemId = useMemo(() => {
    const map = new Map<
      string,
      { name: string; icon?: string | null; avatarUrl?: string }
    >();
    for (const step of steps) {
      if (step.type !== "toolCall") continue;
      if (!isTeamCallToolName(step.name)) continue;
      const identity = subagentIdentityFromArgs(step.args);
      if (identity.name && step.parentItemId) {
        map.set(step.parentItemId, identity);
      }
    }
    return map;
  }, [steps]);
  const showInterruptedReceipt =
    !isLoading &&
    messages.some(
      (message) =>
        message.type === "ai" &&
        message.additional_kwargs?.response_state === "interrupted",
    );
  const clarificationContent = useMemo(() => {
    const toolOutputs = steps
      .map((step) => {
        if (
          step.type !== "toolCall" ||
          (step.name !== "ask_clarification" &&
            step.name !== "ask_user_question")
        ) {
          return null;
        }
        if (typeof step.args.output === "string" && step.args.output.trim()) {
          return step.args.output;
        }
        if (typeof step.result === "string" && step.result.trim()) {
          return step.result;
        }
        if (step.result && typeof step.result === "object") {
          return JSON.stringify(step.result);
        }
        return null;
      })
      .filter((value): value is string => Boolean(value?.trim()));
    if (toolOutputs.length > 0) return toolOutputs.join("\n\n");
    return steps
      .map((step) =>
        step.type === "reasoning"
          ? step.reasoning
          : step.type === "actionCallback"
            ? step.actionText
            : null,
      )
      .filter((value): value is string => Boolean(value?.trim()))
      .join("\n\n");
  }, [steps]);
  const effectiveClarificationContent = hasNativeQuestionnaire(messages, threadMeta?.threadId, locale)
    ? "" : clarificationContent || externalClarificationContent || "";
  const timelineItems = useMemo(
    () => groupConsecutiveReasoningSteps(steps),
    [steps],
  );
  // A tool-carrying AI message can also contain the answer currently being
  // streamed. Keep that text in the conversation lane instead of burying it
  // inside the process replay.
  const streamingAnswer = useMemo(() => {
    if (!isLoading) return null;
    for (const msg of messages) {
      if (msg.type !== "ai" || !hasToolCalls(msg)) continue;
      if (msg.additional_kwargs?.public_progress === true) continue;
      if (isLikelyFinalAnswerContent(msg)) continue;
      const text = extractContentFromMessage(msg);
      if (text && text.trim()) return { text, messageId: msg.id };
    }
    return null;
  }, [messages, isLoading]);
  const streamingAnswerText = streamingAnswer?.text ?? null;
  // A reasoning disclosure may be opened while the model is still working.
  // Once the answer lane starts (or the turn settles), return it to the
  // compact completed state. This runs only on the live -> completed
  // transition, so a reader can still reopen completed thinking manually.
  const thinkingWasLiveRef = useRef(isLiveTimeline && !streamingAnswerText);
  useEffect(() => {
    const thinkingIsLive = isLiveTimeline && !streamingAnswerText;
    if (thinkingWasLiveRef.current && !thinkingIsLive) {
      setExpandedThinkingRows({});
    }
    thinkingWasLiveRef.current = thinkingIsLive;
  }, [isLiveTimeline, streamingAnswerText]);
  const rehypePlugins = useRehypeSplitWordsIntoSpans(isLoading);
  // The transcript has one disclosure model: compact events stay inline and
  // their detail opens in the right workbench. Expanding the same replay a
  // second time inside the conversation duplicated checkpoints and tool rows,
  // making one model turn read like several competing logs.
  // Keep process events on the same chronological lane as the answer while
  // letting the answer retain visual priority. The main transcript shows only
  // compact public summaries; complete event payloads live in the workbench.
  const compactTimelineItems = useMemo(() => {
    if (!delegationContent?.size)
      return buildCompactTimelineItems(timelineItems, receiptsByCallId);
    // A delegation is a causal boundary. Compact each surrounding stretch
    // independently so sampling cannot drop a card or move it across prose.
    const compact: TimelineItem[] = [];
    let stretch: TimelineItem[] = [];
    for (const item of timelineItems) {
      if (
        item.type === "toolCall" &&
        item.step.id &&
        delegationContent.has(item.step.id)
      ) {
        compact.push(
          ...buildCompactTimelineItems(stretch, receiptsByCallId),
          item,
        );
        stretch = [];
      } else stretch.push(item);
    }
    return [
      ...compact,
      ...buildCompactTimelineItems(stretch, receiptsByCallId),
    ];
  }, [timelineItems, receiptsByCallId, delegationContent]);
  const compactExecutionCoverage = useMemo(
    () => executionCoverageByVisibleItem(timelineItems, compactTimelineItems),
    [timelineItems, compactTimelineItems],
  );
  // 侧边栏 → 对话区联动：命中被折叠进聚合组的子项时，对话区只有聚合行带
  // data-timeline-item-id，子项不在 DOM 中无法定位高亮。这里订阅共享
  // linkage store：高亮 id 命中聚合组本身或其任一子项时自动展开该组，
  // 子项渲染后带自己的定位属性，message-list 的滚动/高亮逻辑随后接管。
  // 聚合组若被收进历史阶段折叠条，同时展开该阶段保证子项真实渲染。
  const timelineLinkage = useSyncExternalStore(
    subscribeTimelineLinkage,
    getTimelineLinkageState,
    getTimelineLinkageState,
  );
  useEffect(() => {
    const highlightedId = timelineLinkage.highlightedTimelineItemId;
    if (!highlightedId || timelineLinkage.activeSource !== "sidebar") return;
    const highlightedItem = compactTimelineItems.find(
      (item) =>
        timelineItemLinkageId(item) === highlightedId ||
        (item.type === "aggregatedToolGroup" &&
          item.items.some(
            (child) => timelineItemLinkageId(child) === highlightedId,
          )),
    );
    if (highlightedItem) setProcessReplayOpen(true);
    for (const item of compactTimelineItems) {
      if (item.type !== "aggregatedToolGroup") continue;
      const hitsGroup = timelineItemLinkageId(item) === highlightedId;
      const hitsChild = item.items.some(
        (child) => timelineItemLinkageId(child) === highlightedId,
      );
      if (!hitsGroup && !hitsChild) continue;
      setExpandedAggregatedGroups((current) =>
        current[item.id] ? current : { ...current, [item.id]: true },
      );
      const phaseId = lastTimelineStep(item).phaseId;
      if (phaseId) {
        setExpandedHistoryPhases((current) =>
          current[phaseId] ? current : { ...current, [phaseId]: true },
        );
      }
      break;
    }
  }, [
    timelineLinkage.highlightedTimelineItemId,
    timelineLinkage.nonce,
    timelineLinkage.activeSource,
    compactTimelineItems,
  ]);
  // The answer body belongs at the point in the timeline where it was
  // produced, so a turn reads chronologically (thought → action → answer →
  // further action) instead of pinning every process row above a trailing
  // answer lane. Position comes from the answer message's own order in the
  // turn, matched against each timeline item's source message.
  const answerSplitIndex = useMemo(() => {
    if (!streamingAnswer) return -1;
    const messageOrder = new Map<string, number>();
    messages.forEach((message, index) => {
      if (message.id) messageOrder.set(message.id, index);
    });
    const answerOrder = streamingAnswer.messageId
      ? messageOrder.get(streamingAnswer.messageId)
      : undefined;
    if (answerOrder === undefined) return -1;
    const splitAt = compactTimelineItems.findIndex((item) => {
      const order = messageOrder.get(timelineItemMessageId(item) ?? "");
      if (order === undefined) return false;
      if (order > answerOrder) return true;
      // A tool call carried by the answer message itself starts after its
      // text streamed, so it belongs below the answer.
      return order === answerOrder && isExecutionTimelineItem(item);
    });
    return splitAt;
  }, [streamingAnswer, messages, compactTimelineItems]);
  const compactItemsBeforeAnswer =
    answerSplitIndex >= 0
      ? compactTimelineItems.slice(0, answerSplitIndex)
      : compactTimelineItems;
  const compactItemsAfterAnswer =
    answerSplitIndex >= 0 ? compactTimelineItems.slice(answerSplitIndex) : [];
  const hasVisibleProcessReplay =
    detailConfig.level !== "low" && compactTimelineItems.length > 0;
  const processReplayExpanded = processReplayOpen;
  const showProcessReplayDisclosure =
    hasVisibleProcessReplay &&
    (isLiveTimeline ||
      shouldAutoCollapseProcess ||
      processReplayChoiceRef.current !== null);
  // 最终回答视觉分层：流式结束后，在过程段落与最终回答正文之间加分界。
  // 判定口径与 groupMessages 一致（tool_calls + isLikelyFinalAnswerContent 的
  // 消息会以独立 assistant 组在下方渲染正文），且必须是同组最后一条可见正文，
  // 避免给中途的过程组或 checkpoint 收尾的组误加分界。
  const showFinalAnswerBoundary =
    !isLiveTimeline &&
    compactTimelineItems.length > 0 &&
    messages.some(
      (message) =>
        isAnswerContent(message, messages) &&
        hasToolCalls(message) &&
        isLikelyFinalAnswerContent(message),
    );

  const lastCompactItem = compactTimelineItems[compactTimelineItems.length - 1];
  const isCurrentlyThinking = useMemo(() => {
    if (!isLoading || !isLiveTimeline) return false;
    if (!lastCompactItem) return false;
    return (
      lastCompactItem.type === "reasoningGroup" ||
      lastCompactItem.type === "commentary"
    );
  }, [isLoading, isLiveTimeline, lastCompactItem]);

  // Extract the backend-provided reasoning start timestamp so the live
  // timer measures from the true first-token arrival time, not the React
  // render frame that first noticed thinking was in progress.
  const reasoningStartedAt = useMemo(() => {
    if (!isCurrentlyThinking) return null;
    for (const message of messages) {
      if (message.type !== "ai") continue;
      const ts = message.additional_kwargs?.reasoning_started_at;
      if (typeof ts === "string" && ts) {
        const parsed = Date.parse(ts);
        if (!Number.isNaN(parsed)) return parsed;
      }
    }
    return null;
  }, [isCurrentlyThinking, messages]);

  useEffect(() => {
    if (isCurrentlyThinking) {
      if (thinkingStartTimeRef.current === null) {
        // Prefer the backend's first-token timestamp; fall back to now()
        // for legacy streams that don't carry reasoning_started_at.
        thinkingStartTimeRef.current = reasoningStartedAt ?? Date.now();
        setThinkingElapsedMs(0);
      }
      const intervalId = setInterval(() => {
        if (thinkingStartTimeRef.current !== null) {
          setThinkingElapsedMs(Date.now() - thinkingStartTimeRef.current);
        }
      }, 1000);
      return () => clearInterval(intervalId);
    } else {
      thinkingStartTimeRef.current = null;
      setThinkingElapsedMs(0);
    }
  }, [isCurrentlyThinking, reasoningStartedAt]);

  if (steps.length === 0) {
    return null;
  }

  function renderCompactTimelineItems(
    items: TimelineItem[],
    keyPrefix: string,
    options?: { nested?: boolean },
  ) {
    // 嵌套渲染（聚合组展开的子项）跳过历史阶段二次折叠，保证子项全部可见
    const nested = options?.nested ?? false;
    // A live agent often emits several records for one phase. Leaving every
    // completed record open turns the transcript into a terminal log, so keep
    // only the active phase in full view while streaming. Once streaming ends
    // (isLiveTimeline=false), all phases auto-expand per spec §当前帧聚焦 —
    // the user can then freely collapse any phase; collapsed state persists.
    const activeTimelineItem =
      compactTimelineItems[compactTimelineItems.length - 1] ??
      items[items.length - 1];
    const activePhaseId = activeTimelineItem
      ? lastTimelineStep(activeTimelineItem).phaseId
      : undefined;
    const historicalPhaseItems = new Map<string, TimelineItem[]>();
    if (!nested) {
      for (const timelineItem of items) {
        const phaseId = lastTimelineStep(timelineItem).phaseId;
        if (!phaseId || phaseId === activePhaseId) continue;
        // While streaming: default collapsed, expandedHistoryPhases overrides.
        // After streaming: default expanded, collapsedHistoryPhases overrides.
        const isCollapsed = isLiveTimeline
          ? !expandedHistoryPhases[phaseId]
          : collapsedHistoryPhases[phaseId] === true;
        if (!isCollapsed) continue;
        const group = historicalPhaseItems.get(phaseId) ?? [];
        group.push(timelineItem);
        historicalPhaseItems.set(phaseId, group);
      }
    }

    const delegationSummaryById = buildDelegationSummary(items);

    return items.map((item) => {
      const delegation = delegationForItem(item);
      if (delegation.length)
        return (
          <div
            key={`${keyPrefix}-${item.id}`}
            data-testid="delegation-timeline-slot"
            className="my-2"
          >
            {delegation}
          </div>
        );
      // Conversation detail level "low": hide intermediate activity rows
      // (thinking / tool execution / process narration) so the transcript
      // reads like a plain chat with only the final answers.
      if (
        (!detailConfig.showThinkingProcess && item.type === "reasoningGroup") ||
        (!detailConfig.showToolCalls &&
          (item.type === "toolCall" ||
            item.type === "aggregatedToolGroup" ||
            item.type === "actionCallbackGroup")) ||
        (!detailConfig.showIntermediateSteps && item.type === "commentary")
      ) {
        return null;
      }
      const step = lastTimelineStep(item);
      const delegationSummary = delegationSummaryById.get(item.id);
      if (delegationSummary && delegationSummary.firstId !== item.id) {
        return null;
      }
      const phaseItems = step.phaseId
        ? historicalPhaseItems.get(step.phaseId)
        : undefined;
      // Public commentary is conversation and must never be replaced by a
      // faded phase receipt. Collapse only reasoning/tool activity that shares
      // the phase; the commentary remains full-strength above that receipt.
      const collapsiblePhaseItems = phaseItems?.filter(
        (phaseItem) => phaseItem.type !== "commentary",
      );
      if (
        item.type !== "commentary" &&
        collapsiblePhaseItems &&
        collapsiblePhaseItems.length > 1
      ) {
        if (collapsiblePhaseItems[0] !== item) return null;
        const completedSummary = summarizeCollapsedPhase(
          collapsiblePhaseItems,
          t,
        );
        const collapsedPhaseId = step.phaseId;
        return (
          <button
            key={`${keyPrefix}-phase-${collapsedPhaseId}`}
            type="button"
            className="flex min-w-0 items-center gap-1.5 py-0.5 text-left text-xs leading-[18px] text-muted-foreground transition-colors hover:text-muted-foreground"
            onClick={() => {
              if (!collapsedPhaseId) return;
              if (isLiveTimeline) {
                // Streaming: expand the collapsed phase.
                setExpandedHistoryPhases((prev) => ({
                  ...prev,
                  [collapsedPhaseId]: true,
                }));
              } else {
                // Post-stream: this button only shows for collapsed phases,
                // so clicking expands (clears the collapsed override).
                setCollapsedHistoryPhases((prev) => {
                  const next = { ...prev };
                  delete next[collapsedPhaseId];
                  return next;
                });
              }
            }}
            data-testid="collapsed-history-phase"
            data-phase-id={collapsedPhaseId}
          >
            <span className="size-1 shrink-0 rounded-full bg-success/70" />
            <span className="truncate">{completedSummary}</span>
            <ChevronDownIcon className="size-3 shrink-0 opacity-60" />
          </button>
        );
      }
      const isLastOverall =
        item === compactTimelineItems[compactTimelineItems.length - 1];
      const state = runStateForCurrentStep(
        step,
        isLiveTimeline && isLastOverall && isLoading,
      );
      if (item.type === "commentary") {
        const commentaryText = publicProcessText(item.step.commentary);
        const commentarySummary = publicProcessText(
          summarizeCurrentStep(item.step, t),
        );
        return (
          <div
            key={`${keyPrefix}-${item.id}`}
            className="flex min-w-0 items-start gap-1"
          >
            <div
              role="button"
              tabIndex={0}
              aria-label={commentarySummary}
              onClick={() => {
                activateTimelineItem(timelineItemLinkageId(item), "chat");
                emitOpenAgentWorkbench({
                  tab: "agent",
                  eventId: item.step.messageId ?? item.step.id,
                  eventKind: "thinking",
                  view: "summary",
                  processEvent: {
                    kind: "thinking",
                    summary: commentarySummary,
                    detail: commentaryText || commentarySummary,
                    status: state,
                    count: 1,
                    phaseId: item.step.phaseId,
                    parentItemId: item.step.parentItemId,
                    timelineSequence: item.step.timelineSequence,
                  },
                });
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.currentTarget.click();
              }}
              className="group/progress-row narrative-progress-row my-2.5 flex min-w-0 flex-1 cursor-pointer items-start text-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground"
              data-testid="public-progress-event"
              data-process-event-id={item.step.messageId ?? item.step.id}
              data-timeline-item-id={timelineItemLinkageId(item)}
              data-timeline-lane="chat"
              data-process-event-kind="thinking"
              data-process-event-status={state}
              data-phase-id={item.step.phaseId}
              data-parent-item-id={item.step.parentItemId}
              data-progress-sequence={item.step.progressSequence}
              data-timeline-sequence={item.step.timelineSequence}
            >
              <div className="min-w-0 flex-1">
                <MarkdownContent
                  content={commentaryText}
                  isLoading={isLiveTimeline && isLastOverall && isLoading}
                  rehypePlugins={rehypePlugins}
                  className={cn(
                    "narrative-progress-copy",
                    isLiveTimeline &&
                      isLastOverall &&
                      isLoading &&
                      "kimi-streaming-tail",
                  )}
                />
                {item.step.groundingMessage && (
                  <GroundingChip message={item.step.groundingMessage} />
                )}
              </div>
            </div>
          </div>
        );
      }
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
      const aggregatedExpanded =
        isAggregatedGroup &&
        (expandedAggregatedGroups[item.id] ??
          (detailConfig.level === "high" && item.count <= 8));
      const toggleAggregated = () =>
        setExpandedAggregatedGroups((current) => ({
          ...current,
          [item.id]: !aggregatedExpanded,
        }));
      // Nested rows can all resolve to null (e.g. suppressed sub-agent rows);
      // an empty child list must not draw its connector line.
      const nestedRows = isAggregatedGroup
        ? renderCompactTimelineItems(
            item.items,
            `${keyPrefix}-${item.id}-sub`,
            { nested: true },
          ).filter(Boolean)
        : [];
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
                (sum, step) =>
                  sum +
                  (typeof step.durationMs === "number" ? step.durationMs : 0),
                0,
              )
            );
          }, 0)
        : 0;
      const hasStoredDuration = isThinking
        ? coveredItems.some(
            (coveredItem) =>
              coveredItem.type === "reasoningGroup" &&
              coveredItem.steps.some(
                (step) => typeof step.durationMs === "number",
              ),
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
            (sum, item) =>
              sum + (item.type === "reasoningGroup" ? item.steps.length : 0),
            0,
          )
        : 0;
      const totalContentLength = isThinking
        ? coveredItems.reduce(
            (sum, item) =>
              sum +
              (item.type === "reasoningGroup"
                ? item.steps.reduce(
                    (stepSum, step) => stepSum + (step.reasoning?.length ?? 0),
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
      let ActionIcon: React.ComponentType<{ className?: string }>;
      let factSummaryText: string | null = null;
      let actionWorkbenchTab:
        | "agent"
        | "terminal"
        | "browser"
        | "diff"
        | "artifacts" = "agent";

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
        actionWorkbenchTab =
          narrative.evidenceRefs[0]?.tab ?? display.workbenchTab;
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
      if (suppressSubagentRows && (isSubagentRow || owningSubagent))
        return null;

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
        (needsEffectReview ? effectReceiptCallId : undefined) ??
        workbenchEventId;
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
                        publicProcessText(
                          summarizeCurrentStep(toolItem.step, t),
                        ),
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
        new Set(item.steps.map((step) => step.messageId).filter(Boolean))
          .size === 1 &&
        item.steps.every((step) => !step.phaseId) &&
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
      const resourceInput =
        item.type === "toolCall" ? item.step.args : undefined;
      const resourceOutput =
        item.type === "toolCall" && automationTargetFrom(item.step.result)
          ? item.step.result
          : undefined;
      const hasResources = toolResources(resourceInput, resourceOutput).some(
        (resource) =>
          resource.kind !== "file" ||
          isPublicCompactEvidenceTarget(resource.path),
      );
      return (
        <div key={rowKey} className="min-w-0">
          <div
            className="group/process-row flex min-w-0 items-center gap-0.5"
            onClick={(event) => {
              if (
                event.target !== event.currentTarget &&
                (event.target as HTMLElement).closest("button")?.dataset
                  .processAction !== "true"
              )
                return;
              // A multi-step summary expands its steps inline; a single step
              // (or an effect awaiting review) opens its workbench evidence.
              if (nestedRows.length > 0 && !needsEffectReview) {
                toggleAggregated();
                return;
              }
              // Its evidence is the trace this page does not show: open it here.
              if (
                stepDetail &&
                stepEvidenceTab(actionWorkbenchTab) === "agent"
              ) {
                setExpandedThinkingRows((current) => ({
                  ...current,
                  [item.id]: !current[item.id],
                }));
                return;
              }
              activateTimelineItem(timelineItemLinkageId(item), "chat");
              emitOpenAgentWorkbench({
                tab: stepEvidenceTab(actionWorkbenchTab),
                eventId: workbenchOpenEventId,
                eventKind: isThinking ? "thinking" : "execution",
                view: isThinking ? "summary" : "trace",
                processEvent: {
                  kind: isThinking ? "thinking" : "execution",
                  summary: processEventSummary,
                  detail: processEventDetail || processEventSummary,
                  status: state,
                  count,
                  phaseId: step.phaseId,
                  parentItemId: step.parentItemId,
                  timelineSequence: step.timelineSequence,
                },
                effectKey: needsEffectReview
                  ? "effect_key" in effectReceipt
                    ? effectReceipt.effect_key
                    : effectReceipt.effectKey
                  : undefined,
              });
            }}
            data-process-event-id={workbenchEventId}
            data-timeline-item-id={timelineItemLinkageId(item)}
            data-timeline-lane="chat"
            data-process-event-kind={isThinking ? "thinking" : "execution"}
            data-process-event-status={state}
            data-effect-receipt-state={effectReceipt?.state}
            data-phase-id={step.phaseId}
            data-parent-item-id={step.parentItemId}
            data-timeline-sequence={step.timelineSequence}
            data-testid={
              hasResources ? "process-timeline-event-execution" : undefined
            }
          >
            <button
              type="button"
              aria-expanded={
                nestedRows.length > 0 ? aggregatedExpanded : undefined
              }
              data-process-action="true"
              data-testid={
                !hasResources
                  ? `process-timeline-event-${isThinking ? "thinking" : "execution"}`
                  : undefined
              }
              data-process-event-id={workbenchEventId}
              data-timeline-item-id={timelineItemLinkageId(item)}
              data-timeline-lane="chat"
              data-process-event-kind={isThinking ? "thinking" : "execution"}
              data-process-event-status={state}
              data-effect-receipt-state={effectReceipt?.state}
              data-phase-id={step.phaseId}
              data-parent-item-id={step.parentItemId}
              data-timeline-sequence={step.timelineSequence}
              className={cn(
                "flex min-w-0 flex-1 text-left transition-colors",
                isThinking
                  ? "my-1 min-h-7 items-center gap-1.5 py-1 text-[13px] leading-5"
                  : "my-2 items-center gap-2 py-0.5 text-sm leading-5",
                // Aggregated rows use a slightly larger size and stronger
                // hover target per spec §Design/Style.
                needsEffectReview
                  ? "text-warning/80 hover:text-warning/80 dark:hover:text-warning"
                  : isAggregatedGroup
                    ? "text-muted-foreground hover:text-foreground"
                    : "text-muted-foreground hover:text-muted-foreground",
              )}
            >
              {isThinking ? (
                <span className="flex shrink-0 items-center gap-1">
                  {isDeepThinking ? (
                    <SparklesIcon
                      className="size-3 text-muted-foreground"
                      aria-hidden="true"
                    />
                  ) : (
                    <BrainIcon
                      className="size-3 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative flex size-1.5 shrink-0 items-center justify-center">
                    <span
                      className={cn(
                        "absolute inline-flex size-1.5 rounded-full opacity-25",
                        needsEffectReview
                          ? "bg-warning"
                          : agentRunStatusLightClass(state),
                        needsEffectReview
                          ? "animate-pulse"
                          : agentRunStatusLightPulseClass(state),
                      )}
                    />
                    <span
                      className={cn(
                        "relative inline-flex size-1 rounded-full",
                        needsEffectReview
                          ? "bg-warning"
                          : agentRunStatusLightClass(state),
                      )}
                    />
                  </span>
                </span>
              ) : isSubagentRow && subagentIdentity?.name ? (
                <AgentAvatar
                  agentDisplayName={subagentIdentity.name}
                  icon={subagentIdentity.icon}
                  avatarUrl={subagentIdentity.avatarUrl}
                  className="size-4 shrink-0 rounded-sm text-micro"
                />
              ) : owningSubagent?.name ? (
                <AgentAvatar
                  agentDisplayName={owningSubagent.name}
                  icon={owningSubagent.icon}
                  avatarUrl={owningSubagent.avatarUrl}
                  className="size-4 shrink-0 rounded-sm text-micro"
                />
              ) : (
                <ActionIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="flex min-w-0 flex-1 items-center gap-1">
                <span className="flex items-center gap-1">
                  {isThinking ? (
                    // Long, completed private reasoning gets a stable
                    // disclosure label so it cannot be mistaken for public
                    // progress or a formal answer. Short/legacy traces keep
                    // their compact summary for backwards compatibility.
                    liveThinkingStreamActive ? null : (
                      thinkingDisclosureLabel
                    )
                  ) : hasResources ? (
                    <span>{actionVerb || processEventSummary || summary}</span>
                  ) : actionObject ? (
                    <>
                      <span className="font-medium text-muted-foreground/90">
                        {actionVerb}
                      </span>
                      <span className="ml-1.5 text-muted-foreground">
                        {" "}
                        {actionObject}
                      </span>
                    </>
                  ) : isAggregatedGroup && isLiveTimeline ? (
                    <FlipDisplay uniqueKey={item.id} className="min-w-0">
                      <span className="block truncate">
                        {processEventSummary || summary}
                      </span>
                    </FlipDisplay>
                  ) : (
                    <span>{processEventSummary || summary}</span>
                  )}
                </span>
                {isThinking &&
                  isLastOverall &&
                  isCurrentlyThinking &&
                  thinkingElapsedMs > 200 && (
                    <span className="shrink-0 tabular-nums text-micro text-muted-foreground">
                      {t.messageGrouping.thinkingDuration(
                        formatDuration(thinkingElapsedMs),
                      )}
                    </span>
                  )}
                {isThinking &&
                  hasStoredDuration &&
                  groupDurationMs > 0 &&
                  !(isLastOverall && isCurrentlyThinking) && (
                    <span className="shrink-0 tabular-nums text-micro text-muted-foreground">
                      {t.messageGrouping.thinkingDuration(
                        formatDuration(groupDurationMs),
                      )}
                    </span>
                  )}
                {(count > 1 || (delegationSummary?.count ?? 0) > 1) &&
                  !isAggregatedGroup &&
                  !groupedTargetSummary && (
                    <span className="shrink-0 tabular-nums whitespace-nowrap text-mini text-muted-foreground">
                      {t.messageGrouping.countItems(
                        delegationSummary?.count ?? count,
                      )}
                    </span>
                  )}
                {needsEffectReview && (
                  <span
                    className="shrink-0 rounded-full bg-warning/10 px-1.5 text-xs font-medium text-warning"
                    data-testid="tool-effect-review-badge"
                  >
                    {t.messageGrouping.effectNeedsReview}
                  </span>
                )}
              </span>
              {isLastOverall && isLiveTimeline && codeMode && (
                <span className="sr-only" data-testid="live-process-strip" />
              )}
            </button>
            {hasResources && (
              <ToolResourceReferences
                input={resourceInput}
                output={resourceOutput}
                compact
              />
            )}
            {hasThinkingDetail && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setExpandedThinkingRows((current) => ({
                    ...current,
                    [item.id]: !current[item.id],
                  }));
                }}
                className="shrink-0 p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover/process-row:opacity-100 hover:text-muted-foreground focus-visible:opacity-100"
                aria-label={
                  expandedThinkingRows[item.id]
                    ? t.agentWorkbenchPages.collapse
                    : t.agentWorkbenchPages.expandDetails
                }
                title={
                  expandedThinkingRows[item.id]
                    ? t.agentWorkbenchPages.collapse
                    : t.agentWorkbenchPages.expandDetails
                }
                data-testid="thinking-row-toggle"
              >
                <ChevronRightIcon
                  className={cn(
                    "size-3 transition-transform",
                    expandedThinkingRows[item.id] ? "rotate-90" : "",
                  )}
                />
              </button>
            )}
            {nestedRows.length > 0 && (
              <button
                type="button"
                onClick={toggleAggregated}
                className="p-0.5 opacity-0 transition-opacity group-hover/process-row:opacity-100 hover:text-muted-foreground"
                aria-label={
                  aggregatedExpanded
                    ? t.agentWorkbenchPages.collapse
                    : t.agentWorkbenchPages.expandDetails
                }
                title={
                  aggregatedExpanded
                    ? t.agentWorkbenchPages.collapse
                    : t.agentWorkbenchPages.expandDetails
                }
                data-testid="aggregated-group-toggle"
              >
                <ChevronDownIcon
                  className={cn(
                    "size-3 transition-transform",
                    aggregatedExpanded ? "rotate-180" : "",
                  )}
                />
              </button>
            )}
          </div>
          {/* Live thinking window: while the latest step is still
              streaming, show its full text typewriter-style in a fixed-
              height window (auto-anchored to the newest text). Once the
              stream settles the window folds away (150ms height collapse)
              and the row returns to its summary — "fold only after the
              stream finishes", with a transition instead of a hard cut.
              The Collapsible stays mounted so the close animation plays;
              only open toggles with the stream state. */}
          {isThinking && (
            <Collapsible open={liveThinkingStreamActive}>
              <CollapsibleContent
                className="overflow-hidden data-[state=open]:animate-[collapsible-down_150ms_ease-out] data-[state=closed]:animate-[collapsible-up_150ms_ease-out]"
                data-testid="live-thinking-window"
              >
                <LiveThinkingWindow text={liveThinkingText} />
              </CollapsibleContent>
            </Collapsible>
          )}
          {(item.type === "toolCall" ||
            item.type === "aggregatedToolGroup") && (
            <Collapsible open={liveExecStreamActive}>
              <CollapsibleContent
                className="overflow-hidden data-[state=open]:animate-[collapsible-down_150ms_ease-out] data-[state=closed]:animate-[collapsible-up_150ms_ease-out]"
                data-testid="live-exec-window"
              >
                <LiveExecWindow text={liveExecOutput} />
              </CollapsibleContent>
            </Collapsible>
          )}
          {stepDetail && (
            <Collapsible
              open={
                (expandedThinkingRows[item.id] ?? false) &&
                !liveExecStreamActive
              }
            >
              <CollapsibleContent className="overflow-hidden data-[state=open]:animate-[collapsible-down_150ms_ease-out] data-[state=closed]:animate-[collapsible-up_150ms_ease-out]">
                <ProcessStepDetail text={stepDetail} />
              </CollapsibleContent>
            </Collapsible>
          )}
          {hasThinkingDetail && (
            <Collapsible open={expandedThinkingRows[item.id] ?? false}>
              <CollapsibleContent
                className="overflow-hidden data-[state=open]:animate-[collapsible-down_150ms_ease-out] data-[state=closed]:animate-[collapsible-up_150ms_ease-out]"
                data-testid="thinking-row-content"
              >
                <div className="ml-4 whitespace-pre-wrap border-l-2 border-border/50 py-1.5 pl-3 text-[13px] leading-6 text-muted-foreground">
                  <MarkdownContent
                    content={processEventDetail}
                    isLoading={false}
                    rehypePlugins={rehypePlugins}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
          {factSummaryText && (
            <div className="truncate pb-0.5 pl-3 text-xs leading-[18px] text-muted-foreground">
              {factSummaryText}
            </div>
          )}
          {nestedRows.length > 0 && (
            <Collapsible open={aggregatedExpanded}>
              <CollapsibleContent
                className="ml-2 space-y-0.5 border-l border-border/40 pl-2 data-[state=open]:animate-[collapsible-down_150ms_ease-out] data-[state=closed]:animate-[collapsible-up_150ms_ease-out]"
                data-testid="aggregated-group-children"
              >
                {nestedRows}
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      );
    });
  }

  function delegationForItem(item: TimelineItem): ReactNode[] {
    const calls =
      item.type === "toolCall"
        ? [item]
        : item.type === "aggregatedToolGroup"
          ? item.items
          : [];
    return calls.flatMap((call) => {
      const card = call.step.id
        ? delegationContent?.get(call.step.id)
        : undefined;
      return card ? [<div key={call.id}>{card}</div>] : [];
    });
  }

  // Public narration and delegation are milestones, not hidden tool logs.
  // Keep their original relative order even when completed execution folds.
  const visibleItems = (items: TimelineItem[]) =>
    processReplayExpanded
      ? items
      : items.filter(
          (item) =>
            item.type === "commentary" || delegationForItem(item).length > 0,
        );
  const visibleBeforeAnswer = visibleItems(compactItemsBeforeAnswer);
  const visibleAfterAnswer = visibleItems(compactItemsAfterAnswer);

  return (
    <ChainOfThought
      className={cn("w-full gap-0", className)}
      open={processReplayExpanded}
      data-process-mode={codeMode ? "code" : "chat"}
    >
      <InteractiveMessages messages={messages} />
      {showProcessReplayDisclosure && (
        <button
          type="button"
          className="group/process-replay flex min-w-0 items-center gap-1.5 py-0.5 text-left text-xs leading-5 text-muted-foreground transition-colors hover:text-muted-foreground"
          aria-expanded={processReplayExpanded}
          data-testid="process-replay-toggle"
          onClick={() => {
            processReplayChoiceRef.current = !processReplayExpanded;
            saveProcessChoice(processStorageThread, processStorageGroup, !processReplayExpanded);
            setProcessReplayOpen(!processReplayExpanded);
          }}
        >
          <ChevronRightIcon
            className={cn(
              "size-3 shrink-0 transition-transform",
              processReplayExpanded && "rotate-90",
            )}
          />
          <span>
            {processReplayExpanded
              ? t.messageGrouping.hideProcessReplay
              : formatProcessReplayLabel({
                  title: t.messageGrouping.processReplay,
                  itemCount: t.messageGrouping.countItems(steps.length),
                  durationMs: replayDurationMs,
                })}
          </span>
        </button>
      )}
      {(processReplayExpanded ||
        streamingAnswerText ||
        visibleBeforeAnswer.length > 0 ||
        visibleAfterAnswer.length > 0) && (
        <div data-testid="process-replay-content">
          {visibleBeforeAnswer.length > 0 && (
            <div
              className="narrative-process-flow"
              data-testid="interleaved-process-timeline"
            >
              {renderCompactTimelineItems(visibleBeforeAnswer, "before")}
            </div>
          )}
          {streamingAnswerText && (
            <MarkdownContent
              content={streamingAnswerText}
              isLoading={isLoading}
              rehypePlugins={rehypePlugins}
              className="kimi-streaming-tail"
            />
          )}
          {visibleAfterAnswer.length > 0 && (
            <div
              className="narrative-process-flow mt-1"
              data-testid="interleaved-process-timeline"
            >
              {renderCompactTimelineItems(visibleAfterAnswer, "after")}
            </div>
          )}
          {showFinalAnswerBoundary && (
            // Keep the transition conversational: whitespace separates the live
            // process from the answer without turning the response into a card.
            <div
              aria-hidden="true"
              data-testid="final-answer-boundary"
              className="h-3"
            />
          )}
        </div>
      )}
      {effectiveClarificationContent && (
        <ClarificationChoiceCard
          active={enableClarificationActions && !isLoading}
          className="mt-4"
          content={effectiveClarificationContent}
          messageId={messages[messages.length - 1]?.id}
        />
      )}
      {showInterruptedReceipt && (
        <div
          className="mt-1 text-xs leading-5 text-muted-foreground"
          data-testid="process-interrupted-receipt"
        >
          {t.conversation.interruptedMessage}
        </div>
      )}
    </ChainOfThought>
  );
}

