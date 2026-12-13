import { useContext, useEffect, useRef } from "react";
import { toast } from "sonner";

import { useThreadChat } from "@/components/workspace/chats";
import { useThreadSettings } from "@/core/settings";
import { I18nContext } from "@/core/i18n/context";
import type { BaseStream } from "@/core/api/use-stream-types";
import type { AgentThreadState } from "@/core/threads";
import type { PromptInputMessage } from "@/core/uploads";
import { extractTextFromMessage } from "@/core/messages/utils";
import {
  archiveMessageBranch,
  computeBranchAnchor,
} from "@/core/threads/message-branches";
import { swallow } from "@/core/utils/log";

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
  }, [sendMessage, threadId, retryFailedTask]);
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
      if (detail) {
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
