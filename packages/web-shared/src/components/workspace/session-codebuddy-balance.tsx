import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CoinsIcon, ExternalLinkIcon, RefreshCwIcon } from "lucide-react";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { RoutedWebLink } from "@/components/ui/routed-web-link";
import { EchoAPIError } from "@/core/api/request";
import {
  claimCodeBuddyCredits,
  claimWorkBuddyDaily,
  connectCodeBuddyCredits,
  fetchCodeBuddyCredits,
  type CodeBuddyCredits,
} from "@/core/agents/codebuddy-status";
import { useI18n } from "@/core/i18n/hooks";
import {
  sessionStatusCopy,
  type SessionStatusCopy,
} from "@/core/i18n/locales/session-status";
import { useOptionalAuth } from "@/providers/AuthProvider";
import { ENGINE_QUOTA_URLS, formatResetEpoch } from "./session-quota-windows";

function useCodeBuddyCredits(principal: string, enabled: boolean) {
  const auth = useOptionalAuth();
  const canRead = enabled && (!auth || Boolean(auth.user && auth.authStatus?.enabled));
  const query = useQuery<CodeBuddyCredits>({
    queryKey: ["session-quota", "codebuddy-portal", principal],
    queryFn: async ({ signal }) => {
      try {
        return await fetchCodeBuddyCredits(signal);
      } catch (error) {
        if (creditsAccessDenied(error)) return { status: "unavailable", balance: null } satisfies CodeBuddyCredits;
        throw error;
      }
    },
    enabled: canRead,
    retry: false,
    staleTime: 0,
    refetchInterval: ({ state }) => {
      if (!canRead) return false;
      if (state.error || (state.data?.status === "unavailable" && state.data.balance !== null)) return 60_000;
      if (["connecting", "loading", "claiming"].includes(state.data?.status ?? "")) return 1500;
      const day = state.data?.daily?.date;
      const untilNextDay = day ? Math.max(1000, Date.parse(`${day}T00:00:00+08:00`) + 86_400_000 - Date.now()) : Infinity;
      if (state.data?.source === "workbuddy_desktop") return Math.min(60_000, untilNextDay);
      return day ? untilNextDay : false;
    },
  });
  // A disabled React Query observer can still return cached account data.
  return { canRead, query };
}

function balanceNote(data: CodeBuddyCredits | undefined, copy: SessionStatusCopy, locale: string) {
  if (!data) return undefined;
  const readAt = data.observed_at;
  const time = typeof readAt === "number" && Number.isFinite(readAt) && readAt > 0
    ? copy.balanceReadAt(formatResetEpoch(readAt, locale)) : undefined;
  if (data.source !== "workbuddy_desktop") return time;
  return [copy.desktopWorkBuddy, data.desktop_account, time].filter(Boolean).join(" · ");
}

export function CodeBuddyCreditIndicator({ showProvider = false }: { showProvider?: boolean }) {
  const auth = useOptionalAuth();
  const { locale } = useI18n();
  const { canRead, query: { data } } = useCodeBuddyCredits(auth?.user?.actor_id || auth?.user?.user_id || "local", true);
  if (!canRead || !data || !hasPortalBalance(data.status, data.balance)) return null;
  const value = data.balance.toLocaleString(locale, { maximumFractionDigits: 8 });
  const copy = sessionStatusCopy(locale);
  return <span title={balanceNote(data, copy, locale)} className="inline-flex items-center gap-1 whitespace-nowrap text-xs tabular-nums">
    {!showProvider && <CoinsIcon aria-hidden="true" className="size-3 lg:hidden" />}
    {showProvider ? <span>{data.source === "workbuddy_desktop" ? "WorkBuddy" : "CodeBuddy"}</span>
      : <span className="hidden lg:inline">{copy.creditsRemaining}</span>}{value}
  </span>;
}

function creditsAccessDenied(error: unknown) {
  return error instanceof EchoAPIError && (error.status === 401 || error.status === 403);
}

function hasPortalBalance(status: string | undefined, balance: number | null | undefined): balance is number {
  return (status === "ready" || status === "loading" || status === "claiming" || status === "unavailable")
    && typeof balance === "number" && Number.isFinite(balance);
}

export function CodeBuddyLinkedBalanceSection({ enabled, inMenu }: { enabled: boolean; inMenu: boolean }) {
  const auth = useOptionalAuth();
  const { locale } = useI18n();
  return <CodeBuddyBalance enabled={enabled} principal={auth?.user?.actor_id || auth?.user?.user_id || "local"}
    copy={sessionStatusCopy(locale)} locale={locale} inMenu={inMenu} linkedOnly />;
}

export function CodeBuddyBalance({ enabled, principal, copy, locale, inMenu, linkedOnly = false }: {
  enabled: boolean; principal: string; copy: SessionStatusCopy; locale: string; inMenu: boolean; linkedOnly?: boolean;
}) {
  const client = useQueryClient();
  const queryKey = ["session-quota", "codebuddy-portal", principal];
  const { canRead, query } = useCodeBuddyCredits(principal, enabled);
  const update = useMutation({
    mutationFn: (action: "connect" | "refresh" | { rewardId: string } | { day: string }) => {
      if (typeof action === "object") {
        return "day" in action ? claimWorkBuddyDaily(action.day) : claimCodeBuddyCredits(action.rewardId);
      }
      return action === "connect" ? connectCodeBuddyCredits() : fetchCodeBuddyCredits(undefined, true);
    },
    retry: false,
    onMutate: () => client.cancelQueries({ queryKey, exact: true }),
    onSuccess: (data) => client.setQueryData(queryKey, data),
    onError: (error) => {
      if (creditsAccessDenied(error)) client.setQueryData<CodeBuddyCredits>(queryKey, { status: "unavailable", balance: null });
    },
  });
  const readFailed = query.isError || query.data?.status === "unavailable"
    || (update.isError && update.submittedAt >= query.dataUpdatedAt);
  const status = readFailed ? "unavailable" : query.data?.status;
  const balance = query.data?.balance;
  const hasBalance = hasPortalBalance(query.data?.status, balance);
  if (!canRead || (linkedOnly && !hasBalance)) return null;
  const ready = status === "ready" && hasBalance;
  const desktop = query.data?.source === "workbuddy_desktop";
  const note = hasBalance && balanceNote(query.data, copy, locale);
  const needsLogin = status === "sign_in" || (status === "unavailable" && !hasBalance) || (!desktop && query.data?.rewards_login_required);
  const canReadDesktop = !hasBalance && needsLogin && query.data?.desktop_available === true;
  const rewards = ready && !desktop ? query.data?.rewards : null;
  const daily = ready ? query.data?.daily : null;
  const outcome = query.data?.claim_result;
  const feedback = status === "claiming" ? copy.claimingCredits
    : status === "connecting" ? copy.portalPending
    : outcome === "unconfirmed" || (update.isError && typeof update.variables === "object") ? copy.claimUnconfirmed
    : readFailed && hasBalance ? copy.balanceRefreshFailed
    : desktop && hasBalance && query.data?.desktop_refresh_unavailable ? copy.desktopRefreshUnavailable
    : outcome === "claimed" ? copy.creditsClaimed
    : outcome === "no_longer_available" ? copy.rewardExpired
    : status === "unavailable" ? copy.usageUnavailable
    : ready && !desktop && !needsLogin && !rewards ? copy.rewardsUnavailable
    : null;
  function control(button: React.ReactElement) {
    return inMenu ? (
      <DropdownMenuItem asChild disabled={update.isPending} onSelect={(event) => event.preventDefault()}>
        {button}
      </DropdownMenuItem>
    ) : button;
  }
  const link = (
    <RoutedWebLink href={ENGINE_QUOTA_URLS.codebuddy}
      className="flex min-h-8 items-center justify-between gap-2 rounded-lg px-2 text-xs font-medium hover:bg-muted focus-visible:ring-2">
      {copy.accountCredits}
      <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </RoutedWebLink>
  );
  return (<>
    {inMenu ? <DropdownMenuItem asChild>{link}</DropdownMenuItem> : link}
    <div className="rounded-lg bg-muted/40 px-2.5 py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-muted-foreground">{copy.creditsRemaining}</div>
          <strong className="text-lg tabular-nums leading-tight">
            {hasBalance ? balance.toLocaleString(locale, { maximumFractionDigits: 8 }) : "—"}
          </strong>
        </div>
        {needsLogin ? control(
          <button type="button" disabled={update.isPending} onClick={() => update.mutate(canReadDesktop ? "refresh" : "connect")}
            className="min-h-8 rounded-md px-2 font-medium hover:bg-muted">{canReadDesktop ? copy.readDesktopBalance : copy.connectPortal}</button>
        ) : ready || (readFailed && hasBalance) ? control(
          <button type="button" aria-label={copy.refreshQuota} title={copy.refreshQuota}
            disabled={update.isPending} onClick={() => update.mutate("refresh")} className="rounded-md p-2 hover:bg-muted">
            <RefreshCwIcon aria-hidden="true" className="size-3.5" />
          </button>
        ) : null}
      </div>
      {note && <p className="mt-1 break-words text-muted-foreground">{note}</p>}
      {canReadDesktop && <p className="mt-1 text-muted-foreground">{copy.firstDesktopReadHint}</p>}
      <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2">
        <div className="min-w-0">
          <div className="font-medium">{copy.buddyStation}</div>
          {daily && daily.state !== "inactive" && (
            <div className="text-muted-foreground">{copy.dailyCredits(daily.amount.toLocaleString(locale))}</div>
          )}
        </div>
        {daily?.state === "claimed" ? (
          <span className="text-muted-foreground">{copy.claimedToday}</span>
        ) : daily?.state === "inactive" ? (
          <span className="text-muted-foreground">{copy.stationInactive}</span>
        ) : daily?.state === "available" && !desktop && outcome !== "unconfirmed" ? control(
          <button type="button" disabled={update.isPending}
            className="shrink-0 rounded-md bg-primary px-2 py-1.5 text-primary-foreground"
            onClick={() => update.mutate({ day: daily.date })}>{copy.claimToday}</button>
        ) : control(
          <a href="workbuddy://home" target="_blank" rel="noopener noreferrer" title={copy.stationPath} className="shrink-0 rounded-md px-1.5 py-1.5 hover:underline">
            {copy.openWorkBuddy}
          </a>
        )}
      </div>
      {(canReadDesktop || (desktop && ready)) && control(
        <button type="button" disabled={update.isPending} onClick={() => update.mutate("connect")}
          className="mt-1 rounded-sm py-1 text-muted-foreground hover:underline">{copy.connectPortal}</button>
      )}
      {Boolean(rewards?.length) && <div className="mt-2 text-muted-foreground">{copy.growthRewards}</div>}
      {rewards?.map((reward) => (
        <div key={reward.id} className="mt-2 flex items-center justify-between gap-2 border-t pt-2">
          <span className="min-w-0 break-words">{reward.title}</span>
          {control(
            <button type="button" disabled={update.isPending}
              aria-label={`${copy.claimCredits} +${reward.credits} · ${reward.title}`}
              className="shrink-0 rounded-md bg-primary px-2 py-1.5 text-primary-foreground"
              onClick={() => update.mutate({ rewardId: reward.id })}>
              {copy.claimCredits} +{reward.credits.toLocaleString(locale)}
            </button>
          )}
        </div>
      ))}
      {feedback ? <p role="status" className="mt-1 text-muted-foreground">{feedback}</p> : null}
    </div>
  </>);
}
