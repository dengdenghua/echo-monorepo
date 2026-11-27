import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Heart,
  MessageSquare,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";

import { AuthenticatedImage } from "@/components/ui/authenticated-image";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { installAgent } from "@/core/agents/agent-world-api";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { useAgent, useUpdateAgent } from "@/core/agents/hooks";
import {
  useAgentSocialSpace,
  useToggleFollowAgent,
} from "@/core/agents/social-hooks";
import {
  useAgentToolRegistry,
  useArms,
  useCapabilityPermissions,
} from "@/core/agents/tool-registry-hooks";
import type { AgentWorldAgent } from "@/core/agents/types";
import { useI18n } from "@/core/i18n/hooks";
import { agentSocialCopy } from "@/core/i18n/locales/agent-social";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { cn } from "@/lib/utils";

import { AgentArmsDialog } from "./agent-arms-dialog";
import { AgentCapabilitiesTab } from "./agent-capabilities-tab";
import { AgentCoreVisual } from "./agent-core-visual";
import { AgentGrowthJournalTab } from "./agent-growth-journal-tab";
import { AgentProfileEditDialog } from "./agent-profile-edit-dialog";
import { AgentProfileHomeTab } from "./agent-profile-home-tab";
import {
  buildCharacterProfile,
  buildRoleProfileNotes,
  type EditableAgentConfig,
  makeCodeName,
  makeUid,
  uniqueList,
} from "./agent-role-profile-model";
import { AgentSocialMomentsTab } from "./agent-social-moments-tab";

export type AgentProfileSectionTab =
  | "home"
  | "moments"
  | "journal"
  | "capabilities";

interface AgentRoleProfileDialogProps {
  agent: AgentWorldAgent | null;
  agents?: AgentWorldAgent[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInstallChange?: () => void;
  onSelectAgent?: (agent: AgentWorldAgent) => void;
  onCreateAgent?: () => void;
  onStartChat?: (agent: AgentWorldAgent) => void;
}

function RouterStartChatButton({
  agent,
  label,
  onAfterNavigate,
}: {
  agent: AgentWorldAgent;
  label: string;
  onAfterNavigate: () => void;
}) {
  const navigate = useNavigate();
  return (
    <Button
      type="button"
      size="sm"
      className="h-8 gap-1.5 rounded-full px-3 text-xs"
      onClick={() => {
        void navigate(taskWorkspaceRoute({ agentId: agent.name }));
        onAfterNavigate();
      }}
    >
      <MessageSquare className="size-3.5" />
      <span>{label}</span>
    </Button>
  );
}

const KNOWN_CATEGORIES = new Set<AgentWorldAgent["category"]>([
  "assistant",
  "coder",
  "researcher",
  "creative",
  "automation",
  "specialist",
  "financial",
]);

export function AgentRoleProfileDialog({
  agent,
  agents = [],
  open,
  onOpenChange,
  onInstallChange,
  onSelectAgent,
  onCreateAgent,
  onStartChat,
}: AgentRoleProfileDialogProps) {
  const { t, locale } = useI18n();
  const socialCopy = useMemo(() => agentSocialCopy(locale), [locale]);
  const inRouter = useInRouterContext();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<AgentProfileSectionTab>("home");
  const [armsOpen, setArmsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [installingPack, setInstallingPack] = useState(false);
  const [armsInitialTab, setArmsInitialTab] = useState<
    "arms" | "skills" | "permissions" | "routing"
  >("arms");
  const [form, setForm] = useState<EditableAgentConfig>({
    description: "",
    model: "",
    soul: "",
  });

  const localAgentName = open && agent?.is_installed ? agent.name : null;
  const agentQuery = useAgent(localAgentName);
  const armsQuery = useArms();
  const registryQuery = useAgentToolRegistry(localAgentName);
  const permissionsQuery = useCapabilityPermissions();
  const updateAgent = useUpdateAgent();
  const socialQuery = useAgentSocialSpace(agent?.name, {
    enabled: open && Boolean(agent?.name),
  });
  const toggleFollow = useToggleFollowAgent(agent?.name ?? "");

  const fullAgent = agentQuery.agent;
  const registry = registryQuery.data;
  const socialSpace = socialQuery.data;

  const displayAgent = useMemo<AgentWorldAgent | null>(() => {
    if (!agent) return null;
    if (!fullAgent) return agent;
    const rawCat = String(fullAgent.category ?? "").trim().toLowerCase();
    const resolvedCategory = KNOWN_CATEGORIES.has(
      rawCat as AgentWorldAgent["category"],
    )
      ? (rawCat as AgentWorldAgent["category"])
      : agent.category;
    return {
      ...agent,
      display_name: fullAgent.display_name || agent.display_name,
      description: fullAgent.description || agent.description,
      avatar_url: fullAgent.avatar_url ?? agent.avatar_url,
      visual_urls: fullAgent.visual_urls ?? agent.visual_urls,
      model: fullAgent.model ?? agent.model,
      soul: fullAgent.soul ?? agent.soul,
      tool_groups: fullAgent.tool_groups ?? agent.tool_groups,
      tags: fullAgent.tags?.length ? fullAgent.tags : agent.tags,
      category: resolvedCategory,
      character_profile:
        fullAgent.character_profile ?? agent.character_profile ?? null,
    };
  }, [agent, fullAgent]);

  const characterProfile = useMemo(
    () => (displayAgent ? buildCharacterProfile(displayAgent, t) : null),
    [displayAgent, t],
  );

  const meta = useMemo(() => {
    if (!displayAgent) return null;
    return {
      codeName: makeCodeName(displayAgent),
      uid: makeUid(displayAgent),
      role: t.agentConfig.categoryRoles[displayAgent.category],
      type: t.agentConfig.categoryTypes[displayAgent.category],
    };
  }, [displayAgent, t]);

  const serverDesc = displayAgent?.description ?? "";
  const serverModel = displayAgent?.model ?? "";
  const serverSoul = displayAgent?.soul ?? "";
  const serverAgentKey = displayAgent?.name ?? "";

  const serverState = useMemo<EditableAgentConfig | null>(() => {
    if (!serverAgentKey) return null;
    return {
      description: serverDesc,
      model: serverModel,
      soul: serverSoul,
    };
  }, [serverAgentKey, serverDesc, serverModel, serverSoul]);

  useEffect(() => {
    if (open && serverAgentKey) {
      setForm({
        description: serverDesc,
        model: serverModel,
        soul: serverSoul,
      });
    }
  }, [open, serverAgentKey, serverDesc, serverModel, serverSoul]);

  useEffect(() => {
    if (!open) {
      setActiveTab("home");
    }
  }, [open]);

  if (!displayAgent || !meta || !characterProfile) return null;

  const isDirty =
    !!serverState &&
    (form.description !== serverState.description ||
      form.model !== serverState.model ||
      form.soul !== serverState.soul);
  const isLoading =
    agentQuery.isLoading || armsQuery.isLoading || registryQuery.isLoading;
  const isSaving = updateAgent.isPending;

  const activeArms =
    registry?.arms ??
    fullAgent?.tool_groups ??
    displayAgent.tool_groups ??
    [];
  const equippedSkills = registry?.private_skills?.length
    ? registry.private_skills
    : (displayAgent.private_skills ?? displayAgent.key_skills ?? []);

  const selectedArmSkillSet = new Set<string>();
  const activeArmSet = new Set(activeArms);
  for (const arm of armsQuery.data ?? []) {
    if (!activeArmSet.has(arm.arm_id)) continue;
    for (const skill of arm.skills) selectedArmSkillSet.add(skill);
  }
  const equippedSkillSet = new Set(equippedSkills);
  const permissionEffectiveCount =
    permissionsQuery.data?.filter((permission) => {
      if (!permission.enabled) return false;
      if (permission.id === "builtin" || permission.id === "memory") {
        return true;
      }
      return permission.skill_names.some(
        (skill) => selectedArmSkillSet.has(skill) || equippedSkillSet.has(skill),
      );
    }).length ?? 0;
  const permissionTotalCount = permissionsQuery.data?.length ?? 0;
  const permissionSummary = permissionTotalCount
    ? t.armsEditor.permissionEffectiveCount(
        permissionEffectiveCount,
        permissionTotalCount,
      )
    : t.agentConfig.guarded;

  const roleLabel = meta.role ?? displayAgent.category;
  const typeLabel = meta.type ?? displayAgent.category;
  const identityRows = [
    characterProfile.age
      ? [t.agentConfig.characterAgeLabel, characterProfile.age]
      : null,
    characterProfile.temperament
      ? [t.agentConfig.characterTemperamentLabel, characterProfile.temperament]
      : null,
    [typeLabel, characterProfile.currentState || roleLabel],
  ].filter(Boolean) as Array<[string, string]>;
  const profileNotes = buildRoleProfileNotes(displayAgent, t);
  const sceneTags = uniqueList(profileNotes.bestFor);
  const boundaryTags = uniqueList(profileNotes.boundaries);
  const resolvedAvatar = displayAgent.avatar_url
    ? withAgentAvatarVersion(displayAgent.avatar_url)
    : null;

  function openArmsConfig(tab: "arms" | "skills" | "permissions" | "routing") {
    setArmsInitialTab(tab);
    setArmsOpen(true);
  }

  function setField<K extends keyof EditableAgentConfig>(
    key: K,
    value: EditableAgentConfig[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleSelectPeer(peerAgentId: string) {
    const match = agents.find(
      (candidate) =>
        candidate.name === peerAgentId || candidate.id === peerAgentId,
    );
    if (!match) return;
    setActiveTab("home");
    onSelectAgent?.(match);
  }

  async function handleSave() {
    if (!displayAgent) return;
    try {
      if (isDirty) {
        await updateAgent.mutateAsync({
          name: displayAgent.name,
          request: {
            description: form.description,
            model: form.model.trim() || null,
            soul: form.soul,
          },
        });
      }
      toast.success(t.agentConfig.saved);
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1400);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast.error(t.agentConfig.saveFailed(message));
    }
  }

  async function handleAssembleCapabilityPack() {
    if (!displayAgent || installingPack) return;
    setInstallingPack(true);
    try {
      const result = await installAgent(displayAgent.id);
      const assembledSkillCount =
        result.key_skills?.length ??
        result.registered_skills ??
        equippedSkills.length;
      toast.success(
        assembledSkillCount > 0
          ? t.agentWorld.toastCapabilityPackInstalled(
              displayAgent.display_name,
              assembledSkillCount,
            )
          : t.agentWorld.toastInstalled(displayAgent.display_name),
      );
      void queryClient.invalidateQueries({ queryKey: ["agents"] });
      onInstallChange?.();
      onOpenChange(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast.error(message);
    } finally {
      setInstallingPack(false);
    }
  }

  const tabs: Array<{
    id: AgentProfileSectionTab;
    label: string;
    icon: typeof UserRound;
    badge?: number;
  }> = [
    { id: "home", label: socialCopy.tabs.home, icon: UserRound },
    {
      id: "moments",
      label: socialCopy.tabs.moments,
      icon: Sparkles,
      badge: socialSpace?.metrics.moments_count,
    },
    {
      id: "journal",
      label: socialCopy.tabs.journal,
      icon: BookOpen,
      badge: socialSpace?.metrics.journal_count,
    },
    {
      id: "capabilities",
      label: socialCopy.tabs.capabilities,
      icon: SlidersHorizontal,
    },
  ];

  const isFollowing = Boolean(socialSpace?.profile.following_by_me);
  const followersCount = socialSpace?.profile.followers_count ?? 0;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className={cn(
            "flex !h-[min(820px,calc(100dvh-2rem))] !w-[min(1180px,calc(100vw-2rem))] !max-w-none flex-col gap-0 overflow-hidden border-border bg-card p-0 text-foreground",
            "data-[state=open]:duration-base",
          )}
          closeLabel={t.common.close}
        >
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-3 pr-14 sm:px-6 sm:pr-16">
            <div className="flex min-w-0 items-center gap-3">
              <div className="size-9 shrink-0 overflow-hidden rounded-full border border-border/70 bg-muted">
                {resolvedAvatar ? (
                  <AuthenticatedImage
                    alt={displayAgent.display_name}
                    src={resolvedAvatar}
                    className="size-full object-cover object-top"
                  />
                ) : (
                  <span className="flex size-full items-center justify-center text-sm font-semibold">
                    {displayAgent.icon ||
                      displayAgent.display_name.slice(0, 1)}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <DialogTitle className="truncate text-base font-semibold">
                    {displayAgent.display_name}
                  </DialogTitle>
                  <span className="hidden rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 font-mono text-xs text-muted-foreground sm:inline">
                    {meta.codeName}
                  </span>
                  {isDirty ? (
                    <span className="text-ui-caption text-warning">
                      {t.agentConfig.unsaved}
                    </span>
                  ) : null}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {t.agentConfig.characterFileLabel} · {roleLabel}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={isFollowing ? "secondary" : "outline"}
                className="h-8 gap-1.5 rounded-full px-3 text-xs"
                disabled={toggleFollow.isPending}
                onClick={() => void toggleFollow.mutateAsync()}
              >
                {isFollowing ? (
                  <UserCheck className="size-3.5 text-primary" />
                ) : (
                  <Heart className="size-3.5" />
                )}
                <span>
                  {isFollowing
                    ? socialCopy.actions.following
                    : socialCopy.actions.follow}
                  {followersCount > 0 ? ` · ${followersCount}` : ""}
                </span>
              </Button>

              {displayAgent.is_installed ? (
                onStartChat ? (
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 gap-1.5 rounded-full px-3 text-xs"
                    onClick={() => {
                      onStartChat(displayAgent);
                      onOpenChange(false);
                    }}
                  >
                    <MessageSquare className="size-3.5" />
                    <span>{socialCopy.actions.startChat}</span>
                  </Button>
                ) : inRouter ? (
                  <RouterStartChatButton
                    agent={displayAgent}
                    label={socialCopy.actions.startChat}
                    onAfterNavigate={() => onOpenChange(false)}
                  />
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 gap-1.5 rounded-full px-3 text-xs"
                    onClick={() => {
                      window.location.hash = taskWorkspaceRoute({
                        agentId: displayAgent.name,
                      });
                      onOpenChange(false);
                    }}
                  >
                    <MessageSquare className="size-3.5" />
                    <span>{socialCopy.actions.startChat}</span>
                  </Button>
                )
              ) : null}
            </div>
          </header>
          <DialogDescription className="sr-only">
            {t.agentConfig.subtitle}
          </DialogDescription>

          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className="relative grid h-full grid-cols-1 auto-rows-max overflow-y-auto md:auto-rows-auto md:grid-cols-[minmax(380px,0.54fr)_minmax(0,0.46fr)] md:grid-rows-1 md:overflow-hidden">
              <section className="relative flex min-h-0 flex-col bg-card md:overflow-hidden">
                <nav
                  aria-label={t.agentConfig.characterFileLabel}
                  className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border/60 bg-card/95 px-5 pt-2 sm:px-6"
                >
                  {tabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveTab(tab.id)}
                        className={cn(
                          "relative flex min-h-10 shrink-0 items-center gap-1.5 px-2.5 py-2 text-xs font-medium transition-colors",
                          active
                            ? "text-primary"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Icon className="size-3.5" />
                        <span>{tab.label}</span>
                        {typeof tab.badge === "number" && tab.badge > 0 ? (
                          <span className="rounded-full bg-muted px-1.5 py-0.2 text-micro font-medium text-muted-foreground">
                            {tab.badge}
                          </span>
                        ) : null}
                        {active ? (
                          <span className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-primary" />
                        ) : null}
                      </button>
                    );
                  })}
                </nav>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [scrollbar-width:thin] sm:px-6">
                  {activeTab === "home" ? (
                    <AgentProfileHomeTab
                      agent={displayAgent}
                      fullAgent={fullAgent}
                      characterProfile={characterProfile}
                      codeName={meta.codeName}
                      identityRows={identityRows}
                      sceneTags={sceneTags}
                      boundaryTags={boundaryTags}
                      equippedSkillsCount={
                        equippedSkills.length > 0
                          ? equippedSkills.length
                          : (socialSpace?.metrics.equipped_skills_count ?? 0)
                      }
                      socialSpace={socialSpace}
                      socialCopy={socialCopy}
                      t={t}
                      onSelectPeer={handleSelectPeer}
                    />
                  ) : null}

                  {activeTab === "moments" ? (
                    <AgentSocialMomentsTab
                      agentId={displayAgent.name}
                      agentDisplayName={displayAgent.display_name}
                      socialSpace={socialSpace}
                      socialCopy={socialCopy}
                      locale={locale}
                      onSelectPeer={handleSelectPeer}
                    />
                  ) : null}

                  {activeTab === "journal" ? (
                    <AgentGrowthJournalTab
                      agentId={displayAgent.name}
                      isInstalled={displayAgent.is_installed}
                      socialSpace={socialSpace}
                      socialCopy={socialCopy}
                      locale={locale}
                    />
                  ) : null}

                  {activeTab === "capabilities" ? (
                    <AgentCapabilitiesTab
                      agent={displayAgent}
                      armsCount={activeArms.length}
                      configuredModel={form.model}
                      equippedSkills={equippedSkills}
                      permissionSummary={permissionSummary}
                      installingPack={installingPack}
                      socialCopy={socialCopy}
                      t={t}
                      onOpenProfileEditor={() => setProfileOpen(true)}
                      onOpenArms={openArmsConfig}
                      onAssembleCapabilityPack={() =>
                        void handleAssembleCapabilityPack()
                      }
                    />
                  ) : null}
                </div>
              </section>

              <AgentCoreVisual
                agent={displayAgent}
                agents={agents}
                codeName={meta.codeName}
                uid={meta.uid}
                onSelectAgent={onSelectAgent}
                onCreateAgent={onCreateAgent}
              />
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AgentProfileEditDialog
        open={profileOpen}
        onOpenChange={setProfileOpen}
        form={form}
        setField={setField}
        isDirty={isDirty}
        isLoading={isLoading}
        isSaving={isSaving}
        savedFlash={savedFlash}
        onSave={handleSave}
        t={t}
        socialCopy={socialCopy}
      />

      <AgentArmsDialog
        agentId={displayAgent.name}
        agentDisplayName={displayAgent.display_name}
        open={armsOpen}
        onOpenChange={setArmsOpen}
        initialTab={armsInitialTab}
      />
    </>
  );
}
