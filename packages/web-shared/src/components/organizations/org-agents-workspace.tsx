import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  BotIcon,
  ChevronDownIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

import { WorkBuddyCloudStorePanel } from "@/components/store/workbuddy-cloud-store-panel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { A2AAgentsPanel } from "@/components/workspace/a2a-agents-panel";
import { AgentsTab } from "@/components/workspace/agents/agents-tab";
import { localAgentToWorldAgent } from "@/components/workspace/agents/agent-world-data";
import { dedupeAgentWorldAgents } from "@/components/workspace/agents/agent-world-identity";
import {
  HIDDEN_LOCAL_AGENT_IDS,
  LOCAL_LIBRARY_INSTALLED_ONLY,
} from "@/components/workspace/agents/hub-routes";
import { SmartTeamDialog } from "@/components/workspace/agents/smart-team-dialog";
import { listAgents as listLocalAgents } from "@/core/agents/api";
import { agentCreationRoute } from "@/core/agents/creation-route";
import { isPrimaryPersonaAgentId } from "@/core/agents/persona-policy";
import type { AgentWorldAgent } from "@/core/agents/types";
import { waitForBackendAvailability } from "@/core/backend/readiness";
import { emitAgentChanged } from "@/core/events";
import { useI18n } from "@/core/i18n/hooks";
import { hubCopy } from "@/core/i18n/locales/hub";
import type { OrgCopy } from "@/core/organizations/copy";
import { swallow } from "@/core/utils/log";

const AgentRoleProfileDialog = lazy(() =>
  import("@/components/workspace/agents/agent-role-profile-dialog").then(
    (module) => ({ default: module.AgentRoleProfileDialog }),
  ),
);

export function OrgAgentsWorkspace({
  copy,
  initialRemoteOpen = false,
  onRemoteClose,
}: {
  copy: OrgCopy;
  initialRemoteOpen?: boolean;
  onRemoteClose?: () => void;
}) {
  const { locale } = useI18n();
  const hub = hubCopy(locale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [searchQuery, setSearchQuery] = useState("");
  const [agents, setAgents] = useState<AgentWorldAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<AgentWorldAgent | null>(
    null,
  );
  const [smartTeamOpen, setSmartTeamOpen] = useState(false);
  const [remoteAgentsOpen, setRemoteAgentsOpen] = useState(initialRemoteOpen);

  useEffect(() => {
    if (initialRemoteOpen) {
      setRemoteAgentsOpen(true);
    }
  }, [initialRemoteOpen]);

  const handleRemoteOpenChange = useCallback(
    (nextOpen: boolean) => {
      setRemoteAgentsOpen(nextOpen);
      if (!nextOpen) {
        onRemoteClose?.();
      }
    },
    [onRemoteClose],
  );

  useEffect(() => {
    if (!remoteAgentsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        handleRemoteOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRemoteOpenChange, remoteAgentsOpen]);

  const fetchAgents = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      await waitForBackendAvailability();
      const localAgents = await listLocalAgents();
      setAgents(localAgents.map(localAgentToWorldAgent));
    } catch (e) {
      swallow(e);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAgents();
  }, [fetchAgents]);

  const dedupedAgents = useMemo(() => {
    const visibleAgents = agents.filter(
      (agent) =>
        !HIDDEN_LOCAL_AGENT_IDS.has(agent.id) &&
        !/^(?:local_|registry_local_)/.test(agent.name),
    );
    const deduped = dedupeAgentWorldAgents(visibleAgents);
    const scoped = LOCAL_LIBRARY_INSTALLED_ONLY
      ? deduped.filter((a) => a.is_installed)
      : deduped;
    return scoped.filter((agent) => isPrimaryPersonaAgentId(agent.name));
  }, [agents]);

  const handleInstallChange = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["agents"] });
    void fetchAgents();
  }, [fetchAgents, queryClient]);

  const handleSwitchAgent = useCallback((agent: AgentWorldAgent) => {
    setSelectedAgent(agent);
    if (isPrimaryPersonaAgentId(agent.name)) {
      emitAgentChanged(agent.name);
    }
  }, []);

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-xl font-semibold">{copy.aiMembers}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {copy.agentsDirectoryHint}
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/60 pb-4">
        <div className="relative w-full sm:max-w-[320px]">
          <SearchIcon className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            name="org-agents-search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-testid="agents-search-input"
            aria-label={hub.search.agents}
            placeholder={hub.search.agents}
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
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 text-ui text-muted-foreground"
            onClick={() => setRemoteAgentsOpen(true)}
          >
            {hub.agents.connectExternal}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 rounded-md border-primary/20 bg-primary/5 px-2.5 text-ui text-primary shadow-none hover:bg-primary/10"
            onClick={() => setSmartTeamOpen(true)}
          >
            <SparklesIcon className="mr-1.5 size-3.5" />
            {hub.agents.smartTeam}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 shrink-0 rounded-md px-2.5 text-ui text-muted-foreground shadow-none"
              >
                {hub.agents.add}
                <ChevronDownIcon className="ml-1 size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                onSelect={() => void navigate(agentCreationRoute())}
              >
                <BotIcon className="size-4" />
                {hub.agents.createMember}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <AgentsTab
        agents={dedupedAgents}
        filteredAgents={dedupedAgents}
        loading={loading}
        loadError={loadError}
        activeCategory="all"
        onCategoryChange={() => undefined}
        onSelectAgent={setSelectedAgent}
        onInstallChange={handleInstallChange}
        onRetry={() => void fetchAgents()}
        onCreateAgent={() => void navigate(agentCreationRoute())}
        showManagementActions={false}
        sceneOnly
      />

      <Dialog open={remoteAgentsOpen} onOpenChange={handleRemoteOpenChange}>
        <DialogContent
          className="flex max-h-[85vh] flex-col sm:max-w-3xl"
          onEscapeKeyDown={() => handleRemoteOpenChange(false)}
        >
          <DialogHeader>
            <DialogTitle>{hub.agents.externalTitle}</DialogTitle>
            <DialogDescription>
              {hub.agents.externalDescription}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
            <A2AAgentsPanel className="rounded-xl border border-border-subtle" />
          </div>
        </DialogContent>
      </Dialog>

      <SmartTeamDialog
        open={smartTeamOpen}
        onOpenChange={setSmartTeamOpen}
        agents={dedupedAgents}
        onInstallChange={handleInstallChange}
      />

      <section
        aria-labelledby="remote-role-directory-title"
        className="mt-5 border-t border-border-subtle pt-4"
      >
        <div className="mb-3">
          <h3
            id="remote-role-directory-title"
            className="text-sm font-semibold text-foreground"
          >
            {hub.agents.directory}
          </h3>
        </div>
        <WorkBuddyCloudStorePanel
          digitalEmployeesOnly
          embedded
          showTypeFilter={false}
          showTeamFilter
          searchQuery={searchQuery}
          onInstalled={() => handleInstallChange()}
          onLocalRemoved={handleInstallChange}
          onSelectLocalAgent={(agent) =>
            setSelectedAgent(localAgentToWorldAgent(agent))
          }
        />
      </section>

      {selectedAgent ? (
        <Suspense fallback={null}>
          <AgentRoleProfileDialog
            agent={selectedAgent}
            agents={dedupedAgents}
            open
            onInstallChange={handleInstallChange}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) {
                setSelectedAgent(null);
              }
            }}
            onSelectAgent={handleSwitchAgent}
            onCreateAgent={() => void navigate(agentCreationRoute())}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
