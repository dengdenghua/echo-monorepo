import {
  visibleConversationMessages,
  conversationMessageIndexes,
} from "@/core/threads/background-resume";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { ReactNode } from "react";
import { Fragment, useMemo } from "react";

import {
  Conversation,
  ConversationContent,
} from "@/components/ai-elements/conversation";
import { useLocalSettings } from "@/core/settings";
import { useI18n } from "@/core/i18n/hooks";
import { groupMessages } from "@/core/messages/utils";
import { useRehypeSplitWordsIntoSpans } from "@/core/rehype";
import type { AgentThreadState } from "@/core/threads";
import { cn } from "@/lib/utils";

import type { LiveToolEvent } from "../live-tool-timeline";
import { PublicThinkingStatus } from "../public-thinking-status";

import { hasVisibleMessageGroupContent } from "./message-group";
import { latestClarificationToolContent } from "./message-grouping";
import { type MessageListProjectActions } from "./message-list-item";
import { hasMessageOutputSummary } from "./message-output-summary";
import { MessageListSkeleton } from "./skeleton";
import { useTurnFailure } from "./use-turn-failure";
import { createGroupRenderers } from "./message-list-renderers";
import { useTurnRenderInfo } from "./use-turn-render-info";
import {
  useAgentIdentityResolver,
  useSubtaskSync,
  useTurnLocator,
} from "./use-turn-locator";
import {
  useConversationLocate,
  useTurnActivity,
} from "./message-list-hooks";
import { FollowUpSuggestions } from "./follow-up-suggestions";
import {
  MESSAGE_LIST_DEFAULT_PADDING_BOTTOM,
  EMPTY_AGENT_ROSTER,
  TURN_SCROLL_VIEWPORT_CLASS,
  HISTORY_TURN_KEEP_MOUNTED,
  HistoricalTurnBoundary,
  placeTimelineEntries,
  messageCreatedAt,
  partitionMessageGroupsIntoTurns,
  buildAgentRosterMap,
  hasVisibleAssistantText,
  useMessageListHistoryCache,
} from "./message-list-turns";
import type {
  MessageListAgentRosterEntry,
  MessageListTimelineEntry,
} from "./message-list-turns";
import { structuredFailureFromMessages } from "./message-list-failure";
import { MemoizedGroup } from "./message-list-group";
import {
  MessageListActivityOverlays,
  MessageListBottomSafeArea,
  MessageListErrorBanner,
  MessageListPendingStatusFrame,
  MessageListScrollButton,
  analyzeTurnGroupVisibility,
  isHistoricalGroupFailureResolved,
} from "./message-list-overlays";
import { TurnLocatorRail } from "./turn-locator-rail";
import { ConversationUtilityBar } from "./conversation-utility-bar";
import { SelectionQuotePopover } from "./selection-quote-popover";

export {
  MESSAGE_LIST_DEFAULT_PADDING_BOTTOM,
  MESSAGE_LIST_FOLLOWUPS_EXTRA_PADDING_BOTTOM,
  MESSAGE_LIST_TIMEOUT_WARNING_MS,
  MESSAGE_LIST_STALL_HINT_MS,
  takeUnseenTaskIds,
  HistoricalTurnBoundary,
  placeTimelineEntries,
  partitionMessageGroupsIntoTurns,
  buildTurnMarkers,
  streamingMessageProgressKey,
  nearestTurnKeyByViewportCenter,
  visibleTurnMarkerWindow,
  turnMarkerKindFromMessages,
  isLatestMessageGroup,
} from "./message-list-turns";
export type {
  TurnMarker,
  MessageTurnSlice,
  MessageListTimelineEntry,
} from "./message-list-turns";
export {
  structuredFailureFromMessages,
  failureKind,
} from "./message-list-failure";

export function MessageList({
  className,
  threadId,
  thread,
  paddingBottom = MESSAGE_LIST_DEFAULT_PADDING_BOTTOM,
  header,
  emptyState,
  footer,
  onOpenArtifact,
  lastTurnToolEvents,
  liveToolEvents,
  allToolEvents,
  currentAgent,
  agentRoster = EMPTY_AGENT_ROSTER,
  completedAgentOutput = false,
  showSenderName = false,
  mode,
  project,
  onSendFollowUp,
  onRetryTask,
  onAuthorizeNetwork,
  authorizingNetworkTier = null,
  onStop,
  isStopping = false,
  projectMessageActions,
  timelineEntries = [],
  allowThreadFork = true,
  showResumeSkeleton = true,
}: {
  className?: string;
  threadId: string;
  thread: BaseStream<AgentThreadState>;
  paddingBottom?: number;
  /** Active chat mode. Used to keep the work-log (tool steps) expanded in
   *  code mode so the thread reads like an IDE, not a chat. */
  mode?: string;
  /** Label each agent message with its name (group-chat / team room). */
  showSenderName?: boolean;
  /** Rendered above the first message — e.g. a "load older turns"
   * banner when the thread resumed with a paginated window. */
  header?: ReactNode;
  /** Rendered only when neither thread nor external timeline has content. */
  emptyState?: ReactNode;
  footer?: ReactNode;
  onOpenArtifact?: (path: string) => void;
  lastTurnToolEvents?: LiveToolEvent[];
  liveToolEvents?: LiveToolEvent[];
  allToolEvents?: LiveToolEvent[];
  completedAgentOutput?: boolean;
  currentAgent?: {
    name: string;
    display_name?: string | null;
    avatar_url?: string | null;
    icon?: string | null;
    execution_engine?: "echo" | "codex" | "opencode" | "codebuddy" | "antigravity" | "dsh" | "acp";
  } | null;
  agentRoster?: MessageListAgentRosterEntry[];
  /** Project path for ambient suggestions */
  project?: string | null;
  /** Callback when user selects a follow-up suggestion */
  onSendFollowUp?: (prompt: string) => void;
  /** Retry a failed task while preserving its conversation context. */
  onRetryTask?: (prompt: string) => void;
  /** Use the page-level stop controller so every stop entry point shares state. */
  onStop?: () => void | Promise<void>;
  isStopping?: boolean;
  /** Callback when the user authorizes network access from the
   *  environment-blocked banner ("common domains" or "full"). */
  onAuthorizeNetwork?: (tier: "common" | "full") => void;
  authorizingNetworkTier?: "common" | "full" | null;
  /** Quick actions shown on human bubbles in a bound project group. */
  projectMessageActions?: MessageListProjectActions;
  /** Prevent a legacy non-persona owner from being copied into a new thread. */
  allowThreadFork?: boolean;
  /** Room-only messages/cards to merge at thread-group time boundaries. */
  timelineEntries?: readonly MessageListTimelineEntry[];
  /** Show the history skeleton while resuming. A brand-new thread has no
   *  history, so the page turns this off and lets its empty state stand alone. */
  showResumeSkeleton?: boolean;
}) {
  const { t, locale } = useI18n();
  const [settings] = useLocalSettings();
  // Settled group lanes (clarification / present-files) never token-stream:
  // their content arrives complete with the tool result. Keying this stack on
  // the thread-level loading flag flipped plugin identity on every stream
  // start/stop, defeating MarkdownContent's memo and re-parsing those blocks
  // (KaTeX/sanitize) across the history; it also re-armed the word-split
  // streaming animation on already-settled text.
  const settledRehypePlugins = useRehypeSplitWordsIntoSpans(false);
  const threadAgentRoster = Array.isArray(thread.values?.agent_roster)
    ? (thread.values.agent_roster as MessageListAgentRosterEntry[])
    : EMPTY_AGENT_ROSTER;
  // Kept for compatibility. Other code branches used to gate behavior
  // on this. The per-message header now renders unconditionally when
  // the AI message carries agent metadata, so this flag is informational
  // only.
  const _isGroupChat = threadAgentRoster.length + agentRoster.length > 0;
  void _isGroupChat;

  const combinedAgentRoster = useMemo(
    () => [...threadAgentRoster, ...agentRoster],
    [agentRoster, threadAgentRoster],
  );
  // O(1) lookup by agent id, backend name, or display name.
  const agentRosterMap = useMemo(
    () => buildAgentRosterMap(combinedAgentRoster),
    [combinedAgentRoster],
  );
  const soleRosterEntry =
    combinedAgentRoster.length === 1 ? combinedAgentRoster[0] : undefined;

  const messages = useMemo(
    () =>
      visibleConversationMessages(
        thread.messages,
        composerActionsCopy(locale).resume,
      ),
    [thread.messages, locale],
  );
  const latestClarificationContent = useMemo(
    () => latestClarificationToolContent(messages),
    [messages],
  );
  const showConversationActivity = thread.isLoading && !thread.error;
  // Message objects are immutable and reference-stable for untouched realtime
  // items. Build the positional lookup once per projected messages array so
  // rendering N rows does not call Array#indexOf N times.
  const messageIndexByReference = useMemo(
    () => conversationMessageIndexes(thread.messages, messages),
    [thread.messages, messages],
  );
  const latestOutboundDeliveryFailed = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.type !== "human") continue;
      return message.additional_kwargs?.delivery_state === "failed";
    }
    return false;
  }, [messages]);

  const hasTimelineContent = messages.length > 0 || timelineEntries.length > 0;

  const {
    structuralFingerprint,
    contentFingerprint,
    hasStreamingAnswer,
    streamVitals,
    loadingAgeMs,
    turnLocatorRunState,
    showTimeoutWarning,
    showStallHint,
  } = useTurnActivity({
    thread,
    messagesLength: messages.length,
    liveToolEvents,
    lastTurnToolEvents,
    completedAgentOutput,
  });
  useConversationLocate();
  // groupMessages stays a flat mapper; tool folding & answer separation live in message-group.tsx.
  const groupedMessages = useMemo(
    () => groupMessages(messages, (group) => group),
    [messages],
  );
  const messageTurns = useMemo(
    () => partitionMessageGroupsIntoTurns(groupedMessages),
    [groupedMessages],
  );
  const timelineEntrySlots = useMemo(
    () =>
      timelineEntries.length === 0
        ? []
        : placeTimelineEntries(
            groupedMessages.map((group) => {
              for (const message of group.messages) {
                const createdAt = messageCreatedAt(message);
                if (createdAt) return createdAt;
              }
              return null;
            }),
            timelineEntries,
          ),
    [groupedMessages, timelineEntries],
  );
  const {
    presentFailure,
    failureReceipt,
    isNetworkError,
    isWarningFailure,
    noModelFailure,
    failureHeaderText,
    errorBannerText,
    verificationAuditNotice,
    fallbackRetryPrompt,
    failureReceiptAttachedToGroup,
    failureAlreadyVisibleInAssistantText,
    auditNoticeGroupKey,
    latestHumanGroupIndex,
    failedCompletedFileCount,
  } = useTurnFailure({ thread, messages, groupedMessages, t, locale });
  const resolveAgentIdentity = useAgentIdentityResolver({
    threadId,
    threadValues: thread.values,
    currentAgent,
    agentRosterMap,
    soleRosterEntry,
  });
  const { groupRefs, turnMarkers, activeTurnKey, scrollToTurn } =
    useTurnLocator({
      groupedMessages,
      messageTurns,
      turnLabel: t.message.turnLabel,
      structuralFingerprint,
    });
  useSubtaskSync(groupedMessages);

  const { renderAssistantFrame, renderGroupContent } = useMemo(
    () =>
      createGroupRenderers({
        t,
        locale,
        showSenderName,
        thread,
        settings,
        messages,
        messageIndexByReference,
        projectMessageActions,
        allowThreadFork,
        resolveAgentIdentity,
        mode,
        groupedMessages,
        threadId,
        onOpenArtifact,
        onRetryTask,
        onAuthorizeNetwork,
        authorizingNetworkTier,
        showConversationActivity,
        settledRehypePlugins,
      }),
    [
      t, locale, showSenderName, thread, settings, messages,
      messageIndexByReference, projectMessageActions,
      allowThreadFork, resolveAgentIdentity, mode,
      groupedMessages, threadId, onOpenArtifact, onRetryTask,
      onAuthorizeNetwork, authorizingNetworkTier, showConversationActivity,
      settledRehypePlugins,
    ],
  );

  const { groupTurnRenderInfo, turnSubagentRenderInfo } = useTurnRenderInfo({
    groupedMessages,
    messageTurns,
    resolveAgentIdentity,
    agentRosterMap,
    allToolEvents,
    lastTurnToolEvents,
    liveToolEvents,
  });

  const { ref: historyCacheRef } = useMessageListHistoryCache({
    threadId,
    showSenderName,
    locale,
    isLoading: thread.isLoading,
    agentRosterSize: agentRosterMap.size,
    toolEvents: allToolEvents,
    timelineEntries,
    auditNoticeGroupKey,
    verificationAuditNotice,
    messageTurns,
    groupedMessages,
  });

  if (showResumeSkeleton && thread.isThreadLoading && messages.length === 0) {
    return (
      <div className="pr-[var(--chat-content-right-inset,0px)]">
        <MessageListSkeleton />
      </div>
    );
  }

  // A terminal/send error and an active pulse must never be visible at the
  // same time. If the transport still reports loading while an error is
  // already authoritative, prefer the recoverable error receipt.
  const showEmptyPendingAssistantFrame =
    messageTurns.length === 0 &&
    showConversationActivity &&
    !hasStreamingAnswer;
  const emptyPendingAssistantIdentity = showEmptyPendingAssistantFrame
    ? resolveAgentIdentity()
    : null;

  const showingEmptyHub = !hasTimelineContent && Boolean(emptyState);

  return (
    <Conversation
      storageKey={threadId}
      {...(showingEmptyHub ? { initial: false as const } : {})}
      restorationReady={!thread.isThreadLoading && (!("readyForMutations" in thread) || thread.readyForMutations === true)}
      className={cn(
        "group/conversation relative flex size-full flex-col select-text overflow-x-hidden",
        "[&_p]:select-text [&_li]:select-text [&_span]:select-text [&_pre]:select-text [&_code]:select-text",
        className,
      )}
      data-message-scroll-root="true"
      role="presentation"
    >
      {/* Keep the live status outside the busy log: aria-busy intentionally
          defers streamed message additions, but reconnect/slow/finished status
          changes must remain immediately available to assistive technology. */}
      <PublicThinkingStatus
        isLoading={showConversationActivity}
        liveToolEvents={liveToolEvents ?? []}
        hasStreamingMessage={hasStreamingAnswer}
        vitals={streamVitals}
        renderVisual={false}
      />
      <ConversationContent
        scrollClassName={TURN_SCROLL_VIEWPORT_CLASS}
        // Only "relaxed" and "compact" density tokens are defined in globals.css.
        data-density={showSenderName ? "compact" : "relaxed"}
        role="log"
        aria-label={t.conversation.messageLog}
        aria-busy={showConversationActivity}
        aria-relevant="additions"
        className={cn(
          "mx-auto w-full max-w-(--conversation-column) px-4 pb-0 pt-11",
          // Tighten inter-turn distance for compact team timelines while keeping internal spacing intact.
          showSenderName ? "gap-5" : "gap-7",
        )}
      >
        {header}
        {!hasTimelineContent ? emptyState : null}
        {showEmptyPendingAssistantFrame &&
          renderAssistantFrame({
            key: "pending-agent-frame/empty-turn",
            agentName: emptyPendingAssistantIdentity?.name,
            agentAvatar: emptyPendingAssistantIdentity?.avatar,
            agentIcon: emptyPendingAssistantIdentity?.icon,
            agentRole: emptyPendingAssistantIdentity?.role,
            children: (
              <MessageListPendingStatusFrame
                isLoading={showConversationActivity}
                liveToolEvents={liveToolEvents ?? []}
                hasStreamingMessage={hasStreamingAnswer}
                vitals={streamVitals}
              />
            ),
          })}
        {messageTurns.map((turn, turnIndex) => {
          const isLatestTurn = turnIndex === messageTurns.length - 1;
          const cachedTurn = isLatestTurn
            ? undefined
            : historyCacheRef.current.nodes.get(turn.key);
          if (cachedTurn) return cachedTurn;
          const subagentRenderInfo = turnSubagentRenderInfo.get(turn.key);
          const markerKey = turn.key.startsWith("human:") ? turn.key : null;
          // Reserve the assistant frame until a visible assistant group renders.
          const latestTurnHasVisibleAssistantGroup = turn.groupIndexes.some(
            (groupIndex) => {
              const group = groupedMessages[groupIndex];
              if (!group) return false;
              return (
                (group.type === "assistant" ||
                  group.type === "assistant:processing") &&
                hasVisibleMessageGroupContent(group.messages, t)
              );
            },
          );
          const showPendingAssistantFrame =
            isLatestTurn &&
            showConversationActivity &&
            !hasStreamingAnswer &&
            !latestTurnHasVisibleAssistantGroup;
          const pendingAssistantIdentity = showPendingAssistantFrame
            ? resolveAgentIdentity()
            : null;

          // Base speaker continuity only on visible chat rows (skip team execution & empty groups).
          const {
            hiddenTeamExecutionIndexes,
            hasVisibleAssistantPredecessor,
          } = analyzeTurnGroupVisibility(
            turn.groupIndexes,
            groupedMessages,
            Boolean(subagentRenderInfo?.hasCluster),
            showSenderName,
          );

          const virtualizeHistoricalTurn =
            !isLatestTurn &&
            messageTurns.length > HISTORY_TURN_KEEP_MOUNTED * 2 &&
            turnIndex < messageTurns.length - HISTORY_TURN_KEEP_MOUNTED;

          const turnNode = (
            <HistoricalTurnBoundary
              key={turn.key}
              cacheKey={`${threadId}:${turn.key}`}
              virtualize={virtualizeHistoricalTurn}
              onNode={(node) => {
                if (!markerKey) return;
                if (node) {
                  groupRefs.current[markerKey] = node;
                } else {
                  delete groupRefs.current[markerKey];
                }
              }}
              className={cn(
                "message-turn scroll-mt-12 flex flex-col gap-4",
                !isLatestTurn && "message-turn-history",
                // ChatGPT-style entrance: animate new turns appearing, skip history
                isLatestTurn &&
                  "animate-[message-entrance_220ms_cubic-bezier(0.33,1,0.68,1)]",
              )}
              data-message-turn={turn.key}
              data-turn-rendering={isLatestTurn ? "active" : "history"}
            >
              {turn.groupIndexes.map((index) => {
                const group = groupedMessages[index]!;
                const groupKey = `${group.type}:${group.id ?? `idx-${index}`}`;
                // A team room has exactly one owner for execution state: the
                // right-hand workbench. `groupMessages` may create a process
                // group and a terminal answer from the same tool-carrying
                // message, so the whole process group stays out of chat.
                const hideTeamExecutionProjection =
                  hiddenTeamExecutionIndexes.has(index);
                if (hideTeamExecutionProjection) {
                  // Team rooms already project every member's live state and
                  // output into the right-hand execution workbench. Keeping
                  // the legacy inline "Agent 集群" card in the chat duplicates
                  // that surface and pushes the actual replies out of view.
                  return (
                    <Fragment key={groupKey}>
                      {timelineEntrySlots[index]?.map((entry) => (
                        <Fragment key={`timeline:${entry.id}`}>
                          {entry.content}
                        </Fragment>
                      ))}
                    </Fragment>
                  );
                }
                const isLatestGroup = index === groupedMessages.length - 1;
                const groupHasStreamingMessage =
                  thread.streamingMessage != null &&
                  group.messages.some(
                    (message) => message.id === thread.streamingMessage?.id,
                  );
                const keepGroupOpen =
                  groupHasStreamingMessage ||
                  (thread.isLoading && isLatestGroup);
                const enableGroupClarificationActions =
                  !thread.isLoading && isLatestGroup;
                const deferGroupOutputs =
                  thread.isLoading &&
                  latestHumanGroupIndex >= 0 &&
                  index > latestHumanGroupIndex;
                const groupAuditNotice =
                  groupKey === auditNoticeGroupKey
                    ? verificationAuditNotice
                    : null;
                const groupInfo = groupTurnRenderInfo.get(index)!;
                const boundSubagentAgents =
                  subagentRenderInfo?.agentsByGroupIndex.get(index);
                const boundSubagentEvents =
                  subagentRenderInfo?.eventsByGroupIndex.get(index);
                const boundSubagentBindings =
                  subagentRenderInfo?.bindingsByGroupIndex.get(index);
                const groupTurnMessages =
                  group.type === "assistant"
                    ? groupInfo.turnMessages
                    : group.messages;
                const structuredGroupFailure =
                  group.type === "assistant" && groupInfo.isLastAssistantOfTurn
                    ? structuredFailureFromMessages(groupTurnMessages)
                    : null;
                const historicalGroupFailure = structuredGroupFailure
                  ? {
                      ...presentFailure(structuredGroupFailure),
                      resolved: isHistoricalGroupFailureResolved(
                        index,
                        groupedMessages,
                      ),
                    }
                  : null;
                const shouldShowFailureReceipt =
                  Boolean(failureReceipt) &&
                  isLatestGroup &&
                  group.type === "assistant" &&
                  !thread.isLoading &&
                  (!hasVisibleAssistantText(group) ||
                    hasMessageOutputSummary(groupTurnMessages));
                const groupFailure =
                  historicalGroupFailure ??
                  (failureReceipt && shouldShowFailureReceipt
                    ? failureReceipt
                    : null);

                const assistantIdentity = groupInfo.assistantIdentity;
                const previousAssistantIdentity =
                  groupInfo.previousAssistantIdentity;
                const showAssistantAvatar =
                  !hasVisibleAssistantPredecessor.has(index) ||
                  groupInfo.previousAssistantGroupCount === 0 ||
                  (assistantIdentity !== null &&
                    previousAssistantIdentity !== undefined &&
                    previousAssistantIdentity !== assistantIdentity);

                return (
                  <Fragment key={groupKey}>
                    {timelineEntrySlots[index]?.map((entry) => (
                      <Fragment key={`timeline:${entry.id}`}>
                        {entry.content}
                      </Fragment>
                    ))}
                    <MemoizedGroup
                      group={group}
                      index={index}
                      groupKey={groupKey}
                      projectActions={group.type === "human" ? projectMessageActions : undefined}
                      isLatestGroup={isLatestGroup}
                      groupHasStreamingMessage={groupHasStreamingMessage}
                      keepGroupOpen={keepGroupOpen}
                      externalClarificationContent={
                        isLatestGroup ? latestClarificationContent : null
                      }
                      enableClarificationActions={
                        enableGroupClarificationActions
                      }
                      deferGroupOutputs={deferGroupOutputs}
                      groupFailure={groupFailure}
                      groupAuditNotice={groupAuditNotice}
                      renderGroupContent={renderGroupContent}
                      showAssistantAvatar={showAssistantAvatar}
                      // Fresh empty arrays would fail MemoizedGroup's reference
                      // comparator on every streamed frame and reopen every
                      // otherwise-settled historical group.
                      subagentAgents={
                        boundSubagentAgents?.length
                          ? boundSubagentAgents
                          : undefined
                      }
                      subagentEvents={
                        boundSubagentEvents?.length
                          ? boundSubagentEvents
                          : undefined
                      }
                      subagentBindings={boundSubagentBindings}
                      subagentMission={subagentRenderInfo?.mission}
                      subagentSettled={subagentRenderInfo?.settled}
                      subagentTurnIndex={turnIndex}
                      showSubagentCluster={Boolean(
                        boundSubagentAgents?.length ||
                        boundSubagentEvents?.length ||
                        boundSubagentBindings?.size,
                      )}
                      groupTurnRenderInfo={groupInfo}
                    />
                  </Fragment>
                );
              })}
              {isLatestTurn &&
                (showPendingAssistantFrame ? (
                  renderAssistantFrame({
                    key: `pending-agent-frame/${turn.key}`,
                    agentName: pendingAssistantIdentity?.name,
                    agentAvatar: pendingAssistantIdentity?.avatar,
                    agentIcon: pendingAssistantIdentity?.icon,
                    agentRole: pendingAssistantIdentity?.role,
                    children: (
                      <MessageListPendingStatusFrame
                        isLoading={showConversationActivity}
                        liveToolEvents={liveToolEvents ?? []}
                        hasStreamingMessage={hasStreamingAnswer}
                        vitals={streamVitals}
                      />
                    ),
                  })
                ) : (
                  <MessageListPendingStatusFrame
                    isLoading={showConversationActivity}
                    liveToolEvents={liveToolEvents ?? []}
                    hasStreamingMessage={hasStreamingAnswer}
                    vitals={streamVitals}
                    indent
                  />
                ))}
            </HistoricalTurnBoundary>
          );
          if (!isLatestTurn) {
            historyCacheRef.current.nodes.set(turn.key, turnNode);
          }
          return turnNode;
        })}

        {timelineEntrySlots[groupedMessages.length]?.map((entry) => (
          <Fragment key={`timeline:${entry.id}`}>{entry.content}</Fragment>
        ))}

        {/* Follow-up suggestions: show after the last turn when conversation is idle */}
        {onSendFollowUp &&
          project &&
          messageTurns.length > 0 &&
          !thread.isLoading && (
            <FollowUpSuggestions
              project={project}
              agentId={threadId}
              conversationVersion={messageTurns.length}
              isLoading={thread.isLoading}
              onSelect={onSendFollowUp}
              className="ml-11 mt-4"
            />
          )}

        {footer}

        {errorBannerText &&
          !failureReceiptAttachedToGroup &&
          !failureAlreadyVisibleInAssistantText &&
          !(verificationAuditNotice && auditNoticeGroupKey) && (
            <MessageListErrorBanner
              t={t}
              isWarningFailure={isWarningFailure}
              failureHeaderText={failureHeaderText}
              isNetworkError={isNetworkError}
              failedCompletedFileCount={failedCompletedFileCount}
              errorBannerText={errorBannerText}
              failureReceipt={failureReceipt}
              onAuthorizeNetwork={onAuthorizeNetwork}
              authorizingNetworkTier={authorizingNetworkTier}
              showConversationActivity={showConversationActivity}
              noModelFailure={noModelFailure}
              fallbackRetryPrompt={fallbackRetryPrompt}
              onRetryTask={onRetryTask}
              latestOutboundDeliveryFailed={latestOutboundDeliveryFailed}
            />
          )}

        <MessageListBottomSafeArea
          paddingBottom={hasTimelineContent || !emptyState ? paddingBottom : 16}
        />
      </ConversationContent>

      <TurnLocatorRail
        activeKey={activeTurnKey}
        markers={turnMarkers}
        onSelect={scrollToTurn}
        runState={turnLocatorRunState}
      />

      <ConversationUtilityBar
        threadId={threadId}
        messages={messages}
        messageTurns={messageTurns}
        groupedMessages={groupedMessages}
        vitals={streamVitals}
        onSelectTurn={scrollToTurn}
      />

      <SelectionQuotePopover
        threadId={threadId}
        allowSideQuestion={allowThreadFork}
      />

      {(hasTimelineContent || !emptyState) && (
        <MessageListScrollButton
          contentFingerprint={contentFingerprint}
          t={t}
        />
      )}

      <MessageListActivityOverlays
        t={t}
        hasError={Boolean(thread.error)}
        showStallHint={showStallHint}
        showTimeoutWarning={showTimeoutWarning}
        loadingAgeMs={loadingAgeMs}
        isStopping={isStopping}
        onStop={onStop}
        fallbackStop={thread.stop}
      />
    </Conversation>
  );
}
