import { useState } from "react";
import { PenLineIcon, Trash2Icon } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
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

export function MemoryFactsList({
  facts,
  emptyText,
  deleteDisabled,
  onEdit,
  onDelete,
}: {
  facts: MemoryFact[];
  emptyText: string;
  deleteDisabled: boolean;
  onEdit: (fact: MemoryFact) => void;
  onDelete: (fact: MemoryFact) => void;
}) {
  const { t, locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const [tierFilter, setTierFilter] = useState<TierFilter>("all");

  const counts = facts.reduce(
    (acc, fact) => {
      const tier = classifyMemoryFactTier(fact);
      acc[tier] += 1;
      return acc;
    },
    { goal: 0, relation: 0, preference: 0 } as Record<MemorySemanticTier, number>,
  );

  const visibleFacts =
    tierFilter === "all"
      ? facts
      : facts.filter((fact) => classifyMemoryFactTier(fact) === tierFilter);

  const filterOptions: Array<{ id: TierFilter; label: string; count: number }> = [
    { id: "all", label: isZh ? "全部记忆" : "All", count: facts.length },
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
            aria-label={isZh ? "按记忆层级筛选" : "Filter memory tier"}
            className="flex flex-wrap items-center gap-1"
          >
            {filterOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={tierFilter === opt.id}
                onClick={() => setTierFilter(opt.id)}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                  tierFilter === opt.id
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 text-muted-foreground hover:text-foreground",
                )}
              >
                {opt.label} ({opt.count})
              </button>
            ))}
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

            return (
              <div
                key={fact.id}
                className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                      {memoryTierLabel(tier, locale)}
                    </Badge>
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
                      {t.settings.memory.scopeLabel}:{" "}
                      <span className="text-foreground">
                        {factScopeLabel(fact, t)}
                      </span>
                    </span>
                  </div>
                  <p className="text-sm break-words">{fact.content}</p>
                </div>

                <div className="flex shrink-0 items-center gap-1 self-start sm:ml-3">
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
