import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import { swallow } from "@/core/utils/log";

export type LinkOpenTarget = "external" | "in_app";

const LINK_OPEN_TARGET_KEY = "echo:automation:link-open-target";
const LINK_OPEN_TARGET_EVENT = "echo:link-open-target-changed";

function safeCurrentActorId(): string {
  return typeof currentActorId === "function" ? currentActorId() : "anonymous";
}

function linkOpenTargetPrefix(local = false): string {
  return local ? `${LINK_OPEN_TARGET_KEY}:local` : LINK_OPEN_TARGET_KEY;
}

export function linkOpenTargetStorageKey(
  local = false,
  actor = safeCurrentActorId(),
): string {
  return actorScopedStorageKey(linkOpenTargetPrefix(local), actor);
}

export function getLinkOpenTarget(local = false): LinkOpenTarget {
  if (typeof window === "undefined") return "external";
  try {
    return (readActorScopedStorageValue(
      linkOpenTargetPrefix(local),
      safeCurrentActorId(),
    ) ?? (local ? "in_app" : "external")) === "in_app"
      ? "in_app"
      : "external";
  } catch (error) {
    swallow(error, "storage");
    return "external";
  }
}

export function setLinkOpenTarget(target: LinkOpenTarget, local = false): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(linkOpenTargetStorageKey(local), target);
    if (local) return;
    window.dispatchEvent(
      new CustomEvent<LinkOpenTarget>(LINK_OPEN_TARGET_EVENT, {
        detail: target,
      }),
    );
  } catch (error) {
    swallow(error, "storage");
  }
}

export function subscribeLinkOpenTarget(
  listener: (target: LinkOpenTarget) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onChange = (event: Event) => {
    listener(
      (event as CustomEvent<LinkOpenTarget>).detail ?? getLinkOpenTarget(),
    );
  };
  const onStorage = (event: StorageEvent) => {
    if (
      event.key === linkOpenTargetStorageKey() ||
      event.key === LINK_OPEN_TARGET_KEY
    ) {
      listener(getLinkOpenTarget());
    }
  };
  window.addEventListener(LINK_OPEN_TARGET_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(LINK_OPEN_TARGET_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
