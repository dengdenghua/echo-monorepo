import {
  EyeOffIcon,
  HandIcon,
  MicIcon,
  MicOffIcon,
  SendIcon,
  SparklesIcon,
  ZapIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCopilotRun } from "@/core/computer/use-copilot-run";
import { useI18n } from "@/core/i18n/hooks";

const FEATURE_PILLS = [
  { id: "uia", label: "UIA 零图快路径", Icon: ZapIcon },
  { id: "mask", label: "本地隐私遮罩", Icon: EyeOffIcon },
  { id: "takeover", label: "动鼠标 / Esc×2 硬接管", Icon: HandIcon },
  { id: "overlay", label: "意图叠层指引", Icon: SparklesIcon },
] as const;

export function ComputerCopilotBar() {
  const { locale } = useI18n();
  const {
    activeRun,
    voice,
    notice,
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
    reason: "ui_button",
  });

  return (
    <section
      aria-label="低成本同屏共驾"
      className="workspace-panel flex flex-col gap-3 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ui font-semibold">低成本同屏共驾</span>
          {FEATURE_PILLS.map(({ id, label, Icon }) => (
            <span
              key={id}
              className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-muted/40 px-2.5 py-0.5 text-xs text-muted-foreground"
            >
              <Icon className="size-3 text-foreground/70" aria-hidden="true" />
              {label}
            </span>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={!activeRun || stopping}
          onClick={() => void handleTakeover()}
          className="gap-1.5"
        >
          <HandIcon className="size-3.5" aria-hidden="true" />
          立即接管 (Esc×2)
        </Button>
      </div>

      {activeRun && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/45 px-3 py-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            {stopping ? "正在交还控制权" : "共驾运行中"}
          </span>
          <span>UIA 快路径 {activeRun.uia_fast_steps} 步</span>
          <span>· 视觉 {activeRun.vision_steps} 步</span>
          <span>· 已本地遮罩 {activeRun.redacted_regions} 处敏感区域</span>
          {activeRun.last_intent && (
            <span className="truncate text-foreground/80">
              · 当前意图：{activeRun.last_intent}
            </span>
          )}
        </div>
      )}

      <form onSubmit={handleSteer} className="flex gap-2">
        <Input
          value={text}
          maxLength={500}
          onChange={(e) => edit(e.target.value)}
          placeholder="运行中随时插话纠偏（例如：改点右上角导出 / 停下），无需中断重启"
          aria-label="实时插话纠偏"
          className="h-8 text-xs"
        />
        <Button
          type="button"
          size="sm"
          variant={voice.listening ? "default" : "outline"}
          disabled={!voice.supported || stopping}
          onClick={() => voice.toggle()}
          title={
            !voice.supported
              ? "当前浏览器不支持语音识别"
              : voice.listening
                ? "停止语音插话"
                : "语音插话纠偏"
          }
          aria-label={voice.listening ? "停止语音插话" : "语音插话"}
          aria-pressed={voice.listening}
          className="h-8 shrink-0 gap-1"
        >
          {voice.listening ? (
            <>
              <MicOffIcon
                className="size-3.5 motion-safe:animate-pulse"
                aria-hidden="true"
              />
              停止聆听
            </>
          ) : (
            <>
              <MicIcon className="size-3.5" aria-hidden="true" />
              语音插话
            </>
          )}
        </Button>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={!canSend}
          className="h-8 shrink-0 gap-1"
        >
          <SendIcon className="size-3" aria-hidden="true" />
          插话纠偏
        </Button>
      </form>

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
                : "正在聆听：请说出纠偏指令（说“停下”可立即接管）…"
            : voice.error || notice}
        </p>
      )}
    </section>
  );
}
