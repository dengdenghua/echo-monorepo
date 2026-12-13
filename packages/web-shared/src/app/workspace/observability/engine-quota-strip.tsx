import { useQuery } from "@tanstack/react-query";
import { AlertTriangleIcon, GaugeIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { fetchAntigravityQuota } from "@/core/agents/antigravity-status";
import { fetchCodeBuddyCredits } from "@/core/agents/codebuddy-status";
import { fetchDshQuota } from "@/core/agents/dsh-status";
import { currentActorScope } from "@/core/auth/api";
import { getCoderAccount, getCoderRateLimits } from "@/core/coder/api";
import { fetchEngineCatalog } from "@/core/engines/catalog";
import { useI18n } from "@/core/i18n/hooks";
import { observabilityCopy, type ObservabilityCopy } from "@/core/i18n/locales/observability";
import { cn } from "@/lib/utils";
import { useOptionalAuth } from "@/providers/AuthProvider";

export interface UsageBudgetAlertConfig {
  dailyUsd: number | null;
  weeklyUsd: number | null;
}

function formatResetEpoch(epochSec: number | null | undefined, locale: string): string | null {
  if (!epochSec || !Number.isFinite(epochSec)) return null;
  const target = new Date(epochSec * 1000);
  const now = new Date();
  const timeText = target.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  if (
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate()
  ) {
    return timeText;
  }
  const dateText = target.toLocaleDateString(locale, {
    month: "numeric",
    day: "numeric",
  });
  return `${dateText} ${timeText}`;
}

function formatCodexWindowLabel(mins: number, obs: ObservabilityCopy): string {
  if (mins >= 290 && mins <= 310) return obs.fiveHourWindow;
  if (mins >= 10000 && mins <= 10200) return obs.weeklyLimit;
  if (mins >= 1440 && mins % 1440 === 0) {
    return obs.dayWindow(mins / 1440);
  }
  if (mins >= 60 && mins % 60 === 0) {
    return obs.hourWindow(mins / 60);
  }
  return obs.minuteWindow(mins);
}

function QuotaBar({
  label,
  remainingPct,
  resetLabel,
}: {
  label: string;
  remainingPct: number;
  resetLabel?: string | null;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(remainingPct)));
  const barTone =
    clamped < 10
      ? "bg-destructive"
      : clamped < 30
        ? "bg-warning"
        : "bg-primary/80";
  const textTone =
    clamped < 10
      ? "text-destructive"
      : clamped < 30
        ? "text-warning"
        : "text-foreground";
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate text-muted-foreground">{label}</span>
        <span className={cn("shrink-0 font-mono tabular-nums font-medium", textTone)}>
          {clamped}%
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full transition-[width]", barTone)}
          style={{ width: `${clamped}%` }}
        />
      </div>
      {resetLabel ? (
        <div className="text-right text-micro text-muted-foreground tabular-nums">
          {resetLabel}
        </div>
      ) : null}
    </div>
  );
}

export function EngineQuotaStrip({
  todayUsd,
  weekUsd,
  budgetAlert,
}: {
  todayUsd: number;
  weekUsd: number;
  budgetAlert: UsageBudgetAlertConfig;
}) {
  const { locale } = useI18n();
  const obs = observabilityCopy(locale);
  const auth = useOptionalAuth();
  const scope = auth?.user ? currentActorScope(auth.user) : null;

  const catalogQuery = useQuery({
    queryKey: ["observability", "engines-catalog"],
    queryFn: ({ signal }) => fetchEngineCatalog(signal),
    staleTime: 60_000,
    retry: false,
  });

  const availableSet = new Set(
    (catalogQuery.data?.engines ?? [])
      .filter((e) => e.available)
      .map((e) => e.id.toLowerCase()),
  );

  const codexAvailable = availableSet.has("codex");
  // An installed CLI does not give an anonymous session access to account credits.
  const canReadCredits = Boolean(
    availableSet.has("codebuddy") && auth?.authStatus?.enabled && scope && scope !== "anonymous",
  );
  const agyAvailable = availableSet.has("antigravity");
  const dshAvailable = availableSet.has("dsh");

  const codexAccountQuery = useQuery({
    queryKey: ["observability", "quota", "codex-account"],
    queryFn: ({ signal }) => getCoderAccount(signal),
    enabled: codexAvailable,
    staleTime: 60_000,
    retry: false,
  });

  const isCodexChatGpt =
    codexAvailable && codexAccountQuery.data?.account?.type === "chatgpt";

  const codexRateLimitsQuery = useQuery({
    queryKey: ["observability", "quota", "codex-limits"],
    queryFn: ({ signal }) => getCoderRateLimits(signal),
    enabled: isCodexChatGpt,
    staleTime: 60_000,
    retry: false,
  });

  const codebuddyCreditsQuery = useQuery({
    queryKey: ["observability", "quota", "codebuddy-credits", scope],
    queryFn: ({ signal }) => fetchCodeBuddyCredits(signal, false),
    enabled: canReadCredits,
    staleTime: 60_000,
    retry: false,
  });

  const agyQuotaQuery = useQuery({
    queryKey: ["observability", "quota", "antigravity"],
    queryFn: ({ signal }) => fetchAntigravityQuota({ signal }),
    enabled: agyAvailable,
    staleTime: 60_000,
    retry: false,
  });

  const dshQuotaQuery = useQuery({
    queryKey: ["observability", "quota", "dsh"],
    queryFn: ({ signal }) => fetchDshQuota({ signal }),
    enabled: dshAvailable,
    staleTime: 60_000,
    retry: false,
  });

  const codexPlanType =
    codexAccountQuery.data?.account?.plan_type ??
    codexRateLimitsQuery.data?.buckets?.find((b) => Boolean(b.plan_type))
      ?.plan_type ??
    null;

  const codexRows: Array<{
    key: string;
    label: string;
    remainingPct: number;
    resetLabel: string | null;
  }> = [];
  for (const bucket of codexRateLimitsQuery.data?.buckets ?? []) {
    const slots = [
      ["primary", bucket.primary] as const,
      ["secondary", bucket.secondary] as const,
    ];
    for (const [slot, win] of slots) {
      if (!win) continue;
      const prefix = bucket.limit_name || "";
      const winLabel = formatCodexWindowLabel(win.window_duration_mins, obs);
      const resetAt = formatResetEpoch(win.resets_at, locale);
      codexRows.push({
        key: `${bucket.limit_id}:${slot}`,
        label: prefix ? `${prefix} · ${winLabel}` : winLabel,
        remainingPct: 100 - (win.used_percent ?? 0),
        resetLabel: resetAt
          ? obs.resetAt(resetAt)
          : null,
      });
    }
  }

  const codebuddyBalance = canReadCredits && !codebuddyCreditsQuery.isError
    ? codebuddyCreditsQuery.data?.balance
    : undefined;
  const hasCodebuddy =
    typeof codebuddyBalance === "number" && Number.isFinite(codebuddyBalance);

  const agyBuckets = (agyQuotaQuery.data?.groups ?? []).flatMap((g) =>
    (g.buckets ?? []).slice(0, 2).map((b) => ({
      key: `${g.id}:${b.id}`,
      label: b.window === "5h" ? (obs.fiveHourQuota) : b.window === "weekly" ? (obs.weeklyQuota) : b.name,
      remainingPct: b.remaining_percent,
      resetLabel: b.reset_time
        ? (() => {
            const ms = Date.parse(b.reset_time);
            const t = Number.isFinite(ms)
              ? formatResetEpoch(ms / 1000, locale)
              : null;
            return t ? (obs.resetAt(t)) : null;
          })()
        : null,
    })),
  );

  const dshBalances = dshQuotaQuery.data?.is_available
    ? dshQuotaQuery.data.balances
    : [];

  const hasBudgetCap =
    (budgetAlert.dailyUsd !== null && budgetAlert.dailyUsd > 0) ||
    (budgetAlert.weeklyUsd !== null && budgetAlert.weeklyUsd > 0);

  const dailyPct =
    budgetAlert.dailyUsd && budgetAlert.dailyUsd > 0
      ? Math.round((todayUsd / budgetAlert.dailyUsd) * 100)
      : null;
  const weeklyPct =
    budgetAlert.weeklyUsd && budgetAlert.weeklyUsd > 0
      ? Math.round((weekUsd / budgetAlert.weeklyUsd) * 100)
      : null;

  const hasAnyQuota =
    codexRows.length > 0 ||
    hasCodebuddy ||
    agyBuckets.length > 0 ||
    dshBalances.length > 0 ||
    hasBudgetCap;

  if (!hasAnyQuota) return null;

  return (
    <section
      data-testid="engine-quota-strip"
      aria-label={obs.quotaAndAlerts}
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
    >
      {codexRows.length > 0 ? (
        <div
          data-testid="quota-card-codex"
          className="space-y-2.5 rounded-lg border border-border-default bg-background/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <GaugeIcon className="size-3.5 text-primary" />
              <span>Codex {obs.rateLimits}</span>
            </div>
            {codexPlanType ? (
              <Badge variant="secondary" className="text-micro uppercase">
                {codexPlanType}
              </Badge>
            ) : null}
          </div>
          <div className="space-y-2.5">
            {codexRows.slice(0, 4).map((row) => (
              <QuotaBar
                key={row.key}
                label={row.label}
                remainingPct={row.remainingPct}
                resetLabel={row.resetLabel}
              />
            ))}
          </div>
        </div>
      ) : null}

      {hasCodebuddy ? (
        <div
          data-testid="quota-card-codebuddy"
          className="space-y-2 rounded-lg border border-border-default bg-background/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">
              {codebuddyCreditsQuery.data?.source === "workbuddy_desktop"
                ? "WorkBuddy"
                : "CodeBuddy"}{" "}
              {obs.creditsBalance}
            </span>
            <Badge variant="secondary" className="font-mono text-xs tabular-nums">
              {codebuddyBalance.toLocaleString(locale, {
                maximumFractionDigits: 4,
              })}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {obs.liveBalance}
          </p>
        </div>
      ) : null}

      {agyBuckets.length > 0 ? (
        <div
          data-testid="quota-card-antigravity"
          className="space-y-2.5 rounded-lg border border-border-default bg-background/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">
              Antigravity {obs.windowQuota}
            </span>
            {agyQuotaQuery.data?.remaining_credits !== null &&
            agyQuotaQuery.data?.remaining_credits !== undefined ? (
              <Badge variant="secondary" className="font-mono text-xs tabular-nums">
                {agyQuotaQuery.data.remaining_credits} {obs.creditsUnit}
              </Badge>
            ) : null}
          </div>
          <div className="space-y-2">
            {agyBuckets.slice(0, 3).map((b) => (
              <QuotaBar
                key={b.key}
                label={b.label}
                remainingPct={b.remainingPct}
                resetLabel={b.resetLabel}
              />
            ))}
          </div>
        </div>
      ) : null}

      {dshBalances.length > 0 ? (
        <div
          data-testid="quota-card-dsh"
          className="space-y-2 rounded-lg border border-border-default bg-background/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">{obs.deepSeekBalance}</span>
            <span className="font-mono text-xs font-semibold tabular-nums">
              {dshBalances
                .map((b) => `${b.total_balance} ${b.currency}`)
                .join(" · ")}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {obs.deepSeekHint}
          </p>
        </div>
      ) : null}

      {hasBudgetCap ? (
        <div
          data-testid="quota-card-budget-alert"
          className="space-y-2.5 rounded-lg border border-border-default bg-background/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <AlertTriangleIcon className="size-3.5 text-warning" />
              <span>{obs.budgetAlerts}</span>
            </div>
          </div>
          <div className="space-y-2">
            {dailyPct !== null && budgetAlert.dailyUsd !== null ? (
              <QuotaBar
                label={
                  obs.dailySpend(todayUsd.toFixed(4), budgetAlert.dailyUsd.toFixed(2))
                }
                remainingPct={Math.max(0, 100 - dailyPct)}
                resetLabel={
                  dailyPct >= 100
                    ? obs.dailyExceeded(dailyPct)
                    : obs.usedPercent(dailyPct)
                }
              />
            ) : null}
            {weeklyPct !== null && budgetAlert.weeklyUsd !== null ? (
              <QuotaBar
                label={
                  obs.weeklySpend(weekUsd.toFixed(4), budgetAlert.weeklyUsd.toFixed(2))
                }
                remainingPct={Math.max(0, 100 - weeklyPct)}
                resetLabel={
                  weeklyPct >= 100
                    ? obs.weeklyExceeded(weeklyPct)
                    : obs.usedPercent(weeklyPct)
                }
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
