// ═══════════════════════════════════════════════════════════
// PANEL 6 · COST SUMMARY
// Presentational: page.tsx polls /api/budget/summary and passes the
// heartbeat in.
// ═══════════════════════════════════════════════════════════

import { CoinsIcon, RefreshCwIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useI18n } from "@/core/i18n/hooks";
import { observabilityCopy } from "@/core/i18n/locales/observability";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";

import { shortTs } from "./observability-format";
import type { CostSummary, HeartbeatState } from "./observability-types";
import { StatTile } from "./observability-ui";

function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.0001) return "< $0.0001";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export interface TaskCostMeta {
  title: string;
  threadId: string | null;
}

export function CostPanelView({
  heartbeat,
  taskMetaById,
  searchParamsString = "",
}: {
  heartbeat: HeartbeatState<CostSummary>;
  taskMetaById?: ReadonlyMap<string, TaskCostMeta>;
  searchParamsString?: string;
}) {
  const { t, locale } = useI18n();
  const obs = observabilityCopy(locale);
  const { data, refresh } = heartbeat;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <StatTile
          testId="cost-total-tokens"
          label={t.observabilityPage.cumulativeTokens}
          value={data.total_tokens.toLocaleString()}
        />
        <StatTile
          label={t.observabilityPage.cumulativeUsd}
          value={formatUsd(data.total_usd)}
        />
        <StatTile
          testId="cost-commit-count"
          label={t.observabilityPage.commitCount}
          value={data.commit_count.toLocaleString()}
        />
        <StatTile
          label={t.observabilityPage.taskCount}
          value={data.task_count.toLocaleString()}
        />
      </div>
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold">
              {t.observabilityPage.taskGroupingPrefix} {data.tasks.length}
            </CardTitle>
            <Button
              size="sm"
              variant="ghost"
              aria-label={t.observabilityPage.refresh}
              title={t.observabilityPage.refresh}
              onClick={refresh}
            >
              <RefreshCwIcon className="size-3" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {data.tasks.length === 0 && (
            <Empty className="border-0 bg-transparent shadow-none">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CoinsIcon />
                </EmptyMedia>
                <EmptyTitle>{t.observabilityPage.noBudgetCommits}</EmptyTitle>
                <EmptyDescription>
                  {t.observabilityPage.noBudgetCommitsHint}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          {data.tasks.length > 0 && (
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-1.5 pr-3">
                      {t.observabilityPage.costTable.task}
                    </th>
                    <th className="py-1.5 pr-3">
                      {t.observabilityPage.costTable.tokens}
                    </th>
                    <th className="py-1.5 pr-3">
                      {t.observabilityPage.costTable.usd}
                    </th>
                    <th className="py-1.5 pr-3">
                      {t.observabilityPage.costTable.commits}
                    </th>
                    <th className="py-1.5">
                      {t.observabilityPage.costTable.last}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.tasks.map((tk) => {
                    const meta = taskMetaById?.get(tk.task_id);
                    const displayTitle =
                      meta?.title?.trim() ||
                      (obs.taskName(tk.task_id.slice(0, 8)));
                    const threadHref = meta?.threadId
                      ? preserveWorkbenchPresentation(
                          `/workspace/realtime/${encodeURIComponent(meta.threadId)}`,
                          searchParamsString,
                        )
                      : null;
                    return (
                      <tr
                        key={tk.task_id}
                        className="border-b border-border-subtle"
                      >
                        <td
                          className="max-w-[16rem] truncate py-2 pr-3 font-medium"
                          title={`${displayTitle} (${tk.task_id})`}
                        >
                          {threadHref ? (
                            <Link
                              to={threadHref}
                              className="text-foreground underline-offset-4 hover:underline"
                            >
                              {displayTitle}
                            </Link>
                          ) : (
                            displayTitle
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">
                          {tk.tokens.toLocaleString()}
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">
                          {formatUsd(tk.usd)}
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">
                          {tk.commit_count}
                        </td>
                        <td className="py-2 text-muted-foreground">
                          {tk.last_ts ? shortTs(tk.last_ts) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
