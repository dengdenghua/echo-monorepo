import { AlertTriangleIcon, Loader2Icon, XCircleIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { toast } from "sonner";

import { ConversationScrollButton } from "@/components/ai-elements/conversation";
import type { Translations } from "@/core/i18n/locales/types";
import { cn } from "@/lib/utils";

import type { LiveToolEvent } from "../live-tool-timeline";
import { PublicThinkingStatus } from "../public-thinking-status";
import { extractAuthSetupEngine, ModelSetupActions } from "./model-setup-actions";
import type { StructuredFailure } from "./message-list-failure";
import {
  isSettledAssistantAnswer,
  type MessageGroup as CoreMessageGroup,
} from "@/core/messages/utils";

type StreamVitals = ComponentProps<typeof PublicThinkingStatus>["vitals"];

export function MessageListPendingStatusFrame({
  isLoading,
  liveToolEvents,
  hasStreamingMessage,
  vitals,
  indent = false,
}: {
  isLoading: boolean;
  liveToolEvents: LiveToolEvent[];
  hasStreamingMessage: boolean;
  vitals: StreamVitals;
  indent?: boolean;
}) {
  const status = (
    <PublicThinkingStatus
      isLoading={isLoading}
      liveToolEvents={liveToolEvents}
      hasStreamingMessage={hasStreamingMessage}
      vitals={vitals}
      className="ml-0"
      renderAnnouncement={false}
    />
  );
  if (!indent) return status;
  return (
    <div className="ml-11" data-testid="assistant-continuation-activity">
      {status}
    </div>
  );
}

export function MessageListBottomSafeArea({
  paddingBottom,
}: {
  paddingBottom: number;
}) {
  return (
    <div
      aria-hidden="true"
      data-clearance-mode="composer-overlap-only"
      data-testid="conversation-bottom-safe-area"
      style={{
        // Keep the scroll viewport itself fixed so historical turns never
        // move when streamed text grows. The content already contributes
        // a 28px flex gap before this node and the overlay contributes a
        // 32px transparent fade above its input card. Reserve only the
        // remaining opaque composer overlap plus a small safety margin.
        // The old full composer height + 56px created a second, visible
        // window of empty space below short answers.
        // `paddingBottom` is only a fallback for standalone/test renders.
        // Once ChatPageLayout publishes the measured composer height, use
        // it directly. Treating the fallback as a permanent minimum left
        // a visible empty strip whenever the compact composer was shorter
        // than the old 160px estimate.
        height: `max(0px, calc(var(--chat-input-overlay-height, ${paddingBottom}px) - 52px))`,
      }}
    />
  );
}

export function MessageListScrollButton({
  contentFingerprint,
  t,
}: {
  contentFingerprint: string;
  t: Translations;
}) {
  return (
    <ConversationScrollButton
      activityKey={contentFingerprint}
      activityLabel={t.message.newUpdates}
      aria-label={t.message.backToLatest}
      title={t.message.backToLatest}
      className="right-auto -translate-x-1/2"
      style={{
        // Keep the affordance centered in the reading surface above the
        // absolutely-positioned composer, avoiding overlap with wide tables
        // and compact utility bars.
        bottom: "calc(var(--chat-input-overlay-height, 148px) + 14px)",
        left: "calc(50% - var(--chat-controls-right-inset, 0px) / 2)",
      }}
    >
      {t.message.latest}
    </ConversationScrollButton>
  );
}

export function isHistoricalGroupFailureResolved(
  index: number,
  groupedMessages: readonly CoreMessageGroup[],
): boolean {
  let sawLaterHumanTurn = false;
  for (
    let laterIndex = index + 1;
    laterIndex < groupedMessages.length;
    laterIndex += 1
  ) {
    const laterGroup = groupedMessages[laterIndex];
    if (!laterGroup) continue;
    if (laterGroup.type === "human") {
      sawLaterHumanTurn = true;
      continue;
    }
    if (
      sawLaterHumanTurn &&
      laterGroup.type === "assistant" &&
      laterGroup.messages.some((message) => isSettledAssistantAnswer(message))
    ) {
      return true;
    }
  }
  return false;
}

export function analyzeTurnGroupVisibility(
  groupIndexes: readonly number[],
  groupedMessages: readonly CoreMessageGroup[],
  hasSubagentCluster: boolean,
  showSenderName: boolean,
) {
  const hiddenTeamExecutionIndexes = new Set<number>();
  const hasVisibleAssistantPredecessor = new Set<number>();
  let sawVisibleAssistantGroup = false;
  for (const groupIndex of groupIndexes) {
    const group = groupedMessages[groupIndex];
    if (!group) continue;
    const hideTeamExecutionProjection = Boolean(
      showSenderName &&
        hasSubagentCluster &&
        group.type === "assistant:processing",
    );
    if (hideTeamExecutionProjection) {
      hiddenTeamExecutionIndexes.add(groupIndex);
      continue;
    }
    if (
      group.type !== "assistant" &&
      group.type !== "assistant:processing"
    ) {
      continue;
    }
    if (sawVisibleAssistantGroup) {
      hasVisibleAssistantPredecessor.add(groupIndex);
    }
    sawVisibleAssistantGroup = true;
  }
  return { hiddenTeamExecutionIndexes, hasVisibleAssistantPredecessor };
}

export function MessageListErrorBanner({
  t,
  isWarningFailure,
  failureHeaderText,
  isNetworkError,
  failedCompletedFileCount,
  errorBannerText,
  failureReceipt,
  onAuthorizeNetwork,
  authorizingNetworkTier,
  showConversationActivity,
  noModelFailure,
  fallbackRetryPrompt,
  onRetryTask,
  latestOutboundDeliveryFailed,
}: {
  t: Translations;
  isWarningFailure: boolean;
  failureHeaderText: string;
  isNetworkError: boolean;
  failedCompletedFileCount: number;
  errorBannerText: string;
  failureReceipt: (StructuredFailure & { kind?: string }) | null;
  onAuthorizeNetwork?: (tier: "common" | "full") => void;
  authorizingNetworkTier: "common" | "full" | null;
  showConversationActivity: boolean;
  noModelFailure: boolean;
  fallbackRetryPrompt?: string | null;
  onRetryTask?: (prompt: string) => void;
  latestOutboundDeliveryFailed: boolean;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-[var(--shadow-xs)]",
        isWarningFailure
          ? "border-warning/30/70 bg-warning/5 text-warning dark:border-warning/50"
          : "border-destructive/25 bg-destructive/8 text-destructive dark:border-destructive/35 dark:bg-destructive/12",
      )}
    >
      {isWarningFailure ? (
        <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" />
      ) : (
        <XCircleIcon className="mt-0.5 size-4 shrink-0" />
      )}
      <div className="min-w-0 flex-1 leading-6">
        <div className="mb-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          <span>{failureHeaderText}</span>
          {!isNetworkError && failedCompletedFileCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-background/60 px-2 py-0.5 text-xs font-normal text-foreground">
              {t.message.completedChanges} · {failedCompletedFileCount}
            </span>
          )}
        </div>
        {!isNetworkError && (
          <div className="text-sm opacity-80">{errorBannerText}</div>
        )}
        {failureReceipt?.kind === "environment" && onAuthorizeNetwork && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onAuthorizeNetwork("common")}
              disabled={
                authorizingNetworkTier !== null || showConversationActivity
              }
              aria-busy={authorizingNetworkTier === "common"}
              className="inline-flex items-center gap-1.5 rounded-md border border-warning/80 bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning transition-colors hover:bg-warning/20 disabled:cursor-wait disabled:opacity-70 dark:border-warning/60 dark:hover:bg-warning/70"
            >
              {authorizingNetworkTier === "common" ? (
                <Loader2Icon
                  className="size-3 animate-spin"
                  aria-hidden="true"
                />
              ) : null}
              {t.streaming.environmentBlockedAuthorizeCommon}
            </button>
            <button
              type="button"
              onClick={() => onAuthorizeNetwork("full")}
              disabled={
                authorizingNetworkTier !== null || showConversationActivity
              }
              aria-busy={authorizingNetworkTier === "full"}
              className="inline-flex items-center gap-1.5 rounded-md border border-warning/40 px-2.5 py-1 text-xs font-medium text-warning/90 transition-colors hover:bg-warning/10 disabled:cursor-wait disabled:opacity-70 dark:border-warning/50"
            >
              {authorizingNetworkTier === "full" ? (
                <Loader2Icon
                  className="size-3 animate-spin"
                  aria-hidden="true"
                />
              ) : null}
              {t.streaming.environmentBlockedAuthorizeFull}
            </button>
          </div>
        )}
        {(failureReceipt?.kind === "auth" ||
          failureReceipt?.kind === "quota-exhausted" ||
          failureReceipt?.kind === "rate-limit" ||
          noModelFailure) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <ModelSetupActions
              noModel={noModelFailure}
              quota={failureReceipt?.kind === "quota-exhausted"}
              authEngine={
                failureReceipt?.kind === "auth"
                  ? extractAuthSetupEngine(failureReceipt)
                  : null
              }
            />
            {(failureReceipt?.kind === "rate-limit" ||
              failureReceipt?.kind === "auth") &&
              fallbackRetryPrompt &&
              onRetryTask &&
              !latestOutboundDeliveryFailed && (
                <button
                  type="button"
                  onClick={() => onRetryTask(fallbackRetryPrompt)}
                  disabled={showConversationActivity}
                  aria-busy={showConversationActivity}
                  className="inline-flex items-center gap-1.5 rounded-md border border-warning/40 px-2.5 py-1 text-xs font-medium text-warning/90 transition-colors hover:bg-warning/10 disabled:cursor-wait disabled:opacity-70 dark:border-warning/50"
                >
                  {showConversationActivity ? (
                    <Loader2Icon
                      className="size-3 animate-spin"
                      aria-hidden="true"
                    />
                  ) : null}
                  {showConversationActivity
                    ? t.message.retryingTask
                    : t.message.retryTask}
                </button>
              )}
          </div>
        )}
        {(failureReceipt?.kind === "capability" ||
          failureReceipt?.kind === "network" ||
          failureReceipt?.kind === "error") &&
          !noModelFailure &&
          fallbackRetryPrompt &&
          onRetryTask &&
          !latestOutboundDeliveryFailed && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => onRetryTask(fallbackRetryPrompt)}
                disabled={showConversationActivity}
                aria-busy={showConversationActivity}
                title={t.message.retryTaskHint}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-wait disabled:opacity-70",
                  isWarningFailure
                    ? "border-warning/80 bg-warning/10 text-warning hover:bg-warning/20 dark:border-warning/60"
                    : "border-destructive/40 bg-destructive/8 text-destructive hover:border-destructive/55 hover:bg-destructive/15 dark:border-destructive/50",
                )}
              >
                {showConversationActivity ? (
                  <Loader2Icon
                    className="size-3 animate-spin"
                    aria-hidden="true"
                  />
                ) : null}
                {showConversationActivity
                  ? t.message.retryingTask
                  : t.message.retryTask}
              </button>
            </div>
          )}
      </div>
    </div>
  );
}

export function MessageListActivityOverlays({
  t,
  hasError,
  showStallHint,
  showTimeoutWarning,
  loadingAgeMs,
  isStopping,
  onStop,
  fallbackStop,
}: {
  t: Translations;
  hasError: boolean;
  showStallHint: boolean;
  showTimeoutWarning: boolean;
  loadingAgeMs: number;
  isStopping: boolean;
  onStop?: () => void | Promise<void>;
  fallbackStop?: () => void | Promise<void>;
}) {
  if (hasError) return null;
  return (
    <>
      {showStallHint && (
        <div
          role="status"
          aria-live="polite"
          className="absolute top-4 left-[50%] z-10 -translate-x-1/2 flex items-center gap-2 rounded-lg border border-border-default bg-muted/80 px-3 py-1.5 text-xs text-muted-foreground shadow-[var(--shadow-xs)]"
        >
          <Loader2Icon className="size-3.5 shrink-0 animate-spin" />
          <span>{t.message.stallHint(Math.floor(loadingAgeMs / 1000))}</span>
        </div>
      )}

      {showTimeoutWarning && (
        <div
          role="status"
          aria-live="polite"
          className="absolute top-4 left-[50%] z-10 -translate-x-1/2 flex items-center gap-3 rounded-lg border border-warning/70 bg-warning/5 px-4 py-2 text-xs text-warning shadow-[var(--shadow-xs)] dark:border-warning/50"
        >
          <AlertTriangleIcon className="size-4 shrink-0 text-warning" />
          <span>
            {t.message.timeoutWarning(Math.floor(loadingAgeMs / 1000))}
          </span>
          <button
            type="button"
            disabled={isStopping}
            aria-busy={isStopping}
            onClick={() => {
              // The main page supplies its unified interrupt + durable-pause
              // controller. Standalone MessageList consumers fall back to the
              // stream stop method and still surface a rejected interrupt.
              void Promise.resolve()
                .then(onStop ?? fallbackStop)
                .catch(() => toast.error(t.chatPage.stopFailed));
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-warning/80 px-2 py-1 text-xs font-medium text-warning transition-colors hover:bg-warning/10 disabled:cursor-wait disabled:opacity-70 dark:border-warning/60 dark:hover:bg-warning/70"
          >
            {isStopping ? (
              <Loader2Icon className="size-3 animate-spin" aria-hidden="true" />
            ) : null}
            {isStopping ? t.chatInputBox.stopping : t.common.stop}
          </button>
        </div>
      )}
    </>
  );
}
