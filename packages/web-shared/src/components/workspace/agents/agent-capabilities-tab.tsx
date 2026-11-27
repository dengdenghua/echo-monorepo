import { useMemo, useState } from "react";
import {
  CircuitBoard,
  Loader2,
  Search,
  Shield,
  Sparkles,
  Wrench,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AgentWorldAgent } from "@/core/agents/types";
import type { AgentSocialCopy } from "@/core/i18n/locales/agent-social";
import type { Translations } from "@/core/i18n/locales/types";

import { RoleReadiness } from "./role-readiness";

interface AgentCapabilitiesTabProps {
  agent: AgentWorldAgent;
  armsCount: number;
  configuredModel: string;
  equippedSkills: string[];
  permissionSummary: string;
  installingPack: boolean;
  socialCopy: AgentSocialCopy;
  t: Translations;
  onOpenProfileEditor: () => void;
  onOpenArms: (tab: "arms" | "skills" | "permissions" | "routing") => void;
  onAssembleCapabilityPack: () => void;
}

const MAX_PREVIEW_SKILLS = 48;

export function AgentCapabilitiesTab({
  agent,
  armsCount,
  configuredModel,
  equippedSkills,
  permissionSummary,
  installingPack,
  socialCopy,
  t,
  onOpenProfileEditor,
  onOpenArms,
  onAssembleCapabilityPack,
}: AgentCapabilitiesTabProps) {
  const [skillFilter, setSkillFilter] = useState("");

  const filteredSkills = useMemo(() => {
    const query = skillFilter.trim().toLowerCase();
    if (!query) return equippedSkills;
    return equippedSkills.filter((skill) =>
      skill.toLowerCase().includes(query),
    );
  }, [equippedSkills, skillFilter]);

  const modelSummary =
    configuredModel && configuredModel !== "auto"
      ? configuredModel
      : socialCopy.capabilities.modelSelectAuto;

  const actions = [
    {
      id: "profile",
      icon: CircuitBoard,
      label: t.agentConfig.configureProfileAction,
      metric: modelSummary,
      hint: t.agentConfig.configureProfileHint,
      onClick: onOpenProfileEditor,
    },
    {
      id: "arms",
      icon: Wrench,
      label: t.agentConfig.configureArmAction,
      metric: t.agentConfig.armCount(armsCount),
      hint: t.agentConfig.configureArmHint,
      onClick: () => onOpenArms("arms"),
    },
    {
      id: "skills",
      icon: Sparkles,
      label: t.agentConfig.browseSkillWhitelist,
      metric: t.agentConfig.skillCount(equippedSkills.length),
      hint: t.agentConfig.configureSkillsHint,
      onClick: () => onOpenArms("skills"),
    },
    {
      id: "permissions",
      icon: Shield,
      label: t.agentConfig.configurePermissionsAction,
      metric: permissionSummary,
      hint: t.agentConfig.configurePermissionsHint,
      onClick: () => onOpenArms("permissions"),
    },
  ] as const;

  const visibleSkills = filteredSkills.slice(0, MAX_PREVIEW_SKILLS);
  const hiddenCount = Math.max(0, filteredSkills.length - visibleSkills.length);

  return (
    <div className="space-y-4">
      {!agent.is_installed ? (
        <div className="rounded-xl border border-primary/25 bg-primary/[0.06] p-3.5">
          <div className="text-xs font-medium text-foreground">
            {socialCopy.capabilities.notInstalledNotice}
          </div>
          <p className="mt-1 text-ui-caption text-muted-foreground">
            {socialCopy.actions.installFirstHint}
          </p>
          <Button
            type="button"
            size="sm"
            className="mt-3 h-8 px-3 text-xs"
            disabled={installingPack}
            onClick={onAssembleCapabilityPack}
          >
            {installingPack ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <Sparkles className="mr-1.5 size-3.5" />
            )}
            {t.agentWorld.assembleCapabilityPack}
          </Button>
        </div>
      ) : (
        <>
          <RoleReadiness
            agentId={agent.name}
            onConfigure={() => onOpenArms("skills")}
          />

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {actions.map((action) => {
              const Icon = action.icon;
              return (
                <button
                  key={action.id}
                  type="button"
                  title={action.hint}
                  onClick={action.onClick}
                  className="group flex items-start gap-2.5 rounded-xl border border-border/70 bg-muted/25 p-3 text-left transition hover:border-primary/40 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-card text-primary transition group-hover:border-primary/35 group-hover:bg-primary/10">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-foreground">
                      {action.label}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-primary">
                      {action.metric}
                    </span>
                    <span className="mt-0.5 line-clamp-1 block text-xs text-muted-foreground">
                      {action.hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-foreground">
            {socialCopy.capabilities.skillsPreviewTitle(equippedSkills.length)}
          </span>
          {agent.is_installed ? (
            <button
              type="button"
              onClick={() => onOpenArms("skills")}
              className="text-xs font-medium text-primary hover:underline"
            >
              {socialCopy.actions.viewAllSkills}
            </button>
          ) : null}
        </div>

        {equippedSkills.length > 0 ? (
          <>
            <div className="relative mt-2.5">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={skillFilter}
                onChange={(e) => setSkillFilter(e.target.value)}
                placeholder={socialCopy.capabilities.searchPlaceholder}
                className="h-8 bg-card pl-8 text-xs"
              />
            </div>

            {filteredSkills.length === 0 ? (
              <p className="mt-3 text-center text-xs text-muted-foreground">
                {socialCopy.capabilities.noMatchingSkills}
              </p>
            ) : (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {visibleSkills.map((skill) => (
                  <span
                    key={skill}
                    className="max-w-full break-all rounded-md border border-border/60 bg-card px-2 py-0.5 font-mono text-xs text-foreground"
                  >
                    {skill}
                  </span>
                ))}
                {hiddenCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => onOpenArms("skills")}
                    className="rounded-md border border-primary/25 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/15"
                  >
                    +{hiddenCount}
                  </button>
                ) : null}
              </div>
            )}
          </>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            {socialCopy.capabilities.noSkillsYet}
          </p>
        )}
      </div>
    </div>
  );
}
