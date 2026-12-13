import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '@/core/i18n/hooks';
import { ROLE_CATALOG_COPY } from '@/core/i18n/locales/role-catalog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { AgentAvatar } from '@/components/workspace/agent-avatar';
import type { Agent } from '@/core/agents';
import type { CloudExpertAgent } from '@/core/agents/agent-world-api';
import { deleteAgent } from '@/core/agents/api';
import { useAgents } from '@/core/agents/hooks';
import { mergeProfessions } from '@/core/agents/profession-catalog';
import { untypedApi } from '@/core/api/request';
import { taskWorkspaceRoute } from '@/core/router/task-workspace-route';
import { employeeSetupRoute } from './employee-blueprints';
import { PixelAgentAvatar } from './pixel-agent-avatar';
import { mergeRoleCatalog } from './role-catalog';

const CORE_LOCAL_AGENT_IDS = new Set([
  'echo',
  'eve',
  'kane',
  'raven',
  'luna',
  'shion',
  'noah',
  'zero',
  'leon',
]);

export function UnifiedRoleCatalog({
  experts,
  searchQuery,
  loading,
  error,
  retry,
  onDetail,
  onAdd,
  onSelectLocalAgent,
  onLocalRemoved,
}: {
  experts: CloudExpertAgent[];
  searchQuery: string;
  loading: boolean;
  error: string | null;
  retry: () => void;
  onDetail: (expert: CloudExpertAgent) => void;
  onAdd: (expert: CloudExpertAgent) => void;
  onSelectLocalAgent?: (agent: Agent) => void;
  onLocalRemoved?: () => void;
}) {
  const { locale } = useI18n();
  const copy = ROLE_CATALOG_COPY[locale];
  const local = useAgents();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [echoCatalog, setEchoCatalog] = useState<CloudExpertAgent[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    untypedApi
      .get<{
        agents?: Array<{
          id: string;
          name: string;
          description: string;
          category: string;
          expert_type: string;
        }>;
      }>('/api/agent-market/echo/catalog', {
        reason: 'Fetch Echo agent market catalog',
        signal: controller.signal,
      })
      .then((payload) =>
        setEchoCatalog(
          (payload.agents ?? []).map((item) => ({
            id: item.id,
            name: item.id,
            display_name: item.name,
            description: item.description,
            author: 'Echo',
            category: item.category,
            tags: [],
            icon: '🧩',
            is_team: item.expert_type === 'team',
            source: 'echo-catalog',
          })),
        ),
      )
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(48);
  const entries = useMemo(() => mergeRoleCatalog(local.agents, [...experts, ...echoCatalog], mergeProfessions(local.agents)), [local.agents, experts, echoCatalog]);
  const filtered = entries.filter(entry => (filter !== 'installed' || !!entry.local) && (!['employee', 'team'].includes(filter) || entry.kind === filter) && `${entry.title} ${entry.description} ${entry.id}`.toLowerCase().includes(searchQuery.trim().toLowerCase()));

  const filters = [
    { id: "all", label: copy.all },
    { id: "installed", label: [copy.added, local.agents.length].join(" ") },
    { id: "employee", label: copy.employees },
    { id: "team", label: copy.teams },
  ];

  const handleRemoveLocal = async (agent: Agent, title: string) => {
    if (removingId) return;
    const confirmed = await confirm({
      title: copy.confirm(title),
      description: copy.removeHint,
      confirmLabel: copy.remove,
      destructive: true,
    });
    if (!confirmed) return;
    setRemovingId(agent.name);
    try {
      await deleteAgent(agent.name);
      await local.refetch();
      onLocalRemoved?.();
      toast.success(copy.removed(title));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : copy.removeError);
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <section className="space-y-3" aria-label={copy.catalog}>
      {confirmDialog}
      <div className="flex flex-wrap gap-1" role="group" aria-label={copy.categories}>
        {filters.map(({ id, label }) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={filter === id ? "secondary" : "ghost"}
            aria-pressed={filter === id}
            className="min-h-11 sm:min-h-8"
            onClick={() => {
              setFilter(id);
              setLimit(48);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{copy.hint}</p>
      {local.error && <p role="alert">{copy.localError}<Button variant="ghost" onClick={() => void local.refetch()}>{copy.retry}</Button></p>}
      {filter !== 'installed' && error && <p role="alert">{copy.catalogError}<Button variant="ghost" onClick={retry}>{copy.retryCatalog}</Button></p>}
      {(local.isLoading || (filter !== 'installed' && loading)) && <p role="status" className="text-xs text-muted-foreground">{copy.loading}</p>}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
        {filtered.slice(0, limit).map((entry) => {
          const statusLabel = entry.local ? copy.added : entry.profession ? copy.template : copy.notAdded;
          return (
            <article
              key={entry.id}
              className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-border/60 bg-card/50 px-3 py-2.5 transition-colors hover:border-border hover:bg-card"
            >
              {entry.local ? <AgentAvatar agent={entry.local} className="size-9 shrink-0" /> : <PixelAgentAvatar id={entry.id} name={entry.title} team={entry.kind === 'team'} />}
              <div className="min-w-0 flex-[1_1_10rem]">
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 truncate text-sm font-medium" title={entry.title}>{entry.title}</span>
                  <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-micro font-normal">
                    {statusLabel}
                  </Badge>
                </div>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={entry.description}>{entry.description}</span>
              </div>
              {entry.local ? (
                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                  {onSelectLocalAgent ? (
                    <Button type="button" variant="ghost" size="sm" className="h-11 px-2 text-xs sm:h-7" onClick={() => onSelectLocalAgent(entry.local!)}>
                      {copy.profile}
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" className="h-11 px-2 text-xs sm:h-7" asChild>
                    <a href={`#${taskWorkspaceRoute({ agentId: entry.local.name })}`}>{copy.chat}</a>
                  </Button>
                  {!CORE_LOCAL_AGENT_IDS.has(entry.local.name) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-11 px-2 text-xs sm:h-7 text-muted-foreground hover:text-destructive"
                      disabled={removingId === entry.local.name}
                      onClick={() => void handleRemoveLocal(entry.local!, entry.title)}
                    >
                      {copy.remove}
                    </Button>
                  )}
                </div>
              ) : entry.cloud ? (
                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                  <Button type="button" variant="ghost" size="sm" className="h-11 px-2 text-xs sm:h-7" onClick={() => onDetail(entry.cloud!)}>{copy.details}</Button>
                  <Button type="button" variant="ghost" size="sm" className="h-11 px-2 text-xs sm:h-7" onClick={() => onAdd(entry.cloud!)}>{copy.add}</Button>
                </div>
              ) : entry.profession ? (
                <Button variant="ghost" size="sm" className="h-11 shrink-0 px-2 text-xs sm:h-7" asChild>
                  <a href={`#${employeeSetupRoute(entry.profession)}`}>{copy.add}</a>
                </Button>
              ) : null}
            </article>
          );
        })}
      </div>
      {filtered.length > limit && <Button variant="ghost" onClick={() => setLimit(value => value + 48)}>{copy.loadMore} ({limit}/{filtered.length})</Button>}
      {!filtered.length && !local.isLoading && !local.error && !(loading && filter !== 'installed') && <p className="py-10 text-center text-sm text-muted-foreground">{searchQuery ? copy.noMatch : filter === 'installed' ? copy.noneAdded : copy.empty}</p>}
    </section>
  );
}
