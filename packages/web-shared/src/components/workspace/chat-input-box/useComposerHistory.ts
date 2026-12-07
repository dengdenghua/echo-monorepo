import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";

import { currentActorScope } from "@/core/auth/api";
import { swallow } from "@/core/utils/log";

const MAX_HISTORY_ITEMS = 50;

function historyStorageKey(threadId: string | undefined, actorScope: string): string {
  return `echo:composer-history:${actorScope}:${threadId?.trim() || "__new__"}`;
}

function readHistory(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage?.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(-MAX_HISTORY_ITEMS);
  } catch (error) {
    swallow(error);
    return [];
  }
}

function writeHistory(key: string, items: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage?.setItem(key, JSON.stringify(items.slice(-MAX_HISTORY_ITEMS)));
  } catch (error) {
    swallow(error);
  }
}

/**
 * Terminal-style ArrowUp/ArrowDown sent-prompt recall with unsent-draft preservation.
 */
export function useComposerHistory(threadId?: string) {
  const actorScope = currentActorScope();
  const storageKey = historyStorageKey(threadId, actorScope);
  const itemsRef = useRef<string[]>(readHistory(storageKey));
  const cursorRef = useRef<number>(-1);
  const unsentDraftRef = useRef<string>("");
  const prevKeyRef = useRef<string>(storageKey);

  useEffect(() => {
    if (prevKeyRef.current === storageKey) return;
    prevKeyRef.current = storageKey;
    itemsRef.current = readHistory(storageKey);
    cursorRef.current = -1;
    unsentDraftRef.current = "";
  }, [storageKey]);

  const recordHistory = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      cursorRef.current = -1;
      unsentDraftRef.current = "";
      if (!trimmed) return;
      const prev = itemsRef.current;
      if (prev[prev.length - 1] === trimmed) return;
      const next = [...prev, trimmed].slice(-MAX_HISTORY_ITEMS);
      itemsRef.current = next;
      writeHistory(storageKey, next);
    },
    [storageKey],
  );

  const resetHistoryCursor = useCallback(() => {
    cursorRef.current = -1;
  }, []);

  const handleHistoryKeyDown = useCallback(
    (
      e: KeyboardEvent<HTMLTextAreaElement>,
      textarea: HTMLTextAreaElement | null,
      visibleDraft: string,
      setVisibleDraft: (body: string) => void,
      isMenuOpen: boolean,
    ): boolean => {
      if (isMenuOpen || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) {
        return false;
      }
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") {
        return false;
      }
      const start = textarea?.selectionStart ?? visibleDraft.length;
      const end = textarea?.selectionEnd ?? start;
      if (start !== end) return false;

      const items = itemsRef.current;
      if (e.key === "ArrowUp") {
        if (items.length === 0) return false;
        const onFirstLine = !visibleDraft.slice(0, start).includes("\n");
        if (!onFirstLine) return false;
        e.preventDefault();
        if (cursorRef.current === -1) {
          unsentDraftRef.current = visibleDraft;
          cursorRef.current = items.length - 1;
        } else if (cursorRef.current > 0) {
          cursorRef.current -= 1;
        }
        const nextText = items[cursorRef.current] ?? "";
        setVisibleDraft(nextText);
        window.setTimeout(() => {
          textarea?.setSelectionRange(nextText.length, nextText.length);
        }, 0);
        return true;
      }

      if (cursorRef.current === -1) return false;
      const onLastLine = !visibleDraft.slice(end).includes("\n");
      if (!onLastLine) return false;
      e.preventDefault();
      let nextText: string;
      if (cursorRef.current < items.length - 1) {
        cursorRef.current += 1;
        nextText = items[cursorRef.current] ?? "";
      } else {
        cursorRef.current = -1;
        nextText = unsentDraftRef.current;
      }
      setVisibleDraft(nextText);
      window.setTimeout(() => {
        textarea?.setSelectionRange(nextText.length, nextText.length);
      }, 0);
      return true;
    },
    [],
  );

  return { recordHistory, resetHistoryCursor, handleHistoryKeyDown };
}
