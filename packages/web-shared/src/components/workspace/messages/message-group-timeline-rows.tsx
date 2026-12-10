import {
  BrainIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  SparklesIcon,
} from "lucide-react";
import type { ComponentProps, Dispatch, ReactNode, SetStateAction } from "react";

import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { useI18n } from "@/core/i18n/hooks";
import { activateTimelineItem } from "@/core/threads/timeline-linkage";
import { cn } from "@/lib/utils";
import {
  agentRunStatusLightClass,
  agentRunStatusLightPulseClass,
  type StepRunState,
} from "../agent-run-status";
import { emitOpenAgentWorkbench } from "../agent-workbench-events";
import { FlipDisplay } from "../flip-display";
import { AgentAvatar } from "./agent-message-header";
import { GroundingChip } from "./grounding-chip";
import {
  formatDuration,
  LiveExecWindow,
  LiveThinkingWindow,
} from "./live-stream-windows";
import { MarkdownContent } from "./markdown-content";
import { publicProcessText } from "./message-group-evidence";
import {
  buildTimelineRowModel,
  type SubagentIdentity,
  type ToolEffectReceipt,
} from "./message-group-row-model";
import {
  buildDelegationSummary,
  lastTimelineStep,
  runStateForCurrentStep,
  summarizeCollapsedPhase,
  summarizeCurrentStep,
  timelineItemLinkageId,
  type CommentaryTimelineItem,
  type TimelineItem,
} from "./message-group-timeline";
import { ProcessStepDetail } from "./process-step-detail";
import { stepEvidenceTab } from "./process-step-display";
import { ToolResourceReferences } from "./tool-resource-references";
import type { useConversationDetailLevel } from "./use-conversation-detail-level";

export interface CompactTimelineItemsProps {
  items: TimelineItem[];
  keyPrefix: string;
  nested?: boolean;
  compactTimelineItems: TimelineItem[];
  timelineItems: TimelineItem[];
  compactExecutionCoverage: Map<string, TimelineItem[]>;
  receiptsByCallId: ReadonlyMap<string, ToolEffectReceipt>;
  subagentByParentItemId: Map<string, SubagentIdentity>;
  detailConfig: ReturnType<typeof useConversationDetailLevel>;
  isLiveTimeline: boolean;
  isLoading: boolean;
  isCurrentlyThinking: boolean;
  thinkingElapsedMs: number;
  codeMode: boolean;
  suppressSubagentRows: boolean;
  rehypePlugins: ComponentProps<typeof MarkdownContent>["rehypePlugins"];
  expandedAggregatedGroups: Record<string, boolean>;
  setExpandedAggregatedGroups: Dispatch<SetStateAction<Record<string, boolean>>>;
  expandedHistoryPhases: Record<string, boolean>;
  setExpandedHistoryPhases: Dispatch<SetStateAction<Record<string, boolean>>>;
  collapsedHistoryPhases: Record<string, boolean>;
  setCollapsedHistoryPhases: Dispatch<SetStateAction<Record<string, boolean>>>;
  expandedThinkingRows: Record<string, boolean>;
  setExpandedThinkingRows: Dispatch<SetStateAction<Record<string, boolean>>>;
  delegationForItem: (item: TimelineItem) => ReactNode[];
}

function CommentaryTimelineRow({
  item,
  state,
  isLiveTimeline,
  isLastOverall,
  isLoading,
  rehypePlugins,
}: {
  item: CommentaryTimelineItem;
  state: StepRunState;
  isLiveTimeline: boolean;
  isLastOverall: boolean;
  isLoading: boolean;
  rehypePlugins: ComponentProps<typeof MarkdownContent>["rehypePlugins"];
}) {
  const { t } = useI18n();
  const commentaryText = publicProcessText(item.step.commentary);
  const commentarySummary = publicProcessText(
    summarizeCurrentStep(item.step, t),
  );
  return (
    <div className="flex min-w-0 items-start gap-1">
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

/**
 * Renders the compact timeline rows inside MessageGroup, including collapsed
 * history phases, commentary milestones, thinking/execution rows, live
 * streaming windows, and nested aggregated groups.
 */
export function CompactTimelineItems(props: CompactTimelineItemsProps) {
  const { t } = useI18n();
  return <>{renderCompactTimelineItems(props, t)}</>;
}

function renderCompactTimelineItems(
  props: CompactTimelineItemsProps,
  t: ReturnType<typeof useI18n>["t"],
): ReactNode[] {
  const {
    items,
    keyPrefix,
    nested = false,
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
  } = props;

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
    if (delegation.length) {
      return (
        <div
          key={`${keyPrefix}-${item.id}`}
          data-testid="delegation-timeline-slot"
          className="my-2"
        >
          {delegation}
        </div>
      );
    }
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
          className="-mx-1 flex min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 text-left text-xs leading-[18px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/50"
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
          <span
            data-testid="collapsed-history-phase-count"
            className="shrink-0 rounded-full bg-muted/70 px-1.5 py-px text-[10px] font-medium tabular-nums text-muted-foreground"
          >
            {collapsiblePhaseItems.length}
          </span>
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
      return (
        <CommentaryTimelineRow
          key={`${keyPrefix}-${item.id}`}
          item={item}
          state={state}
          isLiveTimeline={isLiveTimeline}
          isLastOverall={isLastOverall}
          isLoading={isLoading}
          rehypePlugins={rehypePlugins}
        />
      );
    }

    const model = buildTimelineRowModel({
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
    });
    if (!model) return null;

    const aggregatedExpanded =
      item.type === "aggregatedToolGroup" &&
      (expandedAggregatedGroups[item.id] ??
        (detailConfig.level === "high" && item.count <= 8));
    const toggleAggregated = () =>
      setExpandedAggregatedGroups((current) => ({
        ...current,
        [item.id]: !aggregatedExpanded,
      }));
    // Nested rows can all resolve to null (e.g. suppressed sub-agent rows);
    // an empty child list must not draw its connector line.
    const nestedRows =
      item.type === "aggregatedToolGroup"
        ? renderCompactTimelineItems(
            {
              ...props,
              items: item.items,
              keyPrefix: `${keyPrefix}-${item.id}-sub`,
              nested: true,
            },
            t,
          ).filter(Boolean)
        : [];

    const {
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
    } = model;

    return (
      <div key={rowKey} className="min-w-0">
        <div
          className="group/process-row flex min-w-0 items-center gap-0.5"
          onClick={(event) => {
            if (
              event.target !== event.currentTarget &&
              (!(event.target instanceof Element) ||
                event.target.closest("button")?.dataset.processAction !==
                  "true")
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
              effectKey:
                needsEffectReview && effectReceipt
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
