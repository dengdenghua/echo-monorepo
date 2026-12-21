import { useContext, useEffect, useRef } from "react";
import { toast } from "sonner";

import { useThreadChat } from "@/components/workspace/chats";
import { useThreadSettings } from "@/core/settings";
import { I18nContext } from "@/core/i18n/context";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { AgentThreadState } from "@/core/threads";
import type { PromptInputMessage } from "@/core/uploads";
import { extractTextFromMessage } from "@/core/messages/utils";
import { requiresDirectApproval } from "@/core/messages/quick-reply";
import { approvalNotice } from "@/core/messages/report-retry";
import {
  archiveMessageBranch,
  computeBranchAnchor,
  getSlotBranches,
  selectMessageBranch,
} from "@/core/threads/message-branches";
import { ADOPT_COMPARE_WINNER_EVENT } from "@/components/workspace/realtime/split-compare-dialog";
import { swallow } from "@/core/utils/log";
import { isString, nullable, objectOf, optional } from "@/core/utils/guards";

export function useRegenerateHandler(
  thread: BaseStream<AgentThreadState>,
  sendMessage: (threadId: string, message: PromptInputMessage) => void,
  threadId: string,
  retryFailedTask?: () => void,
) {
  const i18n = useContext(I18nContext);
  const errorFallbackRef = useRef<string>("Failed to stop the active turn");
  errorFallbackRef.current =
    i18n?.t.common.error ?? "Failed to stop the active turn";
  const threadRef = useRef(thread);
  const regeneratingRef = useRef(false);
  useEffect(() => {
    threadRef.current = thread;
  }, [thread]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { threadId?: string | null }
        | undefined;
      if (detail && detail.threadId && detail.threadId !== threadId) {
        return;
      }
      if (regeneratingRef.current) return;
      const currentThread = threadRef.current;
      if (!currentThread.isLoading && retryFailedTask) {
        retryFailedTask();
        return;
      }
      const lastHumanIndex = currentThread.messages.reduce(
        (acc, msg, idx) => (msg.type === "human" ? idx : acc),
        -1,
      );
      const lastHuman =
        lastHumanIndex >= 0 ? currentThread.messages[lastHumanIndex] : undefined;
      if (!lastHuman) return;
      const text = extractTextFromMessage(lastHuman);
      // Regeneration starts a new turn. Do not stop the current task or
      // carry an old write, refocus or import approval into another turn.
      if (requiresDirectApproval(text)) {
        toast.info(approvalNotice(!!i18n?.locale.startsWith("zh")));
        return;
      }
      if (text) {
        const lastAiAfterHuman = currentThread.messages
          .slice(lastHumanIndex + 1)
          .filter((m) => m.type === "ai")
          .at(-1);
        const priorAiText = lastAiAfterHuman
          ? extractTextFromMessage(lastAiAfterHuman).trim()
          : "";
        if (priorAiText) {
          const anchor = computeBranchAnchor(lastAiAfterHuman?.id, text);
          if (anchor) {
            archiveMessageBranch({
              threadId,
              anchor,
              content: priorAiText,
              prompt: text,
            });
          }
        }
        // A realtime stop is asynchronous and may be rejected by the active
        // worker. Wait for its acknowledgement before regenerating so the new
        // message cannot race the still-running turn.
        regeneratingRef.current = true;
        void (async () => {
          try {
            if (currentThread.isLoading) {
              await currentThread.stop();
            }
            sendMessage(threadId, { text, files: [] });
          } catch (error) {
            swallow(error, "regenerate-after-stop");
            const message =
              error instanceof Error && error.message.trim()
                ? error.message
                : errorFallbackRef.current;
            toast.error(message);
          } finally {
            regeneratingRef.current = false;
          }
        })();
      }
    };
    window.addEventListener("echo:regenerate", handler);
    return () => window.removeEventListener("echo:regenerate", handler);
  }, [sendMessage, threadId, retryFailedTask, i18n]);
}

export function usePlanActionHandler(
  sendMessage: (
    threadId: string,
    message: PromptInputMessage,
    ...args: unknown[]
  ) => void,
  threadId: string,
) {
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | {
            text: string;
            additionalKwargs: Record<string, unknown>;
          }
        | undefined;
      if (typeof detail?.text === "string" && !requiresDirectApproval(detail.text)) {
        void sendMessage(
          threadId,
          { text: detail.text, files: [] },
          undefined,
          { additionalKwargs: detail.additionalKwargs },
        );
      }
    };
    window.addEventListener("echo:plan-action", handler);
    return () => window.removeEventListener("echo:plan-action", handler);
  }, [sendMessage, threadId]);
}

const isCompareWinner = objectOf({
  threadId: optional(nullable(isString)),
  sourceMessageId: optional(nullable(isString)),
  prompt: isString,
  answer: isString,
  modelLabel: optional(isString),
});

export function useAdoptCompareWinnerHandler(
  thread: BaseStream<AgentThreadState>,
  threadId: string,
) {
  const threadRef = useRef(thread);
  useEffect(() => {
    threadRef.current = thread;
  }, [thread]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : null;
      if (!isCompareWinner(detail)) return;
      if (detail.threadId && detail.threadId !== threadId) return;
      const answer = detail.answer?.trim();
      if (!answer) return;

      const messages = threadRef.current.messages;
      const lastHumanIndex = messages.reduce(
        (acc, msg, idx) => (msg.type === "human" ? idx : acc),
        -1,
      );
      if (lastHumanIndex < 0) return;
      const lastHuman = messages[lastHumanIndex];
      const promptText = lastHuman ? extractTextFromMessage(lastHuman).trim() : "";
      // A different question belongs in the composer, never in the old answer slot.
      if (!promptText || detail.prompt?.trim() !== promptText) return;
      const lastAiAfterHuman = messages
        .slice(lastHumanIndex + 1)
        .filter((m) => m.type === "ai")
        .at(-1);
      if (!lastAiAfterHuman?.id || threadRef.current.isLoading) return;
      if (detail.sourceMessageId !== undefined && detail.sourceMessageId !== lastAiAfterHuman.id) {
        return;
      }

      const anchor = computeBranchAnchor(lastAiAfterHuman.id, promptText);
      if (!anchor) return;

      const priorAiText = extractTextFromMessage(lastAiAfterHuman).trim();
      if (priorAiText && answer === priorAiText) {
        const slot = getSlotBranches(threadId, anchor);
        const visibleCount = slot.archived.filter(
          (v) => v.content.trim() !== priorAiText,
        ).length;
        selectMessageBranch(threadId, anchor, visibleCount);
        event.preventDefault();
        return;
      }

      archiveMessageBranch({
        threadId,
        anchor,
        content: answer,
        model: detail.modelLabel ?? null,
        prompt: promptText,
      });
      const slot = getSlotBranches(threadId, anchor);
      const visibleArchived = slot.archived.filter(
        (v) => v.content.trim() !== priorAiText,
      );
      const winnerIdx = visibleArchived.findIndex(
        (v) => v.content.trim() === answer,
      );
      if (winnerIdx >= 0) {
        selectMessageBranch(threadId, anchor, winnerIdx);
        event.preventDefault();
        // The persisted server transcript still contains the original model response.
        window.dispatchEvent(new CustomEvent("echo:quote-message", {
          detail: { threadId, text: answer },
        }));
      }
    };
    window.addEventListener(ADOPT_COMPARE_WINNER_EVENT, handler);
    return () =>
      window.removeEventListener(ADOPT_COMPARE_WINNER_EVENT, handler);
  }, [threadId]);
}

export function useThreadPageBase() {
  const { threadId, isNewThread, setIsNewThread, isMock } = useThreadChat();
  const [settings, setSettings] = useThreadSettings(threadId);

  return {
    threadId,
    isNewThread,
    setIsNewThread,
    isMock,
    settings,
    setSettings,
  };
}
