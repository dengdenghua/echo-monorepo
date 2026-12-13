import { SendIcon, SparklesIcon, XIcon } from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { dispatchQuickReply } from "@/core/messages/quick-reply";
import { cn } from "@/lib/utils";

const CANVAS_EDIT_COPY = {
  "zh-CN": {
    askEdit: "让 Echo 改写选中片段",
    placeholder: "输入修改要求（如：精简表达、补充边界处理、改为英文）…",
    send: "提交改写",
    sentToast: "已发送局部改写指令到当前对话",
    presets: [
      { label: "精简", prompt: "请精简这段内容，保留核心要点" },
      { label: "润色", prompt: "请优化这段表述，使其更专业清晰" },
      { label: "扩写细节", prompt: "请补充更具体的示例与细节" },
      { label: "转英文", prompt: "请将选中片段自然地翻译成英文" },
    ],
  },
  "en-US": {
    askEdit: "Ask Echo to edit selection",
    placeholder: "Describe how to change this selection…",
    send: "Apply edit",
    sentToast: "Sent inline edit request to thread",
    presets: [
      { label: "Simplify", prompt: "Simplify this passage while keeping key meaning" },
      { label: "Polish", prompt: "Polish this selection for clarity and precision" },
      { label: "Expand", prompt: "Expand with concrete details and examples" },
      { label: "Translate ZH", prompt: "Translate the selected snippet into natural Chinese" },
    ],
  },
  "ja-JP": {
    askEdit: "選択箇所を Echo で編集",
    placeholder: "変更内容を入力してください…",
    send: "編集を送信",
    sentToast: "選択箇所の編集依頼を送信しました",
    presets: [
      { label: "簡潔に", prompt: "要点を残して簡潔に書き直してください" },
      { label: "推敲", prompt: "より明確で自然な表現に改善してください" },
    ],
  },
  "ko-KR": {
    askEdit: "선택 영역 Echo로 편집",
    placeholder: "수정 요청을 입력하세요…",
    send: "편집 요청",
    sentToast: "선택 영역 편집 요청을 보냈습니다",
    presets: [
      { label: "간결하게", prompt: "핵심만 남기고 간결하게 다듬어 주세요" },
      { label: "다듬기", prompt: "더 명확하고 전문적으로 다듬어 주세요" },
    ],
  },
} as const;

function canvasEditCopy(locale: string) {
  if (locale.startsWith("zh")) return CANVAS_EDIT_COPY["zh-CN"];
  if (locale.startsWith("ja")) return CANVAS_EDIT_COPY["ja-JP"];
  if (locale.startsWith("ko")) return CANVAS_EDIT_COPY["ko-KR"];
  return CANVAS_EDIT_COPY["en-US"];
}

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

          <p className="text-muted-foreground bg-muted/40 mb-2 line-clamp-2 rounded-md px-2 py-1 text-[11px] italic">
            “{selectedText.slice(0, 180)}
            {selectedText.length > 180 ? "…" : ""}”
          </p>

          <div className="mb-2 flex flex-wrap gap-1">
            {copy.presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => submitEdit(preset.prompt)}
                className="bg-muted/60 hover:bg-primary/15 hover:text-primary rounded-full border px-2 py-0.5 text-[11px] transition-colors"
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
