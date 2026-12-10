import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CrownIcon,
  Loader2Icon,
  PlusIcon,
  RotateCcwIcon,
  SparklesIcon,
  UsersIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { selectDigitalEmployees } from "@/components/store/digital-employee-catalog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  installAgent,
  installCloudExpert,
  listCloudStoreExperts,
  type CloudExpertAgent,
} from "@/core/agents/agent-world-api";
import {
  DEFAULT_PRIMARY_AGENT_ID,
  primaryPersonaAgentIdOrDefault,
} from "@/core/agents/persona-policy";
import type { Agent, AgentWorldAgent } from "@/core/agents/types";
import {
  taskCollaboratorRouteForLeader,
  writeTaskCollaboratorPreset,
  type TaskCollaboratorMode,
} from "@/core/collaboration/task-collaborator-preset";
import {
  createTeam,
  dispatchTeamUpdated,
  writePreferredTeam,
} from "@/core/teams";
import { cn } from "@/lib/utils";
import {
  SMART_TEAM_SCENARIOS,
  buildSmartTeamPlan,
  fetchSmartTeamPlan,
  fetchSmartTeamScenarios,
  type SmartTeamCandidateInput,
  type SmartTeamPlan,
  type SmartTeamScenario,
} from "./smart-team-matcher";

interface SmartTeamDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: AgentWorldAgent[];
  onInstallChange: () => void | Promise<void>;
}

interface PoolCandidate extends SmartTeamCandidateInput {
  isCloud: boolean;
}

type InstallStatus = "installing" | "installed" | "failed";

const TEAM_SIZE_OPTIONS = [2, 3, 4, 5, 6] as const;

function toCandidateFromWorld(agent: AgentWorldAgent): PoolCandidate {
  return {
    id: agent.id,
    name: agent.name,
    display_name: agent.display_name,
    description: agent.description,
    category: agent.category,
    tags: agent.tags,
    skills: agent.key_skills,
    installed: Boolean(agent.is_installed),
    is_installed: Boolean(agent.is_installed),
    is_featured: Boolean(agent.is_featured),
    avatar_url: agent.avatar_url ?? undefined,
    icon: agent.icon ?? undefined,
    isCloud: false,
  };
}

function toCandidateFromCloud(agent: CloudExpertAgent): PoolCandidate {
  return {
    id: agent.id,
    name: agent.name,
    display_name: agent.display_name || agent.name,
    description: agent.description,
    category: agent.category,
    profession: agent.profession,
    tags: agent.tags,
    installed: Boolean(agent.is_installed),
    is_installed: Boolean(agent.is_installed),
    avatar_url: agent.avatar_url,
    icon: agent.icon,
    isCloud: true,
  };
}

function toTeamMemberAgent(
  candidate: PoolCandidate,
  runtimeId: string,
): Agent {
  return {
    name: runtimeId,
    display_name: candidate.display_name || candidate.name || runtimeId,
    description: candidate.description ?? "",
    avatar_url: candidate.avatar_url ?? null,
    model: null,
    tool_groups: null,
    category: candidate.category ?? null,
    tags: candidate.tags ?? [],
  };
}

export function SmartTeamDialog({
  open,
  onOpenChange,
  agents,
  onInstallChange,
}: SmartTeamDialogProps) {
  const navigate = useNavigate();

  const [task, setTask] = useState("");
  const [scenarios, setScenarios] =
    useState<SmartTeamScenario[]>(SMART_TEAM_SCENARIOS);
  const [cloudAgents, setCloudAgents] = useState<CloudExpertAgent[]>([]);
  const [loadingCloud, setLoadingCloud] = useState(false);

  const [limit, setLimit] = useState<number>(4);
  const [modeOverride, setModeOverride] =
    useState<TaskCollaboratorMode | null>(null);
  const [customMemberIds, setCustomMemberIds] = useState<string[] | null>(null);
  const [candidateSearch, setCandidateSearch] = useState("");

  const [remotePlan, setRemotePlan] =
    useState<SmartTeamPlan<PoolCandidate> | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);

  const [handoffPrompt, setHandoffPrompt] = useState(true);
  const [saveAsTeam, setSaveAsTeam] = useState(false);
  const [teamName, setTeamName] = useState("");

  const [launching, setLaunching] = useState(false);
  const [installStatusById, setInstallStatusById] = useState<
    Record<string, InstallStatus>
  >({});

  useEffect(() => {
    if (!open) return;
    let active = true;

    setLoadingCloud(true);
    void listCloudStoreExperts({ limit: 500 })
      .then((res) => {
        if (active && Array.isArray(res?.agents)) {
          setCloudAgents(selectDigitalEmployees(res.agents, true));
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingCloud(false);
      });

    void fetchSmartTeamScenarios()
      .then((items) => {
        if (active && items.length > 0) {
          setScenarios(items);
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [open]);

  const candidatePool = useMemo<PoolCandidate[]>(() => {
    const merged = new Map<string, PoolCandidate>();
    for (const agent of agents) {
      merged.set(agent.id, toCandidateFromWorld(agent));
    }
    for (const expert of cloudAgents) {
      const existing = merged.get(expert.id);
      if (existing) {
        if (expert.is_installed) {
          existing.installed = true;
          existing.is_installed = true;
        }
      } else {
        merged.set(expert.id, toCandidateFromCloud(expert));
      }
    }
    return [...merged.values()];
  }, [agents, cloudAgents]);

  const candidateById = useMemo(
    () => new Map<string, PoolCandidate>(candidatePool.map((c) => [c.id, c])),
    [candidatePool],
  );

  const trimmedTask = task.trim();

  const localPlan = useMemo<SmartTeamPlan<PoolCandidate> | null>(() => {
    if (!trimmedTask) return null;
    const planMode =
      modeOverride === "cluster" || modeOverride === "swarm"
        ? modeOverride
        : undefined;
    return buildSmartTeamPlan(trimmedTask, candidatePool, limit, {
      mode: planMode,
    });
  }, [trimmedTask, candidatePool, limit, modeOverride]);

  useEffect(() => {
    if (!open || !trimmedTask) {
      setRemotePlan(null);
      setLoadingPlan(false);
      return;
    }

    const controller = new AbortController();
    setLoadingPlan(true);
    const timer = window.setTimeout(() => {
      const planMode =
        modeOverride === "cluster" || modeOverride === "swarm"
          ? modeOverride
          : undefined;
      void fetchSmartTeamPlan({
        task: trimmedTask,
        agents: candidatePool,
        limit,
        mode: planMode,
        signal: controller.signal,
      })
        .then((plan) => {
          if (!controller.signal.aborted) {
            setRemotePlan(plan);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoadingPlan(false);
          }
        });
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, trimmedTask, candidatePool, limit, modeOverride]);

  const activePlan = remotePlan ?? localPlan;

  const effectiveMode: "cluster" | "swarm" =
    modeOverride === "cluster" || modeOverride === "swarm"
      ? modeOverride
      : (activePlan?.recommendedMode ?? "swarm");

  const selectedMembers = useMemo<PoolCandidate[]>(() => {
    if (customMemberIds) {
      return customMemberIds
        .map((id) => candidateById.get(id))
        .filter((c): c is PoolCandidate => Boolean(c));
    }
    return activePlan?.members ?? [];
  }, [customMemberIds, candidateById, activePlan]);

  const selectedIds = useMemo(
    () => new Set(selectedMembers.map((m) => m.id)),
    [selectedMembers],
  );

  const memberDetailById = useMemo(() => {
    const map = new Map<
      string,
      NonNullable<SmartTeamPlan<PoolCandidate>["memberDetails"]>[number]
    >();
    for (const detail of activePlan?.memberDetails ?? []) {
      map.set(detail.id, detail);
    }
    return map;
  }, [activePlan]);

  const availableToAdd = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    return candidatePool
      .filter((c) => !selectedIds.has(c.id))
      .filter((c) => {
        if (!q) return true;
        const hay =
          `${c.id} ${c.display_name ?? ""} ${c.name ?? ""} ${c.category ?? ""} ${(c.tags ?? []).join(" ")}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 6);
  }, [candidatePool, selectedIds, candidateSearch]);

  const handleSelectScenario = (scenario: SmartTeamScenario) => {
    setTask(scenario.prompt);
    setModeOverride(scenario.recommendedMode);
    setLimit(Math.max(2, Math.min(6, scenario.suggestedSize)));
    setCustomMemberIds(null);
    setInstallStatusById({});
  };

  const handleRemoveMember = (id: string) => {
    const current = selectedMembers.map((m) => m.id);
    setCustomMemberIds(current.filter((item) => item !== id));
  };

  const handlePromoteLeader = (id: string) => {
    const current = selectedMembers.map((m) => m.id).filter((item) => item !== id);
    setCustomMemberIds([id, ...current]);
  };

  const handleAddMember = (id: string) => {
    const current = selectedMembers.map((m) => m.id);
    if (current.includes(id)) return;
    setCustomMemberIds([...current, id]);
  };

  const handleResetMembers = () => {
    setCustomMemberIds(null);
    setModeOverride(null);
    setInstallStatusById({});
  };

  const handleOpenPluginsSettings = () => {
    onOpenChange(false);
    navigate("/workspace/agents?tab=plugins");
  };

  const installCandidate = async (
    candidate: PoolCandidate,
  ): Promise<{ candidate: PoolCandidate; runtimeId: string }> => {
    if (candidate.isCloud) {
      const res = await installCloudExpert(candidate.id);
      return {
        candidate,
        runtimeId: res?.agent_id?.trim() || candidate.id,
      };
    }
    const res = await installAgent(candidate.id);
    return {
      candidate,
      runtimeId: res?.agent_id?.trim() || candidate.id,
    };
  };

  const handleLaunch = async () => {
    if (!trimmedTask || launching) return;
    setLaunching(true);

    try {
      const targetMembers = selectedMembers;
      const missing = targetMembers.filter(
        (m) => !(m.installed || m.is_installed),
      );
      const resolvedIdMap = new Map<string, string>();
      const failedMembers: PoolCandidate[] = [];

      if (missing.length > 0) {
        setInstallStatusById((prev) => {
          const next = { ...prev };
          for (const m of missing) next[m.id] = "installing";
          return next;
        });

        const settled = await Promise.allSettled(
          missing.map((m) => installCandidate(m)),
        );

        const nextStatus: Record<string, InstallStatus> = {};
        let installedCount = 0;

        for (let i = 0; i < missing.length; i += 1) {
          const member = missing[i];
          const outcome = settled[i];
          if (!member || !outcome) continue;
          if (outcome.status === "fulfilled") {
            nextStatus[member.id] = "installed";
            resolvedIdMap.set(member.id, outcome.value.runtimeId);
            installedCount += 1;
          } else {
            nextStatus[member.id] = "failed";
            failedMembers.push(member);
          }
        }

        setInstallStatusById((prev) => ({ ...prev, ...nextStatus }));
        if (installedCount > 0) {
          await onInstallChange();
        }
      }

      const failedSet = new Set(failedMembers.map((m) => m.id));
      const readyMembers = targetMembers.filter((m) => !failedSet.has(m.id));

      if (targetMembers.length > 0 && readyMembers.length === 0) {
        toast.error(
          `专家安装失败：${failedMembers.map((m) => m.display_name || m.id).join("、")}，请重试或移除失败成员后启动`,
        );
        return;
      }

      if (failedMembers.length > 0) {
        toast.warning(
          `部分专家安装失败（${failedMembers.map((m) => m.display_name || m.id).join("、")}），已使用就绪成员继续组队`,
        );
      }

      const runtimePairs = readyMembers.map((m) => ({
        candidate: m,
        runtimeId: resolvedIdMap.get(m.id) ?? m.id,
      }));
      const runtimeIds = runtimePairs.map((item) => item.runtimeId);
      const leadPair = runtimePairs[0];
      const runtimeLead = leadPair
        ? primaryPersonaAgentIdOrDefault(leadPair.runtimeId)
        : DEFAULT_PRIMARY_AGENT_ID;
      const collaboratorIds = runtimeIds.filter((id) => id !== runtimeLead);

      const roleSummary = runtimePairs
        .map((pair, idx) => {
          const detail = memberDetailById.get(pair.candidate.id);
          const role =
            detail?.assignedRole ?? (idx === 0 ? "团队主控" : "协作专家");
          const label =
            pair.candidate.display_name ||
            pair.candidate.name ||
            pair.runtimeId;
          return `${label}（${role}）`;
        })
        .join("、");

      if (saveAsTeam && runtimePairs.length > 0) {
        const effectiveTeamName =
          teamName.trim() || trimmedTask.slice(0, 24) || "智能组队";
        try {
          const savedTeam = await createTeam({
            name: effectiveTeamName,
            members: runtimePairs.map((p) =>
              toTeamMemberAgent(p.candidate, p.runtimeId),
            ),
            leaderId: runtimeLead,
          });
          writePreferredTeam(savedTeam);
          dispatchTeamUpdated(savedTeam);
        } catch {
          toast.warning("长期团队保存失败，本次临时协同仍将正常启动");
        }
      }

      const presetLabel =
        trimmedTask.slice(0, 22) + (trimmedTask.length > 22 ? "..." : "");

      writeTaskCollaboratorPreset({
        leaderId: runtimeLead,
        collaboratorIds,
        mode: effectiveMode,
        label: `智能组队：${presetLabel}`,
        openPicker: true,
        ...(handoffPrompt
          ? {
              initialPrompt: trimmedTask,
              roleSummary,
            }
          : {}),
      });

      const handoffPromptText = roleSummary
        ? `${trimmedTask}\n\n【建议分工】${roleSummary}`
        : trimmedTask;

      onOpenChange(false);
      navigate(
        taskCollaboratorRouteForLeader(
          runtimeLead,
          handoffPrompt ? handoffPromptText : undefined,
        ),
      );
    } finally {
      setLaunching(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-x-hidden overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <SparklesIcon className="size-4 text-primary" />
            智能组队
          </DialogTitle>
          <DialogDescription>
            用一句话描述目标，系统将自动匹配互补专家、编排协同拓扑、校准插件就绪状态并一键进入协作工作区。
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                快捷场景预设
              </span>
              {loadingCloud ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Loader2Icon className="size-3 animate-spin" />
                  同步专家市场…
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {scenarios.map((scenario) => (
                <button
                  key={scenario.id}
                  type="button"
                  onClick={() => handleSelectScenario(scenario)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs transition-colors",
                    task.trim() === scenario.prompt
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  {scenario.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="smart-team-task-input"
              className="text-xs font-medium text-foreground"
            >
              任务目标与背景
            </label>
            <Textarea
              id="smart-team-task-input"
              value={task}
              onChange={(e) => {
                setTask(e.target.value);
                setInstallStatusById({});
              }}
              placeholder="例如：帮我分析一家新能源上市公司的最新财报、估值水平和投资风险，形成投资备忘录..."
              rows={3}
              className="resize-none text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">协同模式</span>
              <div className="inline-flex rounded-md border bg-background p-0.5">
                <button
                  type="button"
                  onClick={() => setModeOverride("cluster")}
                  className={cn(
                    "rounded px-2 py-0.5 text-xs transition-colors",
                    effectiveMode === "cluster"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Cluster 集群
                </button>
                <button
                  type="button"
                  onClick={() => setModeOverride("swarm")}
                  className={cn(
                    "rounded px-2 py-0.5 text-xs transition-colors",
                    effectiveMode === "swarm"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Swarm 蜂群
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-muted-foreground">人数上限</span>
              {TEAM_SIZE_OPTIONS.map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    setLimit(size);
                    setCustomMemberIds(null);
                  }}
                  className={cn(
                    "size-6 rounded border text-xs transition-colors",
                    limit === size
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          {activePlan ? (
            <div className="min-w-0 space-y-3 rounded-xl border bg-card p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
                    <UsersIcon className="size-3.5 text-primary" />
                    <span>推荐编制方案</span>
                    {loadingPlan ? (
                      <Loader2Icon className="size-3 animate-spin text-muted-foreground" />
                    ) : null}
                    {activePlan.domains.map((dom) => (
                      <Badge
                        key={dom}
                        variant="secondary"
                        className="px-1.5 py-0 text-[11px]"
                      >
                        {dom}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {activePlan.summary}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    拓扑模板：
                    <span className="font-mono text-foreground">
                      {activePlan.topologyName}
                    </span>
                    （{activePlan.topologyReason}）
                  </p>
                </div>
                {customMemberIds || modeOverride ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleResetMembers}
                    className="h-7 px-2 text-xs text-muted-foreground"
                  >
                    <RotateCcwIcon className="mr-1 size-3" />
                    恢复推荐
                  </Button>
                ) : null}
              </div>

              <div className="min-w-0 space-y-2">
                {selectedMembers.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
                    当前未选择成员，将使用默认主控助理直接启动，或从下方搜索补充专家。
                  </p>
                ) : (
                  selectedMembers.map((member, index) => {
                    const detail = memberDetailById.get(member.id);
                    const isLeader = index === 0;
                    const installed = Boolean(
                      member.installed || member.is_installed,
                    );
                    const installState = installStatusById[member.id];

                    return (
                      <div
                        key={member.id}
                        className="flex min-w-0 flex-wrap items-center justify-between gap-2 overflow-hidden rounded-lg border bg-background/60 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-foreground">
                              {member.display_name || member.name || member.id}
                            </span>
                            <Badge
                              variant={isLeader ? "default" : "outline"}
                              className="px-1.5 py-0 text-[10px]"
                            >
                              {isLeader ? "主控" : "协作者"} ·{" "}
                              {detail?.assignedRole ??
                                (isLeader ? "团队主理" : "协作专家")}
                            </Badge>
                            {installState === "installing" ? (
                              <Badge
                                variant="secondary"
                                className="gap-1 px-1.5 py-0 text-[10px]"
                              >
                                <Loader2Icon className="size-2.5 animate-spin" />
                                安装中
                              </Badge>
                            ) : installState === "failed" ? (
                              <Badge
                                variant="destructive"
                                className="gap-1 px-1.5 py-0 text-[10px]"
                              >
                                <AlertTriangleIcon className="size-2.5" />
                                安装失败
                              </Badge>
                            ) : installed || installState === "installed" ? (
                              <Badge
                                variant="outline"
                                className="gap-1 border-emerald-500/40 px-1.5 py-0 text-[10px] text-emerald-600 dark:text-emerald-400"
                              >
                                <CheckCircle2Icon className="size-2.5" />
                                已就绪
                              </Badge>
                            ) : (
                              <Badge
                                variant="secondary"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                自动安装
                              </Badge>
                            )}
                          </div>
                          <p className="line-clamp-2 break-words text-[11px] text-muted-foreground">
                            {detail?.reason ?? member.description ?? member.id}
                          </p>
                        </div>

                        <div className="flex items-center gap-1">
                          {!isLeader ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label={`设 ${member.display_name || member.id} 为主控`}
                              onClick={() => handlePromoteLeader(member.id)}
                              className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                            >
                              <CrownIcon className="mr-1 size-3" />
                              设为主控
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`移除 ${member.display_name || member.id}`}
                            onClick={() => handleRemoveMember(member.id)}
                            className="size-7 text-muted-foreground hover:text-destructive"
                          >
                            <XIcon className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="space-y-1.5 border-t pt-2.5">
                <div className="flex items-center gap-2">
                  <Input
                    value={candidateSearch}
                    onChange={(e) => setCandidateSearch(e.target.value)}
                    placeholder="搜索并补充专家到小队..."
                    className="h-7 text-xs"
                  />
                </div>
                {availableToAdd.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {availableToAdd.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => handleAddMember(cand.id)}
                        className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                      >
                        <PlusIcon className="size-3" />
                        {cand.display_name || cand.name || cand.id}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {activePlan.plugins.length > 0 ? (
                <div className="space-y-1.5 border-t pt-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
                      <WrenchIcon className="size-3.5 text-muted-foreground" />
                      建议搭配插件能力
                    </span>
                    <button
                      type="button"
                      onClick={handleOpenPluginsSettings}
                      className="text-[11px] text-primary hover:underline"
                    >
                      前往插件中心配置
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activePlan.plugins.map((plugin) => {
                      const badgeTone =
                        plugin.readiness === "ready"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : plugin.readiness === "not_enabled"
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border-border bg-muted/50 text-muted-foreground";
                      const statusLabel =
                        plugin.readiness === "ready"
                          ? "已就绪"
                          : plugin.readiness === "not_enabled"
                            ? "未启用"
                            : "建议配置";
                      return (
                        <button
                          key={plugin.id}
                          type="button"
                          onClick={handleOpenPluginsSettings}
                          title={plugin.reason}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-opacity hover:opacity-85",
                            badgeTone,
                          )}
                        >
                          <span className="font-medium">
                            {plugin.label || plugin.id}
                          </span>
                          <span className="opacity-80">· {statusLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2 rounded-lg border bg-muted/15 px-3 py-2.5 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={handoffPrompt}
                onChange={(e) => setHandoffPrompt(e.target.checked)}
                className="size-3.5 rounded border-input accent-primary"
              />
              <span>自动带入完整任务描述与角色分工</span>
            </label>
            <div className="space-y-1.5">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={saveAsTeam}
                  onChange={(e) => setSaveAsTeam(e.target.checked)}
                  className="size-3.5 rounded border-input accent-primary"
                />
                <span>同时保存为长期团队</span>
              </label>
              {saveAsTeam ? (
                <Input
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  placeholder={trimmedTask.slice(0, 24) || "输入团队名称（默认按任务自动命名）"}
                  className="h-7 text-xs"
                />
              ) : null}
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={launching}
          >
            取消
          </Button>
          <Button
            type="button"
            onClick={handleLaunch}
            disabled={!trimmedTask || launching}
          >
            {launching ? (
              <>
                <Loader2Icon className="mr-1.5 size-4 animate-spin" />
                正在准备小队...
              </>
            ) : (
              <>
                <SparklesIcon className="mr-1.5 size-4" />
                一键组建并开始任务
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
