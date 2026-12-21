import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  CrownIcon,
  UsersRoundIcon,
} from "lucide-react";
import { toast } from "sonner";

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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AgentAvatar } from "@/components/workspace/sidebar-footer";
import { useAgents } from "@/core/agents";
import { useActiveAgentId } from "@/core/agents/active";
import {
  isPrimaryPersonaAgentId,
  primaryPersonaAgentIdOrDefault,
} from "@/core/agents/persona-policy";
import {
  DEFAULT_PROJECT_AGENT_ID,
  type ProjectAutonomyMode,
  type ProjectInitialAgent,
  type ProjectModelTierPreset,
  useCreateProject,
} from "@/core/projects/hooks";
import { useI18n } from "@/core/i18n/hooks";
import { PROJECT_CATEGORY_PRESETS } from "@/core/projects/project-categories";
import {
  DEFAULT_PROJECT_ICON,
  ProjectIcon,
  type ProjectIconId,
} from "@/core/projects/project-icons";
import { isIMEComposing } from "@/lib/ime";
import { cn } from "@/lib/utils";

interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateProjectDialog({
  open,
  onOpenChange,
}: CreateProjectDialogProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const CATEGORY_PRESETS = useMemo(
    () =>
      PROJECT_CATEGORY_PRESETS.map((preset) => ({
        ...preset,
        label: t.createProjectDialog[preset.labelKey],
      })),
    [t],
  );
  const [name, setName] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedIcon, setSelectedIcon] =
    useState<ProjectIconId>(DEFAULT_PROJECT_ICON);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[] | null>(
    null,
  );
  const [invitePeopleAfterCreate, setInvitePeopleAfterCreate] = useState(false);
  const [aiBudget, setAiBudget] = useState("");
  const [autonomyMode, setAutonomyMode] =
    useState<ProjectAutonomyMode>("governed");
  const [modelTierPreset, setModelTierPreset] =
    useState<ProjectModelTierPreset>("balanced");
  const [advanced, setAdvanced] = useState(false);
  const [agentSearch, setAgentSearch] = useState("");
  const { agents, isLoading: agentsLoading } = useAgents();
  const activeAgentId = useActiveAgentId();
  const { mutate: createProject, isPending } = useCreateProject();
  const requestedLeaderId = primaryPersonaAgentIdOrDefault(activeAgentId);
  const defaultAgentId =
    agents.find((agent) => agent.name === requestedLeaderId)?.name ??
    agents.find((agent) => agent.name === DEFAULT_PROJECT_AGENT_ID)?.name ??
    agents.find((agent) => isPrimaryPersonaAgentId(agent.name))?.name ??
    DEFAULT_PROJECT_AGENT_ID;
  const effectiveSelectedAgentIds = useMemo(
    () => [
      defaultAgentId,
      ...(selectedAgentIds ?? []).filter((id) => id !== defaultAgentId),
    ],
    [defaultAgentId, selectedAgentIds],
  );
  const selectedAgentSet = useMemo(
    () => new Set(effectiveSelectedAgentIds),
    [effectiveSelectedAgentIds],
  );
  // Use the stable role ID: two distinct roles can share a display name.
  const uniqueAgents = useMemo(
    () => [...new Map(agents.map((agent) => [agent.name, agent])).values()],
    [agents],
  );
  const visibleAgents = uniqueAgents
    .filter((agent) =>
      advanced
        ? `${agent.display_name ?? ""} ${agent.name} ${agent.description ?? ""}`
            .toLocaleLowerCase()
            .includes(agentSearch.trim().toLocaleLowerCase())
        : agent.name === defaultAgentId,
    )
    .sort(
      (a, b) =>
        Number(b.name === defaultAgentId) - Number(a.name === defaultAgentId) ||
        Number(selectedAgentSet.has(b.name)) -
          Number(selectedAgentSet.has(a.name)),
    );

  const resetForm = () => {
    setName("");
    setSelectedCategory(null);
    setSelectedIcon(DEFAULT_PROJECT_ICON);
    setSelectedAgentIds(null);
    setInvitePeopleAfterCreate(false);
    setAiBudget("");
    setAutonomyMode("governed");
    setModelTierPreset("balanced");
    setAdvanced(false);
    setAgentSearch("");
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetForm();
    onOpenChange(nextOpen);
  };

  const handleCategorySelect = (preset: (typeof CATEGORY_PRESETS)[number]) => {
    if (selectedCategory === preset.category) {
      setSelectedCategory(null);
      setSelectedIcon(DEFAULT_PROJECT_ICON);
    } else {
      setSelectedCategory(preset.category);
      setSelectedIcon(preset.icon);
      if (!name) {
        setName(preset.label);
      }
    }
  };

  const handleSubmit = () => {
    if (!name.trim() || isPending) return;
    // Optional cap; the project waits for the owner's initiation approval.
    const aiBudgetUsd = aiBudget.trim() === "" ? undefined : Number(aiBudget);
    if (
      aiBudgetUsd !== undefined &&
      !(Number.isFinite(aiBudgetUsd) && aiBudgetUsd >= 0)
    ) {
      toast.error(t.createProjectDialog.invalidAiBudget);
      return;
    }
    const initialAgents: ProjectInitialAgent[] = effectiveSelectedAgentIds.map(
      (id) => {
        const agent = agents.find((candidate) => candidate.name === id);
        return {
          id,
          displayName: agent?.display_name ?? agent?.name,
          description: agent?.description,
          avatarUrl: agent?.avatar_url,
          icon: agent?.icon,
        };
      },
    );
    createProject(
      {
        name: name.trim(),
        icon: selectedIcon,
        category: selectedCategory ?? undefined,
        initialAgents,
        aiBudgetUsd,
        ...(autonomyMode !== "governed" ? { autonomyMode } : {}),
        ...(modelTierPreset !== "balanced" ? { modelTierPreset } : {}),
      },
      {
        onSuccess: ({ threadId }) => {
          resetForm();
          onOpenChange(false);
          void navigate(`/workspace/realtime/${encodeURIComponent(threadId)}`, {
            state: {
              openProjectWorkbench: true,
              ...(invitePeopleAfterCreate
                ? { openHumanInviteAfterCreate: true }
                : {}),
            },
          });
        },
        onError: () => toast.error("项目工作群创建失败，请重试"),
      },
    );
  };

  const toggleAgent = (agentId: string) => {
    if (isPending || agentId === defaultAgentId) return;
    if (selectedAgentSet.has(agentId)) {
      setSelectedAgentIds(
        effectiveSelectedAgentIds.filter((id) => id !== agentId),
      );
      return;
    }
    setSelectedAgentIds([...effectiveSelectedAgentIds, agentId]);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden overflow-y-clip p-0 sm:max-w-[var(--dialog-lg)]">
        <DialogHeader className="shrink-0 px-6 pt-6 pb-4 pr-14">
          <DialogTitle>{t.createProjectDialog.title}</DialogTitle>
          <DialogDescription>{t.createProjectDialog.hint}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain border-y px-6 py-4">
          <div className="space-y-2">
            <Label htmlFor="create-project-name">
              {t.createProjectDialog.placeholder}
            </Label>
            <Input
              id="create-project-name"
              required
              disabled={isPending}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.createProjectDialog.placeholder}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isIMEComposing(e)) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-sm">
              {t.createProjectDialog.quickCategory}
            </span>
            <div className="flex flex-wrap gap-2">
              {CATEGORY_PRESETS.map((preset) => (
                <Button
                  key={preset.category}
                  variant={
                    selectedCategory === preset.category ? "default" : "outline"
                  }
                  size="sm"
                  onClick={() => handleCategorySelect(preset)}
                >
                  <ProjectIcon icon={preset.icon} />
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-muted-foreground text-sm">推进模式</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    id: "autopilot" as const,
                    label: "持续自动 ∞",
                    hint: "自动立项与推进阶段，仅遇预算/真人卡点提醒",
                  },
                  {
                    id: "milestone_gate" as const,
                    label: "里程碑把关",
                    hint: "自动运行阶段任务，仅在阶段验收时由你拍板",
                  },
                  {
                    id: "governed" as const,
                    label: "严格治理",
                    hint: "立项、逐阶段授权与交付验收全程人工确认",
                  },
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={autonomyMode === option.id}
                  disabled={isPending}
                  onClick={() => setAutonomyMode(option.id)}
                  className={cn(
                    "rounded-xl border px-2.5 py-2 text-left transition-colors",
                    autonomyMode === option.id
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-border-default bg-background/70 text-muted-foreground hover:border-border-strong hover:text-foreground",
                  )}
                >
                  <div className="text-xs font-medium">{option.label}</div>
                  <div className="mt-0.5 text-xs leading-4 opacity-80">
                    {option.hint}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            className="justify-between px-0"
            aria-expanded={advanced}
            aria-controls="create-project-members"
            onClick={() => setAdvanced((value) => !value)}
          >
            {t.createProjectDialog.advanced}
            <ChevronDownIcon
              className={cn(
                "size-4 transition-transform",
                advanced && "rotate-180",
              )}
            />
          </Button>

          <section
            id="create-project-members"
            aria-labelledby="create-project-ai-members"
            className="overflow-hidden rounded-xl border border-border-default bg-muted/15"
          >
            <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-3 py-2.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <BotIcon className="size-4" />
                </span>
                <div className="min-w-0">
                  <h3
                    id="create-project-ai-members"
                    className="text-sm font-medium"
                  >
                    {advanced
                      ? t.createProjectDialog.aiMembersLabel
                      : t.createProjectDialog.defaultAssistant}
                  </h3>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                    {advanced
                      ? t.createProjectDialog.aiMembersDescription
                      : t.createProjectDialog.defaultAssistantHint}
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                {t.createProjectDialog.aiMembersSelected(
                  effectiveSelectedAgentIds.length,
                )}
              </span>
            </div>

            {advanced && (
              <div className="p-2 pb-0">
                <Input
                  // Autofill guard: a bare text input gets the saved account
                  // auto-filled by the browser, which then filters by it.
                  type="search"
                  name="echo-project-member-search"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  aria-label={t.createProjectDialog.searchMembers}
                  placeholder={t.createProjectDialog.searchMembers}
                  className="[&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                  value={agentSearch}
                  onChange={(event) => setAgentSearch(event.target.value)}
                />
              </div>
            )}
            {agentsLoading ? (
              <div className="px-3 py-3 text-xs text-muted-foreground">
                {t.createProjectDialog.agentsLoading}
              </div>
            ) : visibleAgents.length > 0 ? (
              <div className="grid max-h-44 grid-cols-1 gap-1 overflow-y-auto p-2 sm:grid-cols-2">
                {visibleAgents.map((agent) => {
                  const selected = selectedAgentSet.has(agent.name);
                  const isLeader = agent.name === defaultAgentId;
                  const label = agent.display_name ?? agent.name;
                  const duplicateLabel = uniqueAgents.some(
                    (other) =>
                      other.name !== agent.name &&
                      (other.display_name ?? other.name) === label,
                  );
                  return (
                    <button
                      key={agent.name}
                      type="button"
                      aria-label={
                        duplicateLabel ? `${label} (${agent.name})` : label
                      }
                      title={`${label} · ${agent.name}${agent.description ? ` · ${agent.description}` : ""}`}
                      aria-pressed={selected}
                      disabled={isPending || isLeader}
                      onClick={() => toggleAgent(agent.name)}
                      className={cn(
                        "flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                        selected
                          ? "border-primary/30 bg-primary/8"
                          : "border-transparent hover:border-border-default hover:bg-background/70",
                        isLeader && "cursor-default opacity-100",
                      )}
                    >
                      <AgentAvatar
                        agent={agent}
                        className="size-7 rounded-md"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium">
                          {label}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {duplicateLabel
                            ? agent.name
                            : agent.description || agent.name}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "grid size-5 shrink-0 place-items-center rounded-full border",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border-default bg-background",
                        )}
                      >
                        {selected && <CheckIcon className="size-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-3 py-3 text-xs text-muted-foreground">
                {advanced && agentSearch.trim()
                  ? t.createProjectDialog.noMembersFound
                  : t.createProjectDialog.agentsUnavailable}
              </div>
            )}
          </section>

          <div className="space-y-2">
            <Label htmlFor="create-project-ai-budget">
              {t.createProjectDialog.aiBudgetLabel}
            </Label>
            <Input
              id="create-project-ai-budget"
              inputMode="decimal"
              disabled={isPending}
              value={aiBudget}
              onChange={(e) => setAiBudget(e.target.value)}
              placeholder={t.createProjectDialog.aiBudgetLabel}
            />
            <p className="text-xs text-muted-foreground">
              {t.createProjectDialog.aiBudgetHint}
            </p>
          </div>

          {advanced && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  模型分层策略
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "balanced" as const, label: "省钱均衡", hint: "强规划+稳执行" },
                      { id: "fast" as const, label: "极速冲刺", hint: "关闭周期审视" },
                      { id: "frontier" as const, label: "顶配攻坚", hint: "高频审视+深试错" },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={modelTierPreset === preset.id}
                      disabled={isPending}
                      onClick={() => setModelTierPreset(preset.id)}
                      className={cn(
                        "rounded-lg border px-2.5 py-1.5 text-left transition-colors",
                        modelTierPreset === preset.id
                          ? "border-primary/40 bg-primary/10 text-foreground"
                          : "border-border-default bg-background/70 text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <div className="text-xs font-medium">{preset.label}</div>
                      <div className="text-xs opacity-75">{preset.hint}</div>
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
              <div className="flex items-start gap-2.5 rounded-xl border border-border-default px-3 py-2.5">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <UsersRoundIcon className="size-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    <span>{t.createProjectDialog.humanMembersLabel}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                      {t.createProjectDialog.humanMembersAfterCreate}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {t.createProjectDialog.humanMembersDescription}
                  </p>
                  <label className="mt-2 flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-muted/45 px-2 py-1.5 text-xs font-medium">
                    <span>{t.createProjectDialog.invitePeopleOnArrival}</span>
                    <Switch
                      checked={invitePeopleAfterCreate}
                      onCheckedChange={setInvitePeopleAfterCreate}
                      disabled={isPending}
                      aria-label={t.createProjectDialog.invitePeopleOnArrival}
                    />
                  </label>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-border-default px-3 py-2.5">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
                  <CrownIcon className="size-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs text-muted-foreground">
                    {t.createProjectDialog.creatorRoleLabel}
                  </div>
                  <div className="mt-0.5 text-sm font-medium">
                    {t.createProjectDialog.creatorRole}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {t.createProjectDialog.creatorRoleDescription}
                  </p>
                </div>
              </div>
            </div>
            </div>
          )}
        </div>
        <DialogFooter className="shrink-0 px-6 py-4">
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {t.createProjectDialog.cancel}
          </Button>
          <Button onClick={handleSubmit} disabled={!name.trim() || isPending}>
            {t.createProjectDialog.create}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
