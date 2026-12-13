import { useState } from "react";
import { ArrowLeftIcon, MicIcon, MicOffIcon, PlayIcon, RadioIcon, VolumeXIcon } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AssistantBriefingStrip,
  AssistantGlobalPauseBar,
} from "@/components/workspace/assistant-control-tabs";
import { AssistantPushPanel } from "@/components/workspace/assistant-push-panel";
import { useAssistantDuties, useRunDutyNow } from "@/core/assistant/control";
import { useVoiceDictation } from "@/core/ambient/use-voice-dictation";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";

export function AssistantMobileCompanion() {
  const navigate = useNavigate();
  const duties = useAssistantDuties(true);
  const runDutyNow = useRunDutyNow();
  const [lastSpokenPrompt, setLastSpokenPrompt] = useState("");

  const dispatchVoicePrompt = (rawText: string) => {
    const clean = rawText.trim();
    if (!clean) return;
    setLastSpokenPrompt(clean);
    navigate(taskWorkspaceRoute({ prompt: clean }));
  };

  const voice = useVoiceDictation({
    duplex: true,
    autoSubmitDelayMs: 1400,
    onTranscript: () => {},
    onUtteranceComplete: (utterance) => {
      dispatchVoicePrompt(utterance);
    },
  });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-3 bg-background px-3 py-4 text-xs">
      <header className="flex items-center justify-between gap-2 px-1">
        <div>
          <h1 className="text-sm font-semibold">Echo 个人助理 · 随身审批</h1>
          <p className="text-micro text-muted-foreground">
            全双工语音唤醒、一键刹车、邮件草稿签批与职责试跑
          </p>
        </div>
        <Button asChild size="sm" variant="ghost">
          <Link to="/workspace/realtime/new">
            <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
            返回工作台
          </Link>
        </Button>
      </header>

      <section
        data-testid="assistant-mobile-voice-card"
        className="space-y-2.5 rounded-xl border border-border bg-card/80 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <RadioIcon className="size-3.5 text-primary" aria-hidden="true" />
            <h2 className="font-semibold">全双工语音对话</h2>
            <Badge variant={voice.listening ? "default" : "outline"} className="text-micro">
              {voice.listening ? "实时聆听中" : voice.supported ? "全双工就绪" : "语音模拟兼容"}
            </Badge>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1 text-micro text-muted-foreground">
            <input
              type="checkbox"
              checked={voice.duplex}
              onChange={(e) => voice.setDuplex(e.target.checked)}
              className="size-3 accent-primary"
            />
            全双工
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            data-testid="assistant-mobile-voice-toggle"
            variant={voice.listening ? "destructive" : "default"}
            onClick={() => voice.toggle()}
          >
            {voice.listening ? (
              <MicOffIcon className="mr-1.5 size-3.5" />
            ) : (
              <MicIcon className="mr-1.5 size-3.5" />
            )}
            {voice.listening ? "停止语音对话" : "按住 / 点击语音对话"}
          </Button>
          {voice.speaking && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => voice.interrupt()}
            >
              <VolumeXIcon className="mr-1 size-3.5" />
              打断播报
            </Button>
          )}
        </div>

        {voice.interimTranscript ? (
          <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-micro text-foreground">
            识别中：{voice.interimTranscript}
          </p>
        ) : lastSpokenPrompt ? (
          <p className="rounded-md bg-primary/10 px-2.5 py-1.5 text-micro text-primary">
            最近语音指令：{lastSpokenPrompt}
          </p>
        ) : null}

        {voice.error ? (
          <p role="alert" className="text-micro text-amber-600">
            {voice.error}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {[
            "汇报今日待审批与告警",
            "总结企业云盘最新文件",
            "执行今日晨间简报",
          ].map((phrase) => (
            <button
              key={phrase}
              type="button"
              onClick={() => dispatchVoicePrompt(phrase)}
              className="rounded-full border border-border bg-background px-2.5 py-1 text-micro text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              “{phrase}”
            </button>
          ))}
        </div>
      </section>

      <AssistantGlobalPauseBar open />
      <AssistantBriefingStrip open />

      <section className="space-y-2 rounded-xl border border-border p-3">
        <div className="flex items-center justify-between">
          <h2 className="font-medium">长期值守职责</h2>
          <Badge variant="outline" className="text-micro">
            {duties.data?.duties.length ?? 0} 项
          </Badge>
        </div>
        {(duties.data?.duties ?? []).length === 0 ? (
          <p className="text-micro text-muted-foreground">暂无长期职责配置。</p>
        ) : (
          <ul className="space-y-1.5">
            {(duties.data?.duties ?? []).map((duty) => (
              <li
                key={duty.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 p-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{duty.title}</p>
                  <p className="truncate text-micro text-muted-foreground">
                    Cron: {duty.schedule}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runDutyNow.isPending}
                  onClick={() => runDutyNow.mutate(duty.id)}
                >
                  <PlayIcon className="size-3" aria-hidden="true" />
                  立即运行
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AssistantPushPanel open />
    </main>
  );
}
