import { CreateAssetButton } from "@/components/store/create-asset-button";
import { PersonalAppsPanel } from "@/components/store/personal-apps-panel";
import { usePersonalApps } from "@/components/store/use-personal-apps";
import { creationCopy } from "@/core/i18n/locales/asset-creation";
import { agentCreationRoute } from "@/core/agents/creation-route";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SearchIcon, XIcon } from "lucide-react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEchoDesktopWindowChrome } from "@/components/workspace/embedded-window-bridge";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { getHubStandaloneAppsSection } from "@/core/workspace/host-extensions";
import { useActiveAgentId } from "@/core/agents/active";
import { useEngines } from "@/core/engines/api";
import { emitAgentChanged } from "@/core/events";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { serviceErrorMessage } from "@/core/utils/service-error";
import { useI18n } from "@/core/i18n/hooks";
import {
  hubChangeLifecycle,
  type HubLifecycleAction,
} from "@/core/plugins/api";
import { useHubPlugins } from "@/core/plugins/hooks";
import { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import { KNOWLEDGE_STATUS_QUERY_KEY } from "@/core/storage/use-knowledge-status";
import { STORAGE_SNAPSHOT_QUERY_KEY } from "@/core/storage/use-storage-snapshot";
import {
  installCloudPlugin,
  rollbackCloudPlugin,
  setCloudPluginEnabled,
  uninstallCloudPlugin,
} from "@/core/agents/agent-world-api";
import { listAgents as listLocalAgents } from "@/core/agents/api";
import { waitForBackendAvailability } from "@/core/backend/readiness";
import type { AgentWorldAgent } from "@/core/agents/types";
import {
  DEFAULT_PRIMARY_AGENT_ID,
  isPrimaryPersonaAgentId,
} from "@/core/agents/persona-policy";
import {
  setModuleEnabled,
  setModuleAvailable,
  useEnabledModuleIds,
} from "@/core/modules/enabled-modules";
import { useWorkbenchPackages } from "@/core/workbench/use-workbench-packages";
import type { WorkbenchBuiltinApp } from "@/core/workbench/apps";
import {
  useCanManageWorkbenches,
  workbenchActionErrorMessage,
} from "@/core/workbench/workbench-permissions";
import { CloudSkillsPanel } from "@/components/store/cloud-skills-panel";
import {
  RestoreWorkbenchDialog,
  UninstallWorkbenchDialog,
} from "./workbench-app-dialogs";
import { useCustomAcpEngines } from "@/core/engines/acp-api";
import { hubCopy } from "@/core/i18n/locales/hub";
import { matchesCustomAcpFilter } from "./custom-acp-engines-section";
import { matchesEngineStatusFilter } from "./engine-store-section";
import { HubEnginesTab } from "./hub-engines-tab";
import {
  HubAppsFilterBar,
  type HubAppStatusFilter,
} from "./hub-apps-filter-bar";
import { AgentWorldPluginsTab } from "./agent-world-plugins-tab";
import {
  buildWorkbenchRows,
  HubWorkbenchSection,
  type HubBundledPluginAppRow,
} from "./hub-workbench-section";
import {
  HUB_APPLICATION_PLUGIN_IDS,
  pluginStatus,
  pluginTitle,
} from "./plugin-store-section";
import { localAgentToWorldAgent } from "./agent-world-data";
import {
  resolveHudAgent,
  dedupeAgentWorldAgents,
} from "./agent-world-identity";
import {
  LOCAL_LIBRARY_INSTALLED_ONLY,
  HIDDEN_LOCAL_AGENT_IDS,
  resolveHubMarketRoute,
  resolveHubOrgRedirect,
} from "./hub-routes";
import type { HubMarketSection } from "./hub-routes";

export {
  agentWorldIdentityKey,
  resolveHudAgent,
  dedupeAgentWorldAgents,
} from "./agent-world-identity";
export { AgentsTab } from "./agents-tab";
export {
  resolveHubMarketRoute,
  resolveHubOrgRedirect,
  resolveHubTalentView,
} from "./hub-routes";
export type {
  HubMarketSection,
  HubApplicationView,
  HubTalentView,
} from "./hub-routes";
/* Implementation note. */

const AgentRoleProfileDialog = lazy(() =>
  import("./agent-role-profile-dialog").then((module) => ({
    default: module.AgentRoleProfileDialog,
  })),
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// Types + data + helpers extracted to agent-world-data.ts

export function AgentWorldUnified() {
  const { t, locale } = useI18n();
  const hub = hubCopy(locale);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const echoDesktopOwnsChrome = useEchoDesktopWindowChrome();
  const StandaloneAppsSection = getHubStandaloneAppsSection();
  const activeAgentId = useActiveAgentId() ?? DEFAULT_PRIMARY_AGENT_ID;
  const enabledModuleIds = useEnabledModuleIds(activeAgentId);
  const enabledModuleIdSet = useMemo(
    () => new Set(enabledModuleIds),
    [enabledModuleIds],
  );

  // State
  const [searchQuery, setSearchQuery] = useState("");
  const [appsFilter, setAppsFilter] = useState<HubAppStatusFilter>("all");
  const [enginesFilter, setEnginesFilter] = useState<HubAppStatusFilter>("all");
  const marketRoute = useMemo(
    () => resolveHubMarketRoute(location.search),
    [location.search],
  );
  const pluginDirectoryView =
    marketRoute.applicationView === "featured" ||
    marketRoute.applicationView === "installed"
      ? marketRoute.applicationView
      : "all";
  const [activeMarket, setActiveMarket] = useState<HubMarketSection>(
    () => marketRoute.section,
  );
  const hudOnly = new URLSearchParams(location.search).get("hud") === "1";
  const orgRedirectTarget = hudOnly
    ? null
    : resolveHubOrgRedirect(location.search);
  const requestedAgentName =
    new URLSearchParams(location.search).get("agent")?.trim() || "";
  const requestedPluginId =
    new URLSearchParams(location.search).get("plugin")?.trim() || null;

  // Data
  const hudRoster = useQuery({
    queryKey: ["agents", { includeVisuals: true }],
    enabled: hudOnly,
    queryFn: async ({ signal }) => {
      await waitForBackendAvailability();
      return listLocalAgents({ includeVisuals: true, signal });
    },
  });
  const agents = useMemo(
    () => (hudRoster.data ?? []).map(localAgentToWorldAgent),
    [hudRoster.data],
  );
  const {
    installedSet: installedWorkbenchPackages,
    packageStatuses: workbenchPackageStatuses,
    runtimeStatuses: runtimeWorkbenchStatuses,
    isLoading: workbenchPackageLoading,
    error: workbenchPackageQueryError,
    refetch: refetchWorkbenchPackages,
    invalidate: invalidateWorkbenchPackages,
  } = useWorkbenchPackages(
    !hudOnly && !orgRedirectTarget && activeMarket === "applications",
  );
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
  const canManageWorkbenches = useCanManageWorkbenches();
  const enginesQuery = useEngines(!hudOnly && !orgRedirectTarget);
  const personalAppsQuery = usePersonalApps(
    !hudOnly && !orgRedirectTarget && activeMarket === "applications",
  );
  const pluginCopy = useMemo(() => pluginStoreCopy(locale), [locale]);
  const hubPluginsQuery = useHubPlugins({
    enabled: !hudOnly && !orgRedirectTarget && activeMarket === "applications",
  });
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
      if (!app.cloudId || !app.packageId) return;
      setWorkbenchPackageMutating((current) =>
        new Set(current).add(app.packageId as string),
      );
      try {
        if (operation === "install") {
          const wasInstalled = installedWorkbenchPackages.has(app.packageId);
          const result = await installCloudPlugin(app.cloudId, {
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
          const result = await uninstallCloudPlugin(app.cloudId, {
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
          const packageStatus = workbenchPackageStatuses.get(app.packageId);
          const result = await rollbackCloudPlugin(
            app.cloudId,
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
          const enabled = operation === "enable";
          await setCloudPluginEnabled(app.cloudId, enabled);
          setModuleAvailable(app.moduleId, enabled);
          if (enabled) setModuleEnabled(app.moduleId, true, activeAgentId);
          toast.success(
            enabled ? hub.apps.enabled(app.name) : hub.apps.disabled(app.name),
          );
        }
        await invalidateWorkbenchPackages();
      } catch (error) {
        toast.error(workbenchActionErrorMessage(error));
      } finally {
        setWorkbenchPackageMutating((current) => {
          const next = new Set(current);
          next.delete(app.packageId as string);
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

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const nextRoute = resolveHubMarketRoute(location.search);
    setActiveMarket(nextRoute.section);
    if (
      ["opencode", "opencode-zen", "opencode-go"].includes(
        params.get("connect") || "",
      )
    ) {
      setActiveMarket("applications");
      setSearchQuery("OpenCode");
    }
  }, [location.search]);

  // Filter agents
  const allDedupedAgents = useMemo(() => {
    // Hub shows Echo's own user-facing roles only.
    const visibleAgents = agents.filter(
      (agent) =>
        !HIDDEN_LOCAL_AGENT_IDS.has(agent.id) &&
        !/^(?:local_|registry_local_)/.test(agent.name),
    );
    const deduped = dedupeAgentWorldAgents(visibleAgents);
    return LOCAL_LIBRARY_INSTALLED_ONLY
      ? deduped.filter((a) => a.is_installed)
      : deduped;
  }, [agents]);

  // Only fixed primary personas own a HUD and a standalone conversation.
  // Every other role is an on-demand collaborator and belongs in the cloud
  // directory, regardless of whether it has already been downloaded.
  const dedupedAgents = useMemo(
    () =>
      allDedupedAgents.filter((agent) => isPrimaryPersonaAgentId(agent.name)),
    [allDedupedAgents],
  );
  const selectedAgent = useMemo(() => {
    if (!hudOnly) return null;
    if (requestedAgentName) {
      return resolveHudAgent(agents, dedupedAgents, requestedAgentName);
    }
    return (
      resolveHudAgent(agents, dedupedAgents, activeAgentId) ??
      dedupedAgents[0] ??
      null
    );
  }, [activeAgentId, agents, dedupedAgents, hudOnly, requestedAgentName]);

  const handleSwitchAgent = useCallback(
    (agent: AgentWorldAgent) => {
      const params = new URLSearchParams(location.search);
      params.set("agent", agent.name);
      void navigate(
        { pathname: location.pathname, search: params.toString(), hash: location.hash },
        { replace: true, state: location.state },
      );
      if (isPrimaryPersonaAgentId(agent.name)) {
        emitAgentChanged(agent.name);
      }
    },
    [location, navigate],
  );

  const handleInstallChange = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["agents"] });
  }, [queryClient]);

  const chatRouteForAgent = useCallback((agent: AgentWorldAgent | null) => {
    return taskWorkspaceRoute({ agentId: agent?.name });
  }, []);

  const navigateToHubSection = useCallback(
    (
      section: HubMarketSection,
      options: { preserveSearch?: boolean } = {},
    ) => {
      if (!options.preserveSearch) {
        setSearchQuery("");
      }
      const params = new URLSearchParams(location.search);
      params.delete("tab");
      params.delete("talent");
      params.delete("installed");
      params.delete("view");
      params.delete("plugin");
      if (section === "applications") params.set("tab", "applications");
      if (section === "engines") params.set("tab", "engines");
      if (section === "plugins") {
        params.set("tab", "plugins");
        params.set("view", "featured");
      }
      if (section === "skills") params.set("tab", "skills");
      const query = params.toString();
      void navigate(
        preserveWorkbenchPresentation(
          `/workspace/agents${query ? `?${query}` : ""}`,
          location.search,
        ),
        { replace: true },
      );
    },
    [location.search, navigate],
  );

  const navigateToApplicationView = useCallback(
    (view: "featured" | "all" | "installed" | "remote") => {
      const params = new URLSearchParams(location.search);
      params.set("tab", "plugins");
      params.set("view", view);
      params.delete("connect");
      params.delete("plugin");
      const query = params.toString();
      void navigate(
        preserveWorkbenchPresentation(
          `/workspace/agents${query ? `?${query}` : ""}`,
          location.search,
        ),
        { replace: true },
      );
    },
    [location.search, navigate],
  );

  const clearRequestedPlugin = useCallback(() => {
    const params = new URLSearchParams(location.search);
    if (!params.has("plugin")) return;
    params.delete("plugin");
    const query = params.toString();
    void navigate(`/workspace/agents${query ? `?${query}` : ""}`, {
      replace: true,
    });
  }, [location.search, navigate]);

  const normalizedSearch = searchQuery.trim().toLowerCase();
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
  const engineItems = useMemo(
    () => enginesQuery.data?.engines ?? [],
    [enginesQuery.data?.engines],
  );
  const customAcpQuery = useCustomAcpEngines();
  const customAcpItems = useMemo(
    () => customAcpQuery.data?.engines ?? [],
    [customAcpQuery.data?.engines],
  );
  const personalAppsCount = useMemo(() => {
    const latest = new Set<string>();
    let count = 0;
    for (const item of personalAppsQuery.data?.apps ?? []) {
      if (item.app?.schema !== "echo.app.v1" || latest.has(item.app.id)) continue;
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
  const engineUpdateCount = engineItems.filter((engine) =>
    matchesEngineStatusFilter(engine, "updatable"),
  ).length;
  const engineFilterCounts = {
    all: engineItems.length + customAcpItems.length,
    installed:
      engineItems.filter((engine) =>
        matchesEngineStatusFilter(engine, "installed"),
      ).length + customAcpItems.filter((engine) => engine.enabled).length,
    updatable: engineUpdateCount,
  };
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
  const filteredEnginesCount =
    engineItems.filter(
      (engine) =>
        matchesEngineStatusFilter(engine, enginesFilter) &&
        (!normalizedSearch ||
          `${engine.id} ${engine.name}`
            .toLowerCase()
            .includes(normalizedSearch)),
    ).length +
    customAcpItems.filter((engine) =>
      matchesCustomAcpFilter(engine, enginesFilter, normalizedSearch),
    ).length;
  const hasAnyApplicationMatch =
    filteredWorkbenchRows.length > 0 ||
    filteredBundledAppRows.length > 0 ||
    (appsFilter !== "updatable" && personalAppsCount > 0);

  const searchPlaceholder =
    activeMarket === "skills"
      ? hub.search.skills
      : activeMarket === "plugins"
        ? hub.search.plugins
        : activeMarket === "engines"
          ? hub.search.engines
          : hub.search.applications;

  if (orgRedirectTarget) {
    return (
      <Navigate
        to={preserveWorkbenchPresentation(orgRedirectTarget, location.search)}
        replace
      />
    );
  }

  return (
    <div className="relative flex size-full flex-col px-2 pb-2 pt-[calc(0.5rem+var(--window-titlebar-reserve,0px))] md:px-3">
      {!hudOnly ? (
        <div
          className={cn(
            "-mx-2 -mt-2 flex h-12 shrink-0 items-center gap-2 border-b border-border-subtle bg-background/95 px-2 md:hidden",
            echoDesktopOwnsChrome && "pl-16",
          )}
        >
          <SidebarTrigger
            className="size-9 shrink-0"
            aria-label={t.common.openSidebarMenu}
            title={t.common.openSidebarMenu}
          />
          <h1 className="min-w-0 truncate text-sm font-semibold">
            {t.agentWorldUnified.pageTitle}
          </h1>
        </div>
      ) : null}
      {/* Main Content */}
      {!hudOnly && (
        <div className="relative flex-1 overflow-y-auto px-3 pb-36 md:px-5">
          <Tabs
            className="pt-4 md:pt-5"
            value={activeMarket}
            onValueChange={(value) =>
              navigateToHubSection(value as HubMarketSection)
            }
          >
            <header
              data-testid="hub-market-navigation"
              className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3"
            >
              <h1 className="sr-only">HUB</h1>
              <div className="relative max-w-full after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-7 after:bg-gradient-to-l after:from-background after:to-transparent md:after:hidden">
                <TabsList
                  variant="line"
                  className="mb-0 w-fit justify-start gap-1 overflow-x-auto pr-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:pr-0"
                >
                  <TabsTrigger
                    value="applications"
                    className="h-9 gap-1.5 px-3 text-ui"
                  >
                    <span>{hub.tabs.applications}</span>
                    {workbenchUpdateCount > 0 ? (
                      <span
                        data-testid="hub-apps-update-badge"
                        className="inline-flex min-w-4 items-center justify-center rounded-full bg-primary/15 px-1.5 text-micro font-semibold leading-4 text-primary"
                      >
                        {workbenchUpdateCount}
                      </span>
                    ) : null}
                  </TabsTrigger>
                  <TabsTrigger
                    value="engines"
                    className="h-9 gap-1.5 px-3 text-ui"
                  >
                    <span>{hub.tabs.engines}</span>
                    {engineUpdateCount > 0 ? (
                      <span
                        data-testid="hub-engines-update-badge"
                        className="inline-flex min-w-4 items-center justify-center rounded-full bg-primary/15 px-1.5 text-micro font-semibold leading-4 text-primary"
                      >
                        {engineUpdateCount}
                      </span>
                    ) : null}
                  </TabsTrigger>
                  <TabsTrigger value="plugins" className="h-9 px-3 text-ui">
                    {creationCopy(locale).plugins}
                  </TabsTrigger>
                  <TabsTrigger value="skills" className="h-9 px-3 text-ui">
                    {hub.tabs.skills}
                  </TabsTrigger>
                </TabsList>
              </div>
              <div className="relative w-full sm:max-w-[320px]">
                <SearchIcon className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  // Autofill guard: a bare text input gets the saved account
                  // auto-filled by the browser, which then filters by it.
                  type="search"
                  name="echo-agents-search"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-testid="agents-search-input"
                  aria-label={searchPlaceholder}
                  placeholder={searchPlaceholder}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-9 rounded-lg border-border-default bg-card pl-8 pr-9 text-ui shadow-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label={hub.search.clear}
                    onClick={() => setSearchQuery("")}
                    className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </div>
            </header>

            <TabsContent value="applications" className="mt-0 space-y-4">
              <section aria-labelledby="application-library-title">
                <h2 id="application-library-title" className="sr-only">
                  {hub.apps.center}
                </h2>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <HubAppsFilterBar
                    value={appsFilter}
                    counts={appsFilterCounts}
                    copy={hub.apps}
                    onChange={setAppsFilter}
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
                      onClick={() => void refetchWorkbenchPackages()}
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
                  onNavigate={(route) =>
                    void navigate(
                      preserveWorkbenchPresentation(route, location.search),
                    )
                  }
                  onToggleSidebar={(moduleId, next) =>
                    setModuleEnabled(moduleId, next, activeAgentId)
                  }
                  onMutate={(app, operation) =>
                    void mutateWorkbenchPackage(app, operation)
                  }
                  onRestore={(app) => setRestoreWorkbenchApp(app)}
                  onUninstall={(app) => {
                    setUninstallDataPolicy("keep");
                    setUninstallWorkbenchApp(app);
                  }}
                  onBundledPluginAction={(pluginId, action) =>
                    bundledAppMutation.mutate({ id: pluginId, action })
                  }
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
                              navigateToHubSection("engines", {
                                preserveSearch: true,
                              })
                            }
                          >
                            {hub.apps.searchInEngines(searchQuery)}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              navigateToHubSection("plugins", {
                                preserveSearch: true,
                              })
                            }
                          >
                            {hub.apps.searchInPlugins(searchQuery)}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              navigateToHubSection("skills", {
                                preserveSearch: true,
                              })
                            }
                          >
                            {hub.apps.searchInSkills(searchQuery)}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setSearchQuery("")}
                          >
                            {hub.apps.clearSearch}
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setAppsFilter("all")}
                        >
                          {hub.apps.filterAll}
                        </Button>
                      )}
                    </div>
                  </div>
                ) : null}
              </section>
            </TabsContent>

            <TabsContent value="engines" className="mt-0">
              <HubEnginesTab
                copy={hub}
                enginesFilter={enginesFilter}
                filterCounts={engineFilterCounts}
                searchQuery={searchQuery}
                hasAnyEngineMatch={filteredEnginesCount > 0}
                onFilterChange={setEnginesFilter}
                onNavigateSection={navigateToHubSection}
                onClearSearch={() => setSearchQuery("")}
              />
            </TabsContent>

            <TabsContent value="plugins" className="mt-0">
              <AgentWorldPluginsTab
                copy={hub.plugins}
                view={pluginDirectoryView}
                activeView={marketRoute.applicationView}
                searchQuery={searchQuery}
                initialInspectPluginId={requestedPluginId}
                onDismissInitialPlugin={clearRequestedPlugin}
                onViewChange={navigateToApplicationView}
              />
            </TabsContent>

            <TabsContent value="skills" className="mt-0">
              <section aria-labelledby="skills-library-title">
                <h2 id="skills-library-title" className="sr-only">
                  {hub.tabs.skills}
                </h2>
                <CloudSkillsPanel
                  searchQuery={searchQuery}
                  onClearSearch={() => setSearchQuery("")}
                />
              </section>
            </TabsContent>
          </Tabs>
        </div>
      )}

      {selectedAgent ? (
        <Suspense fallback={null}>
          <AgentRoleProfileDialog
            agent={selectedAgent}
            agents={dedupedAgents}
            open
            onInstallChange={handleInstallChange}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) {
                void navigate(chatRouteForAgent(selectedAgent));
              }
            }}
            onSelectAgent={handleSwitchAgent}
            onCreateAgent={() =>
              navigate(
                preserveWorkbenchPresentation(
                  agentCreationRoute({ returnTo: "hud" }),
                  location.search,
                ),
              )
            }
          />
        </Suspense>
      ) : null}

      <RestoreWorkbenchDialog
        appName={restoreWorkbenchApp?.name ?? ""}
        open={Boolean(restoreWorkbenchApp)}
        onClose={() => setRestoreWorkbenchApp(null)}
        onFreshInstall={() => {
          if (restoreWorkbenchApp)
            void mutateWorkbenchPackage(restoreWorkbenchApp, "install");
        }}
        onRestore={() => {
          if (!restoreWorkbenchApp?.packageId) return;
          const recovery = workbenchPackageStatuses.get(
            restoreWorkbenchApp.packageId,
          )?.recoveries?.[0];
          void mutateWorkbenchPackage(restoreWorkbenchApp, "install", {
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
        onPolicyChange={setUninstallDataPolicy}
        onClose={() => setUninstallWorkbenchApp(null)}
        onConfirm={() => {
          if (!uninstallWorkbenchApp) return;
          void mutateWorkbenchPackage(uninstallWorkbenchApp, "uninstall", {
            dataPolicy: uninstallDataPolicy,
          });
        }}
      />
    </div>
  );
}
