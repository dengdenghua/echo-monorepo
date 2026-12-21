import { objectLike } from "@/core/utils/guards";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import { currentActorScope } from "@/core/auth/api";
import {
  loadComposerDraft,
  saveComposerDraft,
} from "@/core/threads/composer-draft";

export interface ComposerThreadScope {
  threadId: string | undefined;
  generation: number;
  actorScope: string;
}

/**
 * Per-thread draft and message-quote persistence with flush-on-switch/unload.
 */
export function useComposerDraft({
  threadId,
  draftStorageKey,
  defaultValue,
  textareaRef,
}: {
  threadId: string | undefined;
  draftStorageKey: string | undefined;
  defaultValue: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const composerThreadScopeRef = useRef<ComposerThreadScope>({
    threadId,
    generation: 0,
    actorScope: currentActorScope(),
  });
  useLayoutEffect(() => {
    if (Object.is(composerThreadScopeRef.current.threadId, threadId)) return;
    const previous = composerThreadScopeRef.current;
    composerThreadScopeRef.current = {
      ...previous,
      threadId,
      generation: previous.generation + 1,
    };
  }, [threadId]);

  const [draft, setDraft] = useState(
    () =>
      defaultValue ||
      (loadComposerDraft(
        draftStorageKey,
        composerThreadScopeRef.current.actorScope,
      ) ??
        ""),
  );
  const quoteStorageKey = `quote:${draftStorageKey ?? "__new__"}`;
  const [quoteState, setQuoteState] = useState(() => ({
    key: quoteStorageKey,
    text:
      loadComposerDraft(
        quoteStorageKey,
        composerThreadScopeRef.current.actorScope,
      ) ?? "",
  }));
  const quoteText =
    quoteState.key === quoteStorageKey
      ? quoteState.text
      : (loadComposerDraft(
          quoteStorageKey,
          composerThreadScopeRef.current.actorScope,
        ) ?? "");

  const setQuoteText = useCallback(
    (text: string) => {
      saveComposerDraft(
        quoteStorageKey,
        text,
        composerThreadScopeRef.current.actorScope,
      );
      setQuoteState({ key: quoteStorageKey, text });
    },
    [quoteStorageKey],
  );

  const prevDraftThreadRef = useRef(draftStorageKey);
  useLayoutEffect(() => {
    if (prevDraftThreadRef.current === draftStorageKey) return;
    saveComposerDraft(
      prevDraftThreadRef.current,
      draft,
      composerThreadScopeRef.current.actorScope,
    );
    prevDraftThreadRef.current = draftStorageKey;
    setDraft(
      loadComposerDraft(
        draftStorageKey,
        composerThreadScopeRef.current.actorScope,
      ) ?? "",
    );
  }, [draft, draftStorageKey]);

  useEffect(() => {
    const timer = setTimeout(
      () =>
        saveComposerDraft(
          draftStorageKey,
          draft,
          composerThreadScopeRef.current.actorScope,
        ),
      300,
    );
    return () => clearTimeout(timer);
  }, [draftStorageKey, draft]);

  const committedDraftRef = useRef({ threadId: draftStorageKey, draft });
  useLayoutEffect(() => {
    committedDraftRef.current = { threadId: draftStorageKey, draft };
  }, [draftStorageKey, draft]);

  useEffect(() => {
    const flush = () => {
      const current = committedDraftRef.current;
      saveComposerDraft(
        current.threadId,
        current.draft,
        composerThreadScopeRef.current.actorScope,
      );
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  useEffect(() => {
    let focusTimer: ReturnType<typeof setTimeout> | undefined;
    const quote = (event: Event) => {
      const request =
        event instanceof CustomEvent ? objectLike(event.detail) : undefined;
      if (!request) return;
      if (
        !threadId ||
        request.threadId !== threadId ||
        typeof request.text !== "string" ||
        !request.text.trim()
      ) {
        return;
      }
      setQuoteText(request.text.trim());
      event.preventDefault();
      clearTimeout(focusTimer);
      focusTimer = setTimeout(() => textareaRef.current?.focus(), 0);
    };
    window.addEventListener("echo:quote-message", quote);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener("echo:quote-message", quote);
    };
  }, [threadId, setQuoteText, textareaRef]);

  return { composerThreadScopeRef, draft, setDraft, quoteText, setQuoteText };
}
