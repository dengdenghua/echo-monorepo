import { ArrowUpRightIcon, ChevronDownIcon, ChevronRightIcon, FileTextIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

export const PASTE_CLIP_MIN_CHARS = 2000;
export const PASTE_CLIP_MIN_LINES = 25;

export interface PastedTextClip {
  id: string;
  text: string;
  lineCount: number;
  charCount: number;
}

export function createPastedTextClip(rawText: string): PastedTextClip {
  const normalized = rawText.replace(/\r\n/g, "\n");
  return {
    id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text: normalized,
    lineCount: normalized.split("\n").length,
    charCount: normalized.length,
  };
}

export function shouldCollapsePastedText(text: string): boolean {
  if (!text) return false;
  if (text.length >= PASTE_CLIP_MIN_CHARS) return true;
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      lines += 1;
      if (lines > PASTE_CLIP_MIN_LINES) return true;
    }
  }
  return false;
}

export function formatPastedClipsForSubmit(
  body: string,
  clips: PastedTextClip[],
): string {
  const trimmedBody = body.trim();
  if (clips.length === 0) return trimmedBody;
  const blocks = clips
    .map((clip) => clip.text.trim())
    .filter(Boolean);
  if (blocks.length === 0) return trimmedBody;
  return trimmedBody ? `${trimmedBody}\n\n${blocks.join("\n\n")}` : blocks.join("\n\n");
}

/**
 * Compact collapsible chips for large pasted logs or code snippets.
 */
export function PastedTextClips({
  clips,
  onUpdateClip,
  onInlineClip,
  onRemoveClip,
}: {
  clips: PastedTextClip[];
  onUpdateClip: (id: string, text: string) => void;
  onInlineClip: (id: string) => void;
  onRemoveClip: (id: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale.startsWith("zh");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (clips.length === 0) return null;

  const expandedClip = clips.find((clip) => clip.id === expandedId) ?? null;

  return (
    <div data-testid="pasted-text-clips" className="px-3 pt-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {clips.map((clip) => {
          const isOpen = clip.id === expandedId;
          const summary = isZh
            ? `粘贴文本 · ${clip.lineCount} 行`
            : `Pasted text · ${clip.lineCount} lines`;
          return (
            <div
              key={clip.id}
              data-testid="pasted-text-clip"
              className={cn(
                "inline-flex h-6 max-w-full items-center gap-1 rounded-md border px-2 text-xs transition-colors",
                isOpen
                  ? "border-primary/40 bg-primary/8 text-foreground"
                  : "border-border-default bg-muted/50 text-foreground/85 hover:bg-muted/80",
              )}
            >
              <button
                type="button"
                onClick={() => setExpandedId((prev) => (prev === clip.id ? null : clip.id))}
                aria-expanded={isOpen}
                className="inline-flex min-w-0 items-center gap-1 text-left"
                title={clip.text.slice(0, 160)}
              >
                <FileTextIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate font-medium">{summary}</span>
                {isOpen ? (
                  <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onInlineClip(clip.id)}
                title={isZh ? "展开到输入框" : "Move to input"}
                aria-label={isZh ? "展开到输入框" : "Move to input"}
                className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:bg-background/70 hover:text-foreground"
              >
                <ArrowUpRightIcon className="size-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (expandedId === clip.id) setExpandedId(null);
                  onRemoveClip(clip.id);
                }}
                title={isZh ? "移除粘贴片段" : "Remove pasted snippet"}
                aria-label={isZh ? "移除粘贴片段" : "Remove pasted snippet"}
                className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:bg-background/70 hover:text-foreground"
              >
                <XIcon className="size-3" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      {expandedClip ? (
        <div
          data-testid="pasted-text-clip-editor"
          className="mt-1.5 rounded-lg border border-border-default bg-background/80 p-2"
        >
          <textarea
            aria-label={isZh ? "编辑粘贴文本片段" : "Edit pasted snippet"}
            value={expandedClip.text}
            onChange={(event) => onUpdateClip(expandedClip.id, event.target.value)}
            rows={6}
            className="max-h-40 w-full resize-y bg-transparent font-mono text-xs leading-relaxed text-foreground outline-none"
          />
        </div>
      ) : null}
    </div>
  );
}
