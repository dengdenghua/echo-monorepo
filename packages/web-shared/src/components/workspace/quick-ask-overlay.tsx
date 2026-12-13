import {
  CameraIcon,
  ClipboardIcon,
  Columns2Icon,
  CornerDownLeftIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { dispatchQuickReply } from "@/core/messages/quick-reply";
import { writePendingNewSession } from "@/core/threads/pending-new-session";
import { OPEN_SPLIT_COMPARE_EVENT } from "@/components/workspace/realtime/split-compare-dialog";
import { cn } from "@/lib/utils";

export const OPEN_QUICK_ASK_EVENT = "echo:open-quick-ask";

const QUICK_ASK_COPY = {
  "zh-CN": {
    title: "Echo 极速浮窗",
    shortcut: "Alt+Space",
    placeholder: "随手问 Echo、派发后台任务，或基于剪贴板/屏幕内容提问…",
    send: "发送",
    attachClipboard: "附剪贴板",
    captureScreen: "附屏幕上下文",
    compareModels: "多模型对比",
    clipboardAttached: "已附加剪贴板内容",
    clipboardEmpty: "剪贴板为空或未授权读取",
    screenAttached: "已截取屏幕上下文",
    screenUnavailable: "当前环境暂不支持桌面截屏",
    contextLabel: "附加上下文",
    clearContext: "清除",
    hint: "Enter 发送 · Shift+Enter 换行 · Esc 关闭",
  },
  "en-US": {
    title: "Echo Quick-Ask",
    shortcut: "Alt+Space",
    placeholder: "Ask Echo anything, dispatch a task, or attach clipboard / screen context…",
    send: "Send",
    attachClipboard: "Clipboard",
    captureScreen: "Screen Context",
    compareModels: "Split Compare",
    clipboardAttached: "Clipboard attached",
    clipboardEmpty: "Clipboard is empty or inaccessible",
    screenAttached: "Screen context captured",
    screenUnavailable: "Desktop screen capture unavailable here",
    contextLabel: "Attached context",
    clearContext: "Clear",
    hint: "Enter to send · Shift+Enter for newline · Esc to dismiss",
  },
  "ja-JP": {
    title: "Echo クイック入力",
    shortcut: "Alt+Space",
    placeholder: "Echo に質問、タスク実行、クリップボードや画面文脈を添付…",
    send: "送信",
    attachClipboard: "クリップボード",
    captureScreen: "画面コンテキスト",
    compareModels: "モデル比較",
    clipboardAttached: "クリップボードを添付しました",
    clipboardEmpty: "クリップボードが空です",
    screenAttached: "画面コンテキストを取得しました",
    screenUnavailable: "この環境では画面キャプチャを利用できません",
    contextLabel: "添付コンテキスト",
    clearContext: "クリア",
    hint: "Enter で送信 · Shift+Enter で改行 · Esc で閉じる",
  },
  "ko-KR": {
    title: "Echo 퀵 애스크",
    shortcut: "Alt+Space",
    placeholder: "Echo에게 질문하거나 클립보드/화면 컨텍스트를 첨부해 작업을 지시하세요…",
    send: "전송",
    attachClipboard: "클립보드",
    captureScreen: "화면 컨텍스트",
    compareModels: "모델 비교",
    clipboardAttached: "클립보드가 첨부되었습니다",
    clipboardEmpty: "클립보드가 비어 있습니다",
    screenAttached: "화면 컨텍스트가 캡처되었습니다",
    screenUnavailable: "이 환경에서는 화면 캡처를 사용할 수 없습니다",
    contextLabel: "첨부 컨텍스트",
    clearContext: "지우기",
    hint: "Enter 전송 · Shift+Enter 줄바꿈 · Esc 닫기",
  },
} as const;

function quickAskCopy(locale: string) {
  if (locale.startsWith("zh")) return QUICK_ASK_COPY["zh-CN"];
  if (locale.startsWith("ja")) return QUICK_ASK_COPY["ja-JP"];
  if (locale.startsWith("ko")) return QUICK_ASK_COPY["ko-KR"];
  return QUICK_ASK_COPY["en-US"];
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

/**
 * Floating global Quick-Ask capsule (ChatGPT Option+Space / Doubao / Raycast inspired).
 * Triggered by Alt+Space, Cmd/Ctrl+Shift+Space, Echo-Shell global shortcut IPC,
 * or the `echo:open-quick-ask` window event.
 */
export function QuickAskOverlay() {
  const { locale } = useI18n();
  const copy = quickAskCopy(locale);
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [attachedContext, setAttachedContext] = useState<string | null>(null);
  const [attachedLabel, setAttachedLabel] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const openWithSelection = useCallback((initialText?: string) => {
    const sel =
      initialText?.trim() ||
      (typeof window !== "undefined"
        ? window.getSelection()?.toString().trim() ?? ""
        : "");
    if (sel) {
      setAttachedContext(sel.slice(0, 2000));
      setAttachedLabel("Selection");
    }
    setOpen(true);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isAltSpace =
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "Space" &&
        !isEditableTarget(event.target);
      const isModShiftSpace =
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.code === "Space";
      if (isAltSpace || isModShiftSpace) {
        event.preventDefault();
        setOpen((prev) => {
          if (prev) return false;
          openWithSelection();
          return true;
        });
      } else if (event.key === "Escape" && open) {
        setOpen(false);
      }
    };

    const onCustomOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      openWithSelection(detail?.text);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_QUICK_ASK_EVENT, onCustomOpen);

    // Subscribe to Echo-Shell native global hotkey / Tray IPC events when present.
    const echoBridge = (
      window as unknown as {
        echo?: {
          on?: (channel: string, listener: (...args: unknown[]) => void) => () => void;
        };
      }
    ).echo;
    const unsubs: Array<() => void> = [];
    if (typeof echoBridge?.on === "function") {
      try {
        unsubs.push(echoBridge.on("shell:open-quick-ask", () => openWithSelection()));
      } catch {
        // Older preload bridges may not list shell:open-quick-ask.
      }
      try {
        unsubs.push(echoBridge.on("shell:open-spotlight", () => openWithSelection()));
      } catch {
        // Ignore if channel unavailable.
      }
    }

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_QUICK_ASK_EVENT, onCustomOpen);
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {}
      }
    };
  }, [open, openWithSelection]);

  const handleAttachClipboard = async () => {
    try {
      const echoBridge = (
        window as unknown as {
          echo?: { clipboard?: { readText?: () => Promise<string> } };
        }
      ).echo;
      let text = "";
      if (typeof echoBridge?.clipboard?.readText === "function") {
        text = String((await echoBridge.clipboard.readText()) ?? "");
      } else if (navigator.clipboard?.readText) {
        text = await navigator.clipboard.readText();
      }
      if (!text.trim()) {
        toast.info(copy.clipboardEmpty);
        return;
      }
      setAttachedContext(text.trim().slice(0, 2400));
      setAttachedLabel(copy.attachClipboard);
      toast.success(copy.clipboardAttached);
    } catch {
      toast.info(copy.clipboardEmpty);
    }
  };

  const handleCaptureScreen = async () => {
    try {
      const echoBridge = (
        window as unknown as {
          echo?: {
            desktop?: {
              captureAutomationPreview?: () => Promise<{
                summary?: string;
                title?: string;
                url?: string;
              }>;
            };
            echoBrowser?: {
              captureSnapshot?: () => Promise<{
                title?: string;
                url?: string;
                text?: string;
              }>;
            };
          };
        }
      ).echo;

      if (typeof echoBridge?.echoBrowser?.captureSnapshot === "function") {
        const snap = await echoBridge.echoBrowser.captureSnapshot();
        const summary = [snap?.title, snap?.url, snap?.text?.slice(0, 800)]
          .filter(Boolean)
          .join("\n");
        if (summary) {
          setAttachedContext(summary);
          setAttachedLabel(copy.captureScreen);
          toast.success(copy.screenAttached);
          return;
        }
      }
      if (typeof echoBridge?.desktop?.captureAutomationPreview === "function") {
        const snap = await echoBridge.desktop.captureAutomationPreview();
        const summary = [snap?.title, snap?.url, snap?.summary]
          .filter(Boolean)
          .join("\n");
        if (summary) {
          setAttachedContext(summary);
          setAttachedLabel(copy.captureScreen);
          toast.success(copy.screenAttached);
          return;
        }
      }
      toast.info(copy.screenUnavailable);
    } catch {
      toast.info(copy.screenUnavailable);
    }
  };

  const buildCombinedPrompt = () => {
    const cleanPrompt = prompt.trim();
    if (!attachedContext) return cleanPrompt;
    if (!cleanPrompt) return attachedContext;
    return `${cleanPrompt}\n\n---\n[${attachedLabel || copy.contextLabel}]\n${attachedContext}`;
  };

  const handleSubmit = () => {
    const combined = buildCombinedPrompt();
    if (!combined) return;
    setOpen(false);
    setPrompt("");
    setAttachedContext(null);
    setAttachedLabel(null);

    if (location.pathname.startsWith("/workspace/realtime/")) {
      dispatchQuickReply({ text: combined });
      return;
    }
    writePendingNewSession(combined);
    void navigate("/workspace/realtime/new");
  };

  const handleCompare = () => {
    const combined = buildCombinedPrompt();
    setOpen(false);
    window.dispatchEvent(
      new CustomEvent(OPEN_SPLIT_COMPARE_EVENT, {
        detail: { prompt: combined },
      }),
    );
  };

  if (!open) return null;

  return (
    <div
      data-testid="quick-ask-overlay"
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/35 px-4 pt-[14vh] backdrop-blur-[2px]"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        onClick={(e) => e.stopPropagation()}
        className="bg-popover/98 text-popover-foreground w-full max-w-2xl overflow-hidden rounded-2xl border border-border shadow-2xl backdrop-blur-xl"
      >
        {/* Top capsule bar */}
        <div className="flex items-center justify-between border-b bg-muted/25 px-4 py-2">
          <div className="flex items-center gap-2 text-xs font-medium">
            <SparklesIcon className="text-primary size-3.5" />
            <span>{copy.title}</span>
            <kbd className="text-muted-foreground bg-background rounded border px-1.5 py-0.5 font-mono text-[10px]">
              {copy.shortcut}
            </kbd>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => setOpen(false)}
            className="text-muted-foreground hover:text-foreground inline-flex size-6 items-center justify-center rounded-md hover:bg-muted"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>

        {/* Attached context preview chip */}
        {attachedContext ? (
          <div className="border-b bg-muted/20 px-4 py-2">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="text-primary font-medium">
                {attachedLabel || copy.contextLabel}
              </span>
              <button
                type="button"
                onClick={() => {
                  setAttachedContext(null);
                  setAttachedLabel(null);
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                {copy.clearContext}
              </button>
            </div>
            <p className="text-muted-foreground line-clamp-2 font-mono text-[11px]">
              {attachedContext}
            </p>
          </div>
        ) : null}

        {/* Prompt input */}
        <div className="p-3.5">
          <textarea
            ref={inputRef}
            data-testid="quick-ask-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            rows={3}
            placeholder={copy.placeholder}
            className="w-full resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground"
          />
        </div>

        {/* Bottom action pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-3.5 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => void handleAttachClipboard()}
            >
              <ClipboardIcon className="size-3.5" />
              {copy.attachClipboard}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => void handleCaptureScreen()}
            >
              <CameraIcon className="size-3.5" />
              {copy.captureScreen}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={handleCompare}
            >
              <Columns2Icon className="size-3.5" />
              {copy.compareModels}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-muted-foreground hidden text-[11px] sm:inline">
              {copy.hint}
            </span>
            <Button
              type="button"
              size="sm"
              className={cn("h-8 gap-1.5 px-3 text-xs")}
              disabled={!prompt.trim() && !attachedContext}
              onClick={handleSubmit}
            >
              <span>{copy.send}</span>
              <CornerDownLeftIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
