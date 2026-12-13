import {
  ChevronRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  Loader2Icon,
  LockIcon,
  MoreHorizontalIcon,
  PowerIcon,
  PowerOffIcon,
  Trash2Icon,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import type { RuntimePluginStatus } from "@/core/agents/agent-world-api";
import type { HubCopy } from "@/core/i18n/locales/hub";
import type { PluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { HubLifecycleAction } from "@/core/plugins/api";
import type { HubPluginInfo } from "@/core/plugins/types";
import {
  WORKBENCH_BUILTIN_APPS,
  type WorkbenchBuiltinApp,
} from "@/core/workbench/apps";

import type { HubAppStatusFilter } from "./hub-apps-filter-bar";
import {
  WorkbenchInstallControl,
  WorkbenchManageMenu,
  WorkbenchStatusLine,
} from "./workbench-app-actions";

export interface HubWorkbenchRow {
  app: WorkbenchBuiltinApp;
  isInSidebar: boolean;
  isCore: boolean;
  packageStatus: RuntimePluginStatus | undefined;
  isInstalled: boolean;
  isMutating: boolean;
  isBroken: boolean;
  isIncompatible: boolean;
  isUpdateAvailable: boolean;
  isRuntimeEnabled: boolean;
  recoveries: NonNullable<RuntimePluginStatus["recoveries"]>;
  matchesQuery: boolean;
  matchesFilter: boolean;
}

export interface HubBundledPluginAppRow {
  plugin: HubPluginInfo;
  title: string;
  description: string;
  statusText: string;
  statusTone: "muted" | "destructive";
  route: string;
  isInstalled: boolean;
  isPending: boolean;
}

export function buildWorkbenchRows({
  enabledModuleIdSet,
  workbenchPackageStatuses,
  installedWorkbenchPackages,
  workbenchPackageMutating,
  runtimeWorkbenchStatuses,
  normalizedSearch,
  appsFilter,
  locale: _locale = "zh-CN",
}: {
  enabledModuleIdSet: Set<string>;
  workbenchPackageStatuses: Map<string, RuntimePluginStatus>;
  installedWorkbenchPackages: Set<string>;
  workbenchPackageMutating: Set<string>;
  runtimeWorkbenchStatuses: Map<string, RuntimePluginStatus>;
  normalizedSearch: string;
  appsFilter: HubAppStatusFilter;
  locale?: string;
}): HubWorkbenchRow[] {
  return WORKBENCH_BUILTIN_APPS.flatMap((app): HubWorkbenchRow[] => {
    // HUB only hosts installable/manageable extensions; core built-in surfaces
    // (本地数据库, 邮箱, 广场) live natively in the shell & Workbench.
    if (app.delivery === "core") return [];
    const isInSidebar = enabledModuleIdSet.has(app.moduleId);
    const isCore = false;
    const packageStatus = app.packageId
      ? workbenchPackageStatuses.get(app.packageId)
      : undefined;
    const isInstalled =
      isCore ||
      (packageStatus
        ? packageStatus.installed
        : app.packageId
          ? installedWorkbenchPackages.has(app.packageId)
          : false);
    const isMutating = app.packageId
      ? workbenchPackageMutating.has(app.packageId)
      : false;
    const runtimeStatus = app.runtimePlugin
      ? runtimeWorkbenchStatuses.get(app.runtimePlugin)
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
    const recoveries = packageStatus?.recoveries ?? [];
    const matchesQuery =
      !normalizedSearch ||
      `${app.id} ${app.name} ${app.description}`
        .toLowerCase()
        .includes(normalizedSearch);
    const matchesFilter =
      appsFilter === "all" ||
      (appsFilter === "installed" && isInstalled) ||
      (appsFilter === "updatable" && isUpdateAvailable);
    return [
      {
        app,
        isInSidebar,
        isCore,
        packageStatus,
        isInstalled,
        isMutating,
        isBroken,
        isIncompatible,
        isUpdateAvailable,
        isRuntimeEnabled,
        recoveries,
        matchesQuery,
        matchesFilter,
      },
    ];
  });
}

function BundledPluginAppRow({
  item,
  pluginCopy,
  canManage,
  onNavigate,
  onAction,
}: {
  item: HubBundledPluginAppRow;
  pluginCopy?: PluginStoreCopy;
  canManage: boolean;
  onNavigate: (route: string) => void;
  onAction?: (pluginId: string, action: HubLifecycleAction) => void;
}) {
  const manageLabel = pluginCopy
    ? pluginCopy.manage(item.title)
    : item.title;
  const installLabel = pluginCopy
    ? pluginCopy.installPlugin(item.title)
    : item.title;
  return (
    <div
      key={item.plugin.id}
      data-testid={`hub-app-plugin-${item.plugin.id}`}
      className="group relative h-full min-w-0 overflow-hidden border-b border-border-subtle transition-colors hover:bg-muted/25"
    >
      <button
        type="button"
        disabled={item.isPending}
        onClick={() => onNavigate(item.route)}
        className="flex h-full min-h-[76px] w-full min-w-0 items-center gap-3 px-2 py-2 pr-20 text-left disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${item.title} · ${item.description}`}
      >
        <EchoEntityIcon
          id={item.plugin.id}
          name={item.title}
          iconKey={item.plugin.id}
          kind="app"
          size="md"
          className="transition-transform duration-200 group-hover:scale-[1.04]"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">
            {item.title}
          </span>
          <span
            title={item.description}
            className="mt-0.5 block truncate text-ui text-muted-foreground"
          >
            {item.description}
          </span>
          <span
            role={item.statusTone === "destructive" ? "alert" : undefined}
            className={`mt-0.5 block text-micro ${
              item.statusTone === "destructive"
                ? "text-destructive"
                : "text-muted-foreground"
            }`}
          >
            {item.statusText}
          </span>
        </span>
      </button>
      {item.isPending ? (
        <span className="absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center px-2">
          <Loader2Icon className="size-4 animate-spin text-primary" />
        </span>
      ) : !canManage ? (
        item.isInstalled ? null : (
          <span className="absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center gap-1 px-2 text-micro font-medium text-muted-foreground">
            <LockIcon className="size-3.5" aria-hidden="true" />
            {pluginCopy?.adminOnly}
          </span>
        )
      ) : !item.isInstalled ? (
        <button
          type="button"
          aria-label={installLabel}
          onClick={() => onAction?.(item.plugin.id, "install")}
          className="absolute right-2 top-1/2 flex h-7 -translate-y-1/2 items-center gap-1 px-2 text-micro font-medium text-primary transition-colors hover:text-primary/75"
        >
          <DownloadIcon className="size-3.5" />
          {pluginCopy?.install}
        </button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center text-muted-foreground opacity-70 transition-colors hover:text-foreground group-hover:opacity-100"
              aria-label={manageLabel}
              title={manageLabel}
            >
              <MoreHorizontalIcon className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={() => onNavigate(item.route)}>
              <ExternalLinkIcon className="size-4" />
              {pluginCopy?.openApp}
            </DropdownMenuItem>
            {item.plugin.enabled ? (
              <DropdownMenuItem
                onSelect={() => onAction?.(item.plugin.id, "disable")}
              >
                <PowerOffIcon className="size-4" />
                {pluginCopy?.disable}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                onSelect={() => onAction?.(item.plugin.id, "enable")}
              >
                <PowerIcon className="size-4" />
                {pluginCopy?.enable}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => onAction?.(item.plugin.id, "uninstall")}
            >
              <Trash2Icon className="size-4" />
              {pluginCopy?.uninstall}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

export function HubWorkbenchSection({
  rows,
  bundledApps = [],
  heading,
  builtInLabel,
  updateBadgeLabel,
  canManage,
  workbenchPackageLoading,
  workbenchPackageError,
  pluginCopy,
  onNavigate,
  onToggleSidebar,
  onMutate,
  onRestore,
  onUninstall,
  onBundledPluginAction,
}: {
  rows: HubWorkbenchRow[];
  bundledApps?: HubBundledPluginAppRow[];
  heading: HubCopy["apps"]["heading"];
  builtInLabel: HubCopy["apps"]["builtIn"];
  updateBadgeLabel: HubCopy["apps"]["updateBadge"];
  canManage: boolean;
  workbenchPackageLoading: boolean;
  workbenchPackageError: string | null;
  pluginCopy?: PluginStoreCopy;
  onNavigate: (route: string) => void;
  onToggleSidebar: (moduleId: WorkbenchBuiltinApp["moduleId"], next: boolean) => void;
  onMutate: (
    app: WorkbenchBuiltinApp,
    operation: "install" | "enable" | "disable" | "rollback",
  ) => void;
  onRestore: (app: WorkbenchBuiltinApp) => void;
  onUninstall: (app: WorkbenchBuiltinApp) => void;
  onBundledPluginAction?: (
    pluginId: string,
    action: HubLifecycleAction,
  ) => void;
}) {
  if (rows.length === 0 && bundledApps.length === 0) return null;
  const coreRows = rows.filter((row) => row.isCore);
  const remoteRows = rows.filter((row) => !row.isCore);
  const renderWorkbenchRow = (row: HubWorkbenchRow) => {
    const {
      app,
      isInSidebar,
      isCore,
      packageStatus,
      isInstalled,
      isMutating,
      isBroken,
      isIncompatible,
      isUpdateAvailable,
      isRuntimeEnabled,
      recoveries,
    } = row;
    const requestInstall = () => {
      if (!isInstalled && recoveries.length > 0) {
        onRestore(app);
        return;
      }
      onMutate(app, "install");
    };
    return (
      <div
        key={app.id}
        className="group relative h-full min-w-0 overflow-hidden border-b border-border-subtle transition-colors hover:bg-muted/25"
      >
        <button
          type="button"
          disabled={isMutating}
          onClick={() => {
            // Without the admin role the app's own page explains its state.
            if (workbenchPackageError || !canManage) {
              onNavigate(app.workspaceRoute);
            } else if (isInstalled && isRuntimeEnabled) {
              onNavigate(app.workspaceRoute);
            } else if (isInstalled && !isBroken && !isIncompatible) {
              onMutate(app, "enable");
            } else {
              requestInstall();
            }
          }}
          className={`flex h-full min-h-[76px] w-full min-w-0 items-center gap-3 px-2 py-2 ${isUpdateAvailable && canManage ? "pr-28" : "pr-20"} text-left disabled:cursor-wait`}
          aria-label={`${app.name} · ${app.description}`}
        >
          <EchoEntityIcon
            id={app.id}
            name={app.name}
            iconKey={app.icon}
            kind="app"
            size="md"
            className="transition-transform duration-200 group-hover:scale-[1.04]"
          />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
              <span>{app.name}</span>
              {isUpdateAvailable ? (
                <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-micro font-medium text-primary">
                  {updateBadgeLabel}
                </span>
              ) : null}
            </span>
            <span
              title={app.description}
              className="mt-0.5 block truncate text-ui text-muted-foreground"
            >
              {app.description}
            </span>
            <WorkbenchStatusLine
              canManage={canManage}
              isBroken={isBroken}
              isIncompatible={isIncompatible}
              isUpdateAvailable={isUpdateAvailable}
              isDisabled={isInstalled && !isRuntimeEnabled}
              hasRecoveries={!isInstalled && recoveries.length > 0}
            />
          </span>
        </button>
        {isCore ? (
          <span className="absolute right-2 top-1/2 -translate-y-1/2 px-2 text-micro font-medium text-muted-foreground">
            {builtInLabel}
          </span>
        ) : isInstalled ? (
          <WorkbenchManageMenu
            appName={app.name}
            canManage={canManage}
            isInSidebar={isInSidebar}
            isRuntimeEnabled={isRuntimeEnabled}
            isUpdateAvailable={isUpdateAvailable}
            needsRepair={isBroken || isIncompatible}
            rollbackOperation={
              packageStatus?.rollback_available
                ? (packageStatus.rollback_operation ?? "install")
                : null
            }
            onToggleSidebar={() =>
              onToggleSidebar(app.moduleId, !isInSidebar)
            }
            onOperation={(operation) => onMutate(app, operation)}
            onUninstall={() => onUninstall(app)}
          />
        ) : (
          <WorkbenchInstallControl
            appName={app.name}
            canManage={canManage}
            isInSidebar={isInSidebar}
            hasRecoveries={recoveries.length > 0}
            isMutating={isMutating}
            disabled={
              isMutating ||
              workbenchPackageLoading ||
              Boolean(workbenchPackageError)
            }
            statusUnread={Boolean(workbenchPackageError)}
            onRemoveFromSidebar={() =>
              onToggleSidebar(app.moduleId, false)
            }
            onInstall={requestInstall}
          />
        )}
      </div>
    );
  };
  return (
    <div className="mb-6">
      <h3 className="mb-2 text-sm font-semibold">{heading}</h3>
      <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
        {coreRows.map(renderWorkbenchRow)}
        {bundledApps.map((item) => (
          <BundledPluginAppRow
            key={item.plugin.id}
            item={item}
            pluginCopy={pluginCopy}
            canManage={canManage}
            onNavigate={onNavigate}
            onAction={onBundledPluginAction}
          />
        ))}
        {remoteRows.map(renderWorkbenchRow)}
      </div>
    </div>
  );
}
