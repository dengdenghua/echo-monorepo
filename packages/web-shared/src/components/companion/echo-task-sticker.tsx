import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { MarkdownContent } from "@/components/workspace/messages/markdown-content";
import { messageClipboardText } from "@/components/workspace/messages/message-list-item-text";
import { redactPublicProcessText } from "@/components/workspace/messages/message-group-evidence";
import { companionCopy } from "@/core/i18n/locales/companion";
import type { PendingApproval, Turn } from "@/core/realtime/items";
import { COMPANION_ASSETS_BASE } from "./companion-clips";

interface EchoTaskStickerProps {
  locale: string;
  turn?: Turn;
  approvals: readonly PendingApproval[];
  completed: boolean;
  onReviewApproval: (approval: PendingApproval) => void;
  approvalPrefix?: string;
  onOpenArtifact?: (path: string) => void;
}

export function approvalForTurn(
  turn: Turn,
  approvals: readonly PendingApproval[],
) {
  if (turn.status !== "inProgress" && turn.status !== "paused")
    return undefined;
  return approvals.find(
    ({ params, requestId }) =>
      (params.threadId == null || params.threadId === turn.threadId) &&
      (params.turnId != null
        ? params.turnId === turn.id
        : turn.items.some(
            (item) =>
              item.id === params.itemId ||
              (item.type === "approval" &&
                item.decision === "pending" &&
                item.requestId === String(requestId)),
          )),
  );
}

/** First meaningful answer line as plain text for the one-line sticker. */
export function plainSummaryLine(text: string | undefined): string {
  if (!text) return "";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || /^(?:[-*_]{3,}|`{3}.*|\|.*)$/.test(line)) continue;
    const plain = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s?/, "")
      .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*|__|~~/g, "")
      .trim();
    if (plain) return plain;
  }
  return "";
}

export function EchoTaskSticker({
  locale,
  turn,
  approvals,
  completed,
  onReviewApproval,
  onOpenArtifact,
  approvalPrefix,
}: EchoTaskStickerProps) {
  const [open, setOpen] = useState(false);
  if (!turn) return null;
  const copy = companionCopy(locale);
  const waiting = approvalForTurn(turn, approvals);
  const done =
    turn.status === "completed" &&
    completed &&
    !turn.error &&
    turn.completionDecision?.success !== false;
  if (!waiting && !done && turn.status !== "inProgress") return null;
  const state = waiting ? "awaiting-approval" : done ? "done" : "received";
  const lastAction =
    done &&
    turn.items
      .filter(
        (item) =>
          item.type === "commandExecution" ||
          item.type === "fileChange" ||
          item.type === "mcpToolCall" ||
          item.type === "approval",
      )
      .at(-1);
  if (
    lastAction &&
    (lastAction.status !== "completed" ||
      (lastAction.type === "approval" && lastAction.decision !== "accepted") ||
      (lastAction.type === "commandExecution" &&
        lastAction.exitCode != null &&
        lastAction.exitCode !== 0))
  )
    return null;

  const answers = done
    ? turn.items.flatMap((item) => {
        if (
          item.type !== "agentMessage" ||
          item.status !== "completed" ||
          item.messageKind === "commentary"
        )
          return [];
        const text = messageClipboardText({
          id: item.id,
          type: "ai",
          content: item.text,
        });
        return text ? [text] : [];
      })
    : [];
  const files = done
    ? turn.items.flatMap((item) =>
        item.type === "artifact" && item.status === "completed" ? [item] : [],
      )
    : [];
  const receipts = done
    ? turn.items.filter(
        (item) =>
          item.status === "completed" &&
          (item.type === "commandExecution" ||
            item.type === "fileChange" ||
            item.type === "verification" ||
            item.type === "mcpToolCall"),
      )
    : [];
  const answer = answers.at(-1);
  const title = turn.items.find((item) => item.type === "userMessage")?.text;
  if (done && !answer && !files.length && !receipts.length) return null;
  const caption = copy.taskStickers[state];
  const detail = waiting
    ? String(waiting.params.tool || waiting.params.command || "")
    : done
      ? plainSummaryLine(answer) || files[0]?.title || title
      : "";
  const face = (
    <>
      <img
        src={`${COMPANION_ASSETS_BASE}/sticker-${state}.webp`}
        alt=""
        width={56}
        height={56}
        draggable={false}
        className="size-10 shrink-0 object-contain sm:size-14"
      />
      <span className="shrink-0">{caption}</span>
      {detail && (
        <span className="truncate text-xs font-normal text-muted-foreground">
          {detail.length > 96 ? detail.slice(0, 95) + "…" : detail}
        </span>
      )}
      {state !== "received" && (
        <ChevronRightIcon
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      )}
    </>
  );
  const controlClass =
    "flex max-w-full items-center gap-2 rounded-lg px-1 text-left hover:bg-muted/65 focus-visible:outline-2";
  return (
    <div
      role="status"
      aria-atomic="true"
      data-echo-task-sticker={state}
      className="min-w-0 max-w-full self-start text-sm font-semibold"
    >
      {waiting ? (
        <button
          type="button"
          className={controlClass}
          aria-controls={
            approvalPrefix && `${approvalPrefix}-${waiting.requestId}`
          }
          onClick={() => onReviewApproval(waiting)}
        >
          {face}
        </button>
      ) : done ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <button type="button" className={controlClass}>
              {face}
            </button>
          </DialogTrigger>
          <DialogContent className="min-w-0 sm:max-w-2xl">
            <DialogTitle className="pr-8">{copy.resultTitle}</DialogTitle>
            <DialogDescription className="line-clamp-3 break-words">
              {title || caption}
            </DialogDescription>
            {answers.map((text, i) => (
              <MarkdownContent
                key={i}
                content={text}
                isLoading={false}
                className="min-w-0 break-words"
              />
            ))}
            {files.map((file) =>
              onOpenArtifact ? (
                <button
                  key={file.id}
                  type="button"
                  className="break-all text-left text-sm underline"
                  onClick={() => {
                    setOpen(false);
                    onOpenArtifact(file.path);
                  }}
                >
                  {file.title || file.path}
                </button>
              ) : (
                <span key={file.id}>{file.title || file.path}</span>
              ),
            )}
            {!!receipts.length && (
              <section className="min-w-0 space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {copy.receipts}
                </h3>
                {receipts.map((item) => {
                  let text: string;
                  switch (item.type) {
                    case "commandExecution":
                      text = [item.command, item.aggregatedOutput]
                        .filter(Boolean)
                        .join("\n");
                      break;
                    case "fileChange":
                      text = item.changes
                        .map((change) => change.path)
                        .join("\n");
                      break;
                    case "verification":
                      text = [
                        item.command,
                        item.summary,
                        item.stdoutTail,
                        item.stderrTail,
                      ]
                        .filter(Boolean)
                        .join("\n");
                      break;
                    case "mcpToolCall":
                      text = item.tool;
                      break;
                    default:
                      return null;
                  }
                  return (
                    <pre
                      key={item.id}
                      className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 text-xs"
                    >
                      {redactPublicProcessText(text)}
                    </pre>
                  );
                })}
              </section>
            )}
          </DialogContent>
        </Dialog>
      ) : (
        <div className="flex items-center gap-2">{face}</div>
      )}
    </div>
  );
}
