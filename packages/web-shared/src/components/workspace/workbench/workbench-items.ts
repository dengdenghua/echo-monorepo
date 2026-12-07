import type { PersonalAppInfo } from "@/components/store/personal-app-viewer";
import type { RuntimePluginStatus } from "@/core/agents/agent-world-api";
import type { WorkbenchCopy } from "@/core/i18n/locales/workbench";
import {
  WORKBENCH_BUILTIN_APPS,
  type WorkbenchBuiltinApp,
} from "@/core/workbench/apps";

export interface BusinessAppItem {
  app: WorkbenchBuiltinApp;
  name: string;
  description: string;
  category: string;
  isCore: boolean;
  isInstalled: boolean;
  isBroken: boolean;
  isIncompatible: boolean;
  isUpdateAvailable: boolean;
  isRuntimeEnabled: boolean;
  isReady: boolean;
  packageStatus: RuntimePluginStatus | undefined;
}

export function resolveBusinessAppItems({
  installedSet,
  packageStatuses,
  runtimeStatuses,
  copy,
}: {
  installedSet: ReadonlySet<string>;
  packageStatuses: ReadonlyMap<string, RuntimePluginStatus>;
  runtimeStatuses: ReadonlyMap<string, RuntimePluginStatus>;
  copy: WorkbenchCopy;
}): BusinessAppItem[] {
  return WORKBENCH_BUILTIN_APPS.map((app) => {
    const localized = copy.localizedApps[app.id];
    const name = localized?.name ?? app.name;
    const description = localized?.description ?? app.description;
    const category = copy.categories[app.id] ?? "";
    const isCore = app.delivery === "core";
    const packageStatus = app.packageId
      ? packageStatuses.get(app.packageId)
      : undefined;
    const isInstalled =
      isCore ||
      (packageStatus
        ? packageStatus.installed
        : app.packageId
          ? installedSet.has(app.packageId)
          : false);
    const runtimeStatus = app.runtimePlugin
      ? runtimeStatuses.get(app.runtimePlugin)
      : undefined;
    const lifecycleState =
      packageStatus?.lifecycle_state ?? runtimeStatus?.lifecycle_state;
    const isBroken =
      lifecycleState === "broken" || runtimeStatus?.lifecycle_state === "broken";
    const isIncompatible =
      lifecycleState === "incompatible" ||
      runtimeStatus?.lifecycle_state === "incompatible";
    const isUpdateAvailable = lifecycleState === "update_available";
    const isRuntimeEnabled = Boolean(
      isInstalled &&
        !isBroken &&
        !isIncompatible &&
        (packageStatus?.enabled ?? true) &&
        (runtimeStatus?.enabled ?? true),
    );

    return {
      app,
      name,
      description,
      category,
      isCore,
      isInstalled,
      isBroken,
      isIncompatible,
      isUpdateAvailable,
      isRuntimeEnabled,
      isReady: isCore || isRuntimeEnabled,
      packageStatus,
    };
  });
}

export function dedupePersonalApps(
  apps: readonly PersonalAppInfo[] | undefined,
): PersonalAppInfo[] {
  const latest = new Map<string, PersonalAppInfo>();
  for (const item of apps ?? []) {
    if (item.app?.schema === "echo.app.v1" && !latest.has(item.app.id)) {
      latest.set(item.app.id, item);
    }
  }
  return [...latest.values()];
}

export function extractHostname(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}
