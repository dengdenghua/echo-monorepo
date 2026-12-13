import type { Message } from "@/core/api/types";
import type { CoworkRoomMessage } from "@/core/cowork";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  GitForkIcon,
  MessageSquareQuoteIcon,
  PencilIcon,
  RefreshCwIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import {
  memo,
  useCallback,
  useContext,
  useMemo,
  type ImgHTMLAttributes,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import { Loader } from "@/components/ai-elements/loader";
import {
  Message as AIElementMessage,
  MessageContent as AIElementMessageContent,
  MessageResponse as AIElementMessageResponse,
} from "@/components/ai-elements/message";
import { Task, TaskTrigger } from "@/components/ai-elements/task";
import { apiFetch } from "@/core/api/request";
import { currentActorId } from "@/core/auth/api";
import { readStoredTeamParticipantId } from "@/core/teams";
import { useOptionalAuth } from "@/providers/AuthProvider";
import { copyTextToClipboard } from "@/core/clipboard";
import { useI18n } from "@/core/i18n/hooks";
import { messageActionsCopy } from "@/core/i18n/locales/message-actions";
import { useForkThread } from "@/core/threads/hooks";
import {
  archiveMessageBranch,
  computeBranchAnchor,
  useMessageBranches,
} from "@/core/threads/message-branches";
import {
  extractContentFromMessage,
  extractTextFromMessage,
  parseUploadedFiles,
  stripInternalToolProtocol,
  stripUploadedFilesTag,
  type FileInMessage,
} from "@/core/messages/utils";
import { useRehypeSplitWordsIntoSpans } from "@/core/rehype";
import { useHumanMessagePlugins } from "@/core/streamdown";
import { cn } from "@/lib/utils";

import {
  CoworkRoomMessageActions,
  useOptionalCollab,
  type CoworkRoomMessageActionsProps,
} from "../collab";
import { MessageReactionCounts, MessageReactionPicker } from "../collab/message-reactions";
import {
  isExecutionPlanMessage,
  getExecutionPlanFromMessage,
} from "../execution-plan-review";
import {
  isTaskChecklistMessage,
  getChecklistPlanFromMessage,
} from "../task-progress-checklist";

import { MarkdownContent } from "./markdown-content";
import { ThreadMetaContext } from "./context";
import { ProjectResultContent } from "./project-result-content";
import { ProjectCommandContent } from "./project-command-content";
import {
  answerPlaybackInterval,
  STREAMING_TYPE_PRESETS,
  useStreamingTextBuffer,
} from "@/hooks/use-streaming-text-buffer";
import { ClarificationChoiceCard } from "./clarification-choice-card";
import {
  CompactedSummaryCard,
  isCompactedSummaryMessage,
  parseCompactedSummary,
} from "./compacted-summary-card";
import { GroundingChip } from "./grounding-chip";
import {
  MessageContextMenu,
  MessageMoreActions,
  type MessageMenuAction,
} from "./message-action-menu";
import { extractClarificationQuestionnaire } from "../clarification-questionnaire";
import {
  HumanMessageDeliveryStatus,
  outboundDeliveryState,
} from "./message-delivery-status";
import {
  buildReasoningSummary,
  containsProtocolMarkers,
  messageClipboardText,
  splitInlineThinkingDetails,
  stripInternalTraceDetails,
  stripLegacySubagentBudgetPlaceholder,
} from "./message-list-item-text";
import {
  LiveExecutionPlanContent,
  LiveTaskChecklistContent,
} from "./message-live-plan-content";
import { RichFilesList } from "./message-rich-files";
import { MessageImage, RoutedMessageLink } from "./routed-message-link";
import { SegmentedReasoningPanel } from "./segmented-reasoning-panel";
import { formatMessageTimestamp, messageCreatedAt } from "./message-list-turns";
export { HumanMessageDeliveryStatus } from "./message-delivery-status";
export {
  containsProtocolMarkers,
  messageClipboardText,
} from "./message-list-item-text";
export { RoutedMessageLink } from "./routed-message-link";

export interface MessageListProjectActions extends Omit<
  CoworkRoomMessageActionsProps,
  "message"
> {
  /** Metadata from the hidden room mirror, keyed by source_message_id. */
  messageMetadataBySourceId?: Record<string, CoworkRoomMessage["metadata"]>;
}

/** Build the hidden Team Room copy that gives a canonical thread message a
 * stable Project OS action anchor without rendering the text twice. */
export function threadMessageToCoworkRoomMessage(
  message: Message,
  threadId: string | null,
  messageIndex: number | undefined,
  metadataBySourceId: MessageListProjectActions["messageMetadataBySourceId"],
): CoworkRoomMessage {
  const stableMessageId = message.id
    ? String(message.id)
    : `${threadId ?? "thread"}:${messageIndex ?? "message"}`;
  const sourceMessageId = `thread:${stableMessageId}`;
  return {
    seq: -1,
    participant_id: "human",
    display_name: "我",
    text: extractTextFromMessage(message),
    metadata: metadataBySourceId?.[sourceMessageId] ?? {
      source_message_id: sourceMessageId,
    },
  };
}

// Wrapped in React.memo with chatFontSize as an explicit prop.
// Previously, MarkdownContent called useLocalSettings() internally to
// pick up the active chat font size. memo() here blocked prop-change-less
// re-renders, which meant settings changes (driven only by useState inside
// the hook) never reached the memoized subtree. Now we pass chatFontSize
// as a prop through to MarkdownContent, so memo's shallow comparison
// correctly detects font-size changes and re-renders only when needed.
export const MessageListItem = memo(function MessageListItem({
  className,
  message,
  isLoading,
  chatFontSize,
  suppressReasoningPanel = false,
  enableClarificationActions = false,
  isLastMessage = true,
  messageIndex,
  afterContent,
  projectMessageActions,
  allowThreadFork = true,
  threadId: explicitThreadId,
  allowConversationActions = true,
  branchPrompt = null,
}: {
  className?: string;
  message: Message;
  isLoading?: boolean;
  chatFontSize?: "small" | "medium" | "large";
  suppressReasoningPanel?: boolean;
  enableClarificationActions?: boolean;
  isLastMessage?: boolean;
  messageIndex?: number;
  afterContent?: ReactNode;
  /** Project actions exposed on human bubbles in a bound project group. */
  projectMessageActions?: MessageListProjectActions;
  /** Legacy on-demand-owned threads are readable but cannot clone that owner. */
  allowThreadFork?: boolean;
  /** Optional explicit thread scope (overrides ThreadMetaContext / URL params). */
  threadId?: string | null;
  /** Disable conversation-mutating actions when rendered inside isolated subviews. */
  allowConversationActions?: boolean;
  /** Preceding human prompt text used as a stable anchor for in-place branch switching. */
  branchPrompt?: string | null;
}) {
  const { locale, t } = useI18n();
  const humanTimestamp = useMemo(
    () =>
      message.type === "human"
        ? formatMessageTimestamp(messageCreatedAt(message), locale)
        : null,
    [locale, message],
  );
  const actionsCopy = messageActionsCopy(locale);
  const navigate = useNavigate();
  const forkThread = useForkThread();
  const threadMeta = useContext(ThreadMetaContext);
  const auth = useOptionalAuth();
  const collab = useOptionalCollab();
  const isHuman = message.type === "human";
  const senderActorId =
    isHuman && typeof message.additional_kwargs?.sender_actor_id === "string"
      ? message.additional_kwargs.sender_actor_id.trim()
      : "";
  const senderParticipantId =
    isHuman &&
    typeof message.additional_kwargs?.sender_participant_id === "string"
      ? message.additional_kwargs.sender_participant_id.trim()
      : "";
  const senderDisplayName =
    isHuman &&
    typeof message.additional_kwargs?.sender_display_name === "string"
      ? message.additional_kwargs.sender_display_name.trim()
      : "";
  const selfActorId = currentActorId(auth?.user);
  const selfParticipantId =
    collab?.currentUser?.id?.trim() || readStoredTeamParticipantId() || "";
  const hasKnownSelf = Boolean(selfActorId || selfParticipantId);
  const matchesSelf =
    (Boolean(senderActorId) &&
      Boolean(selfActorId) &&
      senderActorId === selfActorId) ||
    (Boolean(senderParticipantId) &&
      ((Boolean(selfParticipantId) &&
        senderParticipantId === selfParticipantId) ||
        (Boolean(selfActorId) &&
          senderParticipantId === `actor-${selfActorId}`)));
  const isOtherHuman =
    isHuman &&
    Boolean(senderActorId || senderParticipantId) &&
    hasKnownSelf &&
    !matchesSelf;
  const otherHumanLabel = isOtherHuman
    ? senderDisplayName || senderActorId || "Teammate"
    : null;
  const deliveryState = outboundDeliveryState(message);
  const messageMetadata =
    message.type === "ai"
      ? message.additional_kwargs
      : undefined;
  const assistantIsSettledAnswer =
    message.type === "ai" &&
    messageMetadata?.message_kind !== "commentary" &&
    messageMetadata?.public_progress !== true &&
    messageMetadata?.response_state !== "interrupted" &&
    messageMetadata?.response_state !== "cancelled" &&
    messageMetadata?.response_state !== "paused" &&
    messageMetadata?.response_state !== "failed" &&
    messageMetadata?.run_status !== "streaming";
  const clipboardText = useMemo(
    () => (isLoading ? "" : messageClipboardText(message)),
    [isLoading, message],
  );
  const showMessageActions =
    !isLoading &&
    deliveryState === null &&
    (isHuman ||
      (assistantIsSettledAnswer && clipboardText.length > 0));
  const reactionMessageId = collab && isHuman && message.id && deliveryState === null
    ? `thread:${message.id}`
    : null;
  const params = useParams();
  const threadIdForFeedback =
    explicitThreadId ??
    threadMeta?.threadId ??
    params.threadId ??
    params.thread_id ??
    null;
  const { messageMetadataBySourceId, ...coworkProjectMessageActions } =
    projectMessageActions ?? {};
  const roomMessageForProjectActions = useMemo<CoworkRoomMessage | null>(() => {
    if (!isHuman || !projectMessageActions) return null;
    return threadMessageToCoworkRoomMessage(
      message,
      threadIdForFeedback,
      messageIndex,
      messageMetadataBySourceId,
    );
  }, [
    isHuman,
    message,
    messageIndex,
    messageMetadataBySourceId,
    projectMessageActions,
    threadIdForFeedback,
  ]);
  const submitFeedback = useCallback(
    async (sentiment: "liked" | "disliked") => {
      const content =
        typeof message.content === "string" ? message.content : "";
      try {
        await apiFetch("post", "/api/feedback", {
          body: {
            sentiment,
            message_id: message.id ?? null,
            thread_id: threadIdForFeedback,
            content_preview: content.slice(0, 400),
          },
          errorMessage: (f) => `feedback http ${f.status}`,
        });

        toast.success(
          sentiment === "liked"
            ? t.conversation.feedbackThanks
            : t.conversation.feedbackRecorded,
        );
      } catch {
        toast.error(t.conversation.feedbackFailed);
      }
    },
    [message.content, message.id, threadIdForFeedback, t.conversation],
  );

  const forkFromHere = () => {
    if (threadIdForFeedback == null || messageIndex == null) return;
    forkThread.mutate(
      { threadId: threadIdForFeedback, atMessageIndex: messageIndex },
      {
        onSuccess: (result) => {
          toast.success(t.conversation.forkedThread);
          void navigate(`/workspace/realtime/${result.thread_id}`);
        },
        onError: () => toast.error(t.conversation.forkFailed),
      },
    );
  };
  const branchAnchor = useMemo(
    () =>
      !isHuman ? computeBranchAnchor(message.id, branchPrompt) : null,
    [isHuman, message.id, branchPrompt],
  );
  const branchState = useMessageBranches(
    threadIdForFeedback,
    branchAnchor,
    clipboardText,
  );
  const activeCopyText =
    branchState.viewingHistorical && branchState.activeVariant
      ? branchState.activeVariant.content
      : clipboardText;
  const editOrRegenerate = () => {
    if (!isHuman && threadIdForFeedback && branchAnchor && clipboardText.trim()) {
      archiveMessageBranch({
        threadId: threadIdForFeedback,
        anchor: branchAnchor,
        content: clipboardText,
        prompt: branchPrompt ?? undefined,
      });
    }
    window.dispatchEvent(
      new CustomEvent(isHuman ? "echo:edit-message" : "echo:regenerate", {
        detail: isHuman
          ? {
              text: extractTextFromMessage(message),
              threadId: threadIdForFeedback,
            }
          : { threadId: threadIdForFeedback },
      }),
    );
  };
  const additionalActions = (
    <>
      {roomMessageForProjectActions && projectMessageActions ? (
        <CoworkRoomMessageActions
          {...coworkProjectMessageActions}
          message={roomMessageForProjectActions}
          className={cn("min-h-0", projectMessageActions.className)}
        />
      ) : null}
    </>
  );
  const menuActions: MessageMenuAction[] = showMessageActions
    ? [
        {
          id: "quote",
          label: t.conversation.quoteMessage,
          icon: <MessageSquareQuoteIcon />,
          onSelect: () => {
            window.dispatchEvent(new CustomEvent("echo:quote-message", {
              detail: { threadId: threadIdForFeedback, text: clipboardText },
            }));
          },
        },
        ...(allowConversationActions && allowThreadFork && threadIdForFeedback && threadIdForFeedback !== "new" ? [{
          id: "side-question",
          label: actionsCopy.sideQuestion,
          icon: <MessageSquareQuoteIcon />,
          onSelect: () => window.dispatchEvent(new CustomEvent("echo:side-question", { detail: { threadId: threadIdForFeedback, text: window.getSelection()?.toString().trim() || clipboardText } })),
        }] : []),
        {
          id: "copy",
          label: t.clipboard.copyToClipboard,
          icon: <CopyIcon />,
          onSelect: () => {
            void copyTextToClipboard(activeCopyText)
              .then(() => toast.success(t.clipboard.copiedToClipboard))
              .catch(() => toast.error(t.clipboard.failedToCopyToClipboard));
          },
        },
        ...(!isHuman
          ? [
              {
                id: "like",
                label: t.conversation.goodResponse,
                icon: <ThumbsUpIcon />,
                onSelect: () => {
                  void submitFeedback("liked");
                },
              },
              {
                id: "dislike",
                label: t.conversation.badResponse,
                icon: <ThumbsDownIcon />,
                onSelect: () => {
                  void submitFeedback("disliked");
                },
              },
            ]
          : []),
        ...(allowConversationActions &&
        allowThreadFork &&
        threadIdForFeedback != null &&
        messageIndex != null
          ? [
              {
                id: "fork",
                label: t.conversation.forkFromHere,
                icon: <GitForkIcon />,
                onSelect: forkFromHere,
              },
            ]
          : []),
        ...(allowConversationActions && (isHuman ? !isOtherHuman : isLastMessage) ? [{
          id: "edit-or-regenerate",
          label: isHuman
            ? t.conversation.editResend
            : t.conversation.regenerateResponse,
          icon: isHuman ? <PencilIcon /> : <RefreshCwIcon />,
          onSelect: editOrRegenerate,
        }] : []),
      ]
    : [];

  return (
    <MessageContextMenu actions={menuActions} extra={additionalActions}>
      <AIElementMessage
        className={cn("group/conversation-message relative w-full", className)}
        data-testid={isHuman ? "human-message" : undefined}
        from={isHuman && !isOtherHuman ? "user" : "assistant"}
      >
        <MessageContent
          // Human bubbles used to pass `w-fit` here. Combined with the inner
          // AIElementMessageContent's own `w-fit max-w-full min-w-0`, the
          // outer `w-fit` could collapse the flex item's min-width to 0 and
          // push text onto one-character-per-line because the flex item
          // couldn't break in the middle of a 2-char string.
          // Using `max-w-[85%]` instead keeps the right-aligned cap but
          // gives the flex child room to stay on a single horizontal line.
          className={
            isOtherHuman
              ? "max-w-[85%] items-start"
              : isHuman
                ? "max-w-[85%] items-end"
                : "w-full"
          }
          message={message}
          isLoading={isLoading}
          chatFontSize={chatFontSize}
          suppressReasoningPanel={suppressReasoningPanel}
          enableClarificationActions={enableClarificationActions}
          threadId={threadIdForFeedback}
          isOtherHuman={isOtherHuman}
          otherHumanLabel={otherHumanLabel}
          branchOverrideContent={
            branchState.viewingHistorical && branchState.activeVariant
              ? branchState.activeVariant.content
              : null
          }
        />
        {isHuman ? (
          <>
            <HumanMessageDeliveryStatus
              message={message}
              threadId={threadIdForFeedback}
            />
            {humanTimestamp ? (
              <time
                dateTime={humanTimestamp.iso}
                title={humanTimestamp.full}
                className={cn(
                  "mt-0.5 block select-none text-micro leading-4 tabular-nums text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/conversation-message:opacity-100 [@media(hover:none)]:opacity-70",
                  isOtherHuman ? "text-left" : "text-right",
                )}
              >
                {humanTimestamp.short}
              </time>
            ) : null}
          </>
        ) : null}
        {reactionMessageId && allowConversationActions ? (
          <MessageReactionCounts messageId={reactionMessageId} own={!isOtherHuman} />
        ) : null}
        {afterContent}
        {allowConversationActions &&
          !isLoading &&
          isLastMessage &&
          (messageMetadata?.response_state === "interrupted" ||
            messageMetadata?.response_state === "cancelled") && (
            <button
              type="button"
              onClick={editOrRegenerate}
              className="mt-2 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45"
            >
              <RefreshCwIcon className="size-3.5" />
              {t.conversation.regenerateResponse}
            </button>
          )}
        {(showMessageActions || (!isHuman && branchState.hasBranches && !isLoading)) && (
          <div
            data-testid="message-actions"
            className={cn(
              "flex items-center gap-1 text-muted-foreground transition-opacity duration-150 group-hover/conversation-message:opacity-100 group-hover/conversation-message:pointer-events-auto group-focus-within/conversation-message:opacity-100 group-focus-within/conversation-message:pointer-events-auto has-[[data-state=open]]:opacity-100 has-[[data-state=open]]:pointer-events-auto [@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto motion-reduce:transition-none",
              (!isHuman && isLastMessage && assistantIsSettledAnswer) ||
                (!isHuman && branchState.hasBranches)
                ? "opacity-85 pointer-events-auto hover:opacity-100"
                : "opacity-0 pointer-events-none",
              isHuman
                ? "absolute top-full right-0 z-20 mt-1 w-auto justify-end rounded-lg border border-border-subtle/80 bg-background/95 px-1 py-0.5 shadow-sm backdrop-blur-md"
                : "mt-1.5 w-full",
            )}
          >
            {!isHuman && branchState.hasBranches && !isLoading ? (
              <div
                data-testid="message-branch-switcher"
                className="mr-1 inline-flex items-center gap-0.5 rounded-md border border-border-subtle/80 bg-muted/35 px-1 py-0.5 font-mono text-[11px] tabular-nums"
              >
                <button
                  type="button"
                  aria-label="Previous version"
                  onClick={branchState.goPrev}
                  className="hover:text-foreground inline-flex size-5 items-center justify-center rounded transition-colors hover:bg-muted"
                >
                  <ChevronLeftIcon className="size-3" />
                </button>
                <span className="px-1 select-none">
                  {branchState.activeIndex + 1} / {branchState.total}
                </span>
                <button
                  type="button"
                  aria-label="Next version"
                  onClick={branchState.goNext}
                  className="hover:text-foreground inline-flex size-5 items-center justify-center rounded transition-colors hover:bg-muted"
                >
                  <ChevronRightIcon className="size-3" />
                </button>
              </div>
            ) : null}
            {menuActions
              .filter((action) =>
                ["copy", "like", "dislike", "edit-or-regenerate"].includes(action.id),
              )
              .map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={action.onSelect}
                  title={action.label}
                  aria-label={action.label}
                  className="inline-flex size-7 items-center justify-center rounded-md transition-colors hover:bg-muted/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45 [&_svg]:size-3.5 [@media(hover:none)]:hidden"
                >
                  {action.icon}
                </button>
              ))}
            {reactionMessageId && allowConversationActions ? (
              <MessageReactionPicker messageId={reactionMessageId} alignEnd={!isOtherHuman} />
            ) : null}
            {additionalActions}
            <MessageMoreActions
              actions={menuActions}
              label={t.common.more}
              quickActionIds={["copy", "like", "dislike", "edit-or-regenerate"]}
            />
          </div>
        )}
      </AIElementMessage>
    </MessageContextMenu>
  );
});

function MessageContent_({
  className,
  message,
  isLoading = false,
  chatFontSize,
  suppressReasoningPanel = false,
  enableClarificationActions = false,
  threadId: explicitThreadId,
  isOtherHuman = false,
  otherHumanLabel = null,
  branchOverrideContent = null,
}: {
  className?: string;
  message: Message;
  isLoading?: boolean;
  chatFontSize?: "small" | "medium" | "large";
  suppressReasoningPanel?: boolean;
  enableClarificationActions?: boolean;
  threadId?: string | null;
  isOtherHuman?: boolean;
  otherHumanLabel?: string | null;
  branchOverrideContent?: string | null;
}) {
  const rehypePlugins = useRehypeSplitWordsIntoSpans(isLoading);
  const humanMessagePlugins = useHumanMessagePlugins();
  const { locale, t } = useI18n();
  const isHuman = message.type === "human";
  const params = useParams();
  const threadMeta = useContext(ThreadMetaContext);
  const thread_id =
    explicitThreadId ??
    threadMeta?.threadId ??
    params.threadId ??
    params.thread_id;

  // useRehypeSplitWordsIntoSpans now returns the full plugin stack including
  // rehypeRaw and rehypeKatex, so we don't need to add them again.
  const allRehypePlugins = rehypePlugins;

  // MessageList already narrows this prop to the active streaming row. Using
  // it directly avoids subscribing every historical message to delta updates.
  const isCurrentlyStreaming = isLoading;

  const components = useMemo(
    () => ({
      a: RoutedMessageLink,
      img: (props: ImgHTMLAttributes<HTMLImageElement>) => (
        <MessageImage {...props} threadId={thread_id ?? ""} maxWidth="90%" />
      ),
    }),
    [thread_id],
  );

  const rawContent = branchOverrideContent ?? extractContentFromMessage(message);
  const files = useMemo(() => {
    const files = message.additional_kwargs?.files;
    if (!Array.isArray(files) || files.length === 0) {
      if (rawContent.includes("<uploaded_files>")) {
        // If the content contains the <uploaded_files> tag, we return the parsed files from the content for backward compatibility.
        return parseUploadedFiles(rawContent);
      }
      return null;
    }
    return files as FileInMessage[];
  }, [message.additional_kwargs?.files, rawContent]);

  // User messages can carry attachments in additional_kwargs.attachments
  // (research files used to go through .files, but images now ride this
  // separate channel so we can fold them into multimodal content arrays).
  const attachments = useMemo(() => {
    const raw = message.additional_kwargs?.attachments;
    if (!Array.isArray(raw) || raw.length === 0) return null;
    return raw as Array<{
      filename?: string;
      mediaType?: string;
      data_url?: string;
      url?: string;
      artifact_url?: string;
    }>;
  }, [message.additional_kwargs?.attachments]);

  const displayContentState = useMemo(() => {
    if (isHuman) {
      return {
        content: rawContent ? stripUploadedFilesTag(rawContent) : "",
        hadInlineThinking: false,
        thinkingContent: null,
      };
    }
    const source = rawContent ?? "";
    // Streaming fast path: skip the whole protocol-cleaning regex chain for
    // content that contains none of the protocol first-marks (see
    // containsProtocolMarkers). The chain is idempotent, so settled
    // messages and marked streaming content still get the full treatment.
    if (!containsProtocolMarkers(source)) {
      return {
        content: source,
        hadInlineThinking: false,
        thinkingContent: null,
      };
    }
    return splitInlineThinkingDetails(
      stripInternalToolProtocol(
        stripLegacySubagentBudgetPlaceholder(stripInternalTraceDetails(source)),
      ),
    );
  }, [rawContent, isHuman]);
  const contentToDisplay = displayContentState.content;
  const structuredClarification = useMemo(
    () =>
      isHuman ? null : extractClarificationQuestionnaire(contentToDisplay),
    [contentToDisplay, isHuman],
  );
  const visibleContentToDisplay =
    structuredClarification?.visibleContent ?? contentToDisplay;
  // Body typewriter (WorkBuddy-style buffer playback): while this message is
  // actively receiving streamed tokens, play the content back at a smooth
  // tick rate instead of re-rendering markdown on every delta. When the
  // stream ends (`enabled` flips off), the short remaining tail is drained
  // with a bounded delay before the complete source is shown. Guard against
  // the target text
  // shrinking mid-stream (e.g. a draft being replaced): if the buffer ever
  // exceeds the target, fall back to the source text directly.
  const targetIntervalMs = useMemo(
    () => answerPlaybackInterval(visibleContentToDisplay),
    [visibleContentToDisplay],
  );
  const bufferedBody = useStreamingTextBuffer({
    targetText: visibleContentToDisplay,
    enabled: isCurrentlyStreaming,
    resetKey: message.id,
    ...STREAMING_TYPE_PRESETS.finalAnswer,
    targetIntervalMs,
  });
  const renderedBody =
    bufferedBody.length <= visibleContentToDisplay.length
      ? bufferedBody
      : visibleContentToDisplay;
  const messageHasToolCalls =
    !isHuman &&
    Array.isArray((message as { tool_calls?: unknown[] }).tool_calls) &&
    ((message as { tool_calls?: unknown[] }).tool_calls?.length ?? 0) > 0;
  const publicThinkingSummary = useMemo(() => {
    if (isHuman) return null;
    return buildReasoningSummary(message);
  }, [isHuman, message]);
  const hasVisibleBody = Boolean(
    visibleContentToDisplay.trim() ||
    structuredClarification ||
    publicThinkingSummary ||
    (files?.length ?? 0) > 0,
  );
  const responseState = message.additional_kwargs?.response_state;
  const legacyRunStatus = message.additional_kwargs?.run_status;
  const interruptReason = message.additional_kwargs?.interrupt_reason;
  const showInterruptedReceipt =
    responseState === "interrupted" ||
    (legacyRunStatus === "streaming" && hasVisibleBody);
  const showPausedReceipt = responseState === "paused";
  const showCancelledReceipt = responseState === "cancelled";
  const filesList =
    files && files.length > 0 && thread_id ? (
      <RichFilesList files={files} threadId={thread_id} />
    ) : null;

  const attachmentsList = useMemo(() => {
    if (!attachments) return null;
    const images = attachments.filter((att) => {
      const mt = (att.mediaType ?? "").toLowerCase();
      const url = att.data_url ?? att.url ?? att.artifact_url ?? "";
      return mt.startsWith("image/") || url.startsWith("data:image/");
    });
    if (images.length === 0) return null;
    return (
      <div className="mb-2 flex flex-wrap justify-end gap-2">
        {images.map((att, idx) => {
          const src = att.data_url || att.url || att.artifact_url || "";
          if (!src) return null;
          return (
            <MessageImage
              key={`att-${idx}-${att.filename ?? idx}`}
              src={src}
              threadId={thread_id ?? ""}
              alt={att.filename ?? t.message.attachmentFallback}
            />
          );
        })}
      </div>
    );
  }, [attachments, t.message.attachmentFallback, thread_id]);

  // Uploading state: mock AI message shown while files upload
  if (message.additional_kwargs?.element === "task") {
    return (
      <AIElementMessageContent className={className}>
        <Task defaultOpen={false}>
          <TaskTrigger title="">
            <div className="text-muted-foreground flex w-full cursor-default items-center gap-2 text-sm select-none">
              <Loader className="size-4" />
              <span>{visibleContentToDisplay}</span>
            </div>
          </TaskTrigger>
        </Task>
      </AIElementMessageContent>
    );
  }

  // Lightweight task checklist "" auto-mode plan (no approval needed)
  if (isTaskChecklistMessage(message)) {
    const planFromMessage = getChecklistPlanFromMessage(message);
    if (planFromMessage) {
      return (
        <LiveTaskChecklistContent
          className={className}
          planFromMessage={planFromMessage}
        />
      );
    }
  }

  // Execution plan review card "" shown inline when the middleware generates a plan
  if (isExecutionPlanMessage(message) && thread_id) {
    const planFromMessage = getExecutionPlanFromMessage(message);
    if (planFromMessage) {
      return (
        <LiveExecutionPlanContent
          className={className}
          planFromMessage={planFromMessage}
          threadId={thread_id}
        />
      );
    }
  }

  // Compacted history summary turn — collapse raw XML/prose into a clean card.
  if (!isHuman && !isCurrentlyStreaming && isCompactedSummaryMessage(message, rawContent)) {
    const parsedSummary = parseCompactedSummary(rawContent);
    return (
      <AIElementMessageContent className={className}>
        <CompactedSummaryCard
          rawText={rawContent}
          parsed={parsedSummary}
          locale={locale}
        />
      </AIElementMessageContent>
    );
  }

  // Reasoning-only AI message (no main response content yet) "" just show
  // the collapsible thinking panel on its own.
  if (
    !suppressReasoningPanel &&
    !isHuman &&
    publicThinkingSummary &&
    !rawContent
  ) {
    return (
      <AIElementMessageContent className={className}>
        <SegmentedReasoningPanel
          publicThinkingSummary={publicThinkingSummary}
          isLoading={isLoading}
          messageId={message.id}
          rehypePlugins={allRehypePlugins}
          components={components}
          chatFontSize={chatFontSize}
        />
      </AIElementMessageContent>
    );
  }

  // AI message with BOTH reasoning and a final response "" render the
  // thinking panel above the response so users can still drill into the
  // model's chain of thought after the answer arrives. Defaults to
  // collapsed so the thinking trace doesn't dominate the visible
  // response; users click the trigger to expand and review.
  // Thinking: open while streaming, auto-collapse when done
  const segmentedReasoningPanel =
    !suppressReasoningPanel &&
    !isHuman &&
    !messageHasToolCalls &&
    publicThinkingSummary ? (
      <SegmentedReasoningPanel
        publicThinkingSummary={publicThinkingSummary}
        isLoading={isLoading}
        messageId={message.id}
        rehypePlugins={allRehypePlugins}
        components={components}
        chatFontSize={chatFontSize}
      />
    ) : null;
  if (isHuman) {
    const messageResponse = visibleContentToDisplay ? (
      <ProjectCommandContent
        content={visibleContentToDisplay}
        renderBody={(body) => (
          <AIElementMessageResponse
            remarkPlugins={humanMessagePlugins.remarkPlugins}
            rehypePlugins={humanMessagePlugins.rehypePlugins}
            components={components}
          >
            {body}
          </AIElementMessageResponse>
        )}
      />
    ) : null;
    if (isOtherHuman) {
      return (
        <div
          className={cn("mr-auto flex flex-col items-start gap-1.5", className)}
          data-teammate-message="true"
        >
          {otherHumanLabel ? (
            <span className="px-1 text-xs font-medium text-muted-foreground">
              {otherHumanLabel}
            </span>
          ) : null}
          {filesList}
          {attachmentsList}
          {messageResponse && (
            <AIElementMessageContent className="rounded-lg bg-muted/70 px-3.5 py-2.5 text-foreground">
              {messageResponse}
            </AIElementMessageContent>
          )}
        </div>
      );
    }
    return (
      // items-end right-aligns the inner bubble; flex-col keeps files
      // stacked above the message body. Removing the explicit `w-fit` on
      // AIElementMessageContent lets it inherit its own default width
      // behaviour (`w-fit max-w-[85%]` via the .is-user group selector)
      // without compounding with an outer `w-fit` on the wrapper.
      <div className={cn("ml-auto flex flex-col items-end gap-2", className)}>
        {filesList}
        {attachmentsList}
        {messageResponse && (
          <AIElementMessageContent>{messageResponse}</AIElementMessageContent>
        )}
      </div>
    );
  }

  return (
    <AIElementMessageContent className={className}>
      {filesList}
      {attachmentsList}
      <GroundingChip message={message} />
      {segmentedReasoningPanel}
      {visibleContentToDisplay.trim() && (
        <div className="relative">
          <ProjectResultContent content={renderedBody} isLoading={isLoading} renderBody={(body) => (
          <MarkdownContent
            content={body}
            isLoading={isLoading}
            rehypePlugins={allRehypePlugins}
            className={cn(
              "mt-1 mb-2",
              isCurrentlyStreaming && "kimi-streaming-tail",
            )}
            components={components}
            chatFontSize={chatFontSize}
          />
          )} />
        </div>
      )}
      <ClarificationChoiceCard
        content={contentToDisplay}
        active={enableClarificationActions && !isCurrentlyStreaming}
        messageId={message.id}
      />
      {/* Keep the unfinished answer readable while explicitly marking its
          interruption. Legacy persisted streaming messages use this receipt too. */}
      {!isCurrentlyStreaming && showInterruptedReceipt && (
        <div className="mt-2 text-xs leading-5 text-muted-foreground">
          {typeof interruptReason === "string" && interruptReason.trim()
            ? messageActionsCopy(locale).interruptedWithReason(
                t.conversation.interruptedMessage,
                interruptReason,
              )
            : t.conversation.interruptedMessage}
        </div>
      )}
      {!isCurrentlyStreaming && showPausedReceipt && (
        <div className="mt-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs leading-5 text-muted-foreground">
          {typeof interruptReason === "string" && interruptReason.trim()
            ? messageActionsCopy(locale).pausedWithReason(
                t.conversation.pausedMessage,
                interruptReason,
              )
            : t.conversation.pausedMessage}
        </div>
      )}
      {!isCurrentlyStreaming && showCancelledReceipt && (
        <div className="mt-2 text-xs leading-5 text-muted-foreground">
          {t.conversation.cancelledMessage}
        </div>
      )}
    </AIElementMessageContent>
  );
}

const MessageContent = memo(MessageContent_);
