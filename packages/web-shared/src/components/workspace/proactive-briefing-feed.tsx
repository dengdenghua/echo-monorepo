import {
  QueryClientContext,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ActivityIcon,
  ArrowUpRightIcon,
  BellDotIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  ExternalLinkIcon,
  EyeOffIcon,
  GlobeIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  RadioIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TargetIcon,
  XIcon,
} from "lucide-react";
import { useContext, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { BriefingDraftReview } from "@/components/workspace/briefing-draft-review";
import type { ComposerImageInjectionDetail } from "@/components/workspace/chat-input-box/helpers";
import {
  assistantActivityRoute,
  useAssistantActivity,
} from "@/core/assistant/activity";
import {
  useAddPulseTopic,
  useAssistantPulse,
  useDeletePulseTopic,
  useGenerateAssistantPulse,
  useResolveBriefing,
  useRunPulseResearch,
  useSetPulseSchedule,
  type AssistantPulseCategory,
  type AssistantPulseCitation,
} from "@/core/assistant/control";
import { useAssistantScope } from "@/core/assistant/scope";
import { isRecord } from "@/core/utils/guards";
import { listAutomations } from "@/core/automation/agent-automations-api";
import { useI18n } from "@/core/i18n/hooks";
import { briefingCopy } from "@/core/i18n/locales/proactive-briefing";
import { followUpCopy } from "@/core/i18n/locales/assistant-follow-up";
import { cn } from "@/lib/utils";

const PULSE_DISMISSED_STORAGE_KEY = "echo:pulse-dismissed:v2";
const MAX_VISIBLE_CARDS = 4;

type FilterTab = "all" | "attention" | "briefing" | "goal";

interface UnifiedPulseCard {
  id: string;
  kind?: string;
  category: AssistantPulseCategory;
  title: string;
  summary: string;
  badge?: string;
  followUpPrompt: string;
  actionRoute: string | null;
  sourceItemId: string | null;
  canResolve: boolean;
  localPatrol?: boolean;
  citations?: AssistantPulseCitation[];
}

function fillComposerPrompt(text: string) {
  const detail: ComposerImageInjectionDetail = { text };
  window.dispatchEvent(
    new CustomEvent("echo:inject-composer-images", { detail }),
  );
}

function todayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readDismissedCardIds(storageKey: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.date !== todayDateKey() || !Array.isArray(parsed.ids)) {
      return new Set();
    }
    return new Set(
      parsed.ids.filter((id): id is string => typeof id === "string" && id.length > 0),
    );
  } catch {
    return new Set();
  }
}

function writeDismissedCardIds(storageKey: string, ids: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({
        date: todayDateKey(),
        ids: Array.from(ids),
      }),
    );
  } catch {
    // Ignore storage quota errors.
  }
}

function detectLocalPeriod(): "morning" | "afternoon" | "evening" {
  const hour = new Date().getHours();
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

function formatActivityReason(rawValue: string, copy: ReturnType<typeof briefingCopy>): string {
  const raw = rawValue.trim();
  switch (raw.toLowerCase()) {
    case "":
    case "failed": return copy.reasonFailed;
    case "waiting": return copy.reasonWaiting;
    case "running": return copy.reasonRunning;
    case "completed": return copy.reasonComplete;
    default: return raw;
  }
}

function citationHostLabel(url: string, fallbackTitle: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "") || fallbackTitle;
  } catch {
    return fallbackTitle;
  }
}

export function ProactiveBriefingFeed({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const queryClient = useContext(QueryClientContext);
  const { queryKey, available } = useAssistantScope("automations-briefing");
  if (!queryClient || !available) return null;
  // The old unscoped list cannot be attributed to a particular signed-in user.
  const storageKey = `${PULSE_DISMISSED_STORAGE_KEY}:${JSON.stringify(queryKey)}`;
  return (
    <ProactiveBriefingFeedInner
      key={storageKey}
      storageKey={storageKey}
      automationsKey={queryKey}
      className={className}
      compact={compact}
    />
  );
}

function ProactiveBriefingFeedInner({
  storageKey,
  automationsKey,
  className,
  compact = false,
}: {
  storageKey: string;
  automationsKey: ReturnType<typeof useAssistantScope>["queryKey"];
  className?: string;
  compact?: boolean;
}) {
  const { locale } = useI18n();
  const t = followUpCopy(locale);
  const copy = briefingCopy(locale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [expanded, setExpanded] = useState(false);
  const [topicsOpen, setTopicsOpen] = useState(false);
  const [topicDraft, setTopicDraft] = useState("");
  const [topicNotice, setTopicNotice] = useState<string | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() =>
    readDismissedCardIds(storageKey),
  );

  const pulseQuery = useAssistantPulse(true);
  const generatePulse = useGenerateAssistantPulse();
  const runResearch = useRunPulseResearch();
  const addTopic = useAddPulseTopic();
  const deleteTopic = useDeletePulseTopic();
  const setSchedule = useSetPulseSchedule();
  const resolveBriefing = useResolveBriefing();
  const activity = useAssistantActivity(true);

  const automationsQuery = useQuery({
    queryKey: automationsKey,
    queryFn: listAutomations,
    staleTime: 30_000,
    retry: false,
  });

  const pulseData = pulseQuery.data;
  const period = pulseData?.period ?? detectLocalPeriod();
  const unreadRuns = automationsQuery.data?.summary?.unread_runs ?? 0;
  const enabledAutomations = automationsQuery.data?.summary?.enabled ?? 0;
  const enabledDuties = pulseData?.stats?.enabled_duties ?? 0;
  const connectedChannels = pulseData?.stats?.connected_channels ?? 0;
  const subscribedTopics = pulseData?.topics ?? [];
  const nightlyEnabled = Boolean(pulseData?.nightly_research?.enabled);
  const unreadBadgeCount = Math.max(
    unreadRuns,
    pulseData?.stats?.unread_briefings ?? 0,
  );

  const unifiedCards = useMemo<UnifiedPulseCard[]>(() => {
    const out: UnifiedPulseCard[] = [];
    const seenKeys = new Set<string>();

    const addUnique = (card: UnifiedPulseCard, dedupeKey?: string) => {
      const normalized = (dedupeKey ?? `${card.category}:${card.title}:${card.summary}`)
        .trim()
        .toLowerCase();
      if (!normalized || seenKeys.has(normalized)) return;
      seenKeys.add(normalized);
      out.push(card);
    };

    const pulseCards = pulseData?.cards ?? [];
    for (const c of pulseCards) {
      if (c.kind === "briefing" && c.duty_id === "echo_local_patrol" && c.patrol) {
        const { pending, goals } = c.patrol.counts;
        addUnique(
          {
            id: c.id,
            kind: c.kind,
            category: "briefing",
            title: t.report,
            summary: t.count(pending, goals),
            badge: c.patrol.catch_up ? t.restore : t.last,
            localPatrol: true,
            sourceItemId: c.source_item_id ?? null,
            canResolve: Boolean(c.can_resolve && c.source_item_id),
            followUpPrompt: "",
            actionRoute: null,
          },
          `pulse:${c.id}`,
        );
        continue;
      }
      if (c.category === "attention" || c.can_resolve) {
        addUnique(
          {
            id: c.id,
            kind: c.kind,
            category: c.category,
            title: c.title,
            summary: c.summary,
            badge: c.category === "attention"
              ? copy.review
              : c.citations?.length ? copy.webPulse : copy.briefingBadge,
            followUpPrompt: c.follow_up_prompt,
            actionRoute: c.action_route ?? null,
            sourceItemId: c.source_item_id ?? null,
            canResolve: Boolean(c.can_resolve && c.source_item_id),
            citations: c.citations,
          },
          c.category === "goal" || c.category === "context"
            ? `mem:${c.summary}`
            : `pulse:${c.id}`,
        );
      }
    }

    const activityItems = (activity.data?.items ?? []).filter(
      (item) => !(item.status === "waiting_approval" && item.approval_required === false),
    );
    const activityRank = (item: (typeof activityItems)[number]) => {
      if (item.state === "attention" && item.status !== "failed") return 0;
      if (item.status === "failed") return 1;
      if (item.state === "working") return 2;
      return 3;
    };
    const sortedActivity = [...activityItems].sort(
      (a, b) => activityRank(a) - activityRank(b),
    );
    for (const item of sortedActivity.slice(0, 4)) {
      const stateLabel =
        item.status === "failed"
          ? copy.failed
          : item.state === "attention"
            ? copy.confirmation
            : item.state === "working" ? copy.running : copy.completed;
      const detail = formatActivityReason(
        item.reason || item.project_name || item.status || "",
        copy,
      );
      addUnique(
        {
          id: `act:${item.id}:${item.state}:${item.status}`,
          kind: "activity",
          category: item.state === "attention" ? "attention" : "briefing",
          title: item.title,
          summary: detail || stateLabel,
          badge: stateLabel,
          followUpPrompt: copy.followUpPrompt(item.title, detail || stateLabel),
          actionRoute: assistantActivityRoute(item),
          sourceItemId: null,
          canResolve: false,
        },
        `act:${item.id}:${item.state}:${item.status}`,
      );
    }

    for (const c of pulseCards) {
      if (c.category !== "attention" && !c.can_resolve) {
        addUnique(
          {
            id: c.id,
            kind: c.kind,
            category: c.category,
            title: c.title,
            summary: c.summary,
            badge: c.category === "goal"
              ? copy.goalBadge
              : c.category === "context" ? copy.focus : copy.patrol,
            followUpPrompt: c.follow_up_prompt,
            actionRoute: c.action_route ?? null,
            sourceItemId: c.source_item_id ?? null,
            canResolve: false,
            citations: c.citations,
          },
          c.category === "goal" || c.category === "context"
            ? `mem:${c.summary}`
            : `pulse:${c.id}`,
        );
      }
    }

    // An ordinary report should never push a pending approval below the fold.
    return out.sort(
      (a, b) => Number(b.category === "attention") - Number(a.category === "attention"),
    );
  }, [activity.data?.items, copy, pulseData?.cards, t]);

  const activeCards = useMemo(
    () => unifiedCards.filter((card) => !dismissedIds.has(card.id)),
    [dismissedIds, unifiedCards],
  );

  const availableTabs = useMemo<FilterTab[]>(() => {
    const present = new Set<FilterTab>();
    for (const card of activeCards) {
      if (card.category === "attention") present.add("attention");
      else if (card.category === "briefing") present.add("briefing");
      else present.add("goal");
    }
    if (present.size < 2) return [];
    const ordered: FilterTab[] = ["all"];
    if (present.has("attention")) ordered.push("attention");
    if (present.has("briefing")) ordered.push("briefing");
    if (present.has("goal")) ordered.push("goal");
    return ordered;
  }, [activeCards]);

  const effectiveTab =
    filterTab !== "all" && !availableTabs.includes(filterTab) ? "all" : filterTab;

  const filteredCards = useMemo(() => {
    if (effectiveTab === "all") return activeCards;
    if (effectiveTab === "goal") {
      return activeCards.filter(
        (c) => c.category === "goal" || c.category === "context",
      );
    }
    return activeCards.filter((c) => c.category === effectiveTab);
  }, [activeCards, effectiveTab]);

  const defaultLimit = compact ? 2 : MAX_VISIBLE_CARDS;
  const visibleCards = expanded
    ? filteredCards
    : filteredCards.slice(0, defaultLimit);
  const hiddenCount = Math.max(0, filteredCards.length - visibleCards.length);
  const patrolPrompt = copy.patrolPrompt;
  const hasDismissed = dismissedIds.size > 0 && unifiedCards.length > 0;

  const handleDismissLocal = (id: string) => {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      writeDismissedCardIds(storageKey, next);
      return next;
    });
  };

  const handleRestoreDismissed = () => {
    const empty = new Set<string>();
    setDismissedIds(empty);
    writeDismissedCardIds(storageKey, empty);
  };

  const handleRefreshPulse = () => {
    generatePulse.mutate(undefined, {
      onError: () => {
        const scope = automationsKey.slice(1);
        void queryClient.invalidateQueries({ queryKey: ["assistant-pulse", ...scope] });
        void queryClient.invalidateQueries({ queryKey: ["assistant-activity", ...scope] });
        void queryClient.invalidateQueries({ queryKey: automationsKey });
      },
    });
  };

  const handleAddTopicSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const label = topicDraft.trim();
    if (!label) return;
    setTopicNotice(null);
    addTopic.mutate(
      { label },
      {
        onSuccess: () => {
          setTopicDraft("");
          setTopicNotice(null);
        },
      },
    );
  };

  const handleRunWebResearch = () => {
    if (subscribedTopics.length === 0) {
      setTopicsOpen(true);
      setTopicNotice(copy.addTopicFirst);
      toast.info(copy.addTopicFirst);
      return;
    }
    setTopicNotice(null);
    runResearch.mutate(undefined, {
      onSuccess: (next) => {
        const created = Number(next?.created_cards ?? 0);
        const deduped = Number(next?.deduped_cards ?? 0);
        if (created > 0) {
          toast.success(copy.researchCreated(created));
        } else if (deduped > 0) {
          toast.info(copy.researchUpToDate);
        } else {
          toast.info(copy.researchNoResults);
        }
      },
    });
  };

  const handleToggleNightlySchedule = () => {
    if (!nightlyEnabled && subscribedTopics.length === 0) {
      setTopicsOpen(true);
      setTopicNotice(copy.scheduleNeedsTopic);
      toast.info(copy.scheduleNeedsTopic);
      return;
    }
    setTopicNotice(null);
    setSchedule.mutate({
      enabled: !nightlyEnabled,
      schedule: "0 7 * * *",
    });
  };

  const nightlyActive = nightlyEnabled && subscribedTopics.length > 0;

  return (
    <section
      data-testid="proactive-briefing-feed"
      aria-label={copy.feed}
      className={cn(
        "mt-4 w-full max-w-2xl rounded-2xl border border-border/60 bg-card/60 p-3 text-left backdrop-blur-sm",
        className,
      )}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground/90">
          <SparklesIcon className="size-3.5 text-primary" aria-hidden="true" />
          <span>{copy.daily}</span>
          <span className="rounded-full bg-muted/80 px-2 py-0.5 text-micro font-medium text-muted-foreground">
            {copy[period]}
          </span>
          {unreadBadgeCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-micro font-semibold text-primary">
              <BellDotIcon className="size-3" aria-hidden="true" />
              {copy.unread(unreadBadgeCount)}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleRefreshPulse}
            disabled={generatePulse.isPending || pulseQuery.isFetching}
            className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/75 px-2.5 py-0.5 text-micro font-medium text-muted-foreground transition hover:border-primary/40 hover:text-foreground disabled:opacity-60"
          >
            <RefreshCwIcon
              className={cn(
                "size-3",
                (generatePulse.isPending || pulseQuery.isFetching) && "animate-spin",
              )}
              aria-hidden="true"
            />
            <span>{copy.refresh}</span>
          </button>

          <button
            type="button"
            onClick={handleRunWebResearch}
            disabled={runResearch.isPending}
            className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/75 px-2.5 py-0.5 text-micro font-medium text-muted-foreground transition hover:border-primary/40 hover:text-foreground disabled:opacity-60"
          >
            <GlobeIcon
              className={cn("size-3", runResearch.isPending && "animate-pulse")}
              aria-hidden="true"
            />
            <span>{copy.webPulse}</span>
          </button>

          <button
            type="button"
            aria-expanded={topicsOpen}
            onClick={() => setTopicsOpen((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-micro font-medium transition",
              topicsOpen || subscribedTopics.length > 0 || nightlyEnabled
                ? "border-primary/35 bg-primary/8 text-primary"
                : "border-border/70 bg-background/75 text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            <SlidersHorizontalIcon className="size-3" aria-hidden="true" />
            <span>
              {copy.topics}{subscribedTopics.length > 0 ? ` (${subscribedTopics.length})` : ""}
            </span>
          </button>

          <button
            type="button"
            onClick={() => fillComposerPrompt(patrolPrompt)}
            className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/75 px-2.5 py-0.5 text-micro font-medium text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
          >
            <ClockIcon className="size-3" aria-hidden="true" />
            <span>{copy.runDaily}</span>
          </button>
        </div>
      </div>

      {topicsOpen ? (
        <div
          data-testid="pulse-topics-tray"
          className="mb-2.5 space-y-2 rounded-xl border border-border/60 bg-background/80 p-2.5"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <form
              onSubmit={handleAddTopicSubmit}
              className="flex w-full min-w-0 items-center gap-1.5 sm:flex-1"
            >
              <input
                type="text"
                value={topicDraft}
                onChange={(e) => setTopicDraft(e.target.value)}
                placeholder={copy.topicHint}
                aria-label={copy.newTopic}
                className="h-7 min-w-0 flex-1 rounded-lg border border-border/70 bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/50 focus:outline-none"
              />
              <button
                type="submit"
                disabled={addTopic.isPending || !topicDraft.trim()}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-primary/15 px-2.5 text-micro font-medium text-primary transition hover:bg-primary/20 disabled:opacity-50"
              >
                <PlusIcon className="size-3" aria-hidden="true" />
                <span>{copy.subscribe}</span>
              </button>
            </form>

            <button
              type="button"
              aria-pressed={nightlyActive}
              disabled={setSchedule.isPending}
              onClick={handleToggleNightlySchedule}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-micro font-medium transition",
                nightlyActive
                  ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "border-border/70 bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              <CalendarClockIcon className="size-3" aria-hidden="true" />
              <span>
                {copy.schedule}
              </span>
            </button>
          </div>

          {topicNotice ? (
            <p
              role="status"
              data-testid="pulse-topic-notice"
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-micro text-amber-800 dark:text-amber-200"
            >
              {topicNotice}
            </p>
          ) : null}

          {subscribedTopics.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {subscribedTopics.map((topic) => (
                <span
                  key={topic.id}
                  className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card px-2 py-0.5 text-micro text-foreground/85"
                >
                  <span className="max-w-[180px] truncate">{topic.label}</span>
                  <button
                    type="button"
                    aria-label={copy.removeTopic(topic.label)}
                    disabled={deleteTopic.isPending}
                    onClick={() => deleteTopic.mutate(topic.id)}
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <XIcon className="size-2.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-micro text-muted-foreground">
              {copy.noTopics}
            </p>
          )}
        </div>
      ) : null}

      {availableTabs.length > 0 ? (
        <div
          role="tablist"
          aria-label={copy.filter}
          className="mb-2.5 flex flex-wrap items-center gap-1 px-1"
        >
          {availableTabs.map((tab) => {
            const label = copy[tab];
            const active = effectiveTab === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilterTab(tab)}
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-micro font-medium transition",
                  active
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : null}

      {unifiedCards.length === 0 ? (
        <div className="min-w-0 space-y-2">
          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => fillComposerPrompt(patrolPrompt)}
              className="group flex min-w-0 items-start justify-between gap-2 rounded-xl border border-border/50 bg-background/65 p-2.5 text-left transition hover:border-primary/35 hover:bg-background"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <ActivityIcon className="size-3.5 text-primary" aria-hidden="true" />
                  <span>{copy.digest}</span>
                </div>
                <p className="line-clamp-2 text-micro text-muted-foreground">
                  {copy.digestHint}
                </p>
              </div>
              <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition group-hover:text-primary" />
            </button>
            <button
              type="button"
              onClick={() => fillComposerPrompt(copy.schedulePrompt)}
              className="group flex min-w-0 items-start justify-between gap-2 rounded-xl border border-border/50 bg-background/65 p-2.5 text-left transition hover:border-primary/35 hover:bg-background"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <TargetIcon className="size-3.5 text-emerald-500" aria-hidden="true" />
                  <span>
                    {copy.patrolCount(enabledAutomations)}
                  </span>
                </div>
                <p className="line-clamp-2 text-micro text-muted-foreground">
                  {copy.patrolHint}
                </p>
              </div>
              <ArrowUpRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition group-hover:text-emerald-500" />
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-micro text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <RadioIcon className="size-3 text-primary" aria-hidden="true" />
              {copy.duties(enabledDuties, connectedChannels)}
            </span>
          </div>
        </div>
      ) : visibleCards.length === 0 ? (
        <div className="flex items-center justify-between rounded-xl border border-border/50 bg-background/60 px-3 py-2.5 text-xs text-muted-foreground">
          <span>
            {copy.allRead}
          </span>
          {hasDismissed ? (
            <button
              type="button"
              onClick={handleRestoreDismissed}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              <RotateCcwIcon className="size-3" aria-hidden="true" />
              <span>{copy.restore}</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className="min-w-0 space-y-2">
          <div className={cn("grid min-w-0 grid-cols-1 gap-2",visibleCards.length > 1 && "sm:grid-cols-2")}>
            {visibleCards.map((card) => {
              const CardHeading = card.localPatrol ? "div" : "button";
              const toneClass =
                card.category === "attention"
                  ? "text-warning"
                  : card.category === "goal"
                    ? "text-emerald-500"
                    : card.category === "context"
                      ? "text-violet-500"
                      : "text-primary";
              const CardIcon =
                card.category === "goal"
                  ? TargetIcon
                  : card.category === "context"
                    ? SparklesIcon
                    : card.citations?.length
                      ? GlobeIcon
                      : CheckCircle2Icon;

              return (
                <article
                  key={card.id}
                  data-testid="pulse-briefing-card"
                  className={cn(
                    "group flex min-w-0 flex-col justify-between gap-2 overflow-hidden rounded-xl border bg-background/75 p-2.5 text-left transition hover:bg-background",
                    card.category === "attention"
                      ? "border-amber-500/30 hover:border-amber-500/50"
                      : "border-border/50 hover:border-primary/35",
                  )}
                >
                  <div className="min-w-0 space-y-1.5">
                    <CardHeading
                      type={card.localPatrol ? undefined : "button"}
                      onClick={card.localPatrol ? undefined : () => {
                        if (card.actionRoute) {
                          void navigate(card.actionRoute);
                        } else {
                          fillComposerPrompt(card.followUpPrompt);
                        }
                      }}
                      className="w-full min-w-0 space-y-1 text-left"
                    >
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                          <CardIcon
                            className={cn("size-3.5 shrink-0", toneClass)}
                            aria-hidden="true"
                          />
                          <span className="truncate text-foreground">{card.title}</span>
                        </div>
                        {card.badge ? (
                          <span
                            className={cn(
                              "shrink-0 rounded-full bg-muted/70 px-1.5 py-0.5 text-micro font-medium",
                              toneClass,
                            )}
                          >
                            {card.badge}
                          </span>
                        ) : null}
                      </div>
                      <p className="line-clamp-2 break-words text-micro text-muted-foreground">
                        {card.summary}
                      </p>
                    </CardHeading>

                    {card.citations && card.citations.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1">
                        {card.citations.slice(0, 2).map((cite) => (
                          <a
                            key={cite.url}
                            href={cite.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={cite.title}
                            className="inline-flex max-w-full items-center gap-1 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-micro text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                          >
                            <ExternalLinkIcon className="size-2.5 shrink-0" aria-hidden="true" />
                            <span className="max-w-[140px] truncate">
                              {citationHostLabel(cite.url, cite.title)}
                            </span>
                          </a>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1 border-t border-border/40 pt-1.5">
                    {card.localPatrol ? (
                      <button
                        type="button"
                        disabled={resolveBriefing.isPending || !card.canResolve}
                        onClick={() => {
                          if (!card.sourceItemId) return;
                          resolveBriefing.mutate({
                            itemId: card.sourceItemId,
                            status: "dismissed",
                            send_now: false,
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro text-muted-foreground transition hover:bg-muted hover:text-foreground"
                      >
                        <CheckIcon className="size-3" aria-hidden="true" />
                        <span>{t.read}</span>
                      </button>
                    ) : card.canResolve && card.sourceItemId ? (
                      <>
                        {card.kind === "email_draft" ? (
                          <BriefingDraftReview itemId={card.sourceItemId} />
                        ) : (
                          <button
                            type="button"
                            disabled={resolveBriefing.isPending}
                            onClick={() => {
                              if (!card.sourceItemId) return;
                              resolveBriefing.mutate({
                                itemId: card.sourceItemId,
                                status: "approved",
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-primary/12 px-2 py-0.5 text-micro font-medium text-primary transition hover:bg-primary/20"
                          >
                            <CheckIcon className="size-3" aria-hidden="true" />
                            <span>{copy.approve}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={resolveBriefing.isPending}
                          onClick={() => {
                            if (!card.sourceItemId) return;
                            resolveBriefing.mutate({
                              itemId: card.sourceItemId,
                              status: "dismissed",
                              send_now: false,
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro text-muted-foreground transition hover:bg-muted hover:text-foreground"
                        >
                          <EyeOffIcon className="size-3" aria-hidden="true" />
                          <span>{copy.dismiss}</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleDismissLocal(card.id)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro text-muted-foreground transition hover:bg-muted hover:text-foreground"
                      >
                        <CheckIcon className="size-3" aria-hidden="true" />
                        <span>{copy.markRead}</span>
                      </button>
                    )}
                    {!card.localPatrol ? (
                      <button
                        type="button"
                        onClick={() => fillComposerPrompt(card.followUpPrompt)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-micro font-medium text-foreground/80 transition hover:bg-muted hover:text-foreground"
                      >
                        <MessageSquarePlusIcon className="size-3" aria-hidden="true" />
                        <span>{copy.followUp}</span>
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>

          {hiddenCount > 0 || expanded || hasDismissed ? (
            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-micro text-muted-foreground">
              <div className="flex items-center gap-2">
                {hiddenCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <ChevronDownIcon className="size-3" aria-hidden="true" />
                    <span>{copy.showMore(hiddenCount)}</span>
                  </button>
                ) : expanded ? (
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="font-medium text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {copy.showLess}
                  </button>
                ) : null}
              </div>
              {hasDismissed ? (
                <button
                  type="button"
                  onClick={handleRestoreDismissed}
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                >
                  <RotateCcwIcon className="size-3" aria-hidden="true" />
                  <span>{copy.restoreDismissed}</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
