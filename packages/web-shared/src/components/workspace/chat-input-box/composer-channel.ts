import { createContext, useContext, useMemo } from "react";
import type { ComposerImageInjectionDetail } from "./helpers";

type Receiver = (detail: ComposerImageInjectionDetail, restore?: boolean) => void;

// Embedded workspaces share a DOM window. Give each mounted conversation its
// own channel, even when two windows display the same thread or a new draft.
function createChannel(threadId: string, sessionKey: string) {
  const receivers = new Set<Receiver>();
  return {
    key: JSON.stringify([threadId, sessionKey]),
    commands: new EventTarget(),
    subscribe(id: string | undefined, receiver: Receiver) {
      if (!id || id !== threadId) return;
      receivers.add(receiver);
      return () => {
        receivers.delete(receiver);
      };
    },
    inject(detail: Omit<ComposerImageInjectionDetail, "threadId">) {
      // Never guess a recipient after the composer closes or is replaced.
      if (receivers.size !== 1) return false;
      const [receive] = receivers;
      if (!receive) return false;
      receive({ ...detail, threadId });
      return true;
    },
  };
}

export const ComposerChannelContext = createContext<ReturnType<
  typeof createChannel
> | null>(null);

export function useNewComposerChannel(threadId: string, sessionKey: string) {
  return useMemo(() => createChannel(threadId, sessionKey), [threadId, sessionKey]);
}

export function useComposerChannel() {
  return useContext(ComposerChannelContext);
}

// Browser previews and failed sends still use the host event API. Route each
// event once. An unaddressed image cannot safely follow a change of focus.
interface HostTarget {
  threadId?: string;
  focused: boolean;
  receive: Receiver;
}

const mounted = new Set<HostTarget>();

function routeHostEvent(event: CustomEvent<ComposerImageInjectionDetail>) {
  const detail = event.detail;
  if (!detail) return;
  if (!detail.threadId && detail.images?.length && mounted.size > 1) return;
  let matches = [...mounted].filter((target) =>
    detail.threadId ? target.threadId === detail.threadId : target.focused,
  );
  if (matches.length > 1) matches = matches.filter((target) => target.focused);
  if (matches.length === 1) {
    matches[0]?.receive(detail, event.type === "echo:send-failed");
  }
}

export function subscribeComposerHost(target: HostTarget) {
  if (!mounted.size) {
    window.addEventListener("echo:send-failed", routeHostEvent);
    window.addEventListener("echo:inject-composer-images", routeHostEvent);
  }
  mounted.add(target);
  return () => {
    mounted.delete(target);
    if (!mounted.size) {
      window.removeEventListener("echo:send-failed", routeHostEvent);
      window.removeEventListener("echo:inject-composer-images", routeHostEvent);
    }
  };
}
