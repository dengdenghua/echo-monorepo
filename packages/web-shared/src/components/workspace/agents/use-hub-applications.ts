/** Applications marketplace state, queries, and workbench package mutations for ``agent-world-unified.tsx``. */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { usePersonalApps } from "@/components/store/use-personal-apps";
import {
  installCloudPlugin,
  rollbackCloudPlugin,
  setCloudPluginEnabled,
  uninstallCloudPlugin,
} from "@/core/agents/agent-world-api";
import type { HubCopy } from "@/core/i18n/locales/hub";
import type { PluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { Locale } from "@/core/i18n";
import {
  setModuleAvailable,
  setModuleEnabled,
} from "@/core/modules/enabled-modules";
import {
  hubChangeLifecycle,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import { useHubPlugins } from "@/core/plugins/hooks";
import { KNOWLEDGE_STATUS_QUERY_KEY } from "@/core/storage/use-knowledge-status";
import { STORAGE_SNAPSHOT_QUERY_KEY } from "@/core/storage/use-storage-snapshot";
import { serviceErrorMessage } from "@/core/utils/service-error";
import type { WorkbenchBuiltinApp } from "@/core/workbench/apps";
import { useWorkbenchPackages } from "@/core/workbench/use-workbench-packages";
import {
  useCanManageWorkbenches,
  workbenchActionErrorMessage,
} from "@/core/workbench/workbench-permissions";

import type { HubAppStatusFilter } from "./hub-apps-filter-bar";
import {
  buildWorkbenchRows,
  type HubBundledPluginAppRow,
} from "./hub-workbench-section";
import {
  HUB_APPLICATION_PLUGIN_IDS,
  pluginStatus,
  pluginTitle,
} from "./plugin-store-section";

export function useHubApplications({
  enabled,
  activeAgentId,
  enabledModuleIdSet,
  locale,
  hub,
  pluginCopy,
  normalizedSearch,
  appsFilter,
}: {
  enabled: boolean;
  activeAgentId: string;
  enabledModuleIdSet: Set<string>;
  locale: Locale;
  hub: HubCopy;
  pluginCopy: PluginStoreCopy;
  normalizedSearch: string;
  appsFilter: HubAppStatusFilter;
}) {
  const queryClient = useQueryClient();
  const canManageWorkbenches = useCanManageWorkbenches();

  const {
    installedSet: installedWorkbenchPackages,
    packageStatuses: workbenchPackageStatuses,
    runtimeStatuses: runtimeWorkbenchStatuses,
    isLoading: workbenchPackageLoading,
    error: workbenchPackageQueryError,
    refetch: refetchWorkbenchPackages,
    invalidate: invalidateWorkbenchPackages,
  } = useWorkbenchPackages(enabled);

  const workbenchPackageError = workbenchPackageQueryError
    ? serviceErrorMessage(workbenchPackageQueryError)
    : null;

  const [workbenchPackageMutating, setWorkbenchPackageMutating] = useState<
    Set<string>
  >(new Set());
  const [uninstallWorkbenchApp, setUninstallWorkbenchApp] =
    useState<WorkbenchBuiltinApp | null>(null);
  const [restoreWorkbenchApp, setRestoreWorkbenchApp] =
    useState<WorkbenchBuiltinApp | null>(null);
  const [uninstallDataPolicy, setUninstallDataPolicy] = useState<
    "keep" | "trash"
  >("keep");

  const personalAppsQuery = usePersonalApps(enabled);
  const hubPluginsQuery = useHubPlugins({ enabled });

  const bundledAppMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: HubLifecycleAction }) =>
      hubChangeLifecycle(id, action),
    onSuccess: (_result, { id, action }) => {
      const target = hubPluginsQuery.plugins.find((entry) => entry.id === id);
      const name = target ? pluginTitle(target, pluginCopy) : id;
      if (action === "install") {
        toast.success(pluginCopy.installed(name));
      } else if (action === "enable") {
        toast.success(hub.apps.enabled(name));
      } else if (action === "disable") {
        toast.success(hub.apps.disabled(name));
      } else if (action === "uninstall") {
        toast.success(hub.apps.uninstalledKept(name));
      }
    },
    onError: (failure) => toast.error(workbenchActionErrorMessage(failure)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["plugins", "hub"] });
      void queryClient.invalidateQueries({
        queryKey: KNOWLEDGE_STATUS_QUERY_KEY,
      });
      void queryClient.invalidateQueries({
        queryKey: STORAGE_SNAPSHOT_QUERY_KEY,
      });
    },
  });

  const mutateWorkbenchPackage = useCallback(
    async (
      app: WorkbenchBuiltinApp,
      operation: "install" | "uninstall" | "enable" | "disable" | "rollback",
      options: {
        dataPolicy?: "keep" | "trash";
        restoreData?: boolean;
        recoveryId?: string;
      } = {},
    ) => {
      const { cloudId, packageId } = app;
      if (!cloudId || !packageId) return;
      setWorkbenchPackageMutating((current) =>
        new Set(current).add(packageId),
      );
      try {
        if (operation === "install") {
          const wasInstalled = installedWorkbenchPackages.has(packageId);
          const result = await installCloudPlugin(cloudId, {
            restoreData: options.restoreData,
            recoveryId: options.recoveryId,
          });
          setModuleAvailable(app.moduleId, true);
          if (!wasInstalled)
            setModuleEnabled(app.moduleId, true, activeAgentId);
          setRestoreWorkbenchApp(null);
          toast.success(
            result.data?.status === "restored"
              ? hub.apps.installedRestored(app.name)
              : result.operation === "update"
                ? hub.apps.updated(app.name)
                : hub.apps.installed(app.name),
          );
        } else if (operation === "uninstall") {
          const result = await uninstallCloudPlugin(cloudId, {
            dataPolicy: options.dataPolicy,
            confirmDataMove: options.dataPolicy === "trash",
          });
          setModuleAvailable(app.moduleId, false);
          setUninstallWorkbenchApp(null);
          toast.success(
            result.data?.status === "trashed"
              ? hub.apps.uninstalledTrashed(app.name)
              : hub.apps.uninstalledKept(app.name),
          );
        } else if (operation === "rollback") {
          const packageStatus = workbenchPackageStatuses.get(packageId);
          const result = await rollbackCloudPlugin(
            cloudId,
            packageStatus?.transaction_id ?? undefined,
          );
          if (!result.installed) {
            setModuleAvailable(app.moduleId, false);
          }
          toast.success(
            result.operation === "restored_previous"
              ? hub.apps.rolledBack(app.name)
              : hub.apps.installUndone(app.name),
          );
        } else {
          const enabledState = operation === "enable";
          await setCloudPluginEnabled(cloudId, enabledState);
          setModuleAvailable(app.moduleId, enabledState);
          if (enabledState)
            setModuleEnabled(app.moduleId, true, activeAgentId);
          toast.success(
            enabledState
              ? hub.apps.enabled(app.name)
              : hub.apps.disabled(app.name),
          );
        }
        await invalidateWorkbenchPackages();
      } catch (error) {
        toast.error(workbenchActionErrorMessage(error));
      } finally {
        setWorkbenchPackageMutating((current) => {
          const next = new Set(current);
          next.delete(packageId);
          return next;
        });
      }
    },
    [
      activeAgentId,
      hub.apps,
      installedWorkbenchPackages,
      invalidateWorkbenchPackages,
      workbenchPackageStatuses,
    ],
  );

  const workbenchRows = useMemo(
    () =>
      buildWorkbenchRows({
        enabledModuleIdSet,
        workbenchPackageStatuses,
        installedWorkbenchPackages,
        workbenchPackageMutating,
        runtimeWorkbenchStatuses,
        normalizedSearch,
        appsFilter,
        locale,
      }),
    [
      appsFilter,
      enabledModuleIdSet,
      installedWorkbenchPackages,
      locale,
      normalizedSearch,
      runtimeWorkbenchStatuses,
      workbenchPackageMutating,
      workbenchPackageStatuses,
    ],
  );

  const personalAppsCount = useMemo(() => {
    const latest = new Set<string>();
    let count = 0;
    for (const item of personalAppsQuery.data?.apps ?? []) {
      if (item.app?.schema !== "echo.app.v1" || latest.has(item.app.id))
        continue;
      latest.add(item.app.id);
      if (
        !normalizedSearch ||
        `${item.app.name} ${item.app.description}`
          .toLowerCase()
          .includes(normalizedSearch)
      ) {
        count += 1;
      }
    }
    return count;
  }, [normalizedSearch, personalAppsQuery.data?.apps]);

  const workbenchUpdateCount = workbenchRows.filter(
    (row) => row.isUpdateAvailable,
  ).length;

  const bundledAppRows = useMemo<HubBundledPluginAppRow[]>(
    () =>
      hubPluginsQuery.plugins
        .filter((plugin) => HUB_APPLICATION_PLUGIN_IDS.has(plugin.id))
        .map((plugin) => {
          const title = pluginTitle(plugin, pluginCopy);
          const description =
            pluginCopy.plugins[plugin.id]?.description || plugin.description;
          const status = pluginStatus(plugin, pluginCopy);
          return {
            plugin,
            title,
            description,
            statusText: status.text,
            statusTone: status.tone,
            route: "/workspace/storage",
            isInstalled: plugin.installed !== false,
            isPending:
              bundledAppMutation.isPending &&
              bundledAppMutation.variables?.id === plugin.id,
          };
        }),
    [
      bundledAppMutation.isPending,
      bundledAppMutation.variables?.id,
      hubPluginsQuery.plugins,
      pluginCopy,
    ],
  );

  const filteredBundledAppRows = useMemo(
    () =>
      bundledAppRows.filter((item) => {
        if (appsFilter === "installed" && !item.isInstalled) return false;
        if (appsFilter === "updatable") return false;
        if (!normalizedSearch) return true;
        return `${item.plugin.id} ${item.plugin.name} ${item.title} ${item.description}`
          .toLowerCase()
          .includes(normalizedSearch);
      }),
    [appsFilter, bundledAppRows, normalizedSearch],
  );

  const appsFilterCounts = {
    all: workbenchRows.length + bundledAppRows.length + personalAppsCount,
    installed:
      workbenchRows.filter((row) => row.isInstalled).length +
      bundledAppRows.filter((row) => row.isInstalled).length +
      personalAppsCount,
    updatable: workbenchUpdateCount,
  };

  const filteredWorkbenchRows = workbenchRows.filter(
    (row) => row.matchesQuery && row.matchesFilter,
  );

  const hasAnyApplicationMatch =
    filteredWorkbenchRows.length > 0 ||
    filteredBundledAppRows.length > 0 ||
    (appsFilter !== "updatable" && personalAppsCount > 0);

  return {
    appsFilterCounts,
    bundledAppMutation,
    canManageWorkbenches,
    filteredBundledAppRows,
    filteredWorkbenchRows,
    hasAnyApplicationMatch,
    mutateWorkbenchPackage,
    refetchWorkbenchPackages,
    restoreWorkbenchApp,
    setRestoreWorkbenchApp,
    setUninstallDataPolicy,
    setUninstallWorkbenchApp,
    uninstallDataPolicy,
    uninstallWorkbenchApp,
    workbenchPackageError,
    workbenchPackageLoading,
    workbenchPackageMutating,
    workbenchPackageStatuses,
    workbenchUpdateCount,
  };
}
