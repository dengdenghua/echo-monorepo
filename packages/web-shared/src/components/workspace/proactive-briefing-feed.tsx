import { QueryClientContext, useQuery } from "@tanstack/react-query";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  BellDotIcon,
  CheckCircle2Icon,
  ClockIcon,
  SparklesIcon,
  TargetIcon,
} from "lucide-react";
import { useContext } from "react";
import { useNavigate } from "react-router-dom";

import {
  assistantActivityRoute,
  useAssistantActivity,
} from "@/core/assistant/activity";
import { listAutomations } from "@/core/automation/agent-automations-api";
import { useI18n } from "@/core/i18n/hooks";
import { loadMemory } from "@/core/memory/api";
import { cn } from "@/lib/utils";
import type { ComposerImageInjectionDetail } from "@/components/workspace/chat-input-box/helpers";

const PATROL_PROMPT_ZH =
  "巡检我今天未处理的邮件、群消息、日程冲突与正在进行的项目目标，整理成待确认行动清单：";
const PATROL_PROMPT_EN =
  "Review my unread messages, schedule conflicts, and active goals today, and draft a concise action list:";

function fillComposerPrompt(text: string) {
  const detail: ComposerImageInjectionDetail = { text };
  window.dispatchEvent(
    new CustomEvent("echo:inject-composer-images", { detail }),
  );
}

export function ProactiveBriefingFeed({
  className,
}: {
  className?: string;
}) {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) return null;
  return <ProactiveBriefingFeedInner className={className} />;
}

function ProactiveBriefingFeedInner({
  className,
}: {
  className?: string;
}) {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const navigate = useNavigate();

  const activity = useAssistantActivity(true);
  const automationsQuery = useQuery({
    queryKey: ["automations-briefing"],
    queryFn: listAutomations,
    staleTime: 30_000,
    retry: false,
  });
  const memoryQuery = useQuery({
    queryKey: ["memory"],
    queryFn: () => loadMemory(),
    staleTime: 60_000,
    retry: false,
  });

  const activityItems = activity.data?.items ?? [];
  const attentionItems = activityItems.filter((i) => i.state === "attention");
  const workingItems = activityItems.filter((i) => i.state === "working");
  const completedItems = activityItems.filter((i) => i.state === "completed");
  const highlightActivity = [
    ...attentionItems,
    ...workingItems,
    ...completedItems,
  ].slice(0, 2);

  const unreadRuns = automationsQuery.data?.summary.unread_runs ?? 0;
  const enabledAutomations = automationsQuery.data?.summary.enabled ?? 0;

  const activeGoals = (memoryQuery.data?.facts ?? [])
    .filter((fact) =>
      /goal|project|todo|commit|deadline|target|目标|待办|计划|里程碑|项目|截止/i.test(
        `${fact.category} ${fact.content}`,
      ),
    )
    .slice(0, 2);

  const topOfMind = memoryQuery.data?.user?.topOfMind?.summary?.trim() ?? "";
  const patrolPrompt = isZh ? PATROL_PROMPT_ZH : PATROL_PROMPT_EN;

  const hasLiveSignals =
    highlightActivity.length > 0 ||
    unreadRuns > 0 ||
    activeGoals.length > 0 ||
    Boolean(topOfMind);

  return (
    <section
      data-testid="proactive-briefing-feed"
      aria-label={isZh ? "主动简报与待处理动态" : "Proactive briefing feed"}
      className={cn(
        "mt-4 w-full max-w-2xl rounded-2xl border border-border/60 bg-card/55 p-3 text-left backdrop-blur-sm",
        className,
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground/85">
          <SparklesIcon className="size-3.5 text-primary" aria-hidden="true" />
          <span>{isZh ? "今日主动动态" : "Proactive Briefing"}</span>
          {unreadRuns > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold text-primary">
              <BellDotIcon className="size-3" aria-hidden="true" />
              {isZh ? `${unreadRuns} 条未读巡检` : `${unreadRuns} unread`}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => fillComposerPrompt(patrolPrompt)}
          className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
        >
          <ClockIcon className="size-3" aria-hidden="true" />
          <span>{isZh ? "一键巡检今日事项" : "Run daily check"}</span>
        </button>
      </div>

      {!hasLiveSignals ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => fillComposerPrompt(patrolPrompt)}
            className="group flex items-start justify-between gap-2 rounded-xl border border-border/50 bg-background/60 p-2.5 text-left transition hover:border-primary/35 hover:bg-background"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <ActivityIcon className="size-3.5 text-primary" aria-hidden="true" />
                <span>{isZh ? "全渠道晨间简报" : "Morning Digest"}</span>
              </div>
              <p className="line-clamp-1 text-[11px] text-muted-foreground">
                {isZh
                  ? "汇总邮件、日历与关联频道的待处理消息"
                  : "Summarize messages, calendar & pending items"}
              </p>
            </div>
            <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60 transition group-hover:text-primary" />
          </button>
          <button
            type="button"
            onClick={() =>
              fillComposerPrompt(
                isZh
                  ? "把这周我要跟进的重点目标整理成自动提醒计划："
                  : "Turn my weekly priorities into an automated check-in schedule:",
              )
            }
            className="group flex items-start justify-between gap-2 rounded-xl border border-border/50 bg-background/60 p-2.5 text-left transition hover:border-primary/35 hover:bg-background"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <TargetIcon className="size-3.5 text-emerald-500" aria-hidden="true" />
                <span>
                  {isZh
                    ? `定时后台巡视${enabledAutomations > 0 ? `（${enabledAutomations} 个已启用）` : ""}`
                    : `Background Patrols${enabledAutomations > 0 ? ` (${enabledAutomations})` : ""}`}
                </span>
              </div>
              <p className="line-clamp-1 text-[11px] text-muted-foreground">
                {isZh
                  ? "让回芽 7×24 在后台巡检并备好行动草稿"
                  : "Monitor topics & prepare action drafts asynchronously"}
              </p>
            </div>
            <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60 transition group-hover:text-emerald-500" />
          </button>
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {highlightActivity.map((item) => {
            const target = assistantActivityRoute(item);
            const stateTone =
              item.state === "attention"
                ? "text-warning"
                : item.state === "working"
                  ? "text-primary"
                  : "text-emerald-500";
            const stateLabel =
              item.state === "attention"
                ? isZh
                  ? "待确认"
                  : "Needs review"
                : item.state === "working"
                  ? isZh
                    ? "后台运行中"
                    : "Running"
                  : isZh
                    ? "已完成"
                    : "Completed";
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (target) void navigate(target);
                }}
                className="group flex items-start justify-between gap-2 rounded-xl border border-border/50 bg-background/70 p-2.5 text-left transition hover:border-primary/35 hover:bg-background"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <CheckCircle2Icon
                      className={cn("size-3.5 shrink-0", stateTone)}
                      aria-hidden="true"
                    />
                    <span className="truncate text-foreground">{item.title}</span>
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    <span className={cn("mr-1.5 font-medium", stateTone)}>
                      {stateLabel}
                    </span>
                    {(() => {
                      const raw = (
                        item.reason ||
                        item.project_name ||
                        item.status ||
                        ""
                      ).trim();
                      if (!isZh) return raw;
                      if (!raw || raw.toLowerCase() === "failed") {
                        return "执行异常，点击查看";
                      }
                      if (raw.toLowerCase() === "waiting") {
                        return "等待你的确认";
                      }
                      if (raw.toLowerCase() === "running") {
                        return "后台运行中";
                      }
                      if (raw.toLowerCase() === "completed") {
                        return "点击查看详情";
                      }
                      return raw;
                    })()}
                  </p>
                </div>
                {target ? (
                  <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60 transition group-hover:text-primary" />
                ) : null}
              </button>
            );
          })}

          {activeGoals.map((goal) => (
            <button
              key={goal.id}
              type="button"
              onClick={() =>
                fillComposerPrompt(
                  isZh
                    ? `跟进一下记忆中的目标进度：${goal.content}`
                    : `Check in on my tracked goal: ${goal.content}`,
                )
              }
              className="group flex items-start justify-between gap-2 rounded-xl border border-border/50 bg-background/70 p-2.5 text-left transition hover:border-emerald-500/35 hover:bg-background"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <TargetIcon
                    className="size-3.5 shrink-0 text-emerald-500"
                    aria-hidden="true"
                  />
                  <span className="truncate text-foreground">
                    {isZh ? "目标跟进" : "Goal follow-up"}
                  </span>
                </div>
                <p className="line-clamp-1 text-[11px] text-muted-foreground">
                  {goal.content}
                </p>
              </div>
              <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60 transition group-hover:text-emerald-500" />
            </button>
          ))}

          {topOfMind && highlightActivity.length + activeGoals.length < 2 ? (
            <button
              type="button"
              onClick={() =>
                fillComposerPrompt(
                  isZh
                    ? `继续我当前最关注的事项：${topOfMind}`
                    : `Continue working on my top-of-mind priority: ${topOfMind}`,
                )
              }
              className="group flex items-start justify-between gap-2 rounded-xl border border-border/50 bg-background/70 p-2.5 text-left transition hover:border-primary/35 hover:bg-background"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <SparklesIcon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate text-foreground">
                    {isZh ? "近期重点上下文" : "Top of mind"}
                  </span>
                </div>
                <p className="line-clamp-1 text-[11px] text-muted-foreground">
                  {topOfMind}
                </p>
              </div>
              <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60 transition group-hover:text-primary" />
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
