import {
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  failureDetail,
  untypedApi,
  type ApiFailure,
} from "@/core/api/request";

import type {
  CapabilityInfo,
  FeaturePackApplyResult,
  PluginMigrationReadiness,
  PluginInfo,
  PluginLifecycleHistory,
  PluginPresetsResponse,
  PluginRuntimeProfile,
  PluginRegistryUpdates,
  PluginSmokeSummary,
  PluginPublisherTrustReport,
  PresetApplyResult,
} from "./types";
import type { HubPluginInfo, DiscoveredPlugin } from "./types";
import { looseBody } from "@/core/api/response";
import { isRecord } from "@/core/utils/guards";
import {
  hasOk,
  hasPluginId,
  hasTrust,
  isAutomationDiagnostics,
  isDiscoveredPluginList,
  isHubPluginInfo,
  isHubPluginInfoList,
  isPluginInfo,
  isPluginInfoList,
  isPluginLifecycleHistory,
  isPluginMigrationReadiness,
  isPluginPublisherTrustReport,
  isPluginRegistryUpdates,
  isPluginRuntimeProfile,
  isPluginSmokeSummary,
} from "./guards";

/** ``"<label>: <statusText>"`` — this module's historical error wording. */
function failed(label: string) {
  return (failure: ApiFailure): string => `${label}: ${failure.statusText}`;
}

// ── Legacy API (Codex plugins) ────────────────────────────

export async function listPlugins(): Promise<PluginInfo[]> {
  return looseBody(
    await apiGet("/api/plugins", {
      errorMessage: failed("Failed to list plugins"),
    }),
    isPluginInfoList,
  );
}

export async function getPlugin(pluginId: string): Promise<PluginInfo> {
  return looseBody(
    await apiGet("/api/plugins/{plugin_id}", {
      path: { plugin_id: pluginId },
      errorMessage: failed("Failed to get plugin"),
    }),
    isPluginInfo,
  );
}

export async function listCapabilities(
  type?: string,
): Promise<CapabilityInfo[]> {
  return (await apiGet("/api/plugins/capabilities", {
    query: { type: type || undefined },
    errorMessage: failed("Failed to list capabilities"),
  })) as CapabilityInfo[];
}

export async function fetchPluginSmokeSummary(): Promise<PluginSmokeSummary> {
  return looseBody(
    await apiGet("/api/plugins/smoke-summary", {
      errorMessage: failed("Failed to get plugin smoke summary"),
    }),
    isPluginSmokeSummary,
  );
}

export async function fetchPluginMigrationReadiness(): Promise<PluginMigrationReadiness> {
  return looseBody(
    await apiGet("/api/plugins/migration-readiness", {
      errorMessage: failed("Failed to get plugin migration readiness"),
    }),
    isPluginMigrationReadiness,
  );
}

export async function fetchPluginPublisherTrust(): Promise<PluginPublisherTrustReport> {
  return looseBody(
    await apiGet("/api/plugins/publisher-trust", {
      errorMessage: failed("Failed to get publisher trust"),
    }),
    isPluginPublisherTrustReport,
  );
}

export async function fetchPluginLifecycleHistory(): Promise<PluginLifecycleHistory> {
  return looseBody(
    await apiGet("/api/plugins/lifecycle/history", {
      errorMessage: failed("Failed to get plugin lifecycle history"),
    }),
    isPluginLifecycleHistory,
  );
}

export async function fetchPluginRegistryUpdates(): Promise<PluginRegistryUpdates> {
  return looseBody(
    await apiGet("/api/plugins/registry/updates", {
      errorMessage: failed("Failed to get plugin registry updates"),
    }),
    isPluginRegistryUpdates,
  );
}

export async function installPluginFromRegistry(
  pluginId: string,
): Promise<{ plugin_id: string; status: string; version: string }> {
  return looseBody(
    await apiPost("/api/plugins/registry/install", {
      body: { plugin_id: pluginId, confirm_install: true },
      errorMessage: failed("Failed to install registry plugin"),
    }),
    hasPluginId,
  );
}

export async function rotatePluginPublisherKey(input: {
  publisher_id: string;
  previous_key_id?: string;
  new_key_id: string;
  new_public_key: string;
  reason: string;
}): Promise<{ status: string; trust: PluginPublisherTrustReport }> {
  return looseBody(
    await apiPost("/api/plugins/publisher-trust/rotate", {
      body: { ...input, confirm_rotation: true },
      errorMessage: failed("Failed to rotate publisher key"),
    }),
    hasTrust,
  );
}

export async function revokePluginPublisherKey(input: {
  publisher_id: string;
  key_id: string;
  reason: string;
}): Promise<{ status: string; trust: PluginPublisherTrustReport }> {
  return looseBody(
    await apiPost("/api/plugins/publisher-trust/revoke", {
      body: { ...input, confirm_revocation: true },
      errorMessage: failed("Failed to revoke publisher key"),
    }),
    hasTrust,
  );
}

export async function getPluginRuntime(
  pluginId: string,
): Promise<PluginRuntimeProfile> {
  return looseBody(
    await apiGet("/api/plugins/{plugin_id}/runtime", {
      path: { plugin_id: pluginId },
      errorMessage: failed("Failed to get plugin runtime"),
    }),
    isPluginRuntimeProfile,
  );
}

// ── PluginHub API (new pluggable module architecture) ─────

export type HubLifecycleAction = "install" | "enable" | "disable" | "uninstall";

export interface AutomationDiagnostics {
  plugin_id: string;
  lifecycle_active: boolean;
  execution_status: "blocked" | "unverified";
  checks: { id: string; status: string }[];
  verification: "dependencies_and_connections_only";
}

export async function hubAutomationDiagnostics(
  name: string,
): Promise<AutomationDiagnostics> {
  return looseBody(
    await apiGet("/api/plugin-hub/plugins/{name}/diagnostics", {
      path: { name },
      errorMessage: (failure) => `Diagnostics unavailable (${failure.status})`,
    }),
    isAutomationDiagnostics,
  );
}

function lifecycleError(failure: ApiFailure): string {
  const detail = failureDetail(failure);
  return typeof detail === "string"
    ? detail
    : `Plugin update failed (${failure.status})`;
}

/** Persist lifecycle changes; factory uninstall keeps user data by default. */
export async function hubChangeLifecycle(
  name: string,
  action: HubLifecycleAction,
): Promise<void> {
  // The success body is intentionally ignored, so read nothing from it.
  if (action === "uninstall") {
    // Uninstall is DELETE …/install; without data_policy the data is kept.
    await apiDelete("/api/plugin-hub/plugins/{name}/install", {
      path: { name },
      errorMessage: lifecycleError,
    });
    return;
  }
  await untypedApi.fetch(
    "post",
    `/api/plugin-hub/plugins/${encodeURIComponent(name)}/${action}`,
    {
      reason:
        "dynamic lifecycle action; the {} bodies sent to enable/disable " +
        "are not in the OpenAPI snapshot",
      body: {},
      errorMessage: lifecycleError,
    },
  );
}

/** List all loaded plugins via PluginHub. */
export async function hubListPlugins(): Promise<HubPluginInfo[]> {
  return looseBody(
    await apiGet("/api/plugin-hub/plugins", {
      errorMessage: failed("Failed to list hub plugins"),
    }),
    isHubPluginInfoList,
  );
}

/** Scan for unloaded plugin candidates. */
export async function hubDiscoverPlugins(): Promise<DiscoveredPlugin[]> {
  return looseBody(
    await apiGet("/api/plugin-hub/plugins/discover", {
      errorMessage: failed("Failed to discover plugins"),
    }),
    isDiscoveredPluginList,
  );
}

/** Load a discovered plugin. */
export async function hubLoadPlugin(name: string): Promise<{ ok: boolean }> {
  return looseBody(
    await apiPost("/api/plugin-hub/plugins/{name}/load", {
      path: { name },
      errorMessage: failed("Failed to load plugin"),
    }),
    hasOk,
  );
}

/** Start a loaded plugin. */
export async function hubStartPlugin(name: string): Promise<{ ok: boolean }> {
  return looseBody(
    await apiPost("/api/plugin-hub/plugins/{name}/start", {
      path: { name },
      errorMessage: failed("Failed to start plugin"),
    }),
    hasOk,
  );
}

/** Stop a started plugin. */
export async function hubStopPlugin(name: string): Promise<{ ok: boolean }> {
  return looseBody(
    await apiPost("/api/plugin-hub/plugins/{name}/stop", {
      path: { name },
      errorMessage: failed("Failed to stop plugin"),
    }),
    hasOk,
  );
}

/** Unload a plugin. */
export async function hubUnloadPlugin(name: string): Promise<{ ok: boolean }> {
  return looseBody(
    await apiPost("/api/plugin-hub/plugins/{name}/unload", {
      path: { name },
      errorMessage: failed("Failed to unload plugin"),
    }),
    hasOk,
  );
}

/** Get a plugin's configuration. */
export async function hubGetPluginConfig(
  name: string,
): Promise<Record<string, unknown>> {
  return looseBody(
    await apiGet("/api/plugin-hub/plugins/{name}/config", {
      path: { name },
      errorMessage: failed("Failed to get plugin config"),
    }),
    isRecord,
  );
}

/** Update a plugin's configuration. */
export async function hubUpdatePluginConfig(
  name: string,
  config: Record<string, unknown>,
): Promise<{ ok: boolean }> {
  return looseBody(
    await apiPut("/api/plugin-hub/plugins/{name}/config", {
      path: { name },
      body: config,
      errorMessage: failed("Failed to update plugin config"),
    }),
    hasOk,
  );
}

/** Get full details for a single plugin. */
export async function hubGetPlugin(name: string): Promise<HubPluginInfo> {
  return looseBody(
    await apiGet("/api/plugin-hub/plugins/{name}", {
      path: { name },
      errorMessage: failed("Failed to get plugin detail"),
    }),
    isHubPluginInfo,
  );
}

export interface EchoMediaTestResult {
  ok: boolean;
  provider?: string;
  status_code?: number | null;
  latency_ms?: number;
  models_found?: number;
  message?: string;
}

/** Test Echo Media Studio endpoint connectivity & credentials (non-billed). */
export async function hubTestEchoMedia(
  payload?: Record<string, unknown>,
): Promise<EchoMediaTestResult> {
  return untypedApi.post<EchoMediaTestResult>(
    "/api/plugins/echo-media/test",
    {
      reason: "Plugin endpoint is not in the generated OpenAPI schema",
      body: payload ?? {},
      errorMessage: failed("Failed to test Echo Media connection"),
    },
  );
}

/** Fetch official host presets and optional feature packs from PluginHub. */
export async function fetchPluginPresets(
  includeProEngineering = false,
): Promise<PluginPresetsResponse> {
  return untypedApi.get<PluginPresetsResponse>("/api/plugin-hub/presets", {
    reason: "Host preset and feature-pack catalog endpoint",
    query: includeProEngineering ? { include_pro_engineering: "true" } : undefined,
    errorMessage: failed("Failed to load plugin presets"),
  });
}

/** Apply all recommended optional runtime packs for one host preset. */
export async function applyPluginPreset(
  presetId: string,
): Promise<PresetApplyResult> {
  return untypedApi.post<PresetApplyResult>(
    `/api/plugin-hub/presets/${encodeURIComponent(presetId)}/apply`,
    {
      reason: "Apply host preset endpoint",
      body: {},
      errorMessage: failed("Failed to apply host preset"),
    },
  );
}

/** Install or enable all runtime plugins in a curated feature pack. */
export async function installFeaturePack(
  packId: string,
): Promise<FeaturePackApplyResult> {
  return untypedApi.post<FeaturePackApplyResult>(
    `/api/plugin-hub/packs/${encodeURIComponent(packId)}/install`,
    {
      reason: "Install curated feature pack endpoint",
      body: {},
      errorMessage: failed("Failed to install feature pack"),
    },
  );
}

/** Uninstall or disable optional runtime plugins in a curated feature pack. */
export async function uninstallFeaturePack(
  packId: string,
): Promise<FeaturePackApplyResult> {
  return untypedApi.post<FeaturePackApplyResult>(
    `/api/plugin-hub/packs/${encodeURIComponent(packId)}/uninstall`,
    {
      reason: "Uninstall curated feature pack endpoint",
      body: {},
      errorMessage: failed("Failed to uninstall feature pack"),
    },
  );
}
