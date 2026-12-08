import { useState } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import type { CallLog, UsageStats } from "./api-publish-client";
import { CopyButton } from "./api-publish-forms";

export function SnippetBlock({
  title,
  code,
}: {
  title: string;
  code: string;
  language: string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-muted-foreground text-xs font-medium">
          {title}
        </span>
        <CopyButton text={code} />
      </div>
      <pre className="bg-muted/50 overflow-x-auto rounded p-2 text-xs leading-relaxed">
        {code}
      </pre>
    </div>
  );
}

export function LogEntry({ log }: { log: CallLog }) {
  const [expanded, setExpanded] = useState(false);
  const statusColor =
    log.status === "success"
      ? "text-success"
      : log.status === "rate_limited"
        ? "text-warning"
        : "text-destructive";

  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      className="cursor-pointer rounded border px-2.5 py-1.5 transition-colors hover:bg-accent/30"
      onClick={() => setExpanded(!expanded)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        setExpanded(!expanded);
      }}
    >
      <div className="flex items-center gap-2">
        <span className={cn("text-xs font-medium", statusColor)}>
          {log.status}
        </span>
        <span className="text-muted-foreground flex-1 truncate text-xs">
          {log.input_text.slice(0, 60)}
          {log.input_text.length > 60 ? "..." : ""}
        </span>
        <span className="text-muted-foreground text-xs">
          {log.latency_ms.toFixed(0)}ms
        </span>
      </div>
      <div className="text-muted-foreground mt-0.5 text-xs">
        {new Date(log.timestamp).toLocaleString()}
        {log.tokens_used > 0 && ` | ${log.tokens_used} tokens`}
      </div>
      {expanded && (
        <div className="mt-2 space-y-1.5">
          <div>
            <div className="text-muted-foreground text-xs font-medium">
              Input
            </div>
            <pre className="bg-muted/50 mt-0.5 max-w-full overflow-x-auto rounded p-1.5 text-xs">
              {log.input_text}
            </pre>
          </div>
          <div>
            <div className="text-muted-foreground text-xs font-medium">
              Output
            </div>
            <pre className="bg-muted/50 mt-0.5 max-h-32 overflow-auto rounded p-1.5 text-xs">
              {log.output_text || log.error_message || "(empty)"}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  color,
}: {
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className="rounded border p-2">
      <div className="text-muted-foreground text-xs uppercase">{label}</div>
      <div className={cn("text-sm font-semibold", color)}>{value}</div>
    </div>
  );
}

export function StatsView({ stats }: { stats: UsageStats }) {
  // All 6 stat labels + the chart heading were hardcoded English ·
  // even though the zh-CN locale already had matching keys
  // (totalCalls / today / avgLatency / …). Wire them through so
  // Chinese users see Chinese labels matching the rest of the panel.
  const { t } = useI18n();
  const maxCount = Math.max(...stats.daily_counts.map((d) => d.count), 1);

  return (
    <div className="space-y-4">
      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-2">
        <StatCard
          label={t.apiPublish.totalCalls}
          value={stats.total_calls.toLocaleString()}
        />
        <StatCard
          label={t.apiPublish.today}
          value={stats.calls_today.toLocaleString()}
        />
        <StatCard
          label={t.apiPublish.avgLatency}
          value={`${stats.avg_latency_ms.toFixed(0)}ms`}
        />
        <StatCard
          label={t.apiPublish.totalTokens}
          value={stats.total_tokens.toLocaleString()}
        />
        <StatCard
          label={t.apiPublish.success}
          value={stats.successful_calls.toLocaleString()}
          color="text-success"
        />
        <StatCard
          label={t.apiPublish.errors}
          value={stats.error_calls.toLocaleString()}
          color="text-destructive"
        />
      </div>

      {/* Simple bar chart */}
      {stats.daily_counts.length > 0 && (
        <div>
          <div className="text-muted-foreground mb-2 text-xs font-medium">
            {t.apiPublish.dailyCalls}
          </div>
          <div className="flex items-end gap-px" style={{ height: 80 }}>
            {stats.daily_counts.map((d) => (
              <Tooltip key={d.date}>
                <TooltipTrigger asChild>
                  <div
                    className="bg-primary/60 hover:bg-primary flex-1 rounded-t transition-colors"
                    style={{
                      height: `${Math.max((d.count / maxCount) * 100, 2)}%`,
                    }}
                  />
                </TooltipTrigger>
                <TooltipContent side="top">
                  <div className="text-xs">
                    <div>{d.date}</div>
                    <div>
                      {d.count} calls | {d.avg_latency_ms.toFixed(0)}ms avg
                    </div>
                  </div>
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
