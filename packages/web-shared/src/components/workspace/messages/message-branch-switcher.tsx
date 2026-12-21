import type { Message } from "@/core/api/types";
import type { CoworkRoomMessage } from "@/core/cowork";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

import { extractTextFromMessage } from "@/core/messages/utils";

import type { CoworkRoomMessageActionsProps } from "../collab";

export interface MessageListProjectActions
  extends Omit<CoworkRoomMessageActionsProps, "message"> {
  /** Metadata from the hidden room mirror, keyed by source_message_id. */
  messageMetadataBySourceId?: Record<string, CoworkRoomMessage["metadata"]>;
}

/** Build the hidden Team Room copy that gives a canonical thread message a
 * stable Project OS action anchor without rendering the text twice. */
export function threadMessageToCoworkRoomMessage(
  message: Message,
  threadId: string | null,
  messageIndex: number | undefined,
  metadataBySourceId: MessageListProjectActions["messageMetadataBySourceId"],
): CoworkRoomMessage {
  const stableMessageId = message.id
    ? String(message.id)
    : `${threadId ?? "thread"}:${messageIndex ?? "message"}`;
  const sourceMessageId = `thread:${stableMessageId}`;
  return {
    seq: -1,
    participant_id: "human",
    display_name: "我",
    text: extractTextFromMessage(message),
    metadata: metadataBySourceId?.[sourceMessageId] ?? {
      source_message_id: sourceMessageId,
    },
  };
}

export function MessageBranchSwitcher({
  activeIndex,
  total,
  goPrev,
  goNext,
}: {
  activeIndex: number;
  total: number;
  goPrev: () => void;
  goNext: () => void;
}) {
  return (
    <div
      data-testid="message-branch-switcher"
      className="mr-1 inline-flex items-center gap-0.5 rounded-md border border-border-subtle/80 bg-muted/35 px-1 py-0.5 font-mono text-micro tabular-nums"
    >
      <button
        type="button"
        aria-label="Previous version"
        onClick={goPrev}
        className="hover:text-foreground inline-flex size-5 items-center justify-center rounded transition-colors hover:bg-muted"
      >
        <ChevronLeftIcon className="size-3" />
      </button>
      <span className="px-1 select-none">
        {activeIndex + 1} / {total}
      </span>
      <button
        type="button"
        aria-label="Next version"
        onClick={goNext}
        className="hover:text-foreground inline-flex size-5 items-center justify-center rounded transition-colors hover:bg-muted"
      >
        <ChevronRightIcon className="size-3" />
      </button>
    </div>
  );
}
