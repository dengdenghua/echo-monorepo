import { useMemo, useState } from "react";
import {
  Activity,
  Award,
  BookOpen,
  BookText,
  Lightbulb,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { AbilityRadarChart } from "@/components/workspace/evolution-dashboard/ability-radar-chart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  AgentGrowthJournalEntry,
  AgentSocialSpace,
} from "@/core/agents/social-api";
import {
  useCreateJournalEntry,
  useDeleteJournalEntry,
} from "@/core/agents/social-hooks";
import { useDrift, useFitness } from "@/core/evolution/hooks";
import type { AgentSocialCopy } from "@/core/i18n/locales/agent-social";
import { cn } from "@/lib/utils";

import {
  buildPerAgentRadarScores,
  formatSocialTimestamp,
  parseList,
} from "./agent-role-profile-model";

interface AgentGrowthJournalTabProps {
  agentId: string;
  isInstalled: boolean;
  socialSpace?: AgentSocialSpace | null;
  socialCopy: AgentSocialCopy;
  locale: string;
}

const LOG_CATEGORIES = [
  "reflection",
  "milestone",
  "skill_gain",
  "collab_note",
] as const;

function CategoryIcon({ category }: { category: string }) {
  switch (category) {
    case "milestone":
      return <Award className="size-3.5 text-amber-500" />;
    case "skill_gain":
      return <Sparkles className="size-3.5 text-primary" />;
    case "collab_note":
      return <Users className="size-3.5 text-sky-500" />;
    case "diary":
      return <BookText className="size-3.5 text-emerald-500" />;
    case "task_trace":
      return <Activity className="size-3.5 text-violet-500" />;
    default:
      return <Lightbulb className="size-3.5 text-primary" />;
  }
}

export function AgentGrowthJournalTab({
  agentId,
  isInstalled,
  socialSpace,
  socialCopy,
  locale,
}: AgentGrowthJournalTabProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "manual" | "diary" | "turn_score">(
    "all",
  );
  const [category, setCategory] =
    useState<(typeof LOG_CATEGORIES)[number]>("reflection");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [shareToMoments, setShareToMoments] = useState(true);

  const fitnessQuery = useFitness(isInstalled ? agentId : undefined);
  const driftQuery = useDrift(isInstalled ? agentId : undefined);
  const createJournal = useCreateJournalEntry(agentId);
  const deleteJournal = useDeleteJournalEntry(agentId);

  const metrics = socialSpace?.metrics;
  const radarScores = useMemo(
    () => buildPerAgentRadarScores(metrics, fitnessQuery.data, socialCopy),
    [metrics, fitnessQuery.data, socialCopy],
  );

  const filteredEntries = useMemo(() => {
    const entries = socialSpace?.journal ?? [];
    if (filter === "all") return entries;
    return entries.filter((entry) => entry.source === filter);
  }, [socialSpace?.journal, filter]);

  const successRateDisplay =
    metrics && metrics.turns_total > 0 && metrics.success_rate !== null
      ? `${Math.round(metrics.success_rate * 100)}%`
      : "—";
  const fitnessDisplay =
    fitnessQuery.data?.combined !== undefined
      ? `${Math.round(fitnessQuery.data.combined * 100)}%`
      : "—";

  async function handleSaveEntry() {
    if (!title.trim() || !content.trim()) return;
    try {
      await createJournal.mutateAsync({
        title: title.trim(),
        content: content.trim(),
        category,
        tags: parseList(tagsText),
        share_to_moments: shareToMoments,
      });
      setTitle("");
      setContent("");
      setTagsText("");
      setComposerOpen(false);
      toast.success(socialCopy.journal.toastSaved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(entry: AgentGrowthJournalEntry) {
    try {
      await deleteJournal.mutateAsync(entry.id);
      toast.success(socialCopy.journal.toastDeleted);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-2">
        <div className="rounded-lg border border-border/60 bg-muted/25 p-2.5">
          <div className="truncate text-ui-caption text-muted-foreground">
            {socialCopy.journal.turnsTotal}
          </div>
          <div className="mt-1 text-lg font-semibold text-foreground">
            {metrics?.turns_total ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-border/60 bg-muted/25 p-2.5">
          <div className="truncate text-ui-caption text-muted-foreground">
            {socialCopy.journal.successRate}
          </div>
          <div className="mt-1 text-lg font-semibold text-primary">
            {successRateDisplay}
          </div>
        </div>
        <div className="rounded-lg border border-border/60 bg-muted/25 p-2.5">
          <div className="truncate text-ui-caption text-muted-foreground">
            {socialCopy.journal.sessionsCount}
          </div>
          <div className="mt-1 text-lg font-semibold text-foreground">
            {metrics?.sessions_count ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-border/60 bg-muted/25 p-2.5">
          <div className="truncate text-ui-caption text-muted-foreground">
            {socialCopy.journal.fitnessScore}
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-lg font-semibold text-foreground">
              {fitnessDisplay}
            </span>
            {driftQuery.data ? (
              <span
                className={cn(
                  "truncate text-micro font-medium",
                  driftQuery.data.has_drift
                    ? "text-amber-500"
                    : "text-emerald-600 dark:text-emerald-400",
                )}
              >
                {driftQuery.data.has_drift
                  ? socialCopy.journal.driftAlert
                  : socialCopy.journal.driftSteady}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-foreground">
              {socialCopy.journal.radarTitle}
            </div>
            <div className="text-xs text-muted-foreground">
              {socialCopy.journal.radarHint}
            </div>
          </div>
        </div>
        <div className="mt-2 flex justify-center">
          <AbilityRadarChart data={radarScores} size={184} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ["all", socialCopy.journal.filterAll],
              ["manual", socialCopy.journal.filterManual],
              ["diary", socialCopy.journal.filterDiary],
              ["turn_score", socialCopy.journal.filterTrace],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs transition",
                filter === key
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          variant={composerOpen ? "secondary" : "default"}
          className="h-8 px-2.5 text-xs"
          onClick={() => setComposerOpen((prev) => !prev)}
        >
          <Plus className="mr-1 size-3.5" />
          {socialCopy.journal.newEntryBtn}
        </Button>
      </div>

      {composerOpen ? (
        <div className="space-y-2.5 rounded-xl border border-primary/25 bg-card p-3.5 shadow-2xs">
          <div className="flex flex-wrap gap-1.5">
            {LOG_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-xs transition",
                  category === cat
                    ? "border-primary bg-primary/10 font-medium text-primary"
                    : "border-border/60 bg-muted/30 text-muted-foreground hover:text-foreground",
                )}
              >
                {socialCopy.journal.categories[cat]}
              </button>
            ))}
          </div>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={socialCopy.journal.titlePlaceholder}
            className="h-8 text-xs"
          />
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={socialCopy.journal.contentPlaceholder}
            className="min-h-[76px] resize-none text-xs leading-5"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder={socialCopy.journal.tagsPlaceholder}
              className="h-8 max-w-[180px] text-xs"
            />
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground">
              <input
                type="checkbox"
                checked={shareToMoments}
                onChange={(e) => setShareToMoments(e.target.checked)}
                className="accent-primary"
              />
              {socialCopy.journal.shareToMoments}
            </label>
          </div>
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => setComposerOpen(false)}
            >
              {socialCopy.actions.cancel}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 px-3 text-xs"
              disabled={!title.trim() || !content.trim() || createJournal.isPending}
              onClick={() => void handleSaveEntry()}
            >
              {createJournal.isPending ? (
                <Loader2 className="mr-1 size-3.5 animate-spin" />
              ) : null}
              {createJournal.isPending
                ? socialCopy.journal.savingEntry
                : socialCopy.journal.saveEntry}
            </Button>
          </div>
        </div>
      ) : null}

      {filteredEntries.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-xs text-muted-foreground">
          <BookOpen className="size-5 opacity-60" />
          <span>{socialCopy.journal.empty}</span>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredEntries.map((entry) => {
            const catLabel =
              socialCopy.journal.categories[
                entry.category as keyof typeof socialCopy.journal.categories
              ] ?? entry.category;
            return (
              <div
                key={entry.id}
                className="rounded-xl border border-border/70 bg-card p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted/60">
                      <CategoryIcon category={entry.category} />
                    </span>
                    <span className="rounded-md bg-muted/60 px-1.5 py-0.5 text-xs font-medium text-foreground">
                      {catLabel}
                    </span>
                    {entry.linked_moment_id ? (
                      <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs text-primary">
                        {socialCopy.journal.linkedMomentBadge}
                      </span>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {formatSocialTimestamp(entry.created_at, socialCopy, locale)}
                    </span>
                  </div>
                  {!entry.readonly ? (
                    <button
                      type="button"
                      onClick={() => void handleDelete(entry)}
                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  ) : null}
                </div>
                <div className="mt-2 text-sm font-medium text-foreground">
                  {entry.title}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
                  {entry.content}
                </p>
                {entry.tags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {entry.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-muted/50 px-1.5 py-0.5 text-xs text-muted-foreground"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
