/** Applications marketplace tab content and lifecycle dialogs for ``agent-world-unified.tsx``. */

import { CreateAssetButton } from "@/components/store/create-asset-button";
import { PersonalAppsPanel } from "@/components/store/personal-apps-panel";
import { Button } from "@/components/ui/button";
import type { RuntimePluginStatus } from "@/core/agents/agent-world-api";
import type { HubCopy } from "@/core/i18n/locales/hub";
import type { PluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import type { HubLifecycleAction } from "@/core/plugins/api";
import type { WorkbenchBuiltinApp } from "@/core/workbench/apps";
import { getHubStandaloneAppsSection } from "@/core/workspace/host-extensions";

import {
  HubAppsFilterBar,
  type HubAppStatusFilter,
} from "./hub-apps-filter-bar";
import type { HubMarketSection } from "./hub-routes";
import {
  HubWorkbenchSection,
  type HubBundledPluginAppRow,
  type HubWorkbenchRow,
} from "./hub-workbench-section";
import {
  RestoreWorkbenchDialog,
  UninstallWorkbenchDialog,
} from "./workbench-app-dialogs";

export function HubApplicationsTab({
  hub,
  pluginCopy,
  appsFilter,
  appsFilterCounts,
  searchQuery,
  normalizedSearch,
  filteredWorkbenchRows,
  filteredBundledAppRows,
  hasAnyApplicationMatch,
  canManageWorkbenches,
  workbenchPackageLoading,
  workbenchPackageError,
  workbenchPackageMutating,
  workbenchPackageStatuses,
  restoreWorkbenchApp,
  uninstallWorkbenchApp,
  uninstallDataPolicy,
  onAppsFilterChange,
  onClearSearch,
  onNavigateSection,
  onNavigateRoute,
  onToggleSidebar,
  onMutateWorkbench,
  onRefetchWorkbenchPackages,
  onSetRestoreWorkbenchApp,
  onSetUninstallWorkbenchApp,
  onSetUninstallDataPolicy,
  onBundledPluginAction,
}: {
  hub: HubCopy;
  pluginCopy: PluginStoreCopy;
  appsFilter: HubAppStatusFilter;
  appsFilterCounts: { all: number; installed: number; updatable: number };
  searchQuery: string;
  normalizedSearch: string;
  filteredWorkbenchRows: HubWorkbenchRow[];
  filteredBundledAppRows: HubBundledPluginAppRow[];
  hasAnyApplicationMatch: boolean;
  canManageWorkbenches: boolean;
  workbenchPackageLoading: boolean;
  workbenchPackageError: string | null;
  workbenchPackageMutating: Set<string>;
  workbenchPackageStatuses: Map<string, RuntimePluginStatus>;
  restoreWorkbenchApp: WorkbenchBuiltinApp | null;
  uninstallWorkbenchApp: WorkbenchBuiltinApp | null;
  uninstallDataPolicy: "keep" | "trash";
  onAppsFilterChange: (next: HubAppStatusFilter) => void;
  onClearSearch: () => void;
  onNavigateSection: (
    section: HubMarketSection,
    options?: { preserveSearch?: boolean },
  ) => void;
  onNavigateRoute: (route: string) => void;
  onToggleSidebar: (moduleId: string, next: boolean) => void;
  onMutateWorkbench: (
    app: WorkbenchBuiltinApp,
    operation: "install" | "uninstall" | "enable" | "disable" | "rollback",
    options?: {
      dataPolicy?: "keep" | "trash";
      restoreData?: boolean;
      recoveryId?: string;
    },
  ) => void;
  onRefetchWorkbenchPackages: () => void;
  onSetRestoreWorkbenchApp: (app: WorkbenchBuiltinApp | null) => void;
  onSetUninstallWorkbenchApp: (app: WorkbenchBuiltinApp | null) => void;
  onSetUninstallDataPolicy: (policy: "keep" | "trash") => void;
  onBundledPluginAction: (
    pluginId: string,
    action: HubLifecycleAction,
  ) => void;
}) {
  const StandaloneAppsSection = getHubStandaloneAppsSection();

  return (
    <>
      <section aria-labelledby="application-library-title">
        <h2 id="application-library-title" className="sr-only">
          {hub.apps.center}
        </h2>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <HubAppsFilterBar
            value={appsFilter}
            counts={appsFilterCounts}
            copy={hub.apps}
            onChange={onAppsFilterChange}
          />
          <CreateAssetButton kind="app" />
        </div>
        {appsFilter !== "updatable" ? (
          <PersonalAppsPanel searchQuery={searchQuery} />
        ) : null}
        {appsFilter !== "updatable" && StandaloneAppsSection ? (
          <StandaloneAppsSection searchQuery={searchQuery} />
        ) : null}
        {workbenchPackageError ? (
          <div
            role="alert"
            className="mb-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-ui text-muted-foreground"
          >
            {hub.apps.statusUnread(workbenchPackageError)}
            <Button
              size="sm"
              variant="link"
              disabled={workbenchPackageLoading}
              onClick={onRefetchWorkbenchPackages}
            >
              {hub.apps.retry}
            </Button>
          </div>
        ) : null}
        <HubWorkbenchSection
          rows={filteredWorkbenchRows}
          bundledApps={filteredBundledAppRows}
          heading={hub.apps.heading}
          builtInLabel={hub.apps.builtIn}
          updateBadgeLabel={hub.apps.updateBadge}
          canManage={canManageWorkbenches}
          workbenchPackageLoading={workbenchPackageLoading}
          workbenchPackageError={workbenchPackageError}
          pluginCopy={pluginCopy}
          onNavigate={onNavigateRoute}
          onToggleSidebar={onToggleSidebar}
          onMutate={(app, operation) => onMutateWorkbench(app, operation)}
          onRestore={(app) => onSetRestoreWorkbenchApp(app)}
          onUninstall={(app) => {
            onSetUninstallDataPolicy("keep");
            onSetUninstallWorkbenchApp(app);
          }}
          onBundledPluginAction={onBundledPluginAction}
        />
        {!hasAnyApplicationMatch &&
        (normalizedSearch || appsFilter !== "all") ? (
          <div
            data-testid="hub-apps-empty-state"
            className="rounded-lg border border-dashed border-border/80 bg-muted/20 px-4 py-6 text-center text-sm text-muted-foreground"
          >
            <p>
              {normalizedSearch
                ? hub.apps.noMatchAny(searchQuery)
                : appsFilter === "updatable"
                  ? hub.apps.noUpdates
                  : hub.apps.noInstalled}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {normalizedSearch ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onNavigateSection("engines", { preserveSearch: true })
                    }
                  >
                    {hub.apps.searchInEngines(searchQuery)}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onNavigateSection("plugins", { preserveSearch: true })
                    }
                  >
                    {hub.apps.searchInPlugins(searchQuery)}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onNavigateSection("skills", { preserveSearch: true })
                    }
                  >
                    {hub.apps.searchInSkills(searchQuery)}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={onClearSearch}>
                    {hub.apps.clearSearch}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onAppsFilterChange("all")}
                >
                  {hub.apps.filterAll}
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </section>

      <RestoreWorkbenchDialog
        appName={restoreWorkbenchApp?.name ?? ""}
        open={Boolean(restoreWorkbenchApp)}
        onClose={() => onSetRestoreWorkbenchApp(null)}
        onFreshInstall={() => {
          if (restoreWorkbenchApp)
            onMutateWorkbench(restoreWorkbenchApp, "install");
        }}
        onRestore={() => {
          if (!restoreWorkbenchApp?.packageId) return;
          const recovery = workbenchPackageStatuses.get(
            restoreWorkbenchApp.packageId,
          )?.recoveries?.[0];
          onMutateWorkbench(restoreWorkbenchApp, "install", {
            restoreData: true,
            recoveryId: recovery?.recovery_id,
          });
        }}
      />
      <UninstallWorkbenchDialog
        appName={uninstallWorkbenchApp?.name ?? ""}
        open={Boolean(uninstallWorkbenchApp)}
        policy={uninstallDataPolicy}
        busy={
          !uninstallWorkbenchApp ||
          Boolean(
            uninstallWorkbenchApp.packageId &&
            workbenchPackageMutating.has(uninstallWorkbenchApp.packageId),
          )
        }
        onPolicyChange={onSetUninstallDataPolicy}
        onClose={() => onSetUninstallWorkbenchApp(null)}
        onConfirm={() => {
          if (!uninstallWorkbenchApp) return;
          onMutateWorkbench(uninstallWorkbenchApp, "uninstall", {
            dataPolicy: uninstallDataPolicy,
          });
        }}
      />
    </>
  );
}
