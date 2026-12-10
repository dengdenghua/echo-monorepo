/**
 * Custom display name for the Echo assistant (the global fixed role).
 *
 * The assistant's default name comes from the backend agent profile
 * (`agents/echo/profile.jsonc` → "Echo"). Users may override it to
 * a personal nickname; the override lives in localStorage so it applies
 * instantly across every UI surface (welcome, header badge, sidebar entry)
 * without a backend restart.
 */
import { useEffect, useState } from "react";

import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import { swallow } from "@/core/utils/log";

export const ASSISTANT_NAME_KEY = "echo.assistant-name";
export const ASSISTANT_NAME_CHANGE_EVENT = "echo:assistant-name-change";

/** Default assistant name — mirrors `agents/echo/profile.jsonc`. */
export const DEFAULT_ASSISTANT_NAME = "Echo";

export function getAssistantDisplayName(): string {
  if (typeof window === "undefined") return DEFAULT_ASSISTANT_NAME;
  try {
    const raw = readActorScopedStorageValue(ASSISTANT_NAME_KEY)?.trim();
    if (raw) return raw;
  } catch (e) {
    swallow(e, "storage");
  }
  return DEFAULT_ASSISTANT_NAME;
}

export function setAssistantDisplayName(name: string): void {
  const trimmed = name.trim();
  if (typeof window === "undefined") return;
  try {
    const actor = currentActorId();
    const key = actorScopedStorageKey(ASSISTANT_NAME_KEY, actor);
    if (trimmed) {
      window.localStorage.setItem(key, trimmed);
    } else {
      window.localStorage.removeItem(key);
    }
    if (actor.trim() && actor.trim() !== "anonymous") {
      window.localStorage.removeItem(ASSISTANT_NAME_KEY);
    }
    window.dispatchEvent(
      new CustomEvent(ASSISTANT_NAME_CHANGE_EVENT, {
        detail: { name: trimmed || DEFAULT_ASSISTANT_NAME },
      }),
    );
  } catch (e) {
    swallow(e, "storage");
  }
}

export function useAssistantDisplayName(): string {
  const [name, setName] = useState<string>(() => getAssistantDisplayName());

  useEffect(() => {
    const sync = () => setName(getAssistantDisplayName());
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === ASSISTANT_NAME_KEY ||
        event.key === actorScopedStorageKey(ASSISTANT_NAME_KEY)
      ) {
        sync();
      }
    };
    window.addEventListener(ASSISTANT_NAME_CHANGE_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ASSISTANT_NAME_CHANGE_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return name;
}
