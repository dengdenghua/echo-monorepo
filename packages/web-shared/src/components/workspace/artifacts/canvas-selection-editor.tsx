import { SendIcon, SparklesIcon, XIcon } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { canvasEditCopy } from "@/core/i18n/locales/workspace-tools";
import { dispatchQuickReply } from "@/core/messages/quick-reply";
import { cn } from "@/lib/utils";

export function buildCanvasSelectionPrompt(input: {
  filepath: string;
  selection: string;
  instruction: string;
}): string {
  const snippet = input.selection.trim().slice(0, 1200);
  return [
    `Edit file \`${input.filepath}\` — update ONLY the selected section below:`,
    "",
    "```",
    snippet,
    "```",
    "",
    `Instruction: ${input.instruction.trim()}`,
  ].join("\n");
}

/**
 * ChatGPT Canvas-style inline selection editor wrapper for Markdown/Text artifacts.
 * Highlighting any snippet opens a sleek non-intrusive bar to request a surgical edit.
 */
export function CanvasSelectionEditor({
  filepath,
  threadId,
  children,
  className,
}: {
  filepath: string;
  threadId?: string;
  children: ReactNode;
  className?: string;
}) {
  const { locale } = useI18n();
  const copy = canvasEditCopy(locale);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selectedText, setSelectedText] = useState("");
  const [instruction, setInstruction] = useState("");

  const captureSelection = useCallback(() => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (!text || text.length < 2) {
      return;
    }
    const anchorNode = sel?.anchorNode;
    if (anchorNode && containerRef.current?.contains(anchorNode)) {
      setSelectedText(text);
    }
  }, []);

  const submitEdit = (customPrompt?: string) => {
    const finalInstruction = (customPrompt ?? instruction).trim();
    if (!selectedText || !finalInstruction) return;
    const prompt = buildCanvasSelectionPrompt({
      filepath,
      selection: selectedText,
      instruction: finalInstruction,
    });
    dispatchQuickReply({
      text: prompt,
      ...(threadId ? { threadId } : {}),
    });
    toast.success(copy.sentToast);
    setSelectedText("");
    setInstruction("");
    window.getSelection()?.removeAllRanges();
  };

  return (
    <div
      ref={containerRef}
      onMouseUp={captureSelection}
      onKeyUp={captureSelection}
      className={cn("relative size-full", className)}
    >
      {selectedText ? (
        <div
          data-testid="canvas-selection-editor-bar"
          className="bg-popover/95 sticky top-2 z-20 mx-3 mb-2 rounded-xl border border-primary/30 p-2.5 shadow-lg backdrop-blur-md"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-primary inline-flex items-center gap-1.5 text-xs font-medium">
              <SparklesIcon className="size-3.5" />
              {copy.askEdit}
            </span>
            <button
              type="button"
              aria-label="Close"
              onClick={() => {
                setSelectedText("");
                setInstruction("");
              }}
              className="text-muted-foreground hover:text-foreground inline-flex size-5 items-center justify-center rounded hover:bg-muted"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>

          <p className="text-muted-foreground bg-muted/40 mb-2 line-clamp-2 rounded-md px-2 py-1 text-micro italic">
            “{selectedText.slice(0, 180)}
            {selectedText.length > 180 ? "…" : ""}”
          </p>

          <div className="mb-2 flex flex-wrap gap-1">
            {copy.presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => submitEdit(preset.prompt)}
                className="bg-muted/60 hover:bg-primary/15 hover:text-primary rounded-full border px-2 py-0.5 text-micro transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && instruction.trim()) {
                  e.preventDefault();
                  submitEdit();
                } else if (e.key === "Escape") {
                  setSelectedText("");
                  setInstruction("");
                }
              }}
              placeholder={copy.placeholder}
              className="bg-background h-8 flex-1 rounded-lg border px-2.5 text-xs outline-none focus:border-primary"
            />
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1 px-2.5 text-xs"
              disabled={!instruction.trim()}
              onClick={() => submitEdit()}
            >
              <SendIcon className="size-3" />
              {copy.send}
            </Button>
          </div>
        </div>
      ) : null}

      {children}
    </div>
  );
}
