import { useState } from "react";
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
import { clearComputerAnnotations } from "@/core/computer/api";
import { useCopilotRun } from "@/core/computer/use-copilot-run";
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
  const {
    activeRun,
    voice,
    notice,
    setNotice,
    text,
    edit,
    needsReview,
    review,
    canSend,
    stopping,
    handleSteer,
    handleTakeover,
  } = useCopilotRun({
    lang: locale,
    reason: "chat_strip",
    enabled: isStreaming || activeSurface !== null,
    onVoiceDraft,
  });
  const [clearing, setClearing] = useState(false);

  if (!activeRun && activeSurface === null) return null;

  async function handleClearAnnotations() {
    if (clearing) return;
    setClearing(true);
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
      setClearing(false);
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
            disabled={!voice.supported || stopping}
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
              disabled={clearing}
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
              disabled={!activeRun || stopping}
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
        <form onSubmit={handleSteer} className="flex gap-1.5">
          <Input
            value={text}
            maxLength={500}
            onChange={(e) => edit(e.target.value)}
            placeholder="运行中随时插话纠偏或说“停下”…"
            aria-label="对话页实时插话纠偏"
            className="h-7 text-xs"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={!canSend}
            className="h-7 shrink-0 gap-1 px-2 text-xs"
          >
            <SendIcon className="size-3" aria-hidden="true" />
            纠偏
          </Button>
        </form>
      )}

      {activeRun && needsReview && !stopping && (
        <div
          className="flex min-w-0 flex-wrap items-center gap-2 text-xs"
          role="status"
        >
          <span className="min-w-0 flex-1 break-words">
            任务已切换，请复核草稿。当前目标为「{activeRun.goal}」
          </span>
          <Button type="button" size="sm" variant="outline" onClick={review}>
            保留给当前任务
          </Button>
        </div>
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
