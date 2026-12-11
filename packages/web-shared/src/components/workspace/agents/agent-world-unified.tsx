import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SearchIcon, XIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { CloudSkillsPanel } from "@/components/store/cloud-skills-panel";
import { Input } from "@/components/ui/input";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEchoDesktopWindowChrome } from "@/components/workspace/embedded-window-bridge";
import { useActiveAgentId } from "@/core/agents/active";
import { listAgents as listLocalAgents } from "@/core/agents/api";
import {
  DEFAULT_PRIMARY_AGENT_ID,
  isPrimaryPersonaAgentId,
} from "@/core/agents/persona-policy";
import type { AgentWorldAgent } from "@/core/agents/types";
import { waitForBackendAvailability } from "@/core/backend/readiness";
import { useCustomAcpEngines } from "@/core/engines/acp-api";
import { useEngines } from "@/core/engines/api";
import { emitAgentChanged } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import { creationCopy } from "@/core/i18n/locales/asset-creation";
import { hubCopy } from "@/core/i18n/locales/hub";
import { pluginStoreCopy } from "@/core/i18n/locales/plugin-store";
import {
  setModuleEnabled,
  useEnabledModuleIds,
} from "@/core/modules/enabled-modules";
import { agentCreationRoute } from "@/core/agents/creation-route";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { cn } from "@/lib/utils";

import { localAgentToWorldAgent } from "./agent-world-data";
import {
  dedupeAgentWorldAgents,
  resolveHudAgent,
} from "./agent-world-identity";
import { AgentWorldPluginsTab } from "./agent-world-plugins-tab";
import { matchesCustomAcpFilter } from "./custom-acp-engines-section";
import { matchesEngineStatusFilter } from "./engine-store-section";
import { HubApplicationsTab } from "./hub-applications-tab";
import type { HubAppStatusFilter } from "./hub-apps-filter-bar";
import { HubEnginesTab } from "./hub-engines-tab";
import {
  HIDDEN_LOCAL_AGENT_IDS,
  LOCAL_LIBRARY_INSTALLED_ONLY,
  resolveHubMarketRoute,
  resolveHubOrgRedirect,
  type HubMarketSection,
} from "./hub-routes";
import { useHubApplications } from "./use-hub-applications";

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

export function AgentWorldUnified() {
  const { t, locale } = useI18n();
  const hub = hubCopy(locale);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const echoDesktopOwnsChrome = useEchoDesktopWindowChrome();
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
  const enginesQuery = useEngines(!hudOnly && !orgRedirectTarget);
  const pluginCopy = useMemo(() => pluginStoreCopy(locale), [locale]);
  const normalizedSearch = searchQuery.trim().toLowerCase();

  const appsState = useHubApplications({
    enabled: !hudOnly && !orgRedirectTarget && activeMarket === "applications",
    activeAgentId,
    enabledModuleIdSet,
    locale,
    hub,
    pluginCopy,
    normalizedSearch,
    appsFilter,
  });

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
        {
          pathname: location.pathname,
          search: params.toString(),
          hash: location.hash,
        },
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

  const engineItems = useMemo(
    () => enginesQuery.data?.engines ?? [],
    [enginesQuery.data?.engines],
  );
  const customAcpQuery = useCustomAcpEngines();
  const customAcpItems = useMemo(
    () => customAcpQuery.data?.engines ?? [],
    [customAcpQuery.data?.engines],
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
                    {appsState.workbenchUpdateCount > 0 ? (
                      <span
                        data-testid="hub-apps-update-badge"
                        className="inline-flex min-w-4 items-center justify-center rounded-full bg-primary/15 px-1.5 text-micro font-semibold leading-4 text-primary"
                      >
                        {appsState.workbenchUpdateCount}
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
              <HubApplicationsTab
                hub={hub}
                pluginCopy={pluginCopy}
                appsFilter={appsFilter}
                appsFilterCounts={appsState.appsFilterCounts}
                searchQuery={searchQuery}
                normalizedSearch={normalizedSearch}
                filteredWorkbenchRows={appsState.filteredWorkbenchRows}
                filteredBundledAppRows={appsState.filteredBundledAppRows}
                hasAnyApplicationMatch={appsState.hasAnyApplicationMatch}
                canManageWorkbenches={appsState.canManageWorkbenches}
                workbenchPackageLoading={appsState.workbenchPackageLoading}
                workbenchPackageError={appsState.workbenchPackageError}
                workbenchPackageMutating={appsState.workbenchPackageMutating}
                workbenchPackageStatuses={appsState.workbenchPackageStatuses}
                restoreWorkbenchApp={appsState.restoreWorkbenchApp}
                uninstallWorkbenchApp={appsState.uninstallWorkbenchApp}
                uninstallDataPolicy={appsState.uninstallDataPolicy}
                onAppsFilterChange={setAppsFilter}
                onClearSearch={() => setSearchQuery("")}
                onNavigateSection={navigateToHubSection}
                onNavigateRoute={(route) =>
                  void navigate(
                    preserveWorkbenchPresentation(route, location.search),
                  )
                }
                onToggleSidebar={(moduleId, next) =>
                  setModuleEnabled(moduleId, next, activeAgentId)
                }
                onMutateWorkbench={(app, operation, options) =>
                  void appsState.mutateWorkbenchPackage(app, operation, options)
                }
                onRefetchWorkbenchPackages={() =>
                  void appsState.refetchWorkbenchPackages()
                }
                onSetRestoreWorkbenchApp={appsState.setRestoreWorkbenchApp}
                onSetUninstallWorkbenchApp={appsState.setUninstallWorkbenchApp}
                onSetUninstallDataPolicy={appsState.setUninstallDataPolicy}
                onBundledPluginAction={(pluginId, action) =>
                  appsState.bundledAppMutation.mutate({ id: pluginId, action })
                }
              />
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
    </div>
  );
}
