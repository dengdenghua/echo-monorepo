import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ActivityIcon,
  CheckCircle2Icon,
  Clock3Icon,
  CircleAlertIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  assistantActivityErrorMessage,
  assistantActivityRoute,
  useAssistantActivity,
  type AssistantActivityItem,
  type AssistantActivityState,
} from "@/core/assistant/activity";
import {
  useActivityFocus,
  type ActivityEntry,
} from "@/core/assistant/activity-focus";
import { focusCopy, focusDeadline } from "@/core/i18n/locales/activity-focus";
import { builtinPersonaDisplayName } from "@/core/agents/persona-display";
import {
  assistantActivityCopy,
  activityReason,
  activityStatusLabel,
  type AssistantActivityCopy,
} from "@/core/i18n/locales/assistant-activity";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import { BrandLoadingPanel } from "@/components/brand/brand-progress";
import {
  AssistantBriefingStrip,
  AssistantDutiesAndTeachView,
  AssistantGlobalPauseBar,
  AssistantPrivacyCenterView,
} from "./assistant-control-tabs";

type ActivityFilter = "all" | "history" | AssistantActivityState;
type PanelSurface = "activity" | "duties" | "privacy";

export function AssistantActivityPanel({
  open,
  onOpenChange,
  onCloseAutoFocus,
  initialFilter = "all",
}: {
  initialFilter?: ActivityFilter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { locale } = useI18n();
  const copy = assistantActivityCopy(locale);
  const focus = focusCopy(locale);
  const focused = initialFilter !== "all";
  const navigate = useNavigate();
  const activity = useAssistantActivity(open);
  const [surface, setSurface] = useState<PanelSurface>("activity");
  const [filter, setFilter] = useState<ActivityFilter>(initialFilter);
  const [search, setSearch] = useState("");
  const items = activity.isPlaceholderData ? [] : (activity.data?.items ?? []);
  const ranked = useActivityFocus(items);
  const passive = ranked.filter(
    (e) => e.group === "failed" || e.group === "history",
  );
  const history = new Set(passive.map((e) => e.item.id));
  const active = ranked.filter(
    (e) => e.group === "decision" || e.group === "followUp",
  );
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const visible = ranked.filter(
    ({ item, status }) =>
      (filter === "all" ||
        (history.has(item.id)
          ? filter === "history"
          : item.state === filter)) &&
      matchesActivity(item, terms, copy, status),
  );
  const loadedAt = localActivityTime(activity.dataUpdatedAt, locale);
  const filters: Array<{
    value: ActivityFilter;
    label: string;
    count: number;
  }> = [
    { value: "all", label: copy.all, count: items.length },
    {
      value: "working",
      label: copy.working,
      count: activity.data?.summary.working ?? 0,
    },
    {
      value: "attention",
      label:
        focused && active.length && active.every((e) => e.group === "decision")
          ? focus.groups.decision
          : copy.attention,
      count: active.length,
    },
    {
      value: "completed",
      label: copy.completed,
      count: activity.data?.summary.completed ?? 0,
    },
  ];
  if (history.size || filter === "history") {
    filters.push({
      value: "history",
      label:
        passive.length && passive.every((e) => e.group === "failed")
          ? focus.groups.failed
          : focus.history,
      count: history.size,
    });
  }
  const tabs = focused
    ? filters.filter(
        (t) => t.value === "all" || t.value === filter || t.count > 0,
      )
    : filters;
  const refresh = () => void activity.refetch();

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="w-full min-w-0 gap-0 sm:max-w-lg"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader
          className={cn(
            "shrink-0 border-b border-border pr-12",
            focused && "gap-0 py-3",
          )}
        >
          <SheetTitle className="flex items-center gap-2 text-base">
            <ActivityIcon className="size-4" aria-hidden="true" />
            {copy.title}
            {focused && (
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto"
                onClick={refresh}
                disabled={activity.isFetching}
                aria-label={copy.refresh}
                title={copy.refresh}
              >
                <RefreshCwIcon
                  className={cn(
                    "size-3.5",
                    activity.isFetching && "motion-safe:animate-spin",
                  )}
                  aria-hidden
                />
              </Button>
            )}
          </SheetTitle>
          <SheetDescription className={focused ? "sr-only" : "text-xs"}>
            {copy.description}
          </SheetDescription>
        </SheetHeader>

        {!focused && (
          <div className="mx-4 mt-2.5 mb-2 grid shrink-0 grid-cols-3 gap-1 rounded-lg bg-muted/40 p-1 text-xs">
            {(
              [
                ["activity", copy.shortTitle],
                ["duties", copy.dutiesTab],
                ["privacy", copy.privacyTab],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSurface(id)}
                className={cn(
                  "rounded-md px-2 py-1 font-medium transition-colors",
                  surface === id
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {!focused && <AssistantGlobalPauseBar open={open} />}

        {surface === "duties" ? (
          <AssistantDutiesAndTeachView open={open} />
        ) : surface === "privacy" ? (
          <AssistantPrivacyCenterView open={open} />
        ) : (
          <>
            {!focused && <AssistantBriefingStrip open={open} />}

            {!focused && (
              <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0 space-y-1 text-xs text-muted-foreground">
                  <p aria-live="polite">
                    {activity.isFetching && activity.data
                      ? copy.updating
                      : filter === "completed" || filter === "all"
                        ? copy.reviewResults
                        : null}
                  </p>
                  {activity.data && loadedAt && (
                    <p>
                      {copy.lastRefresh}
                      <time
                        dateTime={new Date(
                          activity.dataUpdatedAt,
                        ).toISOString()}
                      >
                        {loadedAt}
                      </time>
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={refresh}
                  disabled={activity.isFetching}
                >
                  <RefreshCwIcon
                    className={cn(
                      "size-3.5",
                      activity.isFetching && "animate-spin",
                    )}
                    aria-hidden="true"
                  />
                  {copy.refresh}
                </Button>
              </div>
            )}

            {activity.isError && (
              <div
                role="alert"
                className="mx-4 mb-3 shrink-0 space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs"
              >
                <p className="font-medium text-destructive">
                  {activity.data ? copy.stale : copy.loadFailed}
                </p>
                {focused && activity.data && loadedAt && (
                  <p>
                    {copy.lastRefresh}
                    {loadedAt}
                  </p>
                )}
                {activity.error && (
                  <p className="break-words text-muted-foreground">
                    {assistantActivityErrorMessage(activity.error, locale)}
                  </p>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={refresh}
                  disabled={activity.isFetching}
                >
                  {copy.retry}
                </Button>
              </div>
            )}

            <div
              className={cn("mx-4 mb-3 shrink-0 space-y-2", focused && "mt-3")}
            >
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label={copy.search}
                  placeholder={copy.searchPlaceholder}
                  className="min-w-0 pr-10 pl-9 text-xs"
                />
                {search && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute top-1/2 right-1 -translate-y-1/2"
                    aria-label={copy.clearSearch}
                    onClick={() => setSearch("")}
                  >
                    <XIcon className="size-3.5" aria-hidden="true" />
                  </Button>
                )}
              </div>
              {activity.data && (!focused || terms.length > 0) && (
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {terms.length > 0 && copy.matches(visible.length)}
                  {copy.counts(items.length)}
                </p>
              )}
            </div>

            <Tabs
              value={filter}
              onValueChange={(value) => {
                if (
                  value === "all" ||
                  value === "working" ||
                  value === "attention" ||
                  value === "history" ||
                  value === "completed"
                )
                  setFilter(value);
              }}
              className="min-h-0 flex-1 gap-0"
            >
              <TabsList
                className={cn(
                  "mx-4 grid h-auto w-auto grid-cols-2 gap-1 sm:flex",
                  tabs.length === 3 && "grid-cols-[auto_1fr_1fr]",
                )}
                aria-label={copy.filter}
              >
                {tabs.map(({ value, label, count }) => (
                  <TabsTrigger
                    key={value}
                    value={value}
                    className={cn(
                      "min-h-9 min-w-0 gap-1 px-2 text-xs sm:flex-auto",
                      value === "all" && tabs.length === 5 && "col-span-2",
                    )}
                  >
                    <span className="truncate">{label}</span>
                    {activity.data && (
                      <span className="shrink-0 text-micro tabular-nums text-muted-foreground">
                        {count}
                      </span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
              <TabsContent
                value={filter}
                className="min-h-0 overflow-y-auto overscroll-contain px-4 py-3"
              >
                {activity.isPending && !activity.data ? (
                  <BrandLoadingPanel label={copy.loading} className="py-12" />
                ) : activity.data && visible.length === 0 ? (
                  <p
                    role="status"
                    className="py-12 text-center text-sm text-muted-foreground"
                  >
                    {terms.length > 0
                      ? copy.noMatches
                      : filter === "all"
                        ? copy.empty
                        : copy.emptyFilter}
                  </p>
                ) : (
                  <ul
                    className={focused ? "space-y-2" : "space-y-3"}
                    aria-label={copy.list}
                  >
                    {visible.map((entry, index) => (
                      <li key={entry.item.id} className="min-w-0">
                        {focused &&
                          visible[0]?.group !==
                            visible[visible.length - 1]?.group &&
                          entry.group !== visible[index - 1]?.group && (
                            <h3
                              className={cn(
                                "mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground",
                                index > 0 && "mt-5",
                              )}
                            >
                              {focus.groups[entry.group]}
                              <span className="text-micro tabular-nums">
                                {
                                  visible.filter(
                                    (row) => row.group === entry.group,
                                  ).length
                                }
                              </span>
                            </h3>
                          )}
                        <ActivityRow
                          entry={entry}
                          focused={focused}
                          copy={copy}
                          locale={locale}
                          onOpen={() => {
                            const { item } = entry;
                            const route = assistantActivityRoute(item);
                            if (!route) return;
                            void navigate(route, {
                              state: {
                                openProjectWorkbench: Boolean(item.project_id),
                              },
                            });
                            onOpenChange(false);
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {activity.data?.has_more && (
                  <p className="mt-4 text-center text-xs text-muted-foreground">
                    {copy.more(items.length)}
                  </p>
                )}
              </TabsContent>
            </Tabs>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function ActivityRow({
  entry,
  focused,
  copy,
  locale,
  onOpen,
}: {
  entry: ActivityEntry;
  focused: boolean;
  copy: AssistantActivityCopy;
  locale: string;
  onOpen: () => void;
}) {
  const { item, group, status, deadline } = entry;
  const focus = focusCopy(locale);
  const waiting = group === "decision";
  const inactive = status === "expired" || status === "unavailable";
  const label = inactive
    ? focus[status]
    : status === "waiting"
      ? focus.waiting
      : activityStatusLabel(status, copy);
  const action = !focused
    ? copy.openSource
    : group === "completed"
      ? focus.result
      : waiting && status === "waiting_approval"
        ? focus.approval
        : waiting && status === "waiting_input"
          ? focus.input
          : focus.inspect;
  const route = assistantActivityRoute(item);
  const Icon =
    item.state === "attention"
      ? CircleAlertIcon
      : item.state === "completed"
        ? CheckCircle2Icon
        : ActivityIcon;
  const source =
    item.source === "run"
      ? copy.run
      : item.source === "project_task"
        ? copy.projectTask
        : copy.collaborationTask;
  const date = new Date(item.updated_at);
  const updated = Number.isNaN(date.getTime())
    ? null
    : date.toLocaleString(locale);

  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border border-border bg-muted/20 p-3",
        waiting && "border-amber-500/30 bg-amber-500/[0.045]",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <Icon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            waiting
              ? "text-amber-700 dark:text-amber-300"
              : "text-muted-foreground",
          )}
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium [overflow-wrap:anywhere]">
            {item.title || source}
          </p>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>{source}</span>
            <Badge
              variant="outline"
              className="max-w-full whitespace-normal break-all text-xs"
              title={status}
            >
              {label}
            </Badge>
            {waiting && deadline !== null && (
              <time
                className="inline-flex items-center gap-1 font-medium text-amber-700 tabular-nums dark:text-amber-300"
                dateTime={new Date(deadline).toISOString()}
              >
                <Clock3Icon className="size-3" aria-hidden />
                {focusDeadline(deadline, locale)}
              </time>
            )}
          </div>
        </div>
      </div>
      {item.reason &&
        !inactive &&
        item.reason !== status &&
        item.reason !== `run:${status}` && (
          <p className="mt-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {activityReason(item.reason, copy)}
          </p>
        )}
      <div className="mt-2 space-y-1 break-words text-xs text-muted-foreground">
        {(item.project_name || item.project_id) && (
          <p>
            {copy.project}: {item.project_name || item.project_id}
          </p>
        )}
        {(item.room_name || item.room_id) && (
          <p>
            {copy.room}: {item.room_name || item.room_id}
          </p>
        )}
        {item.agent_ids.length > 0 && (
          <p title={item.agent_ids.join(", ")}>
            {copy.agents}: {item.agent_ids.map(agentDisplayName).join(", ")}
          </p>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {updated ? (
          <time
            dateTime={item.updated_at}
            className="text-xs text-muted-foreground"
          >
            {copy.updated}
            {updated}
          </time>
        ) : (
          <span />
        )}
        <Button
          variant={focused && waiting ? "default" : "ghost"}
          size="sm"
          className={focused ? "min-h-9" : undefined}
          disabled={!route}
          onClick={onOpen}
        >
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
          {action}
        </Button>
      </div>
      {!route && (
        <p className="mt-1 text-xs text-muted-foreground">{copy.noSource}</p>
      )}
    </div>
  );
}

function agentDisplayName(id: string): string {
  return builtinPersonaDisplayName(id) || id;
}

function localActivityTime(
  value: number | undefined,
  locale: string,
): string | null {
  if (!value || !Number.isFinite(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString(locale);
}

function matchesActivity(
  item: AssistantActivityItem,
  terms: string[],
  copy: AssistantActivityCopy,
  status: string,
): boolean {
  if (terms.length === 0) return true;
  const text = [
    item.title,
    item.project_name,
    item.project_id,
    item.room_name,
    item.room_id,
    ...item.agent_ids,
    ...item.agent_ids.map(agentDisplayName),
    item.status,
    activityStatusLabel(item.status, copy),
    status,
    activityStatusLabel(status, copy),
    item.reason && activityReason(item.reason, copy),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return terms.every((term) => text.includes(term));
}
