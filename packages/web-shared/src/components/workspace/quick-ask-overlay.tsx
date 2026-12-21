import {
  CameraIcon,
  ClipboardIcon,
  Columns2Icon,
  CornerDownLeftIcon,
  EraserIcon,
  MicIcon,
  OctagonXIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  clearComputerAnnotations,
  sendComputerCopilotSteer,
  triggerComputerCopilotTakeover,
  type ComputerCopilotActiveRun,
} from "@/core/computer/api";
import { acknowledgesRun, watchCopilotRun } from "@/core/computer/copilot-target";
import { useI18n } from "@/core/i18n/hooks";
import { quickAskCopy } from "@/core/i18n/locales/workspace-tools";
import { dispatchQuickReply } from "@/core/messages/quick-reply";
import { writePendingNewSession } from "@/core/threads/pending-new-session";
import { isString, objectLike } from "@/core/utils/guards";
import {
  ASSISTANT_TOGGLE_VOICE_EVENT,
  PENDING_AUTO_VOICE_KEY,
} from "@/components/workspace/realtime/echo-live-companion-controls";
import { OPEN_SKYDIVE_MINI_EVENT } from "@/components/workspace/realtime/skydive-mini-pill";
import { OPEN_SPLIT_COMPARE_EVENT } from "@/components/workspace/realtime/split-compare-dialog";
import { cn } from "@/lib/utils";

export const OPEN_QUICK_ASK_EVENT = "echo:open-quick-ask";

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
  const [draft, setDraft] = useState<{ text: string; runId?: string }>({ text: "" });
  const prompt = draft.text;
  const [sending, setSending] = useState(false);
  const request = useRef(0);
  const [attachedContext, setAttachedContext] = useState<string | null>(null);
  const [attachedLabel, setAttachedLabel] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<ComputerCopilotActiveRun | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const isZh = locale.toLowerCase().startsWith("zh");

  const triggerVoiceMode = useCallback(() => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent(ASSISTANT_TOGGLE_VOICE_EVENT));
    if (!location.pathname.startsWith("/workspace/realtime/")) {
      try {
        window.sessionStorage.setItem(PENDING_AUTO_VOICE_KEY, "1");
      } catch {
        // Ignore storage errors in restricted environments.
      }
      void navigate("/workspace/realtime/new");
    }
  }, [location.pathname, navigate]);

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
    if (!open) {
      setActiveRun(null);
      setSending(false);
      return;
    }
    const dispose = watchCopilotRun(setActiveRun);
    return () => {
      request.current++;
      dispose();
    };
  }, [open]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isAltSpace =
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "Space" &&
        !isEditableTarget(event.target);
      const isCtrlSpace =
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.code === "Space" &&
        !isEditableTarget(event.target);
      const isModShiftSpace =
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.code === "Space";
      const isToggleVoiceShortcut =
        open &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "d";

      if (isToggleVoiceShortcut) {
        event.preventDefault();
        triggerVoiceMode();
        return;
      }

      if (isAltSpace || isCtrlSpace || isModShiftSpace) {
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
      const detail = event instanceof CustomEvent ? objectLike(event.detail) : undefined;
      openWithSelection(isString(detail?.text) ? detail.text : undefined);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_QUICK_ASK_EVENT, onCustomOpen);

    // Subscribe to Echo-Shell native global hotkey / Tray IPC events when present.
    const echoBridge = window.echo;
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
  }, [open, openWithSelection, triggerVoiceMode]);

  const handleAttachClipboard = async () => {
    try {
      const echoBridge = window.echo;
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
      const browser = objectLike(objectLike(window.echo)?.echoBrowser);
      if (typeof browser?.captureSnapshot === "function") {
        const response = objectLike(await browser.captureSnapshot());
        const snap = objectLike(response?.snapshot) ?? response;
        const text = isString(snap?.text) ? snap.text.slice(0, 800) : undefined;
        const summary = [snap?.title, snap?.url, text]
          .filter(isString)
          .join("\n");
        if (summary) {
          setAttachedContext(summary);
          setAttachedLabel(copy.captureScreen);
          toast.success(copy.screenAttached);
          return;
        }
      }
      const desktop = objectLike(window.echo?.desktop);
      if (typeof desktop?.captureAutomationPreview === "function") {
        const snap = objectLike(await desktop.captureAutomationPreview());
        const summary = [snap?.title, snap?.url, snap?.summary ?? snap?.sourceName]
          .filter(isString)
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

  const runId = activeRun?.run_id;
  const review = Boolean(prompt.trim() && !attachedContext && draft.runId !== runId);
  const busy = sending || Boolean(activeRun?.takeover_requested && !attachedContext);

  const handleSubmit = async () => {
    const combined = buildCombinedPrompt();
    if (!combined || review || busy) return;
    if (runId && !attachedContext) {
      const id = ++request.current;
      setSending(true);
      try {
        const res = await sendComputerCopilotSteer(prompt.trim(), { runId, source: "text" });
        if (id !== request.current) return;
        if (!res.accepted || !acknowledgesRun(res, runId)) throw new Error("Unconfirmed run");
        toast.success(isZh ? "任务已收到指令" : "Task received your instruction");
        setOpen(false);
        setDraft({ text: "" });
      } catch {
        if (id === request.current) {
          toast.error(isZh ? "指令未确认，草稿已保留。请检查当前任务。" : "Delivery unconfirmed. Check the task before retrying.");
        }
      } finally {
        if (id === request.current) setSending(false);
      }
      return;
    }

    setOpen(false);
    setDraft({ text: "" });
    setAttachedContext(null);
    setAttachedLabel(null);
    if (location.pathname.startsWith("/workspace/realtime/")) {
      dispatchQuickReply({ text: combined });
      return;
    }
    writePendingNewSession(combined);
    void navigate("/workspace/realtime/new");
  };

  const handleStopActiveRun = async () => {
    if (!runId) return;
    const id = ++request.current;
    setSending(true);
    try {
      const res = await triggerComputerCopilotTakeover("capsule_stop", runId);
      if (id !== request.current) return;
      if (!res.active || !acknowledgesRun(res, runId)) throw new Error("Unconfirmed stop");
      setActiveRun((run) => run?.run_id === runId ? null : run);
      toast.success(isZh ? "已请求停止，正在交还控制权" : "Stop requested");
    } catch {
      if (id === request.current) toast.error(isZh ? "停止未确认，请移动鼠标或双击 Esc。" : "Stop unconfirmed. Move your mouse or double-press Esc.");
    } finally {
      if (id === request.current) setSending(false);
    }
  };


  const handleClearAnnotations = async () => {
    try {
      const res = await clearComputerAnnotations();
      toast.success(
        isZh
          ? res.cleared > 0
            ? `已清除 ${res.cleared} 处屏幕标注`
            : "当前没有活跃标注"
          : res.cleared > 0
            ? `Cleared ${res.cleared} screen annotation(s)`
            : "No active annotations",
      );
    } catch {
      toast.info(isZh ? "清除屏幕标注失败" : "Failed to clear annotations");
    }
  };

  const handleToggleVoice = () => {
    triggerVoiceMode();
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
            <kbd className="text-muted-foreground bg-background rounded border px-1.5 py-0.5 font-mono text-micro">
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

        {/* Active Computer Co-Pilot live steering banner */}
        {activeRun ? (
          <div
            data-testid="quick-ask-active-run"
            className="flex items-center justify-between gap-2 border-b bg-amber-500/10 px-4 py-2 text-xs"
          >
            <div className="min-w-0 truncate">
              <span className="font-medium text-amber-600 dark:text-amber-400">
                {isZh ? "正在操作电脑" : "Operating computer"}
              </span>
              <span className="text-muted-foreground mx-1.5">·</span>
              <span className="truncate">{activeRun.goal}</span>
            </div>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="h-6 shrink-0 gap-1 px-2 text-micro"
              onClick={() => void handleStopActiveRun()}
            >
              <OctagonXIcon className="size-3" />
              {isZh ? "停止" : "Stop"}
            </Button>
          </div>
        ) : null}

        {/* Attached context preview chip */}
        {attachedContext ? (
          <div className="border-b bg-muted/20 px-4 py-2">
            <div className="mb-1 flex items-center justify-between text-micro">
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
            <p className="text-muted-foreground line-clamp-2 font-mono text-micro">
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
            readOnly={sending}
            onChange={(e) => setDraft({
              text: e.target.value,
              runId: prompt.trim() ? draft.runId : runId,
            })}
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

        {review && (
          <div role="status" className="flex items-center justify-between gap-2 text-xs">
            <span>{isZh ? "任务已切换，请复核草稿。" : "The task changed. Review your draft."}</span>
            <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => setDraft({ text: prompt, runId })}>
              {runId ? (isZh ? "保留给当前任务" : "Use for this task") : (isZh ? "改为聊天草稿" : "Use as chat draft")}
            </Button>
          </div>
        )}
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
              onClick={handleToggleVoice}
            >
              <MicIcon className="size-3.5" />
              {isZh ? "语音 (Ctrl+D)" : "Voice (Ctrl+D)"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="quick-ask-skydive-mini-btn"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => {
                setOpen(false);
                window.dispatchEvent(
                  new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, {
                    detail: { autoStart: true },
                  }),
                );
              }}
            >
              <MicIcon className="size-3.5" />
              {isZh ? "悬浮语音球" : "Voice Pill"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => void handleClearAnnotations()}
            >
              <EraserIcon className="size-3.5" />
              {isZh ? "清标注" : "Clear Marks"}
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
            <span className="text-muted-foreground hidden text-micro sm:inline">
              {copy.hint}
            </span>
            <Button
              type="button"
              size="sm"
              className={cn("h-8 gap-1.5 px-3 text-xs")}
              disabled={busy || review || (!prompt.trim() && !attachedContext)}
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
