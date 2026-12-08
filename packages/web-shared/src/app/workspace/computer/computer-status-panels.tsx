import {
  ActivityIcon,
  ClockIcon,
  MousePointerClickIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import type { ComputerStatus } from "@/core/computer/api";
import type {
  ControlEvidence,
  ControlIndicatorMode,
  ControlSessionOptions,
} from "@/core/control-session";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import {
  formatControlMode,
  getCapabilities,
  getCriticalBlockers,
  getDegradedCapabilities,
  getRuntimeState,
} from "./computer-state";
import type { ActiveAction, DeviceState, LeaseState } from "./computer-types";

export function StatusTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-background/70 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 truncate text-sm font-semibold">{value}</div>
    </div>
  );
}

export function RuntimeReadinessPanel({ status }: { status: ComputerStatus }) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  const state = getRuntimeState(status, tc);
  const blockers = getCriticalBlockers(status);
  const degraded = getDegradedCapabilities(status);
  const evidence = status.replay_evidence ?? status.readiness?.replay_evidence;
  const visibleItems =
    blockers.length || degraded.length
      ? [...blockers, ...degraded]
      : getCapabilities(status)
          .filter((item) => item.critical)
          .slice(0, 3);
  const toneClass = {
    ok: "border-success/30 bg-success/5 text-success dark:border-success/60",
    warn: "border-warning/30 bg-warning/5 text-warning dark:border-warning/60",
    error: "border-destructive/30 bg-destructive/10 text-destructive",
    loading: "border-border bg-background/70 text-foreground",
  }[state.tone];

  return (
    <div className={cn("rounded-lg border px-4 py-3", toneClass)}>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold">
            {state.tone === "ok" ? (
              <ShieldCheckIcon className="size-4 shrink-0" />
            ) : (
              <ShieldAlertIcon className="size-4 shrink-0" />
            )}
            {tc("Runtime")} · {state.label}
          </div>
          <p className="mt-1 text-xs leading-5 opacity-85">{state.detail}</p>
        </div>
        {evidence?.case_id || evidence?.fingerprint ? (
          <div className="shrink-0 rounded-lg border border-current/20 px-3 py-2 text-xs leading-5">
            <div className="font-medium">{tc("Replay evidence")}</div>
            <div className="mt-0.5 font-mono opacity-80">
              {evidence.case_id || evidence.fingerprint}
            </div>
          </div>
        ) : null}
      </div>

      {visibleItems.length ? (
        <div className="mt-3 grid gap-2 md:grid-cols-2">
          {visibleItems.map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-current/15 bg-background/45 px-3 py-2 text-xs leading-5 text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{tc(item.title)}</span>
                <span
                  className={cn(
                    "shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-xs",
                    item.available
                      ? "border-success/40 text-success"
                      : item.critical
                        ? "border-destructive/40 text-destructive"
                        : "border-warning/40 text-warning",
                  )}
                >
                  {item.available
                    ? tc("Ready")
                    : item.critical
                      ? tc("Blocked")
                      : tc("Limited")}
                </span>
              </div>
              <div className="mt-1 text-muted-foreground">
                {item.reason || item.recommended_action || item.mode}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {state.actions.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {state.actions.map((action) => (
            <span
              key={action}
              className="rounded-md border border-current/20 bg-background/45 px-2 py-0.5 font-mono text-xs text-foreground"
            >
              {action}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function DeviceStatePanel({ state }: { state: DeviceState }) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  const toneClass = {
    ok: "border-success/30 bg-success/5 text-success dark:border-success/60",
    warn: "border-warning/30 bg-warning/5 text-warning dark:border-warning/60",
    error: "border-destructive/30 bg-destructive/10 text-destructive",
    loading: "border-border bg-background text-foreground",
  }[state.tone];
  return (
    <div className={cn("rounded-lg border p-4", toneClass)}>
      <div className="flex items-center gap-2 text-sm font-semibold">
        <ActivityIcon className="size-4" />
        {tc("This computer")} · {state.label}
      </div>
      <p className="mt-2 text-xs leading-5 opacity-80">{state.detail}</p>
    </div>
  );
}

export function PermissionGuardPanel({
  hasScreenshot,
  hasPreview,
  leaseState,
  onReleaseLease,
  previewSecondsLeft,
  releaseDisabled,
}: {
  hasScreenshot: boolean;
  hasPreview: boolean;
  leaseState: LeaseState;
  onReleaseLease: () => void;
  previewSecondsLeft: number | null;
  releaseDisabled: boolean;
}) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  const rows = [
    {
      label: tc("Observe"),
      value: hasScreenshot
        ? tc("Screen screenshot captured")
        : tc("Only observes the screen when you request it"),
    },
    {
      label: tc("Confirm"),
      value: hasPreview
        ? tc("An action is awaiting confirmation")
        : tc("Mouse and keyboard actions never run automatically"),
    },
    {
      label: tc("Expiry"),
      value:
        previewSecondsLeft !== null
          ? `${previewSecondsLeft}s ${tc("until automatic removal")}`
          : tc("Confirmation tokens are short-lived"),
    },
    {
      label: tc("Control"),
      value: leaseState.detail,
    },
  ];
  return (
    <div className="rounded-lg border border-border bg-background/70 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheckIcon className="size-4 text-success" />
          {tc("Permission guard")}
        </div>
        {leaseState.canRelease ? (
          <Button
            size="sm"
            variant="outline"
            onClick={onReleaseLease}
            disabled={releaseDisabled}
          >
            {tc("Release control")}
          </Button>
        ) : null}
      </div>
      <div className="mt-3 grid gap-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="grid grid-cols-[3.5rem_1fr] gap-2 text-xs leading-5"
          >
            <span className="text-muted-foreground">{row.label}</span>
            <span className="font-medium">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function CurrentActionPanel({ action }: { action: ActiveAction }) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  const toneClass = {
    idle: "border-border bg-background/70",
    active: "border-info/30 bg-info/10 text-info",
    warn: "border-warning/30 bg-warning/5 text-warning dark:border-warning/60",
    ok: "border-success/30 bg-success/5 text-success dark:border-success/60",
  }[action.tone];
  return (
    <div className={cn("rounded-lg border p-4", toneClass)}>
      <div className="flex items-center gap-2 text-sm font-semibold">
        <MousePointerClickIcon className="size-4" />
        {tc("Current action")} · {action.label}
      </div>
      <p className="mt-2 text-xs leading-5 opacity-80">{action.detail}</p>
    </div>
  );
}

export function ControlSessionPanel({
  evidence,
  indicator,
  session,
}: {
  evidence: ControlEvidence[];
  indicator: {
    mode: ControlIndicatorMode;
    detail?: Record<string, unknown>;
    updatedAt: number;
  };
  session: ControlSessionOptions;
}) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  const toneClass = {
    idle: "border-border bg-background/70",
    action: "border-info/30 bg-info/10 text-info",
    paused:
      "border-warning/30 bg-warning/5 text-warning dark:border-warning/60",
  }[indicator.mode];
  const action =
    typeof indicator.detail?.action === "string"
      ? indicator.detail.action
      : null;
  const latest = evidence.slice(0, 3);

  return (
    <div className={cn("rounded-lg border p-4", toneClass)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheckIcon className="size-4" />
          {tc("Control session")} · {formatControlMode(indicator.mode, tc)}
        </div>
        <span className="rounded-md border border-current/20 px-1.5 py-0.5 font-mono text-xs">
          {session.surface || "surface"}
        </span>
      </div>
      <div className="mt-2 grid gap-1 text-xs leading-5 opacity-85">
        <div className="flex justify-between gap-3">
          <span>{tc("Owner")}</span>
          <span className="truncate font-medium">
            {session.ownerLabel || tc("Local computer automation")}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span>{tc("Target")}</span>
          <span className="truncate font-medium">
            {session.targetId != null ? String(session.targetId) : "local-pc"}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span>{tc("Action")}</span>
          <span className="truncate font-medium">{action || "-"}</span>
        </div>
      </div>
      {latest.length ? (
        <div className="mt-3 space-y-1.5">
          {latest.map((item) => (
            <div
              key={item.id || `${item.kind}-${item.at}`}
              className="rounded-lg border border-current/15 bg-background/45 px-2 py-1.5 text-xs leading-4 text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{item.action || item.kind}</span>
                <span
                  className={cn(
                    item.ok === false
                      ? "text-destructive"
                      : item.ok === true
                        ? "text-success"
                        : "text-muted-foreground",
                  )}
                >
                  {item.ok === false ? "failed" : item.ok === true ? "ok" : ""}
                </span>
              </div>
              {item.summary ? (
                <div className="mt-0.5 truncate text-muted-foreground">
                  {item.summary}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs leading-5 opacity-80">
          {tc(
            "Previews, executions, and screenshots are retained as control evidence.",
          )}
        </p>
      )}
    </div>
  );
}

// Token-TTL countdown chip. Color shifts from neutral -> amber as the
// 90 s window narrows so the operator notices before the server-side
// token 404s. ``secondsLeft === 0`` is rendered explicitly because
// the auto-clear effect only runs after the next render cycle, so the
// UI may briefly show the expired state.
export function CountdownChip({ secondsLeft }: { secondsLeft: number }) {
  const { t } = useI18n();
  const tc = (source: string) => t.workspaceComputer[source] ?? source;
  const tone =
    secondsLeft === 0
      ? "border-destructive/40 bg-destructive/10 text-destructive"
      : secondsLeft <= 15
        ? "border-warning/40 bg-warning/5 text-warning"
        : "border-border bg-background text-muted-foreground";
  const label = secondsLeft === 0 ? tc("Expired") : `${secondsLeft}s`;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-mono",
        tone,
      )}
      aria-live="polite"
    >
      <ClockIcon className="size-3" />
      {label}
    </span>
  );
}
