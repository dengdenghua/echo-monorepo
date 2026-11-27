import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ActivityIcon,
  BotIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  GaugeIcon,
  GitCompareArrowsIcon,
  PlayIcon,
  RefreshCwIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GeneLockControlCard } from "@/components/workspace/gene-lock-badge";
import {
  getAutoTriggerStatus,
  getDualHelixShadowStatus,
  setDualHelixShadowEnabled,
  triggerAutoTriggerTick,
  updateAutoTriggerSettings,
} from "@/core/evolution/api";
import { useI18n } from "@/core/i18n/hooks";
import { evolutionWorkbenchCopy } from "@/core/i18n/locales/evolution-workbench";
import { cn } from "@/lib/utils";

const shadowQueryKey = ["evolution", "dual-helix", "shadow"] as const;
const autoTriggerQueryKey = ["evolution", "auto-trigger"] as const;

export type EvolutionAdvancedTool =
  | "experiments"
  | "control"
  | "reflex"
  | "runtime";

function parseAdvancedTool(
  value: string | null | undefined,
): EvolutionAdvancedTool | undefined {
  if (
    value === "experiments" ||
    value === "control" ||
    value === "reflex" ||
    value === "runtime"
  ) {
    return value;
  }
  return undefined;
}

const EvolutionExperimentsView = lazy(() =>
  import("./evolution/evolution-experiments-view").then((module) => ({
    default: module.EvolutionExperimentsView,
  })),
);
const EvolutionControlPanel = lazy(() =>
  import("./evolution-control-panel").then((module) => ({
    default: module.EvolutionControlPanel,
  })),
);
const EvolutionSettingsPage = lazy(
  () => import("./settings/evolution-settings-page"),
);
const ReflexMonitorContent = lazy(() =>
  import("@/app/workspace/reflex/page").then((module) => ({
    default: module.ReflexMonitorContent,
  })),
);

function GovernancePanelLoading({ label }: { label: string }) {
  return (
    <div
      className="h-64 animate-pulse rounded-xl border bg-muted/25"
      role="status"
      aria-label={label}
    />
  );
}

export function EvolutionGovernancePanel({
  initialTool,
}: {
  initialTool?: EvolutionAdvancedTool;
} = {}) {
  const { locale } = useI18n();
  const g = evolutionWorkbenchCopy(locale).governance;
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const detailParam = parseAdvancedTool(searchParams.get("detail"));
  const requestedTool = detailParam ?? initialTool;
  const [manualExpanded, setManualExpanded] = useState(Boolean(requestedTool));
  const [localTool, setLocalTool] = useState<EvolutionAdvancedTool>(
    requestedTool ?? "experiments",
  );

  const advancedOpen = Boolean(requestedTool) || manualExpanded;
  const activeTool = requestedTool ?? localTool;

  const setActiveTool = (next: string) => {
    const parsed = parseAdvancedTool(next);
    if (!parsed) return;
    setLocalTool(parsed);
    setManualExpanded(true);
    if (detailParam || initialTool) {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          params.set("section", "governance");
          params.set("detail", parsed);
          return params;
        },
        { replace: true },
      );
    }
  };

  const toggleAdvanced = () => {
    const nextOpen = !advancedOpen;
    setManualExpanded(nextOpen);
    if (!nextOpen && (detailParam || initialTool)) {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          params.set("section", "governance");
          params.delete("detail");
          return params;
        },
        { replace: true },
      );
    }
  };

  const shadow = useQuery({
    queryKey: shadowQueryKey,
    queryFn: getDualHelixShadowStatus,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
  const setShadow = useMutation({
    mutationFn: setDualHelixShadowEnabled,
    onSuccess: (value) => queryClient.setQueryData(shadowQueryKey, value),
  });

  const autoTrigger = useQuery({
    queryKey: autoTriggerQueryKey,
    queryFn: getAutoTriggerStatus,
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });
  const setAutoPropose = useMutation({
    mutationFn: (nextAutoPropose: boolean) =>
      updateAutoTriggerSettings({ auto_propose_candidates: nextAutoPropose }),
    onSuccess: (value) => queryClient.setQueryData(autoTriggerQueryKey, value),
  });

  const [tickNotice, setTickNotice] = useState<string | null>(null);
  const runAutoTick = useMutation({
    mutationFn: triggerAutoTriggerTick,
    onMutate: () => setTickNotice(null),
    onSuccess: (value) => {
      queryClient.setQueryData(autoTriggerQueryKey, value);
      setTickNotice(
        value.ran === false
          ? g.autoTriggerTickSkipped(value.reason ?? "")
          : g.autoTriggerTickDone(value.tick_count),
      );
      void queryClient.invalidateQueries({
        queryKey: ["evolution", "candidates"],
      });
    },
  });

  const shadowLoadFailed = Boolean(shadow.error) && !shadow.data;
  const autoLoadFailed = Boolean(autoTrigger.error) && !autoTrigger.data;
  const autoProposeOn = Boolean(autoTrigger.data?.auto_propose_candidates);
  const bgModelsOff = Boolean(
    autoTrigger.data && !autoTrigger.data.background_model_calls,
  );
  const autoCfg = autoTrigger.data?.config;
  const lastEvolve = autoTrigger.data?.last_evolve;

  return (
    <section className="space-y-4" aria-label={g.sectionLabel}>
      {/* Unified Plain-Language Settings Switches */}
      <article className="overflow-hidden rounded-2xl border border-border/70 bg-card">
        <div className="border-b border-border/60 px-5 py-3.5">
          <h2 className="text-sm font-semibold">{g.switchesCardTitle}</h2>
        </div>

        <div className="divide-y divide-border/60">
          {/* Switch 1: Auto-Draft Improvements */}
          <div className="p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <BotIcon className="size-4" />
                </span>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">
                      {g.autoTriggerTitle}
                    </span>
                    {autoTrigger.data ? (
                      <Badge
                        variant={autoProposeOn ? "secondary" : "outline"}
                        className="h-5 px-2 text-xs"
                      >
                        {autoProposeOn
                          ? g.autoTriggerProposeOn
                          : bgModelsOff
                            ? g.autoTriggerStandby
                            : g.autoTriggerDryRunOnly}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {g.autoTriggerDesc}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-3 pl-12 sm:pl-0">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground"
                  disabled={
                    runAutoTick.isPending || !autoTrigger.data || bgModelsOff
                  }
                  onClick={() => runAutoTick.mutate()}
                >
                  <PlayIcon className="mr-1 size-3" />
                  {runAutoTick.isPending
                    ? g.autoTriggerRunning
                    : g.autoTriggerRunNow}
                </Button>
                <Switch
                  aria-label={g.autoTriggerToggleLabel}
                  checked={autoProposeOn}
                  disabled={setAutoPropose.isPending || !autoTrigger.data}
                  onCheckedChange={(checked) => setAutoPropose.mutate(checked)}
                />
              </div>
            </div>

            {autoLoadFailed ? (
              <p className="mt-3 pl-12 text-xs text-muted-foreground">
                {g.autoTriggerUnavailable}
              </p>
            ) : (
              <div className="mt-3 space-y-2 pl-12">
                {autoCfg ? (
                  <p className="text-xs text-muted-foreground">
                    {g.autoTriggerMeta(
                      autoTrigger.data?.tick_count ?? 0,
                      autoCfg.fitness_threshold,
                      autoCfg.check_interval_sec,
                    )}
                    {lastEvolve ? (
                      <span className="ml-2 text-foreground/85">
                        ·{" "}
                        {g.autoTriggerLastEvolve(
                          lastEvolve.agent_id,
                          lastEvolve.candidates_created,
                          lastEvolve.dry_run,
                        )}
                      </span>
                    ) : null}
                  </p>
                ) : null}

                {bgModelsOff ? (
                  <p
                    data-testid="auto-trigger-policy-notice"
                    className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
                  >
                    {g.autoTriggerBgPolicyOff}
                  </p>
                ) : null}

                {tickNotice ? (
                  <p role="status" className="text-xs text-muted-foreground">
                    {tickNotice}
                  </p>
                ) : null}
              </div>
            )}

            {setAutoPropose.error || runAutoTick.error ? (
              <p role="alert" className="mt-2 pl-12 text-xs text-destructive">
                {g.autoTriggerSaveError}
              </p>
            ) : null}
          </div>

          {/* Switch 2: Read-only Dual Engine Review */}
          <div className="p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-success/10 text-success">
                  <ShieldCheckIcon className="size-4" />
                </span>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{g.shadowTitle}</span>
                    <Badge
                      variant={shadow.data?.enabled ? "secondary" : "outline"}
                      className="h-5 px-2 text-xs"
                    >
                      {shadowLoadFailed
                        ? g.shadowUnavailable
                        : shadow.data?.enabled
                          ? g.shadowEnabledTag
                          : g.shadowDisabledTag}
                    </Badge>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {g.shadowDesc}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center pl-12 sm:pl-0">
                <Switch
                  aria-label={g.shadowToggleLabel}
                  checked={Boolean(shadow.data?.enabled)}
                  disabled={setShadow.isPending || !shadow.data?.ok}
                  onCheckedChange={(checked) => setShadow.mutate(checked)}
                />
              </div>
            </div>

            {shadowLoadFailed ? (
              <div
                role="alert"
                className="mt-3 ml-12 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2"
              >
                <span className="text-xs text-destructive">
                  {g.shadowLoadError}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={shadow.isFetching}
                  onClick={() => void shadow.refetch()}
                >
                  <RefreshCwIcon
                    className={cn(
                      "mr-1.5 size-3.5",
                      shadow.isFetching && "animate-spin",
                    )}
                  />
                  {g.retry}
                </Button>
              </div>
            ) : (
              <p className="mt-2.5 pl-12 text-xs text-muted-foreground">
                {shadow.data?.enabled
                  ? shadow.data.automatic_enabled
                    ? g.shadowStatusAutoOn
                    : g.shadowStatusManualOnly
                  : shadow.isLoading
                    ? g.shadowStatusLoading
                    : g.shadowStatusOff}
              </p>
            )}

            {setShadow.error ? (
              <p role="alert" className="mt-2 pl-12 text-xs text-destructive">
                {g.shadowSaveError}
              </p>
            ) : null}
          </div>
        </div>

        {/* Safety Guarantees Footer Strip */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/60 bg-muted/25 px-5 py-3 text-xs text-muted-foreground">
          {g.safetyGuarantees.map((item) => (
            <span key={item} className="inline-flex items-center gap-1.5">
              <CheckCircle2Icon className="size-3.5 text-success" />
              <span>{item}</span>
            </span>
          ))}
        </div>
      </article>

      {/* Permission & Panic Brake */}
      <GeneLockControlCard compact />

      {/* Collapsed Advanced & Developer Tools */}
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
        <button
          type="button"
          data-testid="evolution-advanced-tools-toggle"
          aria-expanded={advancedOpen}
          onClick={toggleAdvanced}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-muted/25"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
              <SlidersHorizontalIcon className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-medium">{g.advancedTitle}</div>
              <div className="truncate text-xs text-muted-foreground">
                {g.advancedSubtitle}
              </div>
            </div>
          </div>
          <ChevronDownIcon
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              advancedOpen && "rotate-180",
            )}
          />
        </button>

        {advancedOpen ? (
          <div className="border-t border-border/60 p-4">
            <Tabs
              value={activeTool}
              onValueChange={setActiveTool}
              className="space-y-4"
            >
              <TabsList className="h-9 max-w-full min-w-max rounded-lg">
                <TabsTrigger
                  value="experiments"
                  className="h-8 shrink-0 gap-1.5 px-3 text-xs"
                >
                  <GitCompareArrowsIcon className="hidden size-3.5 sm:block" />
                  {g.advancedTabs.experiments}
                </TabsTrigger>
                <TabsTrigger
                  value="control"
                  className="h-8 shrink-0 gap-1.5 px-3 text-xs"
                >
                  <GaugeIcon className="hidden size-3.5 sm:block" />
                  {g.advancedTabs.control}
                </TabsTrigger>
                <TabsTrigger
                  value="reflex"
                  className="h-8 shrink-0 gap-1.5 px-3 text-xs"
                >
                  <ActivityIcon className="hidden size-3.5 sm:block" />
                  {g.advancedTabs.reflex}
                </TabsTrigger>
                <TabsTrigger
                  value="runtime"
                  className="h-8 shrink-0 gap-1.5 px-3 text-xs"
                >
                  <Settings2Icon className="hidden size-3.5 sm:block" />
                  {g.advancedTabs.runtime}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="experiments" className="mt-0">
                <Suspense
                  fallback={<GovernancePanelLoading label={g.loadingModule} />}
                >
                  <EvolutionExperimentsView />
                </Suspense>
              </TabsContent>
              <TabsContent value="control" className="mt-0">
                <Suspense
                  fallback={<GovernancePanelLoading label={g.loadingModule} />}
                >
                  <EvolutionControlPanel />
                </Suspense>
              </TabsContent>
              <TabsContent value="reflex" className="mt-0">
                <Suspense
                  fallback={<GovernancePanelLoading label={g.loadingModule} />}
                >
                  <ReflexMonitorContent />
                </Suspense>
              </TabsContent>
              <TabsContent value="runtime" className="mt-0">
                <Suspense
                  fallback={<GovernancePanelLoading label={g.loadingModule} />}
                >
                  <EvolutionSettingsPage />
                </Suspense>
              </TabsContent>
            </Tabs>
          </div>
        ) : null}
      </div>
    </section>
  );
}
