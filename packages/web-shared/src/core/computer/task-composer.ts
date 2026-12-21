import { currentActorScope } from "@/core/auth/api";
import {
  loadComposerDraft,
  saveComposerDraft,
} from "@/core/threads/composer-draft";

const tokenParam = "computer_draft";
const keyFor = (token: string) => `computer:${token}`;

/** Carry only a random local identifier in the URL. Never reuse the user's
 * unsent new-thread draft, or issue a message, tool call or permission here. */
export function prepareComputerComposer(value: string): string | null {
  const draft = value.trim();
  if (!draft || Array.from(draft).length > 1500) return null;
  try {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const token = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const actor = currentActorScope();
    const storageKey = keyFor(token);
    if (loadComposerDraft(storageKey, actor) !== null) return null;
    saveComposerDraft(storageKey, draft, actor);
    if (loadComposerDraft(storageKey, actor) !== draft) return null;
    return `/workspace/realtime/new?agent=eve&${tokenParam}=${token}`;
  } catch {
    return null;
  }
}

/** A route cannot supply the text or choose an arbitrary draft key. */
export function computerDraftKey(params: URLSearchParams): string | undefined {
  const ids = params.getAll(tokenParam);
  if (ids.length !== 1 || !ids[0] || !/^[0-9a-f]{32}$/.test(ids[0])) return;
  if (
    params.get("agent") !== "eve" ||
    params.has("prompt") ||
    params.has("welcome_team") ||
    params.has("embedded")
  )
    return;
  return keyFor(ids[0]);
}
