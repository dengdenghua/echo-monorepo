import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  RefreshCwIcon,
  Settings2Icon,
  ShieldAlertIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiGet, isApiErrorStatus, untypedApi } from "@/core/api/request";
import { fetchOsPosture, type OsPostureResponse } from "@/core/assistant/control";
import { getBackendBaseURL } from "@/core/config";
import { emitOpenSettings } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { observabilityCopy } from "@/core/i18n/locales/observability";
import { useModels } from "@/core/models/hooks";
import { objectLike } from "@/core/utils/guards";
import { cn } from "@/lib/utils";

import { connectedModelCount } from "./owner-summary";

interface HealthResp {
  status?: string;
  runtime?: { version?: string };
  lifecycle?: { restartRequired?: boolean };
}

interface SelfCheckItem {
  id: string;
  passed: boolean;
  detail: string;
  severity?: string;
}

interface SelfCheckResp {
  ready?: boolean;
  version?: string;
  version_drift?: {
    runtime_matches_pyproject?: boolean;
    frontend_matches_runtime?: boolean;
  };
  checks?: SelfCheckItem[];
  next_actions?: string[];
  warnings?: string[];
}

async function fetchSimpleHealth(signal: AbortSignal): Promise<HealthResp> {
  const raw = objectLike(
    await apiGet("/api/health", {
      signal,
      errorMessage: ({ status }) => `HTTP ${status}`,
    }),
  );
  const runtime = objectLike(raw?.runtime);
  const lifecycle = objectLike(raw?.lifecycle);
  return {
    status: typeof raw?.status === "string" ? raw.status : undefined,
    runtime:
      typeof runtime?.version === "string"
        ? { version: runtime.version }
        : undefined,
    lifecycle:
      typeof lifecycle?.restartRequired === "boolean"
        ? { restartRequired: lifecycle.restartRequired }
        : undefined,
  };
}

async function fetchSelfCheckQuietly(): Promise<SelfCheckResp | null> {
  try {
    return await untypedApi.get<SelfCheckResp>("/api/runtime/self-check", {
      baseUrl: getBackendBaseURL(),
      reason: "Load plain-language system health check",
    });
  } catch (err) {
    if (isApiErrorStatus(err, 401) || isApiErrorStatus(err, 403)) {
      return null;
    }
    return null;
  }
}

async function fetchOsPostureQuietly(): Promise<OsPostureResponse | null> {
  try {
    return await fetchOsPosture();
  } catch {
    return null;
  }
}

export function SystemHealthCard({
  onOpenDeveloperDiagnostics,
}: {
  onOpenDeveloperDiagnostics?: () => void;
}) {
  const { locale } = useI18n();
  const obs = observabilityCopy(locale);

  const health = useQuery({
    queryKey: ["observability", "system-health", "health"],
    queryFn: ({ signal }) => fetchSimpleHealth(signal),
    retry: 1,
  });

  const selfCheck = useQuery({
    queryKey: ["observability", "system-health", "self-check"],
    queryFn: fetchSelfCheckQuietly,
    retry: false,
  });

  const osPosture = useQuery({
    queryKey: ["observability", "system-health", "os-posture"],
    queryFn: fetchOsPostureQuietly,
    retry: false,
  });

  const models = useModels();
  const readyModels = connectedModelCount(models.models);

  const backendOnline = !health.isError && health.data?.status === "ok";
  const restartRequired = health.data?.lifecycle?.restartRequired === true;
  const version =
    selfCheck.data?.version || health.data?.runtime?.version || "";
  const drift = selfCheck.data?.version_drift;
  const versionAligned =
    drift?.frontend_matches_runtime !== false &&
    drift?.runtime_matches_pyproject !== false &&
    !restartRequired;

  const checks = selfCheck.data?.checks ?? [];
  const totalChecks = checks.length;
  const passedChecks = checks.filter((c) => c.passed).length;
  const failedChecks = checks.filter((c) => !c.passed);

  const hasIssues =
    !backendOnline ||
    !versionAligned ||
    (!models.isLoading && readyModels === 0) ||
    failedChecks.length > 0;

  const refreshing = health.isFetching || selfCheck.isFetching || models.isLoading;

  const refreshAll = () => {
    void health.refetch();
    void selfCheck.refetch();
    void osPosture.refetch();
    void models.refetch();
  };

  return (
    <section
      data-testid="system-health-card"
      className="workspace-panel space-y-4 px-5 py-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          {hasIssues && !health.isLoading ? (
            <AlertTriangleIcon
              className="mt-0.5 size-5 shrink-0 text-warning"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2Icon
              className="mt-0.5 size-5 shrink-0 text-emerald-500"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {health.isLoading
                ? obs.healthChecking
                : hasIssues
                  ? obs.attention
                  : obs.allHealthy}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {obs.healthHint}
            </p>
          </div>
        </div>

        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="btn-refresh-system-health"
          disabled={refreshing}
          onClick={refreshAll}
        >
          <RefreshCwIcon
            className={cn("mr-1.5 size-3.5", refreshing && "animate-spin")}
          />
          {obs.recheck}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <HealthTile
          testId="health-tile-backend"
          title={obs.backendService}
          ok={backendOnline}
          loading={health.isLoading}
          badge={
            health.isLoading
              ? obs.checking
              : backendOnline
                ? obs.online
                : obs.offline
          }
          detail={
            backendOnline
              ? version
                ? obs.connectedVersion(version)
                : obs.responding
              : obs.unreachable
          }
        />

        <HealthTile
          testId="health-tile-version"
          title={obs.versionStatus}
          ok={versionAligned}
          loading={health.isLoading || selfCheck.isLoading}
          badge={
            restartRequired
              ? obs.restartNeeded
              : versionAligned
                ? obs.synced
                : obs.versionDrift
          }
          detail={
            versionAligned
              ? obs.versionsMatch
              : obs.updateReady
          }
        />

        <div
          data-testid="health-tile-models"
          className="flex flex-col justify-between gap-2 rounded-lg border border-border-default bg-background/50 p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {obs.modelReadiness}
            </span>
            <Badge
              variant={readyModels > 0 ? "secondary" : "outline"}
              className="text-xs"
            >
              {models.isLoading
                ? obs.loading
                : readyModels > 0
                  ? obs.readyCount(readyModels)
                  : obs.notSet}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-foreground/85">
              {readyModels > 0
                ? obs.modelsReady(readyModels)
                : obs.configureKey}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 shrink-0 px-2.5 text-xs"
              onClick={() => emitOpenSettings("models")}
            >
              <Settings2Icon className="mr-1 size-3" />
              {readyModels > 0
                ? obs.manageModels
                : obs.configureNow}
            </Button>
          </div>
        </div>

        <HealthTile
          testId="health-tile-selfcheck"
          title={obs.selfCheck}
          ok={failedChecks.length === 0}
          loading={selfCheck.isLoading}
          badge={
            selfCheck.isLoading
              ? obs.selfChecking
              : totalChecks === 0
                ? obs.basicMode
                : failedChecks.length === 0
                  ? obs.checksPassed(passedChecks, totalChecks)
                  : obs.issueCount(failedChecks.length)
          }
          detail={
            totalChecks === 0
              ? obs.runtimeHealthy
              : failedChecks.length === 0
                ? obs.checksHealthy
                : obs.issues(failedChecks.map((c) => c.detail || c.id))
          }
        />
      </div>

      {osPosture.data?.local_first &&
      osPosture.data?.proactive_context &&
      osPosture.data?.desktop_copilot &&
      osPosture.data?.system_resources ? (
        <div
          data-testid="system-health-os-posture"
          className="rounded-lg border border-border-default bg-background/50 p-3.5"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">
              {locale.toLowerCase().startsWith("zh")
                ? "下一代 OS 就绪度"
                : "Next-Gen OS Readiness"}
            </span>
            <Badge variant="secondary" className="text-xs font-semibold">
              {osPosture.data.readiness_score}/100
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div className="rounded-md bg-muted/40 px-2.5 py-1.5">
              <div className="text-xs text-muted-foreground">
                {locale.toLowerCase().startsWith("zh") ? "端侧容灾" : "Local-First"}
              </div>
              <div className="font-medium">
                {osPosture.data.local_first.ollama_ready
                  ? locale.toLowerCase().startsWith("zh")
                    ? "Ollama 就绪"
                    : "Ollama Ready"
                  : osPosture.data.local_first.offline_tts_ready
                    ? locale.toLowerCase().startsWith("zh")
                      ? "离线语音就绪"
                      : "Offline TTS"
                    : locale.toLowerCase().startsWith("zh")
                      ? "仅云端"
                      : "Cloud Only"}
              </div>
            </div>
            <div className="rounded-md bg-muted/40 px-2.5 py-1.5">
              <div className="text-xs text-muted-foreground">
                {locale.toLowerCase().startsWith("zh") ? "主动上下文" : "Proactive Context"}
              </div>
              <div className="font-medium">
                {osPosture.data.proactive_context.enabled
                  ? locale.toLowerCase().startsWith("zh")
                    ? "本地静默运行"
                    : "Local Active"
                  : locale.toLowerCase().startsWith("zh")
                    ? "已暂停"
                    : "Paused"}
              </div>
            </div>
            <div className="rounded-md bg-muted/40 px-2.5 py-1.5">
              <div className="text-xs text-muted-foreground">
                {locale.toLowerCase().startsWith("zh") ? "桌面共驾" : "Desktop Co-Pilot"}
              </div>
              <div className="font-medium">
                {osPosture.data.desktop_copilot.uia_fast_path
                  ? locale.toLowerCase().startsWith("zh")
                    ? "UIA 快路径"
                    : "UIA Fast Path"
                  : locale.toLowerCase().startsWith("zh")
                    ? "视觉模式"
                    : "Vision Mode"}
              </div>
            </div>
            <div className="rounded-md bg-muted/40 px-2.5 py-1.5">
              <div className="text-xs text-muted-foreground">
                {locale.toLowerCase().startsWith("zh") ? "内存占用" : "Memory RSS"}
              </div>
              <div className="font-medium">
                {osPosture.data.system_resources.rss_mb > 0
                  ? `${osPosture.data.system_resources.rss_mb} MB`
                  : osPosture.data.system_resources.memory_status}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {failedChecks.length > 0 || (selfCheck.data?.warnings?.length ?? 0) > 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs text-foreground">
          <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="space-y-1">
            {(selfCheck.data?.next_actions?.length
              ? selfCheck.data.next_actions
              : selfCheck.data?.warnings ?? []
            )
              .slice(0, 3)
              .map((note, idx) => (
                <div key={idx}>{note}</div>
              ))}
          </div>
        </div>
      ) : null}

      {onOpenDeveloperDiagnostics ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default pt-3 text-xs text-muted-foreground">
          <span>
            {obs.diagnosticsPrompt}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="system-health-open-dev"
            onClick={onOpenDeveloperDiagnostics}
            className="h-7 px-2.5 text-xs"
          >
            {obs.openDiagnostics}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function HealthTile({
  testId,
  title,
  ok,
  loading,
  badge,
  detail,
}: {
  testId: string;
  title: string;
  ok: boolean;
  loading: boolean;
  badge: string;
  detail: string;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-col justify-between gap-2 rounded-lg border border-border-default bg-background/50 p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {title}
        </span>
        <Badge
          variant={loading ? "secondary" : ok ? "secondary" : "destructive"}
          className="text-xs"
        >
          {badge}
        </Badge>
      </div>
      <p className="text-xs text-foreground/85">{detail}</p>
    </div>
  );
}
