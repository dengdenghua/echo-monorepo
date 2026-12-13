import { ChevronRightIcon } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  COMPANION_ASSETS_BASE,
  COMPANION_DROPLET_URL,
} from "@/components/companion/companion-clips";
import {
  assistantActivityRoute,
  type AssistantActivity,
  type AssistantActivityState,
} from "@/core/assistant/activity";
import { useActivityFocus } from "@/core/assistant/activity-focus";
import { useAssistantScope } from "@/core/assistant/scope";
import { useI18n } from "@/core/i18n/hooks";
import { focusCopy, focusDeadline } from "@/core/i18n/locales/activity-focus";
import {
  activityStatusLabel,
  assistantActivityCopy,
} from "@/core/i18n/locales/assistant-activity";
import { cn } from "@/lib/utils";

const ActivityPanel = lazy(() =>
  import("./assistant-activity-panel").then(({ AssistantActivityPanel }) => ({
    default: AssistantActivityPanel,
  })),
);

export function AssistantTaskLink({
  activity,
  state,
  compact = false,
}: {
  activity: AssistantActivity;
  state?: AssistantActivityState;
  compact?: boolean;
}) {
  const { locale } = useI18n();
  const copy = focusCopy(locale);
  const { available, queryKey } = useAssistantScope("assistant-activity");
  const navigate = useNavigate();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [opened, setOpened] = useState<{
    scope: string;
    filter: AssistantActivityState | "history";
  } | null>(null);
  const scope = JSON.stringify(queryKey);
  const ranked = useActivityFocus(activity.items);
  if (!available) return null;
  const { attention, working, completed } = activity.summary;
  const waiting = ranked.filter((e) => e.group === "decision");
  const followUp = ranked.filter((e) => e.group === "followUp");
  const passive = !waiting.length && !followUp.length;
  // Keep failures accessible without making them look like unhandled approvals.
  const primary =
    state ??
    (!passive
      ? "attention"
      : working
        ? "working"
        : completed
          ? "completed"
          : "attention");
  const secondary = !state && primary !== "attention" && attention > 0;
  const panel = opened?.scope === scope ? opened : null;

  function link(filter: AssistantActivityState, short = false) {
    const count = activity.summary[filter];
    if (!count) return null;
    const items = ranked.filter((e) => e.item.state === filter);
    const first = items[0];
    const single =
      count === 1 && items.length === 1 && !activity.has_more
        ? first?.item
        : undefined;
    const route = single && assistantActivityRoute(single);
    const isAttention = filter === "attention";
    const decision = isAttention && waiting.length > 0;
    const target = isAttention && passive && items.length ? "history" : filter;
    const group = isAttention && first ? first.group : filter;
    const label =
      group === "attention"
        ? assistantActivityCopy(locale).attention
        : group === "decision"
          ? waiting.every((e) => e.status === "waiting_approval")
            ? copy.review
            : waiting.length === 1 && first
              ? activityStatusLabel(first.status, assistantActivityCopy(locale))
              : copy.groups.decision
          : group === "failed" && items.some((e) => e.group !== "failed")
            ? copy.history
            : group === "history"
              ? copy.history
              : copy.groups[group];
    const total = decision
      ? waiting.length
      : group === "followUp"
        ? followUp.length
        : count;
    const display =
      compact || short || !route || secondary
        ? copy.count(label, total)
        : label;
    const title =
      !short &&
      !compact &&
      !secondary &&
      (route || decision || group === "followUp")
        ? first?.item.title
        : null;
    const deadline = decision && first?.deadline ? first.deadline : null;
    const sticker = decision
      ? "awaiting-approval"
      : filter === "working"
        ? "received"
        : filter === "completed"
          ? "done"
          : null;
    return (
      <button
        type="button"
        data-testid={`task-link-${filter}`}
        aria-haspopup={route ? undefined : "dialog"}
        aria-expanded={route ? undefined : panel?.filter === target}
        onClick={(event) => {
          if (route) {
            void navigate(route, {
              state: { openProjectWorkbench: Boolean(single.project_id) },
            });
          } else {
            trigger.current = event.currentTarget;
            setOpened({ scope, filter: target });
          }
        }}
        className={cn(
          "group inline-flex min-w-0 max-w-full items-center gap-1 rounded-full text-xs font-medium transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
          compact
            ? "min-h-9 border border-border/70 px-3"
            : "h-11 px-1.5 sm:max-w-lg",
          short && "text-muted-foreground",
        )}
      >
        {!compact && !short && (
          <img
            alt=""
            src={
              sticker
                ? `${COMPANION_ASSETS_BASE}/sticker-${sticker}.webp`
                : COMPANION_DROPLET_URL
            }
            className="size-10 shrink-0 object-contain"
          />
        )}
        <span
          className={cn(
            "flex min-w-0 flex-col items-start text-left",
            !deadline && "sm:flex-row sm:items-center sm:gap-2",
          )}
        >
          <span
            className={cn(
              "flex min-w-0 max-w-full items-center gap-1.5",
              decision && "text-amber-700 dark:text-amber-300",
            )}
          >
            <span className="truncate">{display}</span>
            {deadline && !compact && (
              <time
                className="shrink-0 text-[11px] tabular-nums"
                dateTime={new Date(deadline).toISOString()}
              >
                {focusDeadline(deadline, locale)}
              </time>
            )}
          </span>
          {title && (
            <span
              className="max-w-full truncate text-muted-foreground"
              title={title}
            >
              {title}
            </span>
          )}
        </span>
        <ChevronRightIcon
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </button>
    );
  }
  return (
    <>
      {link(primary)}
      {secondary && (
        <>
          <span
            aria-hidden="true"
            className="mx-0.5 h-3 w-px shrink-0 bg-border"
          />
          {link("attention", true)}
        </>
      )}
      {panel && (
        <Suspense fallback={null}>
          <ActivityPanel
            open
            initialFilter={panel.filter}
            onOpenChange={(open) => {
              if (!open) setOpened(null);
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
