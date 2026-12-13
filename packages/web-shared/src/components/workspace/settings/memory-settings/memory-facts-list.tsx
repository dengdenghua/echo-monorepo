import { useState } from "react";
import { PenLineIcon, PinIcon, PinOffIcon, Trash2Icon } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { settingsControlsCopy } from "@/core/i18n/locales/settings-controls";
import { pathOfThread } from "@/core/threads/utils";
import { formatTimeAgo } from "@/core/utils/datetime";
import { cn } from "@/lib/utils";

import {
  classifyMemoryFactTier,
  confidenceToLevelKey,
  factScopeLabel,
  isThreadSource,
  memoryTierLabel,
  truncateFactPreview,
  upperFirst,
  type MemoryFact,
  type MemorySemanticTier,
} from "./memory-helpers";

type TierFilter = "all" | MemorySemanticTier;
type StatusFilter = "all" | "active" | "superseded";

export function MemoryFactsList({
  facts,
  emptyText,
  deleteDisabled,
  onEdit,
  onDelete,
  onTogglePin,
}: {
  facts: MemoryFact[];
  emptyText: string;
  deleteDisabled: boolean;
  onEdit: (fact: MemoryFact) => void;
  onDelete: (fact: MemoryFact) => void;
  onTogglePin?: (fact: MemoryFact) => void;
}) {
  const { t, locale } = useI18n();
  const labels = settingsControlsCopy(locale);
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const counts = facts.reduce<Record<MemorySemanticTier, number>>(
    (acc, fact) => {
      const tier = classifyMemoryFactTier(fact);
      acc[tier] += 1;
      return acc;
    },
    { goal: 0, relation: 0, preference: 0 },
  );

  const supersededCount = facts.filter(
    (f) => String(f.status ?? "active") === "superseded",
  ).length;

  const visibleFacts = facts.filter((fact) => {
    if (tierFilter !== "all" && classifyMemoryFactTier(fact) !== tierFilter) {
      return false;
    }
    const status = String(fact.status ?? "active");
    if (statusFilter === "active" && status !== "active") {
      return false;
    }
    if (statusFilter === "superseded" && status !== "superseded") {
      return false;
    }
    return true;
  });

  const filterOptions: Array<{ id: TierFilter; label: string; count: number }> = [
    { id: "all", label: labels.allMemory, count: facts.length },
    { id: "goal", label: memoryTierLabel("goal", locale), count: counts.goal },
    {
      id: "relation",
      label: memoryTierLabel("relation", locale),
      count: counts.relation,
    },
    {
      id: "preference",
      label: memoryTierLabel("preference", locale),
      count: counts.preference,
    },
  ];

  return (
    <div className="rounded-lg border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          {t.settings.memory.markdown.facts}
        </h3>
        {facts.length > 0 ? (
          <div
            role="group"
            aria-label={labels.filterMemory}
            className="flex flex-wrap items-center gap-1"
          >
            {filterOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={tierFilter === opt.id}
                onClick={() => setTierFilter(opt.id)}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-micro font-medium transition-colors",
                  tierFilter === opt.id
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {opt.label} ({opt.count})
              </button>
            ))}
            {supersededCount > 0 ? (
              <button
                type="button"
                data-testid="btn-filter-superseded"
                aria-pressed={statusFilter === "superseded"}
                onClick={() =>
                  setStatusFilter((prev) =>
                    prev === "superseded" ? "all" : "superseded",
                  )
                }
                className={cn(
                  "rounded-full border px-2 py-0.5 text-micro font-medium transition-colors",
                  statusFilter === "superseded"
                    ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "border-border/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {labels.supersededCount(supersededCount)}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {visibleFacts.length === 0 ? (
        <div className="text-sm text-muted-foreground">{emptyText}</div>
      ) : (
        <div className="divide-y">
          {visibleFacts.map((fact) => {
            const { key } = confidenceToLevelKey(fact.confidence);
            const confidenceText =
              t.settings.memory.markdown.table.confidenceLevel[key];
            const tier = classifyMemoryFactTier(fact);
            const isPinned =
              Boolean(fact.pinned) ||
              String(fact.layer ?? "").toUpperCase() === "L0";
            const isSuperseded =
              String(fact.status ?? "active") === "superseded";
            const hitCount = Number(fact.hit_count ?? 0);

            return (
              <div
                key={fact.id}
                data-testid={`memory-fact-row-${fact.id}`}
                data-fact-status={String(fact.status ?? "active")}
                className={cn(
                  "flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between",
                  isSuperseded && "opacity-65",
                )}
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <Badge variant="outline" className="h-5 px-1.5 text-micro">
                      {memoryTierLabel(tier, locale)}
                    </Badge>
                    {isPinned ? (
                      <Badge
                        variant="secondary"
                        className="h-5 bg-primary/15 px-1.5 text-micro text-primary"
                      >
                        {labels.pinnedMemory}
                      </Badge>
                    ) : null}
                    {isSuperseded ? (
                      <Badge
                        variant="outline"
                        className="h-5 border-amber-500/40 bg-amber-500/10 px-1.5 text-micro text-amber-700 dark:text-amber-300"
                      >
                        {labels.superseded}
                      </Badge>
                    ) : null}
                    {hitCount > 0 ? (
                      <span className="text-micro text-emerald-600 dark:text-emerald-400">
                        {labels.memoryHits(hitCount)}
                      </span>
                    ) : null}
                    <span>
                      {t.settings.memory.markdown.table.category}:{" "}
                      <span className="text-foreground">
                        {upperFirst(fact.category)}
                      </span>
                    </span>
                    <span>
                      {t.settings.memory.markdown.table.confidence}:{" "}
                      <span className="text-foreground">{confidenceText}</span>
                    </span>
                    <span>
                      {t.settings.memory.markdown.table.createdAt}:{" "}
                      <span className="text-foreground">
                        {formatTimeAgo(fact.createdAt)}
                      </span>
                    </span>
                    <span>
                      {t.settings.memory.markdown.table.source}:{" "}
                      {fact.source === "manual" ? (
                        <span className="text-foreground">
                          {t.settings.memory.manualFactSource}
                        </span>
                      ) : isThreadSource(fact.source) ? (
                        <Link
                          to={pathOfThread(fact.source)}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          {t.settings.memory.markdown.table.view}
                        </Link>
                      ) : (
                        <span className="text-foreground">{fact.source}</span>
                      )}
                    </span>
                    <span>
                      {t.settings.memory.scopeLabel.replace(/[:：]\s*$/, "")}:{" "}
                      <span className="text-foreground">
                        {factScopeLabel(fact, t)}
                      </span>
                    </span>
                  </div>
                  <p
                    className={cn(
                      "text-sm break-words",
                      isSuperseded && "line-through text-muted-foreground",
                    )}
                  >
                    {fact.content}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1 self-start sm:ml-3">
                  {onTogglePin ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className={cn(
                        "shrink-0",
                        isPinned ? "text-primary" : "text-muted-foreground",
                      )}
                      data-testid={`btn-pin-fact-${fact.id}`}
                      onClick={() => onTogglePin(fact)}
                      disabled={deleteDisabled || isSuperseded}
                      title={
                        isPinned
                          ? labels.unpinRule
                          : labels.pinRule
                      }
                      aria-label={
                        isPinned
                          ? labels.unpinRuleAria(truncateFactPreview(fact.content, 60))
                          : labels.pinRuleAria(truncateFactPreview(fact.content, 60))
                      }
                    >
                      {isPinned ? (
                        <PinOffIcon className="size-3.5" />
                      ) : (
                        <PinIcon className="size-3.5" />
                      )}
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0"
                    onClick={() => onEdit(fact)}
                    disabled={deleteDisabled}
                    title={t.common.edit}
                    aria-label={`${t.common.edit}: ${truncateFactPreview(fact.content, 60)}`}
                  >
                    <PenLineIcon className="size-3.5" />
                  </Button>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-destructive hover:text-destructive shrink-0"
                    onClick={() => onDelete(fact)}
                    disabled={deleteDisabled}
                    title={t.common.delete}
                    aria-label={`${t.common.delete}: ${truncateFactPreview(fact.content, 60)}`}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
