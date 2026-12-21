import {
  ArrowLeftIcon,
  BellRingIcon,
  HomeIcon,
  MicIcon,
  MicOffIcon,
  PlayIcon,
  RadioIcon,
  SendIcon,
  ShieldCheckIcon,
  VolumeXIcon,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AssistantBriefingStrip,
  AssistantGlobalPauseBar,
} from "@/components/workspace/assistant-control-tabs";
import { AssistantPushPanel } from "@/components/workspace/assistant-push-panel";
import { IosApprovalTray } from "@/components/workspace/ios-companion/ios-approval-tray";
import { IosInstallBanner } from "@/components/workspace/ios-companion/ios-install-banner";
import { IosVaultThemePane } from "@/components/workspace/ios-companion/ios-vault-theme-pane";
import { useVoiceDictation } from "@/core/ambient/use-voice-dictation";
import { useAssistantDuties, useRunDutyNow } from "@/core/assistant/control";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { cn } from "@/lib/utils";

type CompanionTab = "today" | "voice" | "duties" | "vault";

export function AssistantMobileCompanion() {
  const navigate = useNavigate();
  const duties = useAssistantDuties(true);
  const runDutyNow = useRunDutyNow();
  const [activeTab, setActiveTab] = useState<CompanionTab>("today");
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [draftPrompt, setDraftPrompt] = useState("");
  const [lastSpokenPrompt, setLastSpokenPrompt] = useState("");

  const dispatchPrompt = (rawText: string) => {
    const clean = rawText.trim();
    if (!clean) return;
    setLastSpokenPrompt(clean);
    setDraftPrompt("");
    navigate(taskWorkspaceRoute({ prompt: clean }));
  };

  const voice = useVoiceDictation({
    duplex: true,
    autoSubmitDelayMs: 1400,
    onTranscript: () => {},
    onUtteranceComplete: (utterance) => {
      dispatchPrompt(utterance);
    },
  });

  const renderVoiceCard = () => (
    <section
      data-testid="assistant-mobile-voice-card"
      className="space-y-2.5 rounded-xl border border-border bg-card/85 p-3"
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
          最近指令：{lastSpokenPrompt}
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
            onClick={() => dispatchPrompt(phrase)}
            className="rounded-full border border-border bg-background px-2.5 py-1 text-micro text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            “{phrase}”
          </button>
        ))}
      </div>
    </section>
  );

  return (
    <div className="min-h-screen bg-background text-xs">
      <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-3 px-3 pt-[max(1rem,env(safe-area-inset-top))] pb-[calc(5.25rem+env(safe-area-inset-bottom))]">
        <header className="flex items-center justify-between gap-2 px-1">
          <div>
            <h1 className="text-sm font-semibold">Echo 个人助理 · 随身审批</h1>
            <p className="text-micro text-muted-foreground">
              iPhone 零商店 PWA 伴侣 · 随身审批、语音唤醒与主权保险箱
            </p>
          </div>
          <Button asChild size="sm" variant="ghost">
            <Link to="/workspace/realtime/new">
              <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
              工作台
            </Link>
          </Button>
        </header>

        {activeTab === "today" ? (
          <>
            <IosInstallBanner onOpenPushTab={() => setActiveTab("duties")} />
            <IosApprovalTray onPendingCountChange={setPendingApprovals} />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                dispatchPrompt(draftPrompt);
              }}
              className="flex items-center gap-2 rounded-xl border border-border bg-card/85 p-2"
            >
              <input
                type="text"
                data-testid="ios-quick-prompt-input"
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                placeholder="向家里电脑 / NAS 发送远程任务…"
                className="min-w-0 flex-1 bg-transparent px-1.5 text-xs outline-none placeholder:text-muted-foreground"
              />
              <Button
                type="submit"
                size="sm"
                data-testid="ios-quick-prompt-send"
                disabled={!draftPrompt.trim()}
                className="h-7 px-2.5 text-micro"
              >
                <SendIcon className="mr-1 size-3" aria-hidden="true" />
                发送
              </Button>
            </form>
            {renderVoiceCard()}
            <AssistantGlobalPauseBar open />
            <AssistantBriefingStrip open />
          </>
        ) : null}

        {activeTab === "voice" ? renderVoiceCard() : null}

        {activeTab === "duties" ? (
          <>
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
          </>
        ) : null}

        {activeTab === "vault" ? <IosVaultThemePane /> : null}
      </main>

      <nav
        aria-label="iOS 伴侣底部导航"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border/70 bg-background/85 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
      >
        <div className="mx-auto grid max-w-md grid-cols-4 gap-1">
          {[
            { id: "today" as const, label: "今日", icon: HomeIcon, badge: pendingApprovals },
            { id: "voice" as const, label: "语音", icon: MicIcon, badge: 0 },
            { id: "duties" as const, label: "值守推送", icon: BellRingIcon, badge: 0 },
            { id: "vault" as const, label: "保险箱", icon: ShieldCheckIcon, badge: 0 },
          ].map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`ios-tab-${item.id}`}
                onClick={() => setActiveTab(item.id)}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-micro transition-colors",
                  active
                    ? "bg-primary/12 font-semibold text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <div className="relative">
                  <item.icon className="size-4" aria-hidden="true" />
                  {item.badge > 0 ? (
                    <span
                      data-testid="ios-tab-today-badge"
                      className="absolute -top-1.5 -right-2.5 inline-flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-micro font-bold text-destructive-foreground"
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </div>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
