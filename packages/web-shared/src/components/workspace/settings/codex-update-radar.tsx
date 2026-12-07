import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  approveCoderUpstreamUpdate,
  checkCoderUpstreamUpdate,
  coderUpstreamUpdateQueryKey,
  getCoderUpstreamUpdate,
  type CoderUpstreamUpdate,
} from "@/core/coder/api";
import { useI18n } from "@/core/i18n/hooks";
import { automationSettingsCopy } from "@/core/i18n/locales/automation-settings";
import { safeHttpUrl } from "@/core/utils/safe-url";
import { useAuth } from "@/providers/AuthProvider";

function displayTime(value: string | null, locale: string) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

function replaceStatus(
  client: ReturnType<typeof useQueryClient>,
  status: CoderUpstreamUpdate,
) {
  client.setQueryData(coderUpstreamUpdateQueryKey, status);
}

export function CodexUpdateRadar() {
  const { locale } = useI18n();
  const copy = automationSettingsCopy(locale).codexRadar;
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: coderUpstreamUpdateQueryKey,
    queryFn: ({ signal }) => getCoderUpstreamUpdate(signal),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const check = useMutation({
    mutationFn: checkCoderUpstreamUpdate,
    onSuccess: (next) => replaceStatus(queryClient, next),
  });
  const approve = useMutation({
    mutationFn: approveCoderUpstreamUpdate,
    onSuccess: (next) => replaceStatus(queryClient, next),
  });
  const data = status.data;
  const available = data?.available !== false;
  const mutationError = check.error ?? approve.error;
  const error =
    mutationError instanceof Error
      ? mutationError.message
      : status.error instanceof Error
        ? status.error.message
        : available
          ? data?.error
          : null;
  const isApproved = data?.approval_status === "approved_for_next_release";
  const canApprove = Boolean(
    user?.roles?.some((role) => role === "admin" || role === "operator"),
  );

  const openReleaseNotes = () => {
    const safeUrl = safeHttpUrl(data?.release_url);
    if (!safeUrl) return;
    if (window.echo?.app?.openExternal) {
      void window.echo.app.openExternal(safeUrl);
      return;
    }
    window.open(safeUrl, "_blank", "noopener,noreferrer");
  };

  return (
    <section
      className="mt-6 rounded-lg border p-4"
      aria-label="Codex update radar"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            {copy.title}
          </h3>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
            {copy.description}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={check.isPending || !available}
          onClick={() => check.mutate()}
        >
          <RefreshCw
            className={`mr-1.5 size-3.5 ${check.isPending ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {check.isPending ? copy.checking : copy.checkNow}
        </Button>
      </div>

      <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
        <div className="rounded-md bg-muted/45 px-3 py-2">
          <dt className="text-xs text-muted-foreground">{copy.bundled}</dt>
          <dd className="mt-1 font-mono text-xs">
            {available ? (data?.current_version ?? "—") : copy.notBundled}
          </dd>
        </div>
        <div className="rounded-md bg-muted/45 px-3 py-2">
          <dt className="text-xs text-muted-foreground">
            {copy.latestUpstream}
          </dt>
          <dd className="mt-1 font-mono text-xs">
            {data?.latest_version ?? "—"}
          </dd>
        </div>
        <div className="rounded-md bg-muted/45 px-3 py-2">
          <dt className="text-xs text-muted-foreground">{copy.lastChecked}</dt>
          <dd className="mt-1 text-xs">
            {displayTime(data?.checked_at ?? null, locale)}
          </dd>
        </div>
      </dl>

      {!available ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {copy.unavailableHint}
        </p>
      ) : null}

      {available && data?.update_available ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/25 bg-primary/5 px-3 py-2.5">
          <p className="text-xs">
            {isApproved
              ? copy.approvedVersion(data.approved_version ?? "")
              : copy.availableVersion(data.latest_version ?? "")}
          </p>
          {!isApproved && data.latest_version && canApprove ? (
            <Button
              type="button"
              size="sm"
              disabled={approve.isPending}
              onClick={() => approve.mutate(data.latest_version!)}
            >
              {approve.isPending ? copy.approving : copy.approveForNextRelease}
            </Button>
          ) : null}
        </div>
      ) : available && data?.checked_at && !data.error ? (
        <p className="mt-3 text-xs text-muted-foreground">{copy.upToDate}</p>
      ) : null}

      {error ? (
        <p className="mt-3 text-xs text-destructive" role="alert">
          {copy.checkFailedPrefix}
          {error}
        </p>
      ) : null}

      {data?.release_url ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="mt-2 h-auto px-0 text-xs"
          onClick={openReleaseNotes}
        >
          {copy.viewReleaseNotes}
          <ExternalLink className="ml-1 size-3" aria-hidden="true" />
        </Button>
      ) : null}
    </section>
  );
}
