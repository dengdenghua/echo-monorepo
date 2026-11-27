import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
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

  const handleRemoveLocal = async (agent: Agent, title: string) => {
    if (removingId) return;
    const confirmed = await confirm({
      title: `移除 ${title}？`,
      description: '将从本机智能体目录中移除该角色，已产生的历史对话不会被删除。',
      confirmLabel: '移除',
      destructive: true,
    });
    if (!confirmed) return;
    setRemovingId(agent.name);
    try {
      await deleteAgent(agent.name);
      await local.refetch();
      onLocalRemoved?.();
      toast.success(`已移除 ${title}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '移除失败，请重试');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <section className="space-y-3" aria-label="统一角色目录">
      {confirmDialog}
      <div className="flex flex-wrap gap-1" role="group" aria-label="角色分类">
        {[['all', '全部'], ['installed', `已添加 ${local.agents.length}`], ['employee', '数字员工'], ['team', '专家团']].map(([id, label]) => <Button key={id} size="sm" variant={filter === id ? 'secondary' : 'ghost'} aria-pressed={filter === id} onClick={() => { setFilter(id!); setLimit(48); }}>{label}</Button>)}
      </div>
      <p className="text-xs text-muted-foreground">已添加即本机已有角色。未添加的专家按需获取，数字员工按岗位配置添加。</p>
      {local.error && <p role="alert">本机列表加载失败<Button variant="ghost" onClick={() => void local.refetch()}>重试</Button></p>}
      {filter !== 'installed' && error && <p role="alert">专家目录加载失败，本机角色仍可使用。<Button variant="ghost" onClick={retry}>重试目录</Button></p>}
      {(local.isLoading || (filter !== 'installed' && loading)) && <p role="status" className="text-xs text-muted-foreground">正在加载角色目录…</p>}
      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
        {filtered.slice(0, limit).map((entry) => {
          const statusLabel = entry.local ? '已添加' : entry.profession ? '岗位模板' : '未添加';
          return (
            <article
              key={entry.id}
              className="flex min-w-0 items-center gap-3 rounded-xl border border-border/60 bg-card/50 px-3 py-2.5 transition-colors hover:border-border hover:bg-card"
            >
              {entry.local ? <AgentAvatar agent={entry.local} className="size-9 shrink-0" /> : <PixelAgentAvatar id={entry.id} name={entry.title} team={entry.kind === 'team'} />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 truncate text-sm font-medium" title={entry.title}>{entry.title}</span>
                  <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px] font-normal">
                    {statusLabel}
                  </Badge>
                </div>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={entry.description}>{entry.description}</span>
              </div>
              {entry.local ? (
                <div className="flex shrink-0 items-center gap-1">
                  {onSelectLocalAgent ? (
                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onSelectLocalAgent(entry.local!)}>
                      资料
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" asChild>
                    <a href={`#${taskWorkspaceRoute({ agentId: entry.local.name })}`}>对话</a>
                  </Button>
                  {!CORE_LOCAL_AGENT_IDS.has(entry.local.name) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                      disabled={removingId === entry.local.name}
                      onClick={() => void handleRemoveLocal(entry.local!, entry.title)}
                    >
                      移除
                    </Button>
                  )}
                </div>
              ) : entry.cloud ? (
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onDetail(entry.cloud!)}>详情</Button>
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onAdd(entry.cloud!)}>添加</Button>
                </div>
              ) : entry.profession ? (
                <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" asChild>
                  <a href={`#${employeeSetupRoute(entry.profession)}`}>添加</a>
                </Button>
              ) : null}
            </article>
          );
        })}
      </div>
      {filtered.length > limit && <Button variant="ghost" onClick={() => setLimit(value => value + 48)}>加载更多（{limit}/{filtered.length}）</Button>}
      {!filtered.length && !local.isLoading && !local.error && !(loading && filter !== 'installed') && <p className="py-10 text-center text-sm text-muted-foreground">{searchQuery ? '没有匹配的角色' : filter === 'installed' ? '暂无已添加角色，可从全部目录按需添加' : '暂无匹配角色'}</p>}
    </section>
  );
}
