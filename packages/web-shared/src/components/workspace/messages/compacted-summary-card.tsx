import { ArchiveIcon, ChevronDownIcon, ChevronRightIcon, PinIcon } from "lucide-react";
import { useState } from "react";

import type { Message } from "@/core/api/types";
import { workspaceInteractionsCopy } from "@/core/i18n/locales/workspace-interactions";
import { cn } from "@/lib/utils";

export interface ParsedCompactedSummary {
  stickyFacts: string[];
  summaryBody: string;
}

const STICKY_FACTS_RE = /<sticky-facts>\s*([\s\S]*?)\s*<\/sticky-facts>/i;
const SUMMARY_BLOCK_RE = /<summary>\s*([\s\S]*?)\s*<\/summary>/i;

/**
 * Parse ``<sticky-facts>`` and ``<summary>`` blocks produced by thread
 * compaction into clean display sections. Returns ``null`` when neither
 * compaction tag is present.
 */
export function parseCompactedSummary(text: string): ParsedCompactedSummary | null {
  if (!text) return null;
  const stickyMatch = STICKY_FACTS_RE.exec(text);
  const summaryMatch = SUMMARY_BLOCK_RE.exec(text);
  if (!stickyMatch && !summaryMatch) {
    return null;
  }

  const stickyFacts = (stickyMatch?.[1] ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^-\s+/, "").trim())
    .filter(Boolean);

  const summaryBody = summaryMatch
    ? (summaryMatch[1] ?? "").trim()
    : text
        .replace(STICKY_FACTS_RE, "")
        .replace(/<\/?summary>/gi, "")
        .trim();

  return { stickyFacts, summaryBody };
}

/** Return true if a thread message represents a compacted summary artifact. */
export function isCompactedSummaryMessage(
  message: Pick<Message, "id">,
  text: string,
): boolean {
  if (parseCompactedSummary(text) !== null) {
    return true;
  }
  const id = message.id ?? "";
  return (
    id.startsWith("trn_summary_") ||
    id.startsWith("trn_compacted_") ||
    id.includes("_compacted_")
  );
}

export function CompactedSummaryCard({
  rawText,
  parsed,
  locale = "zh-CN",
  className,
}: {
  rawText: string;
  parsed?: ParsedCompactedSummary | null;
  locale?: string;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const resolved = parsed ??
    parseCompactedSummary(rawText) ?? {
      stickyFacts: [],
      summaryBody: rawText.trim(),
    };
  const { stickyFacts, summaryBody } = resolved;

  const copy = workspaceInteractionsCopy(locale);
  const title = copy.compacted;
  const factsLabel = copy.constraints;
  const factsCountLabel = copy.constraintCount(stickyFacts.length);

  return (
    <div
      className={cn(
        "border-border/60 bg-muted/35 text-foreground/90 my-1.5 rounded-xl border backdrop-blur-sm transition-colors",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="hover:bg-muted/50 flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors"
      >
        <span className="flex min-w-0 items-center gap-2">
          <ArchiveIcon className="text-muted-foreground size-3.5 shrink-0" />
          <span className="font-medium tracking-tight">{title}</span>
          {stickyFacts.length > 0 && (
            <span className="bg-background/80 text-muted-foreground border-border/50 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro font-normal">
              <PinIcon className="size-2.5" />
              {factsCountLabel}
            </span>
          )}
        </span>
        {expanded ? (
          <ChevronDownIcon className="text-muted-foreground size-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon className="text-muted-foreground size-3.5 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-border/50 space-y-2.5 border-t px-3 py-2.5 text-xs leading-relaxed">
          {stickyFacts.length > 0 && (
            <div className="bg-background/70 border-border/50 rounded-lg border px-2.5 py-2">
              <div className="text-muted-foreground mb-1 flex items-center gap-1 text-micro font-medium">
                <PinIcon className="size-3" />
                <span>{factsLabel}</span>
              </div>
              <ul className="space-y-1">
                {stickyFacts.map((fact, idx) => (
                  <li key={`${idx}-${fact}`} className="text-foreground/90 flex gap-1.5">
                    <span className="text-muted-foreground select-none">•</span>
                    <span className="break-words">{fact}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {summaryBody && (
            <div className="text-muted-foreground whitespace-pre-wrap break-words font-sans">
              {summaryBody}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
