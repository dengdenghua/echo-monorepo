import { useI18nContext } from "@/core/i18n/context";
import { roomActionCopy } from "@/core/i18n/locales/room-actions";
import { useState } from "react";
import { SmilePlusIcon } from "lucide-react";

import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";
import { useOptionalCollab } from "./collab-provider";

export function MessageReactionCounts({
  messageId,
  own,
}: {
  messageId: string;
  own: boolean;
}) {
  const copy = roomActionCopy(useI18nContext().locale);
  const collab = useOptionalCollab();
  const reactions = collab?.messageReactions.filter(
    (item) => item.message_id === messageId,
  );
  if (!collab || !reactions?.length) return null;
  return (
    <div className={cn("mt-1 flex flex-wrap gap-1", own && "justify-end")}>
      {reactions.map((reaction) => {
        const active = Boolean(
          collab.currentUser &&
          reaction.participant_ids.includes(collab.currentUser.id),
        );
        return (
          <button
            key={reaction.emoji}
            type="button"
            aria-label={`${reaction.emoji} ${reaction.count === 1 ? copy.reaction : copy.reactions(reaction.count)}`}
            aria-pressed={active}
            disabled={!collab.canWrite}
            onClick={() =>
              void collab
                .toggleMessageReaction(messageId, reaction.emoji)
                .catch((error) =>
                  swallow(error, "toggle-collaboration-message-reaction"),
                )
            }
            className={cn(
              "rounded-full border border-border-subtle bg-muted/50 px-1.5 py-0.5 text-xs transition-colors hover:bg-muted",
              active && "border-primary/30 bg-primary/10 text-primary",
            )}
          >
            {reaction.emoji} {reaction.count}
          </button>
        );
      })}
    </div>
  );
}

export function MessageReactionPicker({
  messageId,
  alignEnd = false,
}: {
  messageId: string;
  alignEnd?: boolean;
}) {
  const copy = roomActionCopy(useI18nContext().locale);
  const collab = useOptionalCollab();
  const [open, setOpen] = useState(false);
  if (!collab) return null;
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={copy.addReaction}
        disabled={!collab.canWrite}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="rounded p-1 text-muted-foreground opacity-0 transition hover:bg-muted hover:text-foreground group-hover/msg:opacity-100 group-hover/conversation-message:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <SmilePlusIcon className="size-3.5" />
      </button>
      {open && collab.canWrite ? (
        <div
          className={cn(
            "absolute top-full z-10 flex gap-0.5 rounded-lg border border-border-subtle bg-popover p-1 shadow-md",
            alignEnd ? "right-0" : "left-0",
          )}
        >
          {["👍", "✅", "👀", "🎉"].map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={copy.react(emoji)}
              onClick={() => {
                setOpen(false);
                void collab
                  .toggleMessageReaction(messageId, emoji)
                  .catch((error) =>
                    swallow(error, "toggle-collaboration-message-reaction"),
                  );
              }}
              className="rounded p-1 text-sm hover:bg-muted"
            >
              {emoji}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
