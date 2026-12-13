import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { RoutedWebLink } from "@/components/ui/routed-web-link";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { compactTokenCount } from "@/components/workspace/chat-input-box/context-usage-details";
import {
  accountApi,
  type EngineUsageBucket,
  type EngineUsageSummary,
} from "@/core/account/api";
import {
  fetchAntigravityQuota,
  type AntigravityQuota,
  type AntigravityQuotaBucket,
  type AntigravityQuotaGroup,
} from "@/core/agents/antigravity-status";
import { fetchDshQuota } from "@/core/agents/dsh-status";
import {
  getCoderAccount,
  getCoderRateLimits,
  type CoderRateLimitBucket,
  type CoderRateLimitWindow,
} from "@/core/coder/api";
import { useI18n } from "@/core/i18n/hooks";
import {
  sessionStatusCopy,
  type SessionStatusCopy,
} from "@/core/i18n/locales/session-status";
import { openEngineAccountSetup } from "@/core/models/setup";
import { octApi, type OctLink } from "@/core/oct/api";
import type { ExecutionEngine } from "@/core/realtime/execution-policy";
import { cn } from "@/lib/utils";
import { useOptionalAuth } from "@/providers/AuthProvider";
import { CodeBuddyBalance } from "./session-codebuddy-balance";
import {
  ENGINE_QUOTA_URLS,
  formatResetEpoch,
  formatResetIso,
  formatWindowMinutes,
} from "./session-quota-windows";

export {
  CodeBuddyCreditIndicator,
  CodeBuddyLinkedBalanceSection,
} from "./session-codebuddy-balance";

const EMPTY_BUCKET: EngineUsageBucket = {
  input_tokens: 0,
  output_tokens: 0,
  total_tokens: 0,
  requests: 0,
  cost_usd: "0",
};

const EMPTY_SUMMARY: EngineUsageSummary = {
  engine: "echo",
  today: EMPTY_BUCKET,
  last_5h: EMPTY_BUCKET,
  last_7d: EMPTY_BUCKET,
  thread: EMPTY_BUCKET,
};

function resolveOctSurplus(link: OctLink | null | undefined): number | null {
  const c = link?.credits;
  if (!c) return null;
  if (typeof c.surplusCredits === "number" && Number.isFinite(c.surplusCredits)) {
    return c.surplusCredits;
  }
  if (typeof c.credits === "number" && Number.isFinite(c.credits)) {
    return c.credits;
  }
  const hasSplit =
    typeof c.paidCredits === "number" || typeof c.giftCredits === "number";
  if (!hasSplit) return null;
  const total = (c.paidCredits ?? 0) + (c.giftCredits ?? 0);
  return Number.isFinite(total) ? total : null;
}

function formatCostSuffix(costUsd: string): string {
  const num = Number(costUsd);
  if (!Number.isFinite(num) || num <= 0) return "";
  const formatted =
    num >= 0.01
      ? num.toFixed(2)
      : num.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return ` · $${formatted}`;
}

function formatBucketValue(
  bucket: EngineUsageBucket,
  emptyDash = false,
): string {
  if (emptyDash && bucket.requests === 0 && bucket.total_tokens === 0) {
    return "—";
  }
  return `${compactTokenCount(bucket.total_tokens)}${formatCostSuffix(bucket.cost_usd)}`;
}

function bucketTooltip(
  bucket: EngineUsageBucket,
  copy: SessionStatusCopy,
): string | undefined {
  if (bucket.requests <= 0) return undefined;
  return copy.tokenBreakdownTooltip(
    compactTokenCount(bucket.input_tokens),
    compactTokenCount(bucket.output_tokens),
    bucket.requests,
  );
}

function MetricRow({
  label,
  value,
  tooltip,
  valueClassName,
}: {
  label: string;
  value: string;
  tooltip?: string;
  valueClassName?: string;
}) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-2 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        title={tooltip ?? value}
        className={cn(
          "truncate font-mono text-xs tabular-nums text-foreground",
          valueClassName,
        )}
      >
        {value}
      </span>
    </div>
  );
}

function QuotaProgressBar({
  label,
  remainingPercent,
  resetText,
  copy,
}: {
  label: string;
  remainingPercent: number;
  resetText?: string | null;
  copy: SessionStatusCopy;
}) {
  const remaining = Math.max(0, Math.min(100, Math.round(remainingPercent)));
  const barColor =
    remaining < 10
      ? "bg-destructive"
      : remaining < 30
        ? "bg-warning"
        : "bg-foreground/70";
  const percentColor =
    remaining < 10
      ? "text-destructive"
      : remaining < 30
        ? "text-warning"
        : "text-foreground";
  return (
    <div className="space-y-1 py-0.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="min-w-0 truncate text-muted-foreground">{label}</span>
        <span
          className={cn(
            "shrink-0 font-mono text-xs tabular-nums",
            percentColor,
          )}
        >
          {copy.quotaRemainingPercent(remaining)}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full transition-[width]", barColor)}
          style={{ width: `${remaining}%` }}
        />
      </div>
      {resetText ? (
        <div className="text-right text-micro leading-tight text-muted-foreground tabular-nums">
          {copy.resetsAtShort(resetText)}
        </div>
      ) : null}
    </div>
  );
}

function LocalWindowRows({
  summary,
  copy,
  includeThread = false,
}: {
  summary: EngineUsageSummary;
  copy: SessionStatusCopy;
  includeThread?: boolean;
}) {
  const fiveHours = summary.last_5h ?? summary.today;
  const sevenDays = summary.last_7d ?? summary.today;
  return (
    <>
      <MetricRow
        label={copy.lastFiveHours}
        value={formatBucketValue(fiveHours)}
        tooltip={bucketTooltip(fiveHours, copy)}
      />
      <MetricRow
        label={copy.lastSevenDays}
        value={formatBucketValue(sevenDays)}
        tooltip={bucketTooltip(sevenDays, copy)}
      />
      {includeThread ? (
        <MetricRow
          label={copy.thisThreadUsed}
          value={formatBucketValue(summary.thread, true)}
          tooltip={bucketTooltip(summary.thread, copy)}
        />
      ) : null}
    </>
  );
}

function CodeBuddyUsageRows({
  summary,
  copy,
  includeThread,
}: {
  summary: EngineUsageSummary;
  copy: SessionStatusCopy;
  includeThread: boolean;
}) {
  const rows = [
    { label: copy.lastFiveHours, bucket: summary.last_5h },
    { label: copy.lastSevenDays, bucket: summary.last_7d },
    ...(includeThread
      ? [{ label: copy.thisThreadUsed, bucket: summary.thread }]
      : []),
  ];
  if (
    rows.every(
      ({ bucket }) => bucket?.requests === 0 && bucket.total_tokens === 0,
    )
  ) {
    return (
      <p className="py-1 text-xs text-muted-foreground">
        {copy.noUsageRecords}
      </p>
    );
  }
  return rows.map(({ label, bucket }) => {
    if (
      !bucket ||
      !Number.isFinite(bucket.total_tokens) ||
      !Number.isFinite(bucket.requests)
    ) {
      return (
        <MetricRow key={label} label={label} value={copy.usageUnavailable} />
      );
    }
    const value =
      bucket.requests === 0 && bucket.total_tokens === 0
        ? copy.noUsageRecords
        : `${compactTokenCount(bucket.total_tokens)} tokens`;
    return (
      <MetricRow
        key={label}
        label={label}
        value={value}
        tooltip={bucketTooltip(bucket, copy)}
      />
    );
  });
}

function agyGroupLabel(
  group: AntigravityQuotaGroup,
  copy: SessionStatusCopy,
): string {
  if (group.id === "gemini") return copy.agyGroupGemini;
  if (group.id === "third_party") return copy.agyGroupThirdParty;
  return group.name;
}

function agyBucketLabel(
  bucket: AntigravityQuotaBucket,
  copy: SessionStatusCopy,
): string {
  if (bucket.window === "5h") return copy.fiveHourWindow;
  if (bucket.window === "weekly") return copy.weeklyWindow;
  return bucket.name;
}

function resolveDefaultAgyGroupId(
  groups: AntigravityQuotaGroup[],
  modelLabel?: string | null,
): string | null {
  if (groups.length === 0) return null;
  const lowered = (modelLabel ?? "").toLowerCase();
  if (lowered.includes("claude") || lowered.includes("gpt")) {
    const thirdParty = groups.find((g) => g.id === "third_party");
    if (thirdParty) return thirdParty.id;
  }
  return (groups.find((g) => g.id === "gemini") ?? groups[0])?.id ?? null;
}

interface CodexWindowRow {
  key: string;
  label: string;
  window: CoderRateLimitWindow;
}

function flattenCodexWindows(
  buckets: CoderRateLimitBucket[],
  copy: SessionStatusCopy,
): CodexWindowRow[] {
  const activeBuckets = buckets.filter((b) => b.primary || b.secondary);
  const multipleGroups = activeBuckets.length > 1;
  const rows: CodexWindowRow[] = [];
  for (const bucket of activeBuckets) {
    const groupPrefix = bucket.limit_name || bucket.limit_id;
    const slots: Array<[string, CoderRateLimitWindow | null]> = [
      ["primary", bucket.primary],
      ["secondary", bucket.secondary],
    ];
    for (const [slot, win] of slots) {
      if (!win) continue;
      const winLabel = formatWindowMinutes(win.window_duration_mins, copy);
      rows.push({
        key: `${bucket.limit_id}:${slot}`,
        label: multipleGroups ? `${groupPrefix} · ${winLabel}` : winLabel,
        window: win,
      });
    }
  }
  return rows.slice(0, 4);
}

function AntigravityQuotaBody({
  quota,
  usageSummary,
  modelLabel,
  selectedGroupId,
  onSelectGroup,
  locale,
  copy,
}: {
  quota: AntigravityQuota | undefined;
  usageSummary: EngineUsageSummary;
  modelLabel?: string | null;
  selectedGroupId: string | null;
  onSelectGroup: (id: string) => void;
  locale: string;
  copy: SessionStatusCopy;
}) {
  const groups = quota?.groups ?? [];
  if (!quota?.available || groups.length === 0) {
    return <LocalWindowRows summary={usageSummary} copy={copy} includeThread />;
  }
  const resolvedId =
    groups.some((g) => g.id === selectedGroupId)
      ? selectedGroupId
      : resolveDefaultAgyGroupId(groups, modelLabel);
  const activeGroup = groups.find((g) => g.id === resolvedId) ?? groups[0]!;
  return (
    <>
      {groups.length > 1 ? (
        <div
          role="group"
          aria-label={copy.engineQuota}
          className="mb-1 grid grid-cols-2 gap-1 rounded-lg bg-background/60 p-0.5"
        >
          {groups.slice(0, 2).map((group) => {
            const active = group.id === activeGroup.id;
            return (
              <button
                key={group.id}
                type="button"
                aria-pressed={active}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelectGroup(group.id);
                }}
                className={cn(
                  "truncate rounded-md px-1.5 py-0.5 text-micro font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  active
                    ? "bg-muted text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {agyGroupLabel(group, copy)}
              </button>
            );
          })}
        </div>
      ) : null}
      {activeGroup.buckets.map((bucket) => (
        <QuotaProgressBar
          key={bucket.id}
          label={agyBucketLabel(bucket, copy)}
          remainingPercent={bucket.remaining_percent}
          resetText={formatResetIso(bucket.reset_time, locale)}
          copy={copy}
        />
      ))}
      {quota.remaining_credits !== null ? (
        <MetricRow
          label={copy.aiCredits}
          value={quota.remaining_credits.toLocaleString(locale)}
        />
      ) : null}
    </>
  );
}

/**
 * Compact engine quota & usage block shown inside the session overview card.
 * Echo shows live credit balance, Codex & Antigravity show live 5h/weekly
 * quota windows + credits, CodeBuddy surfaces 个人积分 alongside rolling 5h/7d
 * recorded usage, and OpenCode shows rolling 5h/7d usage + console link.
 */
export function SessionEngineQuotaSection({
  engine,
  modelLabel,
  threadId,
  turnCount = 0,
  enabled,
  sectionLabelClass,
  inMenu = false,
}: {
  engine: ExecutionEngine;
  modelLabel?: string | null;
  threadId?: string;
  turnCount?: number;
  enabled: boolean;
  sectionLabelClass: string;
  inMenu?: boolean;
}) {
  const { locale } = useI18n();
  const copy = sessionStatusCopy(locale);
  const auth = useOptionalAuth();
  const principal = auth?.user?.actor_id || auth?.user?.user_id || "local";
  const queryClient = useQueryClient();
  const [selectedAgyGroup, setSelectedAgyGroup] = useState<string | null>(null);

  const isCodex = engine === "codex";
  const isEcho = engine === "echo";
  const isAgy = engine === "antigravity";
  const isCodeBuddy = engine === "codebuddy";
  const isDsh = engine === "dsh";

  const agyQuotaQuery = useQuery({
    queryKey: ["session-quota", "antigravity", principal],
    queryFn: ({ signal }) => fetchAntigravityQuota({ signal }),
    enabled: enabled && isAgy,
    staleTime: 60_000,
    retry: false,
  });

  const dshQuotaQuery = useQuery({
    queryKey: ["session-quota", "dsh", principal],
    queryFn: ({ signal }) => fetchDshQuota({ signal }),
    enabled: enabled && isDsh,
    staleTime: 60_000,
    retry: false,
  });

  const codexAccountQuery = useQuery({
    queryKey: ["session-quota", "codex-account", principal],
    queryFn: ({ signal }) => getCoderAccount(signal),
    enabled: enabled && isCodex,
    staleTime: 60_000,
    retry: false,
  });
  const codexAccountType = codexAccountQuery.data?.account?.type;
  const isCodexChatGpt = isCodex && codexAccountType === "chatgpt";
  const isCodexApiKey = isCodex && codexAccountType === "apiKey";

  const codexRateLimitsQuery = useQuery({
    queryKey: ["session-quota", "codex-rate-limits", principal],
    queryFn: ({ signal }) => getCoderRateLimits(signal),
    enabled: enabled && isCodexChatGpt,
    staleTime: 60_000,
    retry: false,
  });

  const octQuery = useQuery<OctLink | null>({
    queryKey: ["session-quota", "oct", principal],
    queryFn: async () => {
      try {
        return await octApi.get();
      } catch {
        return null;
      }
    },
    enabled: enabled && isEcho,
    staleTime: 30_000,
    retry: false,
  });

  const agyLiveAvailable =
    isAgy &&
    agyQuotaQuery.data?.available === true &&
    (agyQuotaQuery.data?.groups.length ?? 0) > 0;
  const needsEngineSummary =
    isEcho ||
    isCodeBuddy ||
    isDsh ||
    engine === "opencode" ||
    isCodexApiKey ||
    (isAgy && !agyQuotaQuery.isPending && !agyLiveAvailable);

  const engineUsageQuery = useQuery<EngineUsageSummary>({
    queryKey: ["engine-usage-summary", principal, engine, threadId ?? "", turnCount],
    queryFn: ({ signal }) =>
      accountApi.getEngineUsageSummary(engine, threadId, signal),
    enabled: enabled && needsEngineSummary,
    staleTime: 15_000,
    retry: false,
  });

  const refreshMutation = useMutation({
    mutationFn: async () => {
      if (isAgy) {
        const fresh = await fetchAntigravityQuota({ force: true }).catch(
          () => null,
        );
        if (fresh) {
          queryClient.setQueryData(
            ["session-quota", "antigravity", principal],
            fresh,
          );
        }
        if (!fresh?.available) {
          await engineUsageQuery.refetch();
        }
      } else if (isDsh) {
        const fresh = await fetchDshQuota({ force: true }).catch(() => null);
        if (fresh) {
          queryClient.setQueryData(
            ["session-quota", "dsh", principal],
            fresh,
          );
        }
        await engineUsageQuery.refetch();
      } else if (isEcho) {
        if (octQuery.data) {
          const fresh = await octApi.refresh().catch(() => null);
          if (fresh) {
            queryClient.setQueryData(
              ["session-quota", "oct", principal],
              fresh,
            );
          }
        } else {
          await octQuery.refetch();
        }
        await engineUsageQuery.refetch();
      } else if (isCodex) {
        await Promise.all([
          codexAccountQuery.refetch(),
          codexRateLimitsQuery.refetch(),
        ]);
      } else {
        await engineUsageQuery.refetch();
      }
    },
  });

  const octSurplus = resolveOctSurplus(octQuery.data);
  const summary = engineUsageQuery.data ?? EMPTY_SUMMARY;
  const externalUrl =
    !isEcho && !isCodexChatGpt ? ENGINE_QUOTA_URLS[engine] : undefined;
  const showRefreshButton =
    isEcho || isCodexChatGpt || isAgy || isDsh;
  const isRefreshing =
    refreshMutation.isPending ||
    (isAgy && agyQuotaQuery.isFetching) ||
    (isDsh && (dshQuotaQuery.isFetching || engineUsageQuery.isFetching)) ||
    (isEcho && (octQuery.isFetching || engineUsageQuery.isFetching)) ||
    (isCodexChatGpt && codexRateLimitsQuery.isFetching) ||
    (isCodeBuddy && engineUsageQuery.isFetching);

  const codexWindows = flattenCodexWindows(
    codexRateLimitsQuery.data?.buckets ?? [],
    copy,
  );

  if (isCodeBuddy) {
    const refresh = (
      <button
        type="button"
        aria-label={copy.refreshUsage}
        title={copy.refreshUsage}
        disabled={isRefreshing}
        onClick={() => refreshMutation.mutate()}
        className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-2 disabled:opacity-50"
      >
        <RefreshCwIcon
          aria-hidden="true"
          className={cn("size-3.5", isRefreshing && "animate-spin")}
        />
      </button>
    );
    return (
      <div data-testid="session-engine-quota" data-engine={engine}>
        <CodeBuddyBalance enabled={enabled} principal={principal} copy={copy} locale={locale} inMenu={inMenu} />
        {threadId && !engineUsageQuery.isError && typeof engineUsageQuery.data?.thread?.last_charge_credits === "number" ? (
          <div className="px-2"><MetricRow label={copy.lastTaskCharge}
            value={engineUsageQuery.data.thread.last_charge_credits.toLocaleString(locale, { maximumFractionDigits: 8 })} /></div>
        ) : null}
        <div className="mt-1 rounded-xl bg-muted/40 px-2 py-1.5">
          <div className="flex items-center justify-between gap-2 text-xs font-medium">
            {copy.localUsage}
            {inMenu ? (
              <DropdownMenuItem
                asChild
                disabled={isRefreshing}
                onSelect={(event) => event.preventDefault()}
              >
                {refresh}
              </DropdownMenuItem>
            ) : (
              refresh
            )}
          </div>
          {engineUsageQuery.isPending ||
          engineUsageQuery.isError ||
          engineUsageQuery.data?.engine !== engine ? (
            <p role="status" className="py-1 text-xs text-muted-foreground">
              {engineUsageQuery.isPending &&
              engineUsageQuery.fetchStatus === "fetching"
                ? copy.usageLoading
                : copy.usageUnavailable}
            </p>
          ) : (
            <CodeBuddyUsageRows
              summary={engineUsageQuery.data}
              includeThread={Boolean(threadId)}
              copy={copy}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div data-testid="session-engine-quota" data-engine={engine}>
      <div
        className={cn(
          sectionLabelClass,
          "flex items-center justify-between gap-2",
        )}
      >
        <span>{copy.engineQuota}</span>
        <span className="flex items-center gap-0.5">
          {externalUrl && (isAgy || isCodexApiKey || isDsh) ? (
            <RoutedWebLink
              href={externalUrl}
              aria-label={copy.viewQuota}
              title={copy.viewQuota}
              onPointerDown={(event) => event.stopPropagation()}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ExternalLinkIcon className="size-3" aria-hidden="true" />
            </RoutedWebLink>
          ) : null}
          {showRefreshButton ? (
            <button
              type="button"
              aria-label={copy.refreshQuota}
              title={copy.refreshQuota}
              disabled={isRefreshing}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                refreshMutation.mutate();
              }}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            >
              <RefreshCwIcon
                className={cn("size-3", isRefreshing && "animate-spin")}
                aria-hidden="true"
              />
            </button>
          ) : externalUrl ? (
            <RoutedWebLink
              href={externalUrl}
              onPointerDown={(event) => event.stopPropagation()}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-xs font-normal tracking-normal text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <span>{copy.viewQuota}</span>
              <ExternalLinkIcon className="size-2.5" aria-hidden="true" />
            </RoutedWebLink>
          ) : null}
        </span>
      </div>

      <div className="space-y-1 rounded-xl bg-muted/40 px-2 py-1.5">
        {isAgy ? (
          <AntigravityQuotaBody
            quota={agyQuotaQuery.data}
            usageSummary={summary}
            modelLabel={modelLabel}
            selectedGroupId={selectedAgyGroup}
            onSelectGroup={setSelectedAgyGroup}
            locale={locale}
            copy={copy}
          />
        ) : isEcho ? (
          octSurplus !== null ? (
            <>
              <MetricRow
                label={copy.creditsRemaining}
                value={octSurplus.toLocaleString(locale)}
                valueClassName={
                  octQuery.data?.token_invalid ? "text-warning" : undefined
                }
              />
              {(summary.last_5h?.total_tokens ?? summary.today.total_tokens) >
              0 ? (
                <MetricRow
                  label={copy.lastFiveHours}
                  value={formatBucketValue(summary.last_5h ?? summary.today)}
                  tooltip={bucketTooltip(
                    summary.last_5h ?? summary.today,
                    copy,
                  )}
                />
              ) : null}
            </>
          ) : (
            <LocalWindowRows summary={summary} copy={copy} includeThread />
          )
        ) : isCodex ? (
          isCodexChatGpt ? (
            <>
              {codexWindows.map((item) => (
                <QuotaProgressBar
                  key={item.key}
                  label={item.label}
                  remainingPercent={item.window.remaining_percent}
                  resetText={
                    item.window.resets_at > 0
                      ? formatResetEpoch(item.window.resets_at, locale)
                      : null
                  }
                  copy={copy}
                />
              ))}
              {typeof codexRateLimitsQuery.data?.reset_credits_available ===
                "number" &&
              codexRateLimitsQuery.data.reset_credits_available > 0 ? (
                <MetricRow
                  label={copy.engineQuota}
                  value={copy.resetCreditsCount(
                    codexRateLimitsQuery.data.reset_credits_available,
                  )}
                />
              ) : null}
            </>
          ) : isCodexApiKey ? (
            <>
              <MetricRow label={copy.engine} value={copy.apiKeyMode} />
              <LocalWindowRows summary={summary} copy={copy} />
            </>
          ) : (
            <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <span className="leading-snug text-muted-foreground">
                {copy.codexDisconnected}
              </span>
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  openEngineAccountSetup("codex");
                }}
                className="shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {copy.connectAccount}
              </button>
            </div>
          )
        ) : isDsh ? (
          <>
            {dshQuotaQuery.data?.available
              ? dshQuotaQuery.data.balances.map((bal) => (
                  <MetricRow
                    key={bal.currency}
                    label={copy.dshBalance}
                    value={`${bal.currency} ${bal.total_balance}`}
                  />
                ))
              : null}
            <LocalWindowRows summary={summary} copy={copy} includeThread />
          </>
        ) : (
          <LocalWindowRows summary={summary} copy={copy} includeThread />
        )}
      </div>

      {isDsh && !dshQuotaQuery.data?.available ? (
        <p className="px-1 pt-1 text-micro leading-tight text-muted-foreground">
          {copy.dshBalanceNote}
        </p>
      ) : engine === "opencode" ? (
        <p className="px-1 pt-1 text-micro leading-tight text-muted-foreground">
          {copy.opencodeWindowNote}
        </p>
      ) : null}
    </div>
  );
}
