import { ClockIcon, RefreshCwIcon, ShieldCheckIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import type { HotspotSharingCopy } from "./settings/hotspot-copy";

export type HotspotMember = {
  id: string;
  label: string;
  expires: number;
  used: number;
  max_requests: number;
  revoked: number;
  task_engine?: string;
  allowed_models?: string[];
};

export type HotspotUsageEntry = {
  id: string;
  member: string;
  mode: string;
  status: string;
  started?: number;
  finished?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
};

function formatRemaining(expiresSeconds: number, copy: HotspotSharingCopy["host"]): string {
  const diffSeconds = Math.max(0, expiresSeconds - Date.now() / 1000);
  if (diffSeconds <= 0) return copy.statusExpired;
  const totalMinutes = Math.ceil(diffSeconds / 60);
  if (totalMinutes < 60) return copy.remainingMinutes(totalMinutes);
  return copy.remainingHours(Math.round(totalMinutes / 60));
}

function usageRatio(used: number, maxRequests: number): number {
  if (maxRequests <= 0) return 0;
  return Math.min(100, Math.round((used / maxRequests) * 100));
}

function isMemberActive(member: HotspotMember): boolean {
  return !member.revoked && member.expires * 1000 > Date.now();
}

export function CodexHotspotUsage({
  members,
  usage = [],
  busy,
  copy,
  onExtend,
  onRevoke,
}: {
  members: HotspotMember[];
  usage?: HotspotUsageEntry[];
  busy: boolean;
  copy: HotspotSharingCopy["host"];
  onExtend: (memberId: string) => void;
  onRevoke: (memberId: string) => void;
}) {
  const activeMembers = members.filter(isMemberActive);
  const historyMembers = members.filter((member) => !isMemberActive(member));

  const totalCalls = usage.length;
  const completedCalls = usage.filter((item) => item.status === "completed").length;
  const totalTokens = usage.reduce(
    (sum, item) => sum + (item.input_tokens ?? 0) + (item.output_tokens ?? 0),
    0,
  );

  return (
    <div className="space-y-3">
      {activeMembers.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-foreground">
            {copy.activeMembersHeading(activeMembers.length)}
          </p>
          {activeMembers.map((member) => {
            const pct = usageRatio(member.used, member.max_requests);
            const engineLabel = member.task_engine === "opencode" ? "OpenCode" : "Codex";
            const allowedModels = member.allowed_models ?? [];
            return (
              <div
                key={member.id}
                className="space-y-2 rounded-lg border border-border-default bg-background/60 p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{member.label}</span>
                    <Badge variant="outline" className="h-5 px-1.5 text-[11px]">
                      {engineLabel}
                    </Badge>
                    <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                      <ClockIcon className="size-3" aria-hidden="true" />
                      {formatRemaining(member.expires, copy)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      disabled={busy}
                      onClick={() => onExtend(member.id)}
                    >
                      <RefreshCwIcon className="size-3" aria-hidden="true" />
                      {copy.renewButton}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                      onClick={() => onRevoke(member.id)}
                    >
                      {copy.revokeButton}
                    </Button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheckIcon className="size-3" aria-hidden="true" />
                    {allowedModels.length > 0
                      ? copy.allowedModelsTag(allowedModels)
                      : copy.unrestrictedModels}
                  </span>
                  <span className="tabular-nums">
                    {member.used}/{member.max_requests} · {copy.statusValid}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {historyMembers.length > 0 && (
        <details className="rounded-lg border border-border-default bg-background/40 px-2.5 py-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {copy.historyMembersSummary(historyMembers.length)}
          </summary>
          <div className="mt-2 space-y-1.5">
            {historyMembers.map((member) => (
              <div
                key={member.id}
                className="flex items-center justify-between gap-2 rounded border border-border-default/70 px-2 py-1.5 text-muted-foreground"
              >
                <span>
                  {member.label} · {member.used}/{member.max_requests} ·{" "}
                  {member.revoked ? copy.statusRevoked : copy.statusExpired}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={busy || Boolean(member.revoked)}
                  onClick={() => onRevoke(member.id)}
                >
                  {copy.revokeButton}
                </Button>
              </div>
            ))}
          </div>
        </details>
      )}

      {totalCalls > 0 && (
        <details className="rounded-lg border border-border-default bg-background/40 px-2.5 py-2">
          <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">{copy.usageSummaryTitle}</span>
            <span className="text-muted-foreground">
              {copy.usageStatsLine(totalCalls, completedCalls, totalTokens)} · {copy.usageShowRecent}
            </span>
          </summary>
          <div className="mt-2 space-y-1">
            {usage.slice(0, 10).map((item) => {
              const tokens = (item.input_tokens ?? 0) + (item.output_tokens ?? 0);
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 border-b border-border-default/50 py-1 text-[11px] text-muted-foreground last:border-b-0"
                >
                  <span>
                    {item.mode} · {item.status}
                  </span>
                  <span className="tabular-nums">
                    {tokens > 0 ? `${tokens.toLocaleString()} tok` : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
