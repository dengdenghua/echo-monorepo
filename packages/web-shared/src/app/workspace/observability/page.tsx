/* Implementation note. */

import {
  ActivityIcon,
  CoinsIcon,
  HeartPulseIcon,
  InfoIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";

import { swallow } from "@/core/utils/log";
import { isApiErrorStatus, untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { AgentOperatorPanel } from "@/components/workspace/agent-operator-panel";
import { RunReviewPanel } from "@/components/workspace/run-review-panel";
import { OperatorEventsGate } from "@/components/workspace/operator-events-gate";
import { useI18n } from "@/core/i18n/hooks";
import { observabilityCopy } from "@/core/i18n/locales/observability";
import { useGlobalControlPlaneAccess } from "@/core/auth/use-control-plane-access";
import { useVisibilityPolling } from "@/hooks/use-visibility-polling";
import {
  GLOBAL_CONTROL_PLANE_ACCESS_CODE,
  GlobalControlPlaneAccessError,
  globalControlPlaneUrl,
  type ToolEffectsSnapshot,
} from "@/core/observability/api";
import { cn } from "@/lib/utils";
import { DiagnosticsContent } from "../diagnostics/page";

import { BlackboardPanelView } from "./blackboard-panel";
import { FlagshipBenchmarkPanel } from "./flagship-benchmark-panel";
import { HarnessEvalPanel } from "./harness-eval-panel";
import { HemolymphPanelView } from "./hemolymph-panel";
import { JournalPanel } from "./journal-panel";
import {
  defaultDeveloperSubTabFor,
  isDeveloperDeepLinkTab,
  normalizeObservabilityTab,
  type DeveloperSubTab,
} from "./observability-format";
import { OwnerHealthSummary } from "./owner-summary";
import { RsiEvolutionPanel } from "./rsi-evolution-panel";
import { SystemHealthCard } from "./system-health-card";
import type {
  BlackboardListResp,
  BlackboardSnapResp,
  HeartbeatState,
  HemolymphResp,
  RegenSummary,
} from "./observability-types";
import { PanelGroup } from "./observability-ui";
import { RegenerationPanelView } from "./regeneration-panel";
import { SwarmPanel } from "./swarm-panel";
import { ToolEffectsPanelView } from "./tool-effects-panel";
import { UsageAnalyticsPanel } from "./usage-analytics-panel";

const DEV_MODE_STORAGE_KEY = "echo:observability_dev_mode";

function readInitialDevMode(rawTab: string | null): boolean {
  if (isDeveloperDeepLinkTab(rawTab)) return true;
  try {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem(DEV_MODE_STORAGE_KEY) === "true";
    }
  } catch {
    // Ignore storage restriction
  }
  return false;
}

function persistDevMode(enabled: boolean): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        DEV_MODE_STORAGE_KEY,
        enabled ? "true" : "false",
      );
    }
  } catch {
    // Ignore storage restriction
  }
}

// ─── Shared polling helper ───────────────────────────────────
// Every heartbeat-driven panel follows the same shape: fetch JSON
// on an interval, track loading / error, expose a manual-refresh
// button. Abstracting it keeps each panel's render code tight.
function useHeartbeat<T>(
  requestedUrl: string,
  intervalMs: number,
  initial: T,
  options: { globalControlPlane?: boolean } = {},
): HeartbeatState<T> {
  const globalControlPlane = options.globalControlPlane === true;
  // Without the cross-tenant scope the server refuses every global request;
  // do not ask, and report the same forbidden state a 403 would.
  const globalAllowed = useGlobalControlPlaneAccess();
  const blocked = globalControlPlane && !globalAllowed;
  const url = blocked ? "" : requestedUrl;
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const tickRef = useRef(0);
  const pollingStoppedRef = useRef(false);

  const fetchOnce = useCallback(async () => {
    if (!url || pollingStoppedRef.current) {
      setLoading(false);
      return;
    }
    const my = ++tickRef.current;
    try {
      let j: T;
      try {
        j = await untypedApi.get<T>(url, {
          reason: "Poll observability heartbeat endpoint",
          baseUrl: "",
          errorMessage: (f) => `HTTP ${f.status}`,
        });
      } catch (inner) {
        if (globalControlPlane && isApiErrorStatus(inner, 403)) {
          pollingStoppedRef.current = true;
          throw new GlobalControlPlaneAccessError();
        }
        throw inner;
      }
      // Drop stale responses if a newer request was started.
      if (tickRef.current !== my) return;
      setData(j);
      setError(null);
      setForbidden(false);
      setLastFetchedAt(Date.now());
    } catch (e) {
      swallow(e);
      if (tickRef.current !== my) return;
      setError(e instanceof Error ? e.message : String(e));
      setForbidden(e instanceof GlobalControlPlaneAccessError);
    } finally {
      if (tickRef.current === my) setLoading(false);
    }
  }, [globalControlPlane, url]);

  useEffect(() => {
    pollingStoppedRef.current = false;
    setForbidden(false);
    void fetchOnce();
  }, [fetchOnce]);

  useVisibilityPolling(
    () => {
      if (!pollingStoppedRef.current) void fetchOnce();
    },
    { intervalMs, enabled: Boolean(url), immediate: false },
  );

  const refresh = useCallback(() => {
    pollingStoppedRef.current = false;
    setForbidden(false);
    void fetchOnce();
  }, [fetchOnce]);

  return blocked
    ? {
        data,
        loading: false,
        error: GLOBAL_CONTROL_PLANE_ACCESS_CODE,
        forbidden: true,
        refresh,
        lastFetchedAt,
      }
    : { data, loading, error, forbidden, refresh, lastFetchedAt };
}

// ═══════════════════════════════════════════════════════════
// PAGE SHELL
// ═══════════════════════════════════════════════════════════

function AdminAccessNotice({ message }: { message: string }) {
  return (
    <div
      role="status"
      data-testid="observability-admin-notice"
      className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground"
    >
      <InfoIcon className="size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export default function ObservabilityPage({
  initialTab = "overview",
}: {
  initialTab?: string;
}) {
  const { t, locale } = useI18n();
  const obs = observabilityCopy(locale);
  const globalAllowed = useGlobalControlPlaneAccess();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTabParam = searchParams.get("tab") ?? initialTab;
  const [devMode, setDevMode] = useState(() => readInitialDevMode(rawTabParam));
  const [devSubTab, setDevSubTab] = useState<DeveloperSubTab>(() =>
    defaultDeveloperSubTabFor(rawTabParam),
  );
  const resolvedTab = normalizeObservabilityTab(rawTabParam);
  const tab = resolvedTab === "developer" && !devMode ? "overview" : resolvedTab;

  const setTab = useCallback(
    (next: string) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          params.set("tab", next);
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const handleToggleDevMode = useCallback(() => {
    const next = !devMode;
    setDevMode(next);
    persistDevMode(next);
    if (!next && resolvedTab === "developer") {
      setTab("overview");
    }
  }, [devMode, resolvedTab, setTab]);

  const enterDevModeAt = useCallback(
    (sub: DeveloperSubTab) => {
      setDevMode(true);
      persistDevMode(true);
      setDevSubTab(sub);
      setTab("developer");
    },
    [setTab],
  );

  const devSubTabItems: Array<{ id: DeveloperSubTab; label: string }> = [
        { id: "evals", label: obs.tabEvals },
        { id: "events", label: obs.tabEvents },
        { id: "internals", label: obs.tabInternals },
        { id: "diagnostics", label: obs.tabDiagnostics },
      ];

  return (
    <WorkspaceContainer mobileNavigation>
      <WorkspaceBody className="px-0 pb-4 sm:px-4">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
          <section className="workspace-panel px-4 py-4 sm:px-6 sm:py-5">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex items-center gap-3.5">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <ActivityIcon className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="text-2xl font-bold tracking-tight">
                    {t.observabilityPage.pageTitle}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {t.observabilityPage.subtitle}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={devMode ? "secondary" : "outline"}
                  data-testid="toggle-observability-dev-mode"
                  aria-pressed={devMode}
                  onClick={handleToggleDevMode}
                  className="h-9 rounded-full px-3.5 text-xs"
                >
                  <WrenchIcon className="mr-1.5 size-3.5" />
                  {obs.developerMode}
                </Button>
                <Button asChild className="h-9 rounded-full px-4">
                  <Link
                    to={preserveWorkbenchPresentation(
                      "/workspace/realtime/new",
                      searchParams.toString(),
                    )}
                  >
                    {t.observabilityPage.shell.startTask}
                  </Link>
                </Button>
              </div>
            </div>
          </section>

          <Tabs value={tab} onValueChange={setTab} className="w-full">
            <TabsList
              className={cn(
                "grid h-auto w-full gap-1 p-1",
                devMode ? "grid-cols-2 md:grid-cols-4" : "grid-cols-3",
              )}
            >
              <TabsTrigger value="overview" className="py-2">
                <ActivityIcon className="mr-1.5 size-3.5" />
                {t.observabilityPage.shell.overviewTab}
              </TabsTrigger>
              <TabsTrigger value="resources" className="py-2">
                <CoinsIcon className="mr-1.5 size-3.5" />
                {t.observabilityPage.shell.resourcesTab}
              </TabsTrigger>
              <TabsTrigger value="system" className="py-2">
                <HeartPulseIcon className="mr-1.5 size-3.5" />
                {t.observabilityPage.shell.systemTab}
              </TabsTrigger>
              {devMode ? (
                <TabsTrigger value="developer" className="py-2">
                  <TerminalIcon className="mr-1.5 size-3.5" />
                  {obs.developerConsole}
                </TabsTrigger>
              ) : null}
            </TabsList>

            <TabsContent value="overview" className="mt-4 space-y-4">
              <OwnerHealthSummary />
              {!devMode ? (
                <div
                  data-testid="observability-dev-hint"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground"
                >
                  <span>
                    {obs.developerPrompt}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="enter-observability-dev-mode"
                    onClick={() => enterDevModeAt("evals")}
                    className="h-7 px-2.5 text-xs text-foreground"
                  >
                    {obs.openDeveloperConsole}
                  </Button>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="resources" className="mt-4 space-y-4">
              <PanelGroup
                eyebrow={t.observabilityPage.shell.resourcesEyebrow}
                title={t.observabilityPage.shell.resourcesGroupTitle}
                description={
                  t.observabilityPage.shell.resourcesGroupDescription
                }
              >
                <UsageAnalyticsPanel />
              </PanelGroup>
            </TabsContent>

            <TabsContent value="system" className="mt-4 space-y-4">
              <SystemHealthCard
                onOpenDeveloperDiagnostics={() => enterDevModeAt("diagnostics")}
              />
            </TabsContent>

            {devMode ? (
              <TabsContent value="developer" className="mt-4 space-y-4">
                <div
                  role="tablist"
                  aria-label={obs.developerViews}
                  data-testid="observability-dev-subtabs"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {devSubTabItems.map((item) => (
                    <Button
                      key={item.id}
                      type="button"
                      size="sm"
                      role="tab"
                      aria-selected={devSubTab === item.id}
                      variant={devSubTab === item.id ? "default" : "outline"}
                      data-testid={`dev-subtab-${item.id}`}
                      onClick={() => setDevSubTab(item.id)}
                      className="h-8 rounded-full px-3 text-xs"
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>

                {devSubTab === "evals" ? (
                  <div className="space-y-4">
                    <FlagshipBenchmarkPanel />
                    <HarnessEvalPanel />
                    <RsiEvolutionPanel />
                    <AgentOperatorPanel />
                  </div>
                ) : null}

                {devSubTab === "events" ? (
                  <PanelGroup
                    eyebrow={t.observabilityPage.shell.eventsEyebrow}
                    title={t.observabilityPage.shell.eventsTitle}
                    description={t.observabilityPage.shell.eventsDescription}
                  >
                    {!globalAllowed ? (
                      <AdminAccessNotice
                        message={t.observabilityPage.crossTenantAdminRequired}
                      />
                    ) : null}
                    <OperatorEventsGate>
                      <RunReviewPanel />
                      <SwarmPanel />
                    </OperatorEventsGate>
                    <BlackboardPanel suppressAdminBanner={!globalAllowed} />
                    <OperatorEventsGate quiet>
                      <JournalPanel />
                    </OperatorEventsGate>
                  </PanelGroup>
                ) : null}

                {devSubTab === "internals" ? (
                  <PanelGroup
                    eyebrow={t.observabilityPage.shell.systemEyebrow}
                    title={obs.contextHeading}
                    description={
                      obs.contextDetail
                    }
                  >
                    {!globalAllowed ? (
                      <AdminAccessNotice
                        message={t.observabilityPage.crossTenantAdminRequired}
                      />
                    ) : null}
                    <HemolymphPanel suppressAdminBanner={!globalAllowed} />
                    <ToolEffectsPanel suppressAdminBanner={!globalAllowed} />
                    <RegenerationPanel suppressAdminBanner={!globalAllowed} />
                  </PanelGroup>
                ) : null}

                {devSubTab === "diagnostics" ? (
                  <DiagnosticsContent embedded />
                ) : null}
              </TabsContent>
            ) : null}
          </Tabs>
        </div>
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}

// ═══════════════════════════════════════════════════════════
// HEARTBEAT PANELS
// Each panel polls through ``useHeartbeat`` here and renders a
// presentational view from its sibling module. Swarm (panel 1) and
// journal (panel 3) stream SSE themselves: ./swarm-panel, ./journal-panel.
// ═══════════════════════════════════════════════════════════

// PANEL 2 · BLACKBOARD VIEWER — ./blackboard-panel
function BlackboardPanel({
  suppressAdminBanner = false,
}: {
  suppressAdminBanner?: boolean;
}) {
  const list = useHeartbeat<BlackboardListResp>(
    globalControlPlaneUrl("/api/blackboard"),
    3000,
    { turns: [] },
    { globalControlPlane: true },
  );
  const [selected, setSelected] = useState<string | null>(null);

  // Auto-pick the most recently active turn if none selected.
  useEffect(() => {
    const first = list.data.turns[0];
    if (!selected && first) {
      setSelected(first.turn_id);
    }
  }, [list.data.turns, selected]);

  const snap = useHeartbeat<BlackboardSnapResp | null>(
    selected
      ? globalControlPlaneUrl(
          `/api/blackboard?turn_id=${encodeURIComponent(selected)}`,
        )
      : "",
    2000,
    null,
    { globalControlPlane: true },
  );

  return (
    <BlackboardPanelView
      list={list}
      snap={snap}
      selected={selected}
      onSelect={setSelected}
      suppressAdminBanner={suppressAdminBanner}
    />
  );
}

// PANEL 4 · FENCED TOOL EFFECTS — ./tool-effects-panel
const EMPTY_TOOL_EFFECTS: ToolEffectsSnapshot = {
  backend: "disabled",
  shared_across_hosts: false,
  can_authorize_retry: false,
  count: 0,
  state_counts: {},
  receipts: [],
};

export function ToolEffectsPanel({
  suppressAdminBanner = false,
}: {
  suppressAdminBanner?: boolean;
} = {}) {
  const heartbeat = useHeartbeat<ToolEffectsSnapshot>(
    globalControlPlaneUrl("/api/tool-effects?limit=100"),
    3000,
    EMPTY_TOOL_EFFECTS,
    { globalControlPlane: true },
  );
  return (
    <ToolEffectsPanelView
      heartbeat={heartbeat}
      suppressAdminBanner={suppressAdminBanner}
    />
  );
}

// PANEL 4 · REGENERATION SUMMARY — ./regeneration-panel
function RegenerationPanel({
  suppressAdminBanner = false,
}: {
  suppressAdminBanner?: boolean;
}) {
  const heartbeat = useHeartbeat<RegenSummary | null>(
    globalControlPlaneUrl("/api/regeneration/summary"),
    5000,
    null,
    { globalControlPlane: true },
  );
  return (
    <RegenerationPanelView
      heartbeat={heartbeat}
      suppressAdminBanner={suppressAdminBanner}
    />
  );
}

// PANEL 5 · HEMOLYMPH 4-BUCKET METER — ./hemolymph-panel
function HemolymphPanel({
  suppressAdminBanner = false,
}: {
  suppressAdminBanner?: boolean;
}) {
  const heartbeat = useHeartbeat<HemolymphResp>(
    globalControlPlaneUrl("/api/hemolymph/recent?limit=20"),
    3000,
    { count: 0, max_tracked: 50, snapshots: [] },
    { globalControlPlane: true },
  );
  return (
    <HemolymphPanelView
      heartbeat={heartbeat}
      suppressAdminBanner={suppressAdminBanner}
    />
  );
}
