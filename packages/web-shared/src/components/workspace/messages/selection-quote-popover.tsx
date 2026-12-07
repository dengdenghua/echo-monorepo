import { CopyIcon, MessageSquarePlusIcon, MessageSquareQuoteIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { copyTextToClipboard } from "@/core/clipboard";

interface FloatingRect {
  text: string;
  top: number;
  left: number;
}

function isEditableNode(node: Node | null): boolean {
  const el =
    node instanceof Element
      ? node
      : node?.parentElement ?? null;
  if (!el) return false;
  return Boolean(el.closest("input, textarea, select, [contenteditable='true']"));
}

export function SelectionQuotePopover({
  threadId,
  allowSideQuestion = true,
  containerSelector = '[data-message-scroll-root="true"]',
}: {
  threadId: string;
  allowSideQuestion?: boolean;
  containerSelector?: string;
}) {
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const [selectionBox, setSelectionBox] = useState<FloatingRect | null>(null);

  useEffect(() => {
    const resolveRoot = (): HTMLElement | null => {
      const parent = anchorRef.current?.parentElement ?? null;
      if (parent && parent.matches(containerSelector)) {
        return parent;
      }
      return anchorRef.current?.closest(containerSelector) ?? parent;
    };

    const refreshSelection = () => {
      const root = resolveRoot();
      const sel = window.getSelection();
      if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionBox(null);
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 2) {
        setSelectionBox(null);
        return;
      }
      const range = sel.getRangeAt(0);
      if (
        !root.contains(range.commonAncestorContainer) ||
        isEditableNode(range.commonAncestorContainer)
      ) {
        setSelectionBox(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      const top = Math.max(8, rect.top - rootRect.top - 38);
      const centerX = rect.left - rootRect.left + rect.width / 2;
      const clampedLeft = Math.max(80, Math.min(rootRect.width - 80 || centerX, centerX));
      setSelectionBox({ text, top, left: clampedLeft });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectionBox(null);
    };

    document.addEventListener("mouseup", refreshSelection);
    document.addEventListener("keyup", refreshSelection);
    document.addEventListener("selectionchange", refreshSelection);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mouseup", refreshSelection);
      document.removeEventListener("keyup", refreshSelection);
      document.removeEventListener("selectionchange", refreshSelection);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [containerSelector]);

  const clearSelection = () => {
    window.getSelection()?.removeAllRanges();
    setSelectionBox(null);
  };

  return (
    <>
      <span ref={anchorRef} className="hidden" aria-hidden="true" />
      {selectionBox && (
        <div
          data-testid="selection-quote-popover"
          role="toolbar"
          aria-label="划词快捷操作"
          style={{ top: selectionBox.top, left: selectionBox.left }}
          className="absolute z-30 flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-border-default bg-popover/95 px-1.5 py-1 text-xs text-popover-foreground shadow-md backdrop-blur"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 hover:bg-accent"
            onClick={() => {
              window.dispatchEvent(
                new CustomEvent("echo:quote-message", {
                  detail: { threadId, text: selectionBox.text },
                }),
              );
              clearSelection();
            }}
          >
            <MessageSquareQuoteIcon className="size-3" />
            引用
          </button>
          {allowSideQuestion && threadId && threadId !== "new" && (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 hover:bg-accent"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent("echo:side-question", {
                    detail: { threadId, text: selectionBox.text },
                  }),
                );
                clearSelection();
              }}
            >
              <MessageSquarePlusIcon className="size-3" />
              追问
            </button>
          )}
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 hover:bg-accent"
            onClick={() => {
              const snippet = selectionBox.text;
              clearSelection();
              void copyTextToClipboard(snippet)
                .then(() => toast.success("已复制选中内容"))
                .catch(() => toast.error("复制失败"));
            }}
          >
            <CopyIcon className="size-3" />
            复制
          </button>
        </div>
      )}
    </>
  );
}
