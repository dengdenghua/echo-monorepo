import { type FormEvent, useEffect, useState } from "react";
import {
  CrosshairIcon,
  EraserIcon,
  HandIcon,
  MicIcon,
  MicOffIcon,
  MonitorIcon,
  SendIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type ComputerCopilotStatus,
  clearComputerAnnotations,
  fetchComputerCopilotStatus,
  sendComputerCopilotSteer,
  triggerComputerCopilotTakeover,
} from "@/core/computer/api";
import { useCopilotVoiceSteer } from "@/core/computer/use-copilot-voice-steer";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

export interface ChatCopilotStripProps {
  activeSurface: "computer" | "guide" | null;
  isStreaming: boolean;
  onSelectSurface: (surface: "computer" | "guide" | null) => void;
  onVoiceDraft: (text: string) => void;
}

/**
 * Compact desktop co-pilot strip inside ChatComposer.
 * Renders only when `@Guide` / `@Computer` is active or a desktop loop is
 * currently running so normal text chats stay completely clean.
 */
export function ChatCopilotStrip({
  activeSurface,
  isStreaming,
  onSelectSurface,
  onVoiceDraft,
}: ChatCopilotStripProps) {
  const { locale } = useI18n();
  const [status, setStatus] = useState<ComputerCopilotStatus | null>(null);
  const [steerText, setSteerText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<"steer" | "takeover" | "clear" | null>(null);

  const shouldPoll = isStreaming || activeSurface !== null;
  useEffect(() => {
    if (!shouldPoll || typeof fetchComputerCopilotStatus !== "function") {
      setStatus(null);
      return;
    }
    let mounted = true;
    const poll = () => {
      void fetchComputerCopilotStatus()
        .then((next) => {
          if (mounted) setStatus(next);
        })
        .catch(() => undefined);
    };
    poll();
    const timer = window.setInterval(poll, 2500);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [shouldPoll]);

  const activeRun = status?.active_run ?? null;

  const voice = useCopilotVoiceSteer({
    runId: activeRun?.run_id,
    active: activeRun !== null,
    lang: locale,
    onSteerResult: (res, transcript) => {
      if (res.takeover_triggered) {
        setNotice(`已收到语音停止指令（${transcript}），正在交还控制权。`);
      } else if (res.accepted) {
        setNotice(`已语音纠偏：「${transcript}」`);
      } else {
        setNotice(`语音识别：「${transcript}」`);
      }
    },
    onDraftTranscript: (transcript) => {
      onVoiceDraft(transcript);
      setNotice(`已听写输入：「${transcript}」`);
    },
    onSteerError: () => {
      setNotice("语音纠偏发送失败，请检查后端连接。");
    },
  });

  if (!activeRun && activeSurface === null) {
    return null;
  }

  async function handleSteer(event: FormEvent) {
    event.preventDefault();
    const text = steerText.trim();
    if (!text || busy) return;
    setBusy("steer");
    setNotice(null);
    try {
      const res = await sendComputerCopilotSteer(text, {
        runId: activeRun?.run_id,
        source: "text",
      });
      if (res.takeover_triggered) {
        setNotice("已触发停止并交还控制权。");
        setSteerText("");
      } else if (res.accepted) {
        setNotice(`已注入纠偏指令（排队 ${res.queued ?? 1} 条）`);
        setSteerText("");
      } else {
        setNotice("当前没有运行中的共驾循环。");
      }
    } catch {
      setNotice("发送纠偏失败，请确认本地后端在线。");
    } finally {
      setBusy(null);
    }
  }

  async function handleTakeover() {
    if (busy) return;
    setBusy("takeover");
    setNotice(null);
    try {
      const res = await triggerComputerCopilotTakeover(
        "chat_strip",
        activeRun?.run_id,
      );
      setNotice(
        res.active
          ? "已触发立即接管，后续动作已暂停。"
          : "当前无运行中循环，可随时动鼠标或双击 Esc 刹停。",
      );
    } catch {
      setNotice("触发接管失败，请直接物理动鼠标或双击 Esc。");
    } finally {
      setBusy(null);
    }
  }

  async function handleClearAnnotations() {
    if (busy) return;
    setBusy("clear");
    setNotice(null);
    try {
      const res = await clearComputerAnnotations();
      setNotice(
        res.cleared > 0
          ? `已清除 ${res.cleared} 处屏幕标注。`
          : "当前没有活跃屏幕标注。",
      );
    } catch {
      setNotice("清除屏幕标注失败，请确认本地后端在线。");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      data-testid="chat-copilot-strip"
      className="mx-2 mt-2 flex flex-col gap-2 rounded-xl border border-border-subtle bg-muted/35 px-3 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            onSelectSurface(activeSurface === "guide" ? null : "guide")
          }
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium transition-colors",
            activeSurface === "guide"
              ? "border-primary/30 bg-primary/12 text-primary"
              : "border-border-subtle bg-background/70 text-muted-foreground hover:text-foreground",
          )}
        >
          <CrosshairIcon className="size-3" aria-hidden="true" />
          同屏指引
        </button>
        <button
          type="button"
          onClick={() =>
            onSelectSurface(activeSurface === "computer" ? null : "computer")
          }
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium transition-colors",
            activeSurface === "computer"
              ? "border-primary/30 bg-primary/12 text-primary"
              : "border-border-subtle bg-background/70 text-muted-foreground hover:text-foreground",
          )}
        >
          <MonitorIcon className="size-3" aria-hidden="true" />
          同屏共驾
        </button>
        {activeRun ? (
          <span className="text-muted-foreground">
            UIA 快路径 {activeRun.uia_fast_steps} 步 · 视觉{" "}
            {activeRun.vision_steps} 步 · 已遮罩 {activeRun.redacted_regions} 处
          </span>
        ) : (
          <span className="text-muted-foreground">
            {activeSurface === "guide"
              ? "仅高亮画框与意图，不点击桌面"
              : "UIA 零图优先 + 本地隐私打码 + 动鼠标 / Esc×2 接管"}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant={voice.listening ? "default" : "outline"}
            disabled={!voice.supported || busy !== null}
            onClick={() => voice.toggle()}
            title={!voice.supported ? "当前浏览器不支持语音识别" : "语音插话"}
            aria-label={voice.listening ? "停止语音插话" : "语音插话"}
            className="h-6 gap-1 px-2 text-xs"
          >
            {voice.listening ? (
              <MicOffIcon
                className="size-3 motion-safe:animate-pulse"
                aria-hidden="true"
              />
            ) : (
              <MicIcon className="size-3" aria-hidden="true" />
            )}
            {voice.listening ? "停止" : "语音插话"}
          </Button>
          {(activeSurface === "guide" || activeRun !== null) && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="chat-copilot-clear-marks"
              disabled={busy !== null}
              onClick={() => void handleClearAnnotations()}
              className="h-6 gap-1 px-2 text-xs"
            >
              <EraserIcon className="size-3" aria-hidden="true" />
              清标注
            </Button>
          )}
          {activeRun && (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy !== null}
              onClick={() => void handleTakeover()}
              className="h-6 gap-1 px-2 text-xs"
            >
              <HandIcon className="size-3" aria-hidden="true" />
              立即接管 (Esc×2)
            </Button>
          )}
          {activeSurface && !activeRun && (
            <button
              type="button"
              onClick={() => onSelectSurface(null)}
              aria-label="关闭同屏模式"
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {activeRun && (
        <form onSubmit={(e) => void handleSteer(e)} className="flex gap-1.5">
          <Input
            value={steerText}
            onChange={(e) => setSteerText(e.target.value)}
            placeholder="运行中随时插话纠偏或说“停下”…"
            aria-label="对话页实时插话纠偏"
            className="h-7 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={busy !== null || !steerText.trim()}
            className="h-7 shrink-0 gap-1 px-2 text-xs"
          >
            <SendIcon className="size-3" aria-hidden="true" />
            纠偏
          </Button>
        </form>
      )}

      {(voice.listening || voice.error || notice) && (
        <p role="status" className="text-xs text-muted-foreground">
          {voice.listening
            ? voice.interimTranscript
              ? `正在聆听：${voice.interimTranscript}`
              : notice
                ? `${notice} · 持续聆听中…`
                : "正在聆听：请说出指令…"
            : voice.error || notice}
        </p>
      )}
    </div>
  );
}
