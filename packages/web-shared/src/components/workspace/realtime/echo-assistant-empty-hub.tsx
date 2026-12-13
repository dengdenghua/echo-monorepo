import { QueryClientContext } from "@tanstack/react-query";
import {
  ChevronDownIcon,
  CalendarCheck2Icon,
  GitBranchPlusIcon,
  MicIcon,
  MonitorUpIcon,
  RouteIcon,
  SlidersHorizontalIcon,
  UsersIcon,
} from "lucide-react";
import { useContext, useState } from "react";

import { EchoPetAvatar } from "@/components/companion/echo-pet-avatar";
import { useCompanionProjection } from "@/components/companion/companion-store";
import { ProactiveBriefingFeed } from "@/components/workspace/proactive-briefing-feed";
import {
  ASSISTANT_CAPTURE_SCREEN_EVENT,
  ASSISTANT_TOGGLE_VOICE_EVENT,
} from "@/components/workspace/realtime/echo-live-companion-controls";
import { useAgents } from "@/core/agents";
import { useAssistantActivity } from "@/core/assistant/activity";
import { useI18n } from "@/core/i18n/hooks";
import { assistantHomeCopy } from "@/core/i18n/locales/assistant-home";
import { AssistantTaskLink } from "../assistant-task-link";
import { PersonalFollowUp } from "../assistant-follow-up";
import { cn } from "@/lib/utils";

export interface EchoAssistantEmptyHubProps {
  commands?: EventTarget;
  onSelectPrompt: (prompt: string) => void;
  onOpenTeamRoster: () => void;
  className?: string;
}

const control =
  "inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-full border border-border/70 bg-card/70 px-3 py-1.5 text-xs font-medium transition-colors hover:border-primary/35 hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:min-h-9";

function HubTasks({
  onOpenTeamRoster,
}: Pick<EchoAssistantEmptyHubProps, "onOpenTeamRoster">) {
  const { locale } = useI18n();
  const copy = assistantHomeCopy(locale);
  const { agents, isLoading, error } = useAgents();
  const activity = useAssistantActivity(true);
  const count = agents.filter(
    (a) => a.name !== "echo" && !a.name.startsWith("nonexistent_"),
  ).length;
  return (
    <>
      {activity.data && !activity.isError && !activity.isPlaceholderData && (
        <>
          <AssistantTaskLink
            compact
            activity={activity.data}
            state="attention"
          />
          <AssistantTaskLink compact activity={activity.data} state="working" />
        </>
      )}
      <PersonalFollowUp className={control}/>
      <button type="button" onClick={onOpenTeamRoster} className={control}>
        <UsersIcon className="size-4" aria-hidden="true" />
        {count && !isLoading && !error ? copy.roster(count) : copy.team}
      </button>
    </>
  );
}

export function EchoAssistantEmptyHub({
  commands,
  onSelectPrompt,
  onOpenTeamRoster,
  className,
}: EchoAssistantEmptyHubProps) {
  const queryClient = useContext(QueryClientContext);
  const { locale } = useI18n();
  const copy = assistantHomeCopy(locale);
  const petProjection = useCompanionProjection(true);
  const [advanced, setAdvanced] = useState(false);
  const action = (
    key: "patrol" | "parallel" | "manage" | "routing",
    Icon: typeof RouteIcon,
  ) => (
    <button
      type="button"
      onClick={() => onSelectPrompt(copy[key][1])}
      className={cn(control, "rounded-xl sm:min-h-10")}
    >
      <Icon
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      {copy[key][0]}
    </button>
  );

  return (
    <section
      data-testid="echo-assistant-empty-hub"
      className={cn(
        "mx-auto flex w-full max-w-2xl flex-col items-center gap-3 px-2 py-4 sm:px-4 sm:py-5",
        className,
      )}
    >
      <div className="flex flex-col items-center gap-1.5 text-center">
        <EchoPetAvatar size="lg" animated mood={petProjection.mood} />
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          {copy.greeting(new Date().getHours())}
        </h2>
        <p className="max-w-md text-pretty text-xs leading-5 text-muted-foreground sm:text-sm">
          {copy.intro}
        </p>
      </div>
      <div
        data-testid="echo-assistant-live-actions"
        className="flex flex-wrap justify-center gap-2"
      >
        {queryClient ? (
          <HubTasks onOpenTeamRoster={onOpenTeamRoster} />
        ) : (
          <button type="button" onClick={onOpenTeamRoster} className={control}>
            {copy.team}
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            (commands ?? window).dispatchEvent(new Event(ASSISTANT_TOGGLE_VOICE_EVENT))
          }
          className={control}
        >
          <MicIcon className="size-4" aria-hidden="true" />
          {copy.voice}
        </button>
        <button
          type="button"
          onClick={() =>
            (commands ?? window).dispatchEvent(new Event(ASSISTANT_CAPTURE_SCREEN_EVENT))
          }
          className={control}
        >
          <MonitorUpIcon className="size-4" aria-hidden="true" />
          {copy.screen}
        </button>
      </div>
      <ProactiveBriefingFeed compact className="mt-1 w-full" />
      <div className="grid w-full max-w-md grid-cols-2 gap-2">
        {action("patrol", CalendarCheck2Icon)}
        {action("parallel", GitBranchPlusIcon)}
        {advanced && action("manage", SlidersHorizontalIcon)}
        {advanced && action("routing", RouteIcon)}
      </div>
      <button
        type="button"
        aria-expanded={advanced}
        onClick={() => setAdvanced((value) => !value)}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {copy.advanced}
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "size-3.5 transition-transform motion-reduce:transition-none",
            advanced && "rotate-180",
          )}
        />
      </button>
    </section>
  );
}
