import { QueryClientContext } from "@tanstack/react-query";
import {
  ActivityIcon,
  BotIcon,
  CalendarCheck2Icon,
  GitBranchPlusIcon,
  RouteIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react";
import { useContext, useMemo } from "react";

import { EchoPetAvatar } from "@/components/companion/echo-pet-avatar";
import { useCompanionProjection } from "@/components/companion/companion-store";
import { ProactiveBriefingFeed } from "@/components/workspace/proactive-briefing-feed";
import { useAgents } from "@/core/agents";
import { useAssistantActivity } from "@/core/assistant/activity";
import { WHITE_GHOST_AGENT_ORDER } from "@/core/agents/persona-policy";
import { cn } from "@/lib/utils";

export interface EchoAssistantEmptyHubProps {
  onSelectPrompt: (prompt: string) => void;
  onOpenTeamRoster: () => void;
  className?: string;
}

const CONCIERGE_QUICK_ACTIONS = [
  {
    id: "patrol",
    title: "巡检今日日程与消息",
    desc: "汇总待办、未读消息与项目风险",
    icon: CalendarCheck2Icon,
    prompt:
      "巡检我今天未处理的邮件、群消息、日程与项目进度，整理成待确认行动清单：",
  },
  {
    id: "parallel",
    title: "拆活并行派给团队",
    desc: "把复杂目标分派给多位角色并行推进",
    icon: GitBranchPlusIcon,
    prompt:
      "请把下面这个任务拆解并并行派发给最合适的团队角色执行，完成后汇总给我：",
  },
  {
    id: "manage",
    title: "管理角色模型与人设",
    desc: "一句话调整常驻角色模型、技能或克隆新角色",
    icon: SlidersHorizontalIcon,
    prompt: "列出当前组织内所有角色与模型配置，帮我检查并按需调整：",
  },
  {
    id: "routing",
    title: "设置默认派工路由",
    desc: "沉淀长期习惯，如代码默认找 Kane、办公找 Eve",
    icon: RouteIcon,
    prompt:
      "帮我配置默认派工路由规则：代码与研发类默认派给 @kane，日程与文档类默认派给 @eve。",
  },
] as const;

function getGreetingPrefix(): string {
  const hour = new Date().getHours();
  if (hour < 11) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function EchoEmptyHubStatsInner({
  onSelectPrompt,
  onOpenTeamRoster,
}: {
  onSelectPrompt: (prompt: string) => void;
  onOpenTeamRoster: () => void;
}) {
  const { agents } = useAgents();
  const activityQuery = useAssistantActivity(true);

  const rosterCount = useMemo(() => {
    const filtered = agents.filter(
      (a) => a.name !== "echo" && !a.name.startsWith("nonexistent_"),
    );
    return filtered.length > 0 ? filtered.length : WHITE_GHOST_AGENT_ORDER.length;
  }, [agents]);

  const attentionCount = activityQuery.data?.summary.attention ?? 0;
  const workingCount = activityQuery.data?.summary.working ?? 0;

  return (
    <EchoEmptyHubStatsView
      attentionCount={attentionCount}
      workingCount={workingCount}
      rosterCount={rosterCount}
      onSelectPrompt={onSelectPrompt}
      onOpenTeamRoster={onOpenTeamRoster}
    />
  );
}

function EchoEmptyHubStatsView({
  attentionCount,
  workingCount,
  rosterCount,
  onSelectPrompt,
  onOpenTeamRoster,
}: {
  attentionCount: number;
  workingCount: number;
  rosterCount: number;
  onSelectPrompt: (prompt: string) => void;
  onOpenTeamRoster: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {attentionCount > 0 && (
        <button
          type="button"
          onClick={() =>
            onSelectPrompt("帮我逐条梳理当前待确认事项，告诉我需要我拍板的重点：")
          }
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
        >
          <ActivityIcon className="size-3.5" aria-hidden="true" />
          <span>待确认 {attentionCount} 项</span>
        </button>
      )}
      {workingCount > 0 && (
        <button
          type="button"
          onClick={() => onSelectPrompt("汇报一下目前执行中任务的最新进度：")}
          className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-700 transition-colors hover:bg-sky-500/15 dark:text-sky-300"
        >
          <BotIcon className="size-3.5" aria-hidden="true" />
          <span>执行中 {workingCount} 项</span>
        </button>
      )}
      <button
        type="button"
        onClick={onOpenTeamRoster}
        className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-card/80 px-3 py-1 text-xs font-medium text-foreground/85 transition-colors hover:border-border hover:bg-muted/70"
      >
        <UsersIcon className="size-3.5 text-primary" aria-hidden="true" />
        <span>{rosterCount} 位角色待命中</span>
      </button>
    </div>
  );
}

export function EchoAssistantEmptyHub({
  onSelectPrompt,
  onOpenTeamRoster,
  className,
}: EchoAssistantEmptyHubProps) {
  const queryClient = useContext(QueryClientContext);
  const petProjection = useCompanionProjection(true);
  const greeting = getGreetingPrefix();

  return (
    <section
      data-testid="echo-assistant-empty-hub"
      className={cn(
        "mx-auto flex w-full max-w-2xl flex-col items-center gap-4 px-4 py-6 sm:py-8",
        className,
      )}
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <EchoPetAvatar
          size="lg"
          animated
          mood={petProjection.mood}
          showStatusDot
        />
        <h2 className="mt-1 text-base font-semibold tracking-tight text-foreground sm:text-lg">
          {greeting}，我是 Echo 小怪兽
        </h2>
        <p className="text-xs text-muted-foreground sm:text-sm">
          你的私人助手与团队调度中枢 · 一句话交给我来分派与跟进
        </p>
      </div>

      {queryClient ? (
        <EchoEmptyHubStatsInner
          onSelectPrompt={onSelectPrompt}
          onOpenTeamRoster={onOpenTeamRoster}
        />
      ) : (
        <EchoEmptyHubStatsView
          attentionCount={0}
          workingCount={0}
          rosterCount={WHITE_GHOST_AGENT_ORDER.length}
          onSelectPrompt={onSelectPrompt}
          onOpenTeamRoster={onOpenTeamRoster}
        />
      )}

      <ProactiveBriefingFeed className="w-full" />

      <div className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
        {CONCIERGE_QUICK_ACTIONS.map((action) => {
          const Icon = action.icon;
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => onSelectPrompt(action.prompt)}
              className="group flex items-start gap-2.5 rounded-xl border border-border-subtle bg-card/75 p-3 text-left transition-all hover:border-primary/40 hover:bg-card hover:shadow-xs"
            >
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary/15">
                <Icon className="size-3.5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-foreground">
                  {action.title}
                </span>
                <span className="mt-0.5 block line-clamp-1 text-[11px] text-muted-foreground">
                  {action.desc}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
