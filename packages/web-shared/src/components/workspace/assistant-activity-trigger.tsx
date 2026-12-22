import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ActivityIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { assistantActivityCopy } from "@/core/i18n/locales/assistant-activity";
import { focusCopy } from "@/core/i18n/locales/activity-focus";
import { useActivityFocus } from "@/core/assistant/activity-focus";
import { useI18n } from "@/core/i18n/hooks";
import {
  useAssistantActivity,
  useAssistantActivityScope,
} from "@/core/assistant/activity";
import { COMPANION_ACTIVITY_EVENT } from "@/core/realtime/companion-activity";
import { PET_AGENT_MOOD_EVENT } from "@/core/pet/use-pet-agent-events";
import { cn } from "@/lib/utils";

const LazyAssistantActivityPanel = lazy(() =>
  import("./assistant-activity-panel").then((m) => ({
    default: m.AssistantActivityPanel,
  })),
);

export function AssistantActivityTrigger() {
  const { locale } = useI18n();
  const focus = focusCopy(locale);
  const [open, setOpen] = useState(false);
  const [panelMounted, setPanelMounted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const queryClient = useQueryClient();
  const { queryKey } = useAssistantActivityScope();
  const activity = useAssistantActivity(true);
  const queryKeyString = JSON.stringify(queryKey);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey });
    };
    window.addEventListener(COMPANION_ACTIVITY_EVENT, refresh);
    window.addEventListener(PET_AGENT_MOOD_EVENT, refresh);
    return () => {
      window.removeEventListener(COMPANION_ACTIVITY_EVENT, refresh);
      window.removeEventListener(PET_AGENT_MOOD_EVENT, refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient, queryKeyString]);
  const copy = assistantActivityCopy(locale);
  const label = copy.title;

  const fresh =
    !activity.isError && !activity.isPlaceholderData
      ? activity.data
      : undefined;
  const ranked = useActivityFocus(fresh?.items);
  const workingCount = fresh?.summary.working ?? 0;
  const decisions = ranked.filter((e) => e.group === "decision");
  const attentionCount =
    decisions.length || ranked.filter((e) => e.group === "followUp").length;
  const liveCount = workingCount + attentionCount;

  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        size="sm"
        className={cn(
          "h-[42px] min-w-[42px] gap-1.5 px-2 text-xs text-muted-foreground sm:h-8 sm:min-w-0",
          attentionCount > 0 &&
            "rounded-full border border-warning/35 bg-warning/10 text-warning hover:bg-warning/15 hover:text-warning",
          attentionCount === 0 &&
            workingCount > 0 &&
            "rounded-full border border-primary/25 bg-primary/8 text-primary hover:bg-primary/15 hover:text-primary",
        )}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={() => {
          setPanelMounted(true);
          setOpen(true);
        }}
      >
        {attentionCount > 0 ? (
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
        ) : workingCount > 0 ? (
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
          />
        ) : null}
        <ActivityIcon className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">
          {attentionCount > 0
            ? focus.count(
                decisions.length
                  ? focus.groups.decision
                  : focus.groups.followUp,
                attentionCount,
              )
            : workingCount > 0
              ? focus.count(focus.groups.working, workingCount)
              : copy.shortTitle}
        </span>
        {liveCount > 0 ? (
          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-current/15 px-1 text-micro font-semibold sm:hidden">
            {liveCount}
          </span>
        ) : null}
      </Button>
      {panelMounted ? (
        <Suspense fallback={null}>
          <LazyAssistantActivityPanel
            key={JSON.stringify(queryKey)}
            open={open}
            onOpenChange={setOpen}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
