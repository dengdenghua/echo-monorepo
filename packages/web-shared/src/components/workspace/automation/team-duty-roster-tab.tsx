import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRightIcon,
  PlusIcon,
  RouteIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useAgents, type Agent } from "@/core/agents";
import {
  WHITE_GHOST_AGENT_ORDER,
} from "@/core/agents/persona-policy";
import { useAssistantActivity } from "@/core/assistant/activity";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import {
  deleteDelegationRoutingRule,
  fetchDelegationRoutingConfig,
  saveDelegationRoutingRule,
  updateDelegationGuardrails,
  type DelegationGuardrails,
  type SaveDelegationRoutingRuleInput,
} from "@/core/settings/delegation-routing-api";
import { cn } from "@/lib/utils";

function sortRosterAgents(agents: Agent[]): Agent[] {
  const orderIndex = new Map<string, number>(
    WHITE_GHOST_AGENT_ORDER.map((id, idx) => [id, idx]),
  );
  return agents
    .filter((agent) => agent.name !== "echo" && !agent.name.startsWith("nonexistent_"))
    .slice()
    .sort((a, b) => {
      const idxA = orderIndex.get(a.name) ?? 999;
      const idxB = orderIndex.get(b.name) ?? 999;
      if (idxA !== idxB) return idxA - idxB;
      return a.name.localeCompare(b.name);
    });
}

export function TeamDutyRosterTab() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { agents, isLoading: agentsLoading } = useAgents();
  const activityQuery = useAssistantActivity(true);
  const routingQuery = useQuery({
    queryKey: ["delegation-routing"],
    queryFn: fetchDelegationRoutingConfig,
    staleTime: 15_000,
  });

  const roster = useMemo(() => sortRosterAgents(agents), [agents]);

  const [topic, setTopic] = useState("");
  const [keywordsText, setKeywordsText] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState("kane");
  const [note, setNote] = useState("");

  const saveRuleMutation = useMutation({
    mutationFn: (input: SaveDelegationRoutingRuleInput) =>
      saveDelegationRoutingRule(input),
    onSuccess: () => {
      setTopic("");
      setKeywordsText("");
      setNote("");
      void queryClient.invalidateQueries({ queryKey: ["delegation-routing"] });
      toast.success("已保存默认派工路由偏好");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "保存路由规则失败");
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => deleteDelegationRoutingRule(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["delegation-routing"] });
      toast.success("已删除路由规则");
    },
  });

  const guardrailsMutation = useMutation({
    mutationFn: (patch: Partial<DelegationGuardrails>) =>
      updateDelegationGuardrails(patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["delegation-routing"] });
      toast.success("已更新派工护栏设置");
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "更新护栏设置失败");
    },
  });

  const dutyStatusByAgent = useMemo(() => {
    const map = new Map<string, "attention" | "working" | "idle">();
    for (const item of activityQuery.data?.items ?? []) {
      const state =
        item.state === "attention"
          ? "attention"
          : item.state === "working"
            ? "working"
            : "idle";
      for (const aid of item.agent_ids ?? []) {
        const key = aid.toLowerCase();
        const prev = map.get(key);
        if (prev === "attention") continue;
        if (state === "attention" || (state === "working" && prev !== "working")) {
          map.set(key, state);
        }
      }
    }
    return map;
  }, [activityQuery.data]);

  const rules = routingQuery.data?.rules ?? [];
  const guardrails = routingQuery.data?.guardrails ?? {
    max_parallel_delegations: 4,
    max_turn_usd: 2.0,
    require_approval_for_org_mutations: true,
    require_approval_for_high_risk_delegation: true,
  };

  return (
    <div data-testid="team-duty-roster-tab" className="space-y-4 pb-4">
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <UsersIcon className="size-3.5 text-primary" />
            <span>团队值班状态 ({roster.length})</span>
          </div>
          <span className="text-[11px] text-muted-foreground">
            8 位主角色 + 自定义角色
          </span>
        </div>

        {agentsLoading && roster.length === 0 ? (
          <div className="rounded-xl border border-border-subtle p-3 text-xs text-muted-foreground">
            正在加载组织花名册…
          </div>
        ) : roster.length === 0 ? (
          <div className="rounded-xl border border-border-subtle p-3 text-xs text-muted-foreground">
            暂无可用团队成员
          </div>
        ) : (
          <div className="space-y-1.5">
            {roster.map((agent) => {
              const duty = dutyStatusByAgent.get(agent.name.toLowerCase()) ?? "idle";
              const dutyLabel =
                duty === "attention" ? "待确认" : duty === "working" ? "执勤中" : "空闲";
              const dutyClass =
                duty === "attention"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : duty === "working"
                    ? "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                    : "border-border-subtle bg-muted/50 text-muted-foreground";

              return (
                <div
                  key={agent.name}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border-subtle bg-card/60 px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {agent.avatar_url ? (
                      <img
                        src={agent.avatar_url}
                        alt={agent.display_name || agent.name}
                        className="size-7 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs">
                        {agent.icon || "🤖"}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {agent.display_name || agent.name}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn("h-4 px-1.5 text-[10px]", dutyClass)}
                        >
                          {dutyLabel}
                        </Badge>
                        {agent.model && (
                          <span className="hidden truncate text-[10px] text-muted-foreground sm:inline">
                            {agent.model}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {agent.description || agent.name}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 gap-1 px-2 text-[11px]"
                    onClick={() => {
                      void navigate(taskWorkspaceRoute({ agentId: agent.name }));
                    }}
                  >
                    <span>直达对话</span>
                    <ArrowUpRightIcon className="size-3" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-2 rounded-xl border border-border-subtle bg-card/50 p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <RouteIcon className="size-3.5 text-primary" />
          <span>默认派工路由偏好</span>
        </div>
        <p className="text-[11px] text-muted-foreground">
          告诉小怪兽某类事务默认优先交给哪位角色，每轮对话会自动注入上下文。
        </p>

        {rules.length > 0 ? (
          <div className="space-y-1.5">
            {rules.map((rule) => (
              <div
                key={rule.id}
                data-testid={`routing-rule-${rule.id}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-background/80 px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-foreground">{rule.topic}</span>
                    <span className="text-muted-foreground">→</span>
                    <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                      @{rule.agent_id}
                    </Badge>
                  </div>
                  {(rule.keywords.length > 0 || rule.note) && (
                    <div className="truncate text-[11px] text-muted-foreground">
                      {rule.keywords.join(" / ")}
                      {rule.keywords.length > 0 && rule.note ? " · " : ""}
                      {rule.note}
                    </div>
                  )}
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={`删除路由 ${rule.topic}`}
                  onClick={() => deleteRuleMutation.mutate(rule.id)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-border-subtle px-2.5 py-2 text-[11px] text-muted-foreground">
            暂无自定义路由偏好，可在下方直接添加。
          </div>
        )}

        <form
          className="grid gap-2 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!topic.trim()) return;
            const keywords = keywordsText
              .split(/[,，]/)
              .map((s) => s.trim())
              .filter(Boolean);
            saveRuleMutation.mutate({
              topic: topic.trim(),
              keywords,
              agent_id: selectedAgentId,
              note: note.trim(),
            });
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="领域/事项（如 代码开发）"
              aria-label="路由领域"
              className="h-8 text-xs"
            />
            <select
              value={selectedAgentId}
              onChange={(e) => setSelectedAgentId(e.target.value)}
              aria-label="目标角色"
              className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            >
              {(roster.length > 0
                ? roster.map((a) => ({ id: a.name, label: a.display_name || a.name }))
                : WHITE_GHOST_AGENT_ORDER.map((id) => ({ id, label: id }))
              ).map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} (@{opt.id})
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <Input
              value={keywordsText}
              onChange={(e) => setKeywordsText(e.target.value)}
              placeholder="触发关键词，逗号分隔（可选）"
              aria-label="路由关键词"
              className="h-8 flex-1 text-xs"
            />
            <Button
              type="submit"
              size="sm"
              className="h-8 gap-1 px-2.5 text-xs"
              disabled={!topic.trim() || saveRuleMutation.isPending}
            >
              <PlusIcon className="size-3.5" />
              <span>添加</span>
            </Button>
          </div>
        </form>
      </section>

      <section className="space-y-2.5 rounded-xl border border-border-subtle bg-card/50 p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <ShieldCheckIcon className="size-3.5 text-primary" />
          <span>派工预算与风险护栏</span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">单轮最大并行数</span>
            <select
              value={guardrails.max_parallel_delegations}
              aria-label="单轮最大并行数"
              onChange={(e) =>
                guardrailsMutation.mutate({
                  max_parallel_delegations: Number(e.target.value),
                })
              }
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              {[1, 2, 3, 4, 6, 8].map((n) => (
                <option key={n} value={n}>
                  最多 {n} 个角色并行
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-muted-foreground">单轮派工预算上限</span>
            <select
              value={String(guardrails.max_turn_usd)}
              aria-label="单轮派工预算上限"
              onChange={(e) =>
                guardrailsMutation.mutate({
                  max_turn_usd: Number(e.target.value),
                })
              }
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              {[0.5, 1, 2, 5, 10].map((usd) => (
                <option key={usd} value={String(usd)}>
                  ${usd.toFixed(1)} / 轮
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1 text-xs">
          <span className="text-muted-foreground">修改/创建常驻角色需人工审批</span>
          <Switch
            checked={guardrails.require_approval_for_org_mutations}
            aria-label="修改常驻角色需人工审批"
            onCheckedChange={(checked) =>
              guardrailsMutation.mutate({
                require_approval_for_org_mutations: checked,
              })
            }
          />
        </div>
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">高危外部派工动作需人工审批</span>
          <Switch
            checked={guardrails.require_approval_for_high_risk_delegation}
            aria-label="高危外部派工动作需人工审批"
            onCheckedChange={(checked) =>
              guardrailsMutation.mutate({
                require_approval_for_high_risk_delegation: checked,
              })
            }
          />
        </div>
      </section>
    </div>
  );
}
