"use client";

import {
  CrosshairIcon,
  LayersIcon,
  SendIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";

export interface ScreenRegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface ScreenRegionCapture {
  rect: ScreenRegionRect;
  appHint: string;
  elementLabels: string[];
  textSnippet: string;
  capturedAt: number;
}

function rectsIntersect(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
): boolean {
  return !(
    a.right < b.left ||
    a.left > b.right ||
    a.bottom < b.top ||
    a.top > b.bottom
  );
}

export function collectScreenRegionContext(
  rect: ScreenRegionRect,
): ScreenRegionCapture {
  const capturedAt = Date.now();
  if (typeof document === "undefined") {
    return {
      rect,
      appHint: "桌面工作区",
      elementLabels: [],
      textSnippet: "",
      capturedAt,
    };
  }

  const selBox = {
    left: rect.x,
    top: rect.y,
    right: rect.x + rect.width,
    bottom: rect.y + rect.height,
  };
  const labels: string[] = [];
  const snippets: string[] = [];
  let appHint = "Echo OS 桌面";

  const nodes = document.querySelectorAll<HTMLElement>(
    "[data-task-card], [data-testid], article, section, button, h1, h2, h3, p, td, th, li",
  );
  for (const el of Array.from(nodes)) {
    if (el.closest("[data-screen-region-overlay]")) continue;
    if (
      el.matches('input[type="password"], [data-sensitive]') ||
      el.closest("[data-sensitive]")
    ) {
      continue;
    }
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    if (!rectsIntersect(box, selBox)) continue;

    const aria = el.getAttribute("aria-label")?.trim();
    const titleAttr = el.getAttribute("title")?.trim();
    if (aria && !labels.includes(aria) && labels.length < 6) {
      labels.push(aria);
      if (el.matches("[data-task-card], article, section")) {
        appHint = aria.slice(0, 48);
      }
    } else if (titleAttr && !labels.includes(titleAttr) && labels.length < 6) {
      labels.push(titleAttr);
    }

    if (
      el.matches("h1, h2, h3, p, button, td, th, li") &&
      snippets.length < 10
    ) {
      const txt = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (txt && txt.length <= 160 && !snippets.includes(txt)) {
        snippets.push(txt);
      }
    }
  }

  return {
    rect,
    appHint,
    elementLabels: labels,
    textSnippet: snippets.join(" | ").slice(0, 320),
    capturedAt,
  };
}

export interface ScreenRegionPointerOverlayProps {
  open: boolean;
  onClose: () => void;
  onDispatchWithRegion: (capture: ScreenRegionCapture, prompt: string) => void;
  onStageToSuperHub?: (capture: ScreenRegionCapture) => void;
  onOpenEphemeralPreview?: (capture: ScreenRegionCapture) => void;
}

export function ScreenRegionPointerOverlay({
  open,
  onClose,
  onDispatchWithRegion,
  onStageToSuperHub,
  onOpenEphemeralPreview,
}: ScreenRegionPointerOverlayProps) {
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [activeRect, setActiveRect] = useState<ScreenRegionRect | null>(null);
  const [capture, setCapture] = useState<ScreenRegionCapture | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setDragOrigin(null);
      setActiveRect(null);
      setCapture(null);
      setPromptDraft("");
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, open]);

  useEffect(() => {
    if (capture) {
      inputRef.current?.focus();
    }
  }, [capture]);

  if (!open) return null;

  const viewportWidth =
    typeof window !== "undefined" ? window.innerWidth || 1440 : 1440;
  const viewportHeight =
    typeof window !== "undefined" ? window.innerHeight || 900 : 900;

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-screen-region-popover]")) {
      return;
    }
    e.preventDefault();
    setCapture(null);
    setDragOrigin({ x: e.clientX, y: e.clientY });
    setActiveRect({
      x: e.clientX,
      y: e.clientY,
      width: 1,
      height: 1,
      viewportWidth,
      viewportHeight,
    });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOrigin) return;
    const x = Math.min(dragOrigin.x, e.clientX);
    const y = Math.min(dragOrigin.y, e.clientY);
    const width = Math.max(1, Math.abs(e.clientX - dragOrigin.x));
    const height = Math.max(1, Math.abs(e.clientY - dragOrigin.y));
    setActiveRect({
      x,
      y,
      width,
      height,
      viewportWidth,
      viewportHeight,
    });
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOrigin) return;
    const rawW = Math.abs(e.clientX - dragOrigin.x);
    const rawH = Math.abs(e.clientY - dragOrigin.y);
    const finalRect: ScreenRegionRect =
      rawW < 12 && rawH < 12
        ? {
            x: Math.max(0, e.clientX - 80),
            y: Math.max(0, e.clientY - 48),
            width: 160,
            height: 96,
            viewportWidth,
            viewportHeight,
          }
        : {
            x: Math.min(dragOrigin.x, e.clientX),
            y: Math.min(dragOrigin.y, e.clientY),
            width: rawW,
            height: rawH,
            viewportWidth,
            viewportHeight,
          };
    setDragOrigin(null);
    setActiveRect(finalRect);
    setCapture(collectScreenRegionContext(finalRect));
  };

  const handleSendPrompt = (override?: string) => {
    if (!capture) return;
    const clean = (override ?? promptDraft).trim();
    if (!clean) return;
    onDispatchWithRegion(capture, clean);
    onClose();
  };

  const popoverTop = activeRect
    ? Math.min(viewportHeight - 230, Math.max(16, activeRect.y + activeRect.height + 12))
    : 120;
  const popoverLeft = activeRect
    ? Math.min(viewportWidth - 380, Math.max(16, activeRect.x))
    : 120;

  return (
    <div
      data-testid="screen-region-overlay"
      data-screen-region-overlay="true"
      data-desktop-interactive
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="fixed inset-0 z-[125] cursor-crosshair bg-black/25 backdrop-blur-[1px]"
    >
      <div className="pointer-events-none fixed left-1/2 top-12 -translate-x-1/2 rounded-full border border-white/25 bg-black/75 px-4 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-xl">
        <span className="inline-flex items-center gap-2">
          <CrosshairIcon className="size-3.5 text-cyan-300" aria-hidden />
          <span>拖拽框选或点击屏幕任意区域，直接对所选内容下达意图（Esc 退出）</span>
        </span>
      </div>

      {activeRect && (
        <div
          data-testid="screen-region-box"
          className="pointer-events-none fixed rounded-xl border-2 border-cyan-400 bg-cyan-400/12 shadow-[0_0_0_9999px_rgba(0,0,0,0.18)]"
          style={{
            left: `${activeRect.x}px`,
            top: `${activeRect.y}px`,
            width: `${activeRect.width}px`,
            height: `${activeRect.height}px`,
          }}
        />
      )}

      {capture && (
        <div
          data-testid="screen-region-popover"
          data-screen-region-popover="true"
          className={cn(
            "fixed z-[128] w-[360px] max-w-[92vw] cursor-default rounded-2xl border border-white/25 bg-card/95 p-3.5 text-foreground shadow-2xl backdrop-blur-2xl",
          )}
          style={{
            top: `${popoverTop}px`,
            left: `${popoverLeft}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-core">
              <CrosshairIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{capture.appHint}</span>
              <span className="shrink-0 text-[10px] font-normal text-muted-foreground">
                {Math.round(capture.rect.width)}×{Math.round(capture.rect.height)}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="取消圈选"
              className="rounded-md p-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>

          <p className="mt-1.5 line-clamp-2 rounded-lg border border-border/60 bg-foreground/[0.03] px-2.5 py-1.5 text-[11px] leading-4 text-muted-foreground">
            {capture.textSnippet || "已锁定所选屏幕坐标区域，可直接输入指令处理"}
          </p>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="region-quick-summarize"
              onClick={() =>
                handleSendPrompt(
                  `请提取并总结这个屏幕区域（${capture.appHint}）的核心信息并给出待办建议`,
                )
              }
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
            >
              <SparklesIcon className="size-3" aria-hidden />
              总结此区域
            </button>
            {onOpenEphemeralPreview && (
              <button
                type="button"
                data-testid="region-quick-ephemeral"
                onClick={() => {
                  onOpenEphemeralPreview(capture);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-core/35 bg-core/10 px-2.5 py-1 text-[11px] font-semibold text-core hover:bg-core/20"
              >
                瞬态拆解视图
              </button>
            )}
            {onStageToSuperHub && (
              <button
                type="button"
                data-testid="region-quick-superhub"
                onClick={() => {
                  onStageToSuperHub(capture);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-foreground/[0.06]"
              >
                <LayersIcon className="size-3" aria-hidden />
                放入中转站
              </button>
            )}
          </div>

          <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-border/80 bg-background/80 px-2.5 py-1">
            <input
              ref={inputRef}
              type="text"
              data-testid="region-prompt-input"
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSendPrompt();
                }
              }}
              placeholder="对选中区域说一句话…"
              className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              data-testid="region-prompt-submit"
              disabled={!promptDraft.trim()}
              onClick={() => handleSendPrompt()}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-45"
            >
              <SendIcon className="size-3" />
              发送
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
