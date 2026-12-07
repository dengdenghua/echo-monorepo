import { useState } from "react";
import {
  Check,
  ChevronDown,
  Pencil,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { AuthenticatedImage } from "@/components/ui/authenticated-image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import {
  ALLOWED_MOODS_LIST,
  MOOD_DOT_CLASSES,
} from "./agent-social-constants";
import { useUpdateAgentSocialProfile } from "@/core/agents/social-hooks";
import type { AgentSocialSpace } from "@/core/agents/social-api";
import type { Agent, AgentWorldAgent } from "@/core/agents/types";
import type { AgentSocialCopy } from "@/core/i18n/locales/agent-social";
import type { Translations } from "@/core/i18n/locales/types";
import { cn } from "@/lib/utils";

import {
  calculatePerAgentLevel,
  type AgentCharacterProfile,
} from "./agent-role-profile-model";

interface AgentProfileHomeTabProps {
  agent: AgentWorldAgent;
  fullAgent?: Agent | null;
  characterProfile: AgentCharacterProfile;
  codeName: string;
  identityRows: Array<[string, string]>;
  sceneTags: string[];
  boundaryTags: string[];
  equippedSkillsCount: number;
  socialSpace?: AgentSocialSpace | null;
  socialCopy: AgentSocialCopy;
  t: Translations;
  onSelectPeer?: (agentId: string) => void;
}

export function AgentProfileHomeTab({
  agent,
  fullAgent,
  characterProfile,
  codeName,
  identityRows,
  sceneTags,
  boundaryTags,
  equippedSkillsCount,
  socialSpace,
  socialCopy,
  t,
  onSelectPeer,
}: AgentProfileHomeTabProps) {
  const updateProfile = useUpdateAgentSocialProfile(agent.name);
  const [editingStatus, setEditingStatus] = useState(false);
  const [draftStatus, setDraftStatus] = useState("");
  const [draftMood, setDraftMood] = useState("focused");
  const [draftSignature, setDraftSignature] = useState("");

  const profile = socialSpace?.profile;
  const metrics = socialSpace?.metrics;
  const level = calculatePerAgentLevel(metrics);
  const currentMood = profile?.mood || "focused";
  const moodLabel =
    socialCopy.moods[currentMood as keyof typeof socialCopy.moods] ??
    socialCopy.moods.focused;
  const statusText =
    profile?.status_text || characterProfile.currentState || characterProfile.epithet;
  const signature = profile?.signature || characterProfile.quote;
  const anchors = fullAgent?.identity_profile?.personality_anchors;
  const identityCode = fullAgent?.identity_code;
  const successRatePct =
    metrics && metrics.turns_total > 0 && metrics.success_rate !== null
      ? Math.round(metrics.success_rate * 100)
      : null;

  function startEditing() {
    setDraftStatus(statusText);
    setDraftMood(currentMood);
    setDraftSignature(signature);
    setEditingStatus(true);
  }

  async function saveStatus() {
    try {
      await updateProfile.mutateAsync({
        status_text: draftStatus,
        mood: draftMood,
        signature: draftSignature,
      });
      setEditingStatus(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-primary">
              {characterProfile.epithet}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-ui-caption font-medium text-primary">
              <Sparkles className="size-3" />
              {socialCopy.home.levelLabel(level)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-ui-caption text-muted-foreground">
            <span className="rounded border border-border/60 bg-card px-1.5 py-0.5 font-mono">
              {codeName}
            </span>
            {identityCode ? (
              <span className="hidden rounded border border-border/60 bg-card px-1.5 py-0.5 font-mono sm:inline">
                {identityCode}
              </span>
            ) : null}
          </div>
        </div>

        {editingStatus ? (
          <div className="mt-3 space-y-2.5 rounded-lg border border-border/70 bg-card p-3">
            <div className="flex flex-wrap gap-1.5">
              {ALLOWED_MOODS_LIST.map((mood) => (
                <button
                  key={mood}
                  type="button"
                  onClick={() => setDraftMood(mood)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-ui-caption transition",
                    draftMood === mood
                      ? "border-primary bg-primary/10 font-medium text-primary"
                      : "border-border/60 bg-muted/40 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      MOOD_DOT_CLASSES[mood] ?? "bg-primary",
                    )}
                  />
                  {socialCopy.moods[mood]}
                </button>
              ))}
            </div>
            <Input
              value={draftStatus}
              onChange={(e) => setDraftStatus(e.target.value)}
              placeholder={socialCopy.home.statusPlaceholder}
              className="h-8 text-xs"
            />
            <Input
              value={draftSignature}
              onChange={(e) => setDraftSignature(e.target.value)}
              placeholder={socialCopy.home.signaturePlaceholder}
              className="h-8 text-xs"
            />
            <div className="flex justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setEditingStatus(false)}
              >
                <X className="mr-1 size-3" />
                {socialCopy.actions.cancel}
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={updateProfile.isPending}
                onClick={() => void saveStatus()}
              >
                <Check className="mr-1 size-3" />
                {socialCopy.actions.saveStatus}
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-ui-caption">
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/60 bg-card px-2 py-0.5 font-medium text-foreground">
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    MOOD_DOT_CLASSES[currentMood] ?? "bg-primary",
                  )}
                />
                {moodLabel}
              </span>
              <span className="truncate text-muted-foreground">
                {statusText}
              </span>
            </div>
            <button
              type="button"
              onClick={startEditing}
              title={socialCopy.actions.editStatus}
              aria-label={socialCopy.actions.editStatus}
              className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-ui-caption text-muted-foreground transition hover:bg-card hover:text-foreground"
            >
              <Pencil className="size-3" />
              <span className="hidden sm:inline">
                {socialCopy.actions.editStatus}
              </span>
            </button>
          </div>
        )}

        <div className="mt-3 grid grid-cols-4 gap-1.5">
          <div className="rounded-lg border border-border/60 bg-card px-2.5 py-2">
            <div className="truncate text-ui-caption text-muted-foreground">
              {socialCopy.home.followers}
            </div>
            <div className="mt-0.5 text-base font-semibold text-foreground">
              {metrics?.followers_count ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-border/60 bg-card px-2.5 py-2">
            <div className="truncate text-ui-caption text-muted-foreground">
              {socialCopy.home.moments}
            </div>
            <div className="mt-0.5 text-base font-semibold text-foreground">
              {metrics?.moments_count ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-border/60 bg-card px-2.5 py-2">
            <div className="truncate text-ui-caption text-muted-foreground">
              {socialCopy.home.equippedSkills}
            </div>
            <div className="mt-0.5 text-base font-semibold text-foreground">
              {equippedSkillsCount}
            </div>
          </div>
          <div className="rounded-lg border border-border/60 bg-card px-2.5 py-2">
            <div className="truncate text-ui-caption text-muted-foreground">
              {socialCopy.home.collabTurns}
            </div>
            <div className="mt-0.5 flex items-baseline gap-1">
              <span className="text-base font-semibold text-foreground">
                {metrics?.turns_total ?? 0}
              </span>
              {successRatePct !== null ? (
                <span className="truncate text-xs text-primary">
                  {socialCopy.home.successRateShort(successRatePct)}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {signature ? (
        <div className="rounded-r-lg border-l-2 border-primary bg-primary/[0.045] px-3.5 py-2.5">
          <div className="text-xs font-medium text-muted-foreground">
            {socialCopy.home.signatureLabel}
          </div>
          <p className="mt-0.5 text-sm font-medium leading-6 text-foreground">
            &ldquo;{signature}&rdquo;
          </p>
        </div>
      ) : null}

      {identityRows.length > 0 ? (
        <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-border/60 bg-muted/50">
          {identityRows.map(([label, value]) => (
            <div key={`${label}-${value}`} className="min-w-0 bg-card px-2.5 py-2">
              <div className="truncate text-ui-caption text-muted-foreground">
                {label}
              </div>
              <div className="mt-0.5 truncate text-ui-caption font-medium text-foreground">
                {value}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {socialSpace?.peers && socialSpace.peers.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-ui-caption font-medium text-foreground">
              <Users className="size-3.5 text-primary" />
              {socialCopy.home.squadCircleTitle}
            </span>
            <span className="text-xs text-muted-foreground">
              {socialCopy.home.squadCircleHint}
            </span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
            {socialSpace.peers.map((peer) => (
              <button
                key={peer.agent_id}
                type="button"
                onClick={() => onSelectPeer?.(peer.agent_id)}
                className="group flex shrink-0 items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 text-left transition hover:border-primary/40 hover:bg-muted/60"
              >
                <div className="relative size-7 shrink-0 overflow-hidden rounded-full border border-border/60 bg-card">
                  {peer.avatar_url ? (
                    <AuthenticatedImage
                      alt={peer.display_name}
                      src={withAgentAvatarVersion(peer.avatar_url)}
                      className="size-full object-cover object-top"
                    />
                  ) : (
                    <span className="flex size-full items-center justify-center text-xs font-semibold text-primary">
                      {peer.display_name.slice(0, 1)}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="max-w-[96px] truncate text-xs font-medium text-foreground group-hover:text-primary">
                    {peer.display_name}
                  </div>
                  <div className="max-w-[110px] truncate text-xs text-muted-foreground">
                    {peer.relation}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {anchors &&
      (anchors.western_zodiac ||
        anchors.bazi_archetype ||
        (anchors.traits?.length ?? 0) > 0) ? (
        <div className="rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5">
          <div className="text-ui-caption font-medium text-muted-foreground">
            {socialCopy.home.personaAnchorsTitle}
          </div>
          {anchors.bazi_archetype ? (
            <p className="mt-1 text-xs leading-5 text-foreground">
              {anchors.bazi_archetype}
            </p>
          ) : null}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {anchors.western_zodiac ? (
              <span className="rounded-full border border-border/60 bg-card px-2 py-0.5 text-xs text-muted-foreground">
                {anchors.western_zodiac}
              </span>
            ) : null}
            {anchors.chinese_zodiac ? (
              <span className="rounded-full border border-border/60 bg-card px-2 py-0.5 text-xs text-muted-foreground">
                {anchors.chinese_zodiac}
              </span>
            ) : null}
            {(anchors.traits ?? []).map((trait) => (
              <span
                key={trait}
                className="rounded-full border border-primary/20 bg-primary/[0.06] px-2 py-0.5 text-xs text-primary"
              >
                {trait}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {sceneTags.length > 0 ? (
        <div>
          <div className="mb-1.5 text-ui-caption font-medium text-primary">
            {t.agentConfig.characterBestForLabel || socialCopy.home.bestForTitle}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {sceneTags.map((item) => (
              <span
                key={item}
                className="rounded-full border border-primary/22 bg-primary/[0.075] px-2.5 py-0.5 text-ui-caption leading-5 text-foreground"
              >
                {item}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <div className="mb-1.5 text-ui-caption font-medium text-muted-foreground">
          {socialCopy.home.personaStoryTitle}
        </div>
        <p className="text-ui-body leading-6 text-foreground">
          {characterProfile.intro}
        </p>
      </div>

      {boundaryTags.length > 0 ? (
        <div className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2.5">
          <div className="mb-1.5 text-ui-caption text-muted-foreground">
            {t.agentConfig.characterBoundaryLabel ||
              socialCopy.home.boundariesTitle}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {boundaryTags.map((item) => (
              <span
                key={item}
                className="rounded-full border border-border/60 bg-card px-2.5 py-0.5 text-ui-caption leading-5 text-muted-foreground"
              >
                {item}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <details className="group rounded-lg border border-border/60 bg-muted/15 px-3 py-2">
        <summary className="flex cursor-pointer list-none items-center justify-between text-ui-caption font-medium text-muted-foreground hover:text-foreground">
          <span>{socialCopy.home.deepLoreToggle}</span>
          <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-3 space-y-3 border-t border-border/50 pt-3 text-xs leading-5">
          {characterProfile.background ? (
            <div>
              <div className="font-medium text-muted-foreground">
                {socialCopy.home.backgroundLabel}
              </div>
              <p className="mt-1 text-foreground">
                {characterProfile.background}
              </p>
            </div>
          ) : null}
          {characterProfile.personality ? (
            <div>
              <div className="font-medium text-muted-foreground">
                {socialCopy.home.personalityLabel}
              </div>
              <p className="mt-1 text-foreground">
                {characterProfile.personality}
              </p>
            </div>
          ) : null}
          {characterProfile.likes.length > 0 ? (
            <div>
              <div className="font-medium text-muted-foreground">
                {socialCopy.home.likesLabel}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {characterProfile.likes.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {characterProfile.quirks.length > 0 ? (
            <div>
              <div className="font-medium text-muted-foreground">
                {socialCopy.home.quirksLabel}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {characterProfile.quirks.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {characterProfile.interaction.length > 0 ? (
            <div>
              <div className="font-medium text-muted-foreground">
                {socialCopy.home.interactionLabel}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {characterProfile.interaction.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}
