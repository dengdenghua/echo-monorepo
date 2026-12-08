import {
  useEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import { useEvent } from "@/core/events/event-bus";
import {
  isBackgroundResumeMessageId,
  isBackgroundResumePrompt,
} from "@/core/threads/background-resume";
import {
  parseComposerDraft,
  serializeComposerDraft,
} from "@/core/threads/composer-capability-refs";
import type { ChatInputBoxProps } from "../chat-input-box";

export interface UseComposerEventsParams {
  threadId: string | undefined;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean | undefined;
  readyForMutations: boolean;
  allowAgentModes: boolean;
  onModeChange: ChatInputBoxProps["onModeChange"];
  onSubmit: ChatInputBoxProps["onSubmit"];
  setResearchConfigOpen: Dispatch<SetStateAction<boolean>>;
}

/**
 * Handles window & event-bus composer dispatches: mention insertion,
 * interactive card submit/recovery, deep-research start, and failed-send
 * draft restoration.
 */
export function useComposerEvents({
  threadId,
  draft,
  setDraft,
  textareaRef,
  disabled,
  readyForMutations,
  allowAgentModes,
  onModeChange,
  onSubmit,
  setResearchConfigOpen,
}: UseComposerEventsParams) {
  useEvent("composer:insert-mention", ({ text, submit }) => {
    let next = "";
    setDraft((cur) => {
      const p = parseComposerDraft(cur);
      next = p.body?.trimEnd() ? `${p.body.trimEnd()} ${text} ` : `${text} `;
      return serializeComposerDraft({ ...p, body: next });
    });
    window.setTimeout(() => {
      if (submit && next.trim()) {
        onSubmit?.({ text: next.trim() });
        return;
      }
      textareaRef.current?.focus();
      const len = textareaRef.current?.value.length ?? 0;
      textareaRef.current?.setSelectionRange(len, len);
    }, 10);
  });

  const cardDrafts = useRef(
    new Map<string, { threadId: string; original: string; recovery: string }>(),
  );
  useEffect(() => {
    cardDrafts.current.clear();
  }, [threadId]);

  useEvent(
    "composer:request-settled",
    ({ threadId: target, clientMessageId, result }) => {
      const saved = cardDrafts.current.get(clientMessageId);
      cardDrafts.current.delete(clientMessageId);
      if (
        result === "confirmed" &&
        saved &&
        target === threadId &&
        saved.threadId === threadId
      ) {
        setDraft((current) =>
          current === saved.recovery ? saved.original : current,
        );
      }
    },
  );

  useEvent("composer:submit-request", (request) => {
    if (request.threadId !== threadId) return;
    // Retain the existing draft and attachments. A card action submits only
    // its own text and keeps it recoverable until a server receipt arrives.
    const original = draft;
    const parsed = parseComposerDraft(original);
    const recovery = serializeComposerDraft({
      ...parsed,
      body: parsed.body.trimEnd().endsWith(request.text)
        ? parsed.body
        : [parsed.body, request.text].filter(Boolean).join("\n\n"),
    });
    cardDrafts.current.set(request.clientMessageId, {
      threadId: request.threadId,
      original,
      recovery,
    });
    setDraft(recovery);
    if (disabled || !readyForMutations || !onSubmit) {
      request.onResult("failed");
      return;
    }
    try {
      if (
        onSubmit({
          text: request.text,
          clientMessageId: request.clientMessageId,
        }) === false
      ) {
        request.onResult("failed");
      }
    } catch {
      request.onResult("failed");
    }
  });

  useEffect(() => {
    const handler = (
      event: CustomEvent<{
        threadId?: string | null;
        topic?: string | null;
        text?: string | null;
      }>,
    ) => {
      const detail = event.detail;
      if (detail?.threadId && threadId && detail.threadId !== threadId) {
        return;
      }
      const nextDraft = (detail?.topic ?? detail?.text ?? "").trim();
      if (!nextDraft) return;
      setDraft(nextDraft);
      if (!allowAgentModes) {
        setTimeout(() => textareaRef.current?.focus(), 0);
        return;
      }
      setResearchConfigOpen(true);
      onModeChange?.("deep");
      setTimeout(() => textareaRef.current?.focus(), 0);
    };
    window.addEventListener(
      "echo:start-deep-research",
      handler as EventListener,
    );
    return () => {
      window.removeEventListener(
        "echo:start-deep-research",
        handler as EventListener,
      );
    };
  }, [allowAgentModes, onModeChange, setDraft, setResearchConfigOpen, textareaRef, threadId]);

  // A failed send hands the text back (the draft was cleared
  // optimistically on submit). Restore only when the box is still
  // empty — if the user already started retyping, theirs wins.
  useEffect(() => {
    const handler = (
      event: CustomEvent<{
        threadId?: string | null;
        text?: string | null;
        clientMessageId?: string | null;
      }>,
    ) => {
      const detail = event.detail;
      if (detail?.threadId && threadId && detail.threadId !== threadId) {
        return;
      }
      const lostText = detail?.text ?? "";
      if (
        !lostText ||
        isBackgroundResumeMessageId(detail?.clientMessageId) ||
        isBackgroundResumePrompt(lostText)
      ) {
        return;
      }
      setDraft((current) => (current.trim() ? current : lostText));
      setTimeout(() => textareaRef.current?.focus(), 0);
    };
    window.addEventListener("echo:send-failed", handler as EventListener);
    return () => {
      window.removeEventListener(
        "echo:send-failed",
        handler as EventListener,
      );
    };
  }, [setDraft, textareaRef, threadId]);
}
