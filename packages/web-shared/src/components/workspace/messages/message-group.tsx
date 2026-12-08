import { ChevronRightIcon } from "lucide-react";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { ChainOfThought } from "@/components/ai-elements/chain-of-thought";
import { type Message } from "@/core/api/types";
import { useI18n } from "@/core/i18n/hooks";
import {
  extractContentFromMessage,
  hasToolCalls,
  isLikelyFinalAnswerContent,
} from "@/core/messages/utils";
import { useToolEffects } from "@/core/observability/tool-effects-context";
import { useRehypeSplitWordsIntoSpans } from "@/core/rehype";
import {
  readProcessChoice,
  saveProcessChoice,
} from "@/core/threads/conversation-view-state";
import {
  getTimelineLinkageState,
  subscribeTimelineLinkage,
} from "@/core/threads/timeline-linkage";
import { cn } from "@/lib/utils";
import { ClarificationChoiceCard } from "./clarification-choice-card";
import { ThreadMetaContext } from "./context";
import { InteractiveMessages } from "./interactive-messages";
import { MarkdownContent } from "./markdown-content";
import {
  isTeamCallToolName,
  subagentIdentityFromArgs,
} from "./message-group-evidence";
import {
  convertToSteps,
  executionCoverageByVisibleItem,
  groupConsecutiveReasoningSteps,
  lastTimelineStep,
  stepHasError,
  stepIsWaiting,
  timelineItemLinkageId,
  timelineItemMessageId,
  type TimelineItem,
} from "./message-group-timeline";
import { CompactTimelineItems } from "./message-group-timeline-rows";
import { formatProcessReplayLabel } from "./process-replay-label";
import { hasNativeQuestionnaire } from "./questionnaire-form";
import {
  buildCompactTimelineItems,
  isExecutionTimelineItem,
} from "./timeline-pipeline";
import { isAnswerContent } from "./timeline-role";
import { useConversationDetailLevel } from "./use-conversation-detail-level";

export { getLiveStreamWindowHeight } from "./live-stream-windows";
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
export { selectCompactTimelineItems } from "./timeline-pipeline";

const AUTO_COLLAPSE_PROCESS_STEP_COUNT = 8;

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
    if (
      isLiveTimeline &&
      !processWasLiveRef.current &&
      processReplayChoiceRef.current === null
    ) {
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
  }, [
    isLiveTimeline,
    shouldAutoCollapseProcess,
    processStorageThread,
    processStorageGroup,
  ]);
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
  const effectiveClarificationContent = hasNativeQuestionnaire(
    messages,
    threadMeta?.threadId,
    locale,
  )
    ? ""
    : clarificationContent || externalClarificationContent || "";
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

  const sharedRowProps = {
    compactTimelineItems,
    timelineItems,
    compactExecutionCoverage,
    receiptsByCallId,
    subagentByParentItemId,
    detailConfig,
    isLiveTimeline,
    isLoading,
    isCurrentlyThinking,
    thinkingElapsedMs,
    codeMode,
    suppressSubagentRows,
    rehypePlugins,
    expandedAggregatedGroups,
    setExpandedAggregatedGroups,
    expandedHistoryPhases,
    setExpandedHistoryPhases,
    collapsedHistoryPhases,
    setCollapsedHistoryPhases,
    expandedThinkingRows,
    setExpandedThinkingRows,
    delegationForItem,
  };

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
            saveProcessChoice(
              processStorageThread,
              processStorageGroup,
              !processReplayExpanded,
            );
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
              <CompactTimelineItems
                items={visibleBeforeAnswer}
                keyPrefix="before"
                {...sharedRowProps}
              />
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
              <CompactTimelineItems
                items={visibleAfterAnswer}
                keyPrefix="after"
                {...sharedRowProps}
              />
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
