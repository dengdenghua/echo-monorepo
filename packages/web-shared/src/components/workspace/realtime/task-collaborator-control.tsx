/**
 * TaskCollaboratorControl — extracted from `workspace/realtime/[thread_id]/page.tsx`
 * (P3 decomposition). Behavior-preserving move: same code, same props, own module.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  ActivityIcon,
  CheckIcon,
  SearchIcon,
  UserIcon,
  UsersRoundIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AgentAvatar } from "@/components/workspace/sidebar-footer";
import { type TeamMode } from "@/components/workspace/team-mode-picker";
import { type Agent } from "@/core/agents";
import { canonicalAgentId } from "@/core/agents/aliases";
import { isPrimaryPersonaAgentId } from "@/core/agents/persona-policy";
import { eventBus } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { memberAvatarsCopy } from "@/core/i18n/locales/member-avatars";
import { cn } from "@/lib/utils";

import { emitAgentWorkbenchFocus } from "@/components/workspace/agent-workbench-events";
import { HeaderActionTooltip, headerActionClass } from "../header-action";

const MAX_HEADER_AVATARS = 5;

export type ChatCollaborationRosterEntry = {
  agent_id: string;
  name: string;
  display_name: string;
  avatar_url?: string | null;
  icon?: string | null;
  role: "tl" | "member";
  virtualRole?: string | null;
};

export function TaskCollaboratorControl({
  agents,
  selectedAgents,
  selectedAgentIds,
  currentAgentName,
  open,
  onOpenChange,
  onSelectedAgentIdsChange,
  onTeamModeChange,
  roster,
  onlineCount = 0,
  humanInviteAction,
  externalBotAction,
  labelPrefix,
  disabled = false,
  readOnly = false,
  onOpenCoordination,
  memberStatusById,
  activeAgentId,
}: {
  onOpenCoordination?: () => void;
  agents: Agent[];
  selectedAgents: Agent[];
  selectedAgentIds: string[];
  currentAgentName?: string | null;
  teamMode: TeamMode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelectedAgentIdsChange: (ids: string[]) => void;
  onTeamModeChange: (mode: TeamMode) => void;
  roster: ChatCollaborationRosterEntry[];
  /** Supplied by the parent session owner to avoid a duplicate query observer. */
  onlineCount?: number;
  /** Remote people join from the same member surface as internal AI roles. */
  humanInviteAction?: ReactNode;
  /** External bots (Grok Bot, Claude, OpenClaw, webhooks) pair from the same footer. */
  externalBotAction?: ReactNode;
  /** Distinguish the AI execution roster from the people in a project group. */
  labelPrefix?: string;
  /** The canonical roster is being persisted; prevent overlapping drafts. */
  disabled?: boolean;
  /** Read-only view for non-owner group members: can view roster/online count and open coordination. */
  readOnly?: boolean;
  /** Optional live run state keyed by canonical agent ID. */
  memberStatusById?: ReadonlyMap<string, "running" | "waiting" | "error" | "done">;
  /** Optional currently inspected member ID in the right workbench. */
  activeAgentId?: string | null;
}) {
  const { t, locale } = useI18n();
  const avatarCopy = useMemo(() => memberAvatarsCopy(locale), [locale]);
  const [query, setQuery] = useState("");
  const [draftIds, setDraftIds] = useState<string[] | null>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const effectiveIds = draftIds ?? selectedAgentIds;
  const draftAgents = agents.filter(agent => effectiveIds.includes(agent.name));
  const changed = effectiveIds.length !== selectedAgentIds.length || effectiveIds.some(id => !selectedAgentIds.includes(id));
  const changeOpen = (value: boolean) => {
    setDraftIds(null);
    setLocalOpen(value);
    onOpenChange?.(value);
  };
  const selectedSet = useMemo(
    () => new Set(effectiveIds),
    [effectiveIds],
  );
  const agentByName = useMemo(() => {
    const map = new Map<string, Agent>();
    for (const agent of agents) {
      map.set(agent.name, agent);
    }
    return map;
  }, [agents]);
  const isTeamDraft = selectedAgents.length > 0;
  const teamSize = isTeamDraft
    ? selectedAgents.length + (currentAgentName ? 1 : 0)
    : 1;
  const totalCount = Math.max(teamSize, roster.length || 1);
  const hasOnlineMembers = onlineCount > 0;
  const controlLabel = labelPrefix
    ? t.collab.roster.aiMemberDefault
    : t.chatInputBox.collaborators;
  const controlTitle = controlLabel;
  const onlineLabel = hasOnlineMembers ? t.collab.onlineCount(onlineCount) : "";
  const controlAccessibleLabel = [`${controlLabel} ${totalCount}`, onlineLabel]
    .filter(Boolean)
    .join(" · ");
  const q = query.trim().toLowerCase();
  const availableAgents = useMemo(
    () =>
      agents.filter((agent) => {
        if (currentAgentName && agent.name === currentAgentName) return false;
        if (!q) return true;
        const label = agent.display_name ?? agent.name;
        return (
          label.toLowerCase().includes(q) ||
          agent.name.toLowerCase().includes(q) ||
          agent.description.toLowerCase().includes(q)
        );
      }),
    [agents, currentAgentName, q],
  );
  const primaryAgents = useMemo(
    () =>
      availableAgents.filter((agent) => isPrimaryPersonaAgentId(agent.name)),
    [availableAgents],
  );
  const onDemandAgents = useMemo(
    () =>
      availableAgents.filter((agent) => !isPrimaryPersonaAgentId(agent.name)),
    [availableAgents],
  );

  const toggleAgent = (agent: Agent) => {
    if (disabled) return;
    setDraftIds(previous => {
      const ids = previous ?? selectedAgentIds;
      return ids.includes(agent.name) ? ids.filter(id => id !== agent.name) : [...ids, agent.name];
    });
  };
  const memberLiveStatus = (entry: ChatCollaborationRosterEntry) => {
    const canonical = canonicalAgentId(entry.agent_id);
    return memberStatusById?.get(canonical) ?? memberStatusById?.get(entry.agent_id);
  };
  const inspectMember = (entry: ChatCollaborationRosterEntry) => {
    const status = memberLiveStatus(entry) ?? "done";
    changeOpen(false);
    emitAgentWorkbenchFocus({
      agentId: entry.agent_id,
      agent: {
        id: entry.agent_id,
        name: entry.display_name,
        profileId: entry.agent_id,
        role: entry.role,
        status,
        task: "",
      },
      tab: "agent",
      view: "screen",
    });
  };
  const mentionMember = (entry: ChatCollaborationRosterEntry) => {
    const mentionLabel = entry.display_name.trim() || entry.name;
    eventBus.emit("composer:insert-mention", { text: `@${mentionLabel}` });
    toast.success(avatarCopy.mentionInserted(mentionLabel));
  };
  const showHeaderAvatars = roster.length > 1;
  const visibleHeaderMembers = showHeaderAvatars
    ? roster.slice(0, MAX_HEADER_AVATARS)
    : [];
  const overflowHeaderMembers = showHeaderAvatars
    ? roster.slice(MAX_HEADER_AVATARS)
    : [];
  return (
    <div className="inline-flex h-full items-center gap-1">
      {showHeaderAvatars && (
        <div
          data-testid="header-member-avatar-strip"
          role="group"
          aria-label={avatarCopy.stackTitle}
          className="flex items-center -space-x-1 pr-0.5"
        >
          {visibleHeaderMembers.map((entry) => {
            const liveStatus = memberLiveStatus(entry);
            const isInspected =
              Boolean(activeAgentId) &&
              canonicalAgentId(activeAgentId ?? "") ===
                canonicalAgentId(entry.agent_id);
            return (
              <button
                key={entry.agent_id}
                type="button"
                data-testid={`header-member-avatar-${entry.agent_id}`}
                data-member-status={liveStatus ?? "idle"}
                onClick={() => inspectMember(entry)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  mentionMember(entry);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.shiftKey) {
                    event.preventDefault();
                    mentionMember(entry);
                  }
                }}
                aria-label={avatarCopy.agentAria(entry.display_name)}
                aria-keyshortcuts="Shift+Enter"
                title={avatarCopy.agentTitle(entry.display_name)}
                className={cn(
                  "relative size-6 shrink-0 cursor-pointer overflow-visible rounded-full border border-background bg-muted text-micro font-semibold text-muted-foreground shadow-xs transition-all duration-150 hover:z-10 hover:scale-110 hover:ring-2 hover:ring-primary/50 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isInspected &&
                    "z-10 ring-2 ring-primary ring-offset-1 ring-offset-background",
                )}
              >
                <span className="grid size-full place-items-center overflow-hidden rounded-full">
                  <AgentAvatar
                    agent={{
                      name: entry.agent_id,
                      display_name: entry.display_name,
                      avatar_url: entry.avatar_url,
                      icon: entry.icon,
                    }}
                    virtualRole={entry.virtualRole}
                    className="size-full rounded-full border-0"
                  />
                </span>
                {(liveStatus === "running" ||
                  liveStatus === "waiting" ||
                  liveStatus === "error") && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-0.5 -bottom-0.5 flex size-2 items-center justify-center rounded-full ring-1 ring-background"
                  >
                    {liveStatus === "running" && (
                      <span className="absolute inline-flex size-2.5 animate-ping rounded-full bg-success opacity-60" />
                    )}
                    <span
                      className={cn(
                        "relative size-2 rounded-full",
                        liveStatus === "running"
                          ? "bg-success"
                          : liveStatus === "waiting"
                            ? "bg-warning"
                            : "bg-destructive",
                      )}
                    />
                  </span>
                )}
              </button>
            );
          })}
          {overflowHeaderMembers.length > 0 && (
            <button
              type="button"
              data-testid="header-member-avatar-overflow"
              onClick={() => changeOpen(true)}
              aria-label={avatarCopy.overflowAria(overflowHeaderMembers.length)}
              title={avatarCopy.overflowTitle(
                overflowHeaderMembers.length,
                overflowHeaderMembers
                  .map((entry) => entry.display_name)
                  .join(avatarCopy.nameSeparator),
              )}
              className="relative grid size-6 shrink-0 cursor-pointer place-items-center rounded-full border border-background bg-muted text-micro font-semibold text-muted-foreground shadow-xs transition-all duration-150 hover:z-10 hover:bg-muted/80 hover:text-foreground focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              +{overflowHeaderMembers.length}
            </button>
          )}
        </div>
      )}
    <DropdownMenu open={open ?? localOpen} onOpenChange={changeOpen}>
      <HeaderActionTooltip label={controlAccessibleLabel}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-slot="task-collaborator-trigger"
          className={cn(
            headerActionClass,
            "group",
          )}
          aria-label={controlAccessibleLabel}
          aria-busy={disabled}
          disabled={disabled}
        >
          {totalCount > 1 ? (
            <UsersRoundIcon className="size-4 shrink-0" />
          ) : (
            <UserIcon className="size-4 shrink-0" />
          )}
          <span data-slot="task-collaborator-label" className="sr-only">
            {controlLabel}
          </span>
          <span
            className={cn(
              "inline-flex min-w-3.5 shrink-0 items-center justify-center gap-1 text-xs tabular-nums transition-all duration-base",
              isTeamDraft
                ? "bg-transparent font-semibold text-primary"
                : hasOnlineMembers
                  ? "text-success"
                  : "text-muted-foreground group-hover:text-foreground",
            )}
          >
            {hasOnlineMembers && (
              <span className="size-1.5 rounded-full bg-success" />
            )}
            {labelPrefix && hasOnlineMembers ? `${labelPrefix} ` : ""}{totalCount}
            {hasOnlineMembers && (
              <span className="hidden sm:inline">· {onlineLabel}</span>
            )}
          </span>
        </button>
      </DropdownMenuTrigger>
      </HeaderActionTooltip>
      <DropdownMenuContent
        align="end"
        side="bottom"
        sideOffset={8}
        className="w-[min(22rem,calc(100vw-1rem))] overflow-hidden rounded-lg border-border-default p-0 shadow-[var(--shadow-xs)]"
      >
        <div className="border-b border-border-subtle px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-xs font-medium">
              <UsersRoundIcon className="size-4 text-primary" />
              <span className="truncate">{controlTitle}</span>
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={() => setDraftIds([])}
                disabled={disabled}
                className="rounded-lg px-2 py-1 text-xs text-muted-foreground transition-all duration-base hover:bg-muted/70 hover:text-foreground"
              >
                {t.chatInputBox.collaboratorsSingle}
              </button>
            )}
          </div>
          {roster.length > 0 && (
            <div
              className={cn(
                "mt-2 grid grid-cols-1 gap-1",
                roster.length > 4 && "max-h-52 overflow-y-auto pr-0.5",
              )}
            >
              {roster.map((entry) => {
                const isLeader = entry.role === "tl";
                const agent = agentByName.get(entry.agent_id);
                const handleRemove = () => {
                  if (agent) {
                    toggleAgent(agent);
                  } else {
                    setDraftIds(
                      effectiveIds.filter((id) => id !== entry.agent_id),
                    );
                  }
                };
                const handleInspect = () => inspectMember(entry);
                const canRemove = !readOnly && !isLeader && selectedSet.has(entry.agent_id);
                return (
                  <div
                    key={entry.agent_id}
                    className="flex min-w-0 items-center gap-1.5 rounded-lg bg-muted/35 px-2 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={handleInspect}
                      aria-label={avatarCopy.viewRun(entry.display_name)}
                      title={avatarCopy.viewRunTitle}
                      className="group flex min-w-0 flex-1 items-center gap-2 rounded-md text-left transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-md bg-background text-xs font-semibold text-muted-foreground">
                        <AgentAvatar
                          agent={{
                            name: entry.agent_id,
                            display_name: entry.display_name,
                            avatar_url: entry.avatar_url,
                            icon: entry.icon,
                          }}
                          className="size-full rounded-md border-0"
                        />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">
                        {entry.display_name}
                      </span>
                      {isLeader && (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {t.agentWorkbenchPanel.mainController}
                        </span>
                      )}
                      <ActivityIcon
                        className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                        aria-hidden="true"
                      />
                    </button>
                    {canRemove && (
                      <button
                        type="button"
                        onClick={handleRemove}
                        disabled={disabled}
                        aria-label={avatarCopy.remove(entry.display_name)}
                        title={avatarCopy.removeMember}
                        className="shrink-0 rounded p-0.5 text-muted-foreground opacity-70 transition-colors hover:bg-destructive/10 hover:text-destructive hover:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {!readOnly && (
          <>
            <div className="p-3">
              <p className="mb-2 text-xs leading-5 text-muted-foreground">
                {t.chatInputBox.collaboratorsOnDemandHint}
              </p>
          <label className="flex h-9 items-center gap-2 rounded-lg border border-border-default bg-background/45 px-2.5 transition-all duration-base hover:border-border-strong hover:bg-background/60 focus-within:border-ring focus-within:bg-background focus-within:ring-2 focus-within:ring-ring/20">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => event.stopPropagation()}
              placeholder={t.chatInputBox.collaboratorsSearchPlaceholder}
              aria-label={t.chatInputBox.collaboratorsSearchPlaceholder}
              className="h-auto min-w-0 flex-1 border-0 bg-transparent p-0 text-xs shadow-none outline-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
            />
          </label>
          {draftAgents.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {draftAgents.map((agent) => (
                <button
                  key={agent.name}
                  type="button"
                  aria-pressed={true}
                          onClick={() => toggleAgent(agent)}
                  disabled={disabled}
                  className="group inline-flex max-w-full items-center gap-1 rounded-lg border border-primary/20 bg-primary/8 px-1.5 py-0.5 text-xs text-primary transition-all duration-base hover:bg-destructive/10 hover:border-destructive/30 hover:text-destructive"
                >
                  <AgentAvatar
                    agent={agent}
                    className="size-4 rounded text-xs"
                  />
                  <span className="truncate">
                    {agent.display_name ?? agent.name}
                  </span>
                  <XIcon className="size-3 shrink-0 opacity-60 transition-opacity group-hover:opacity-100" />
                </button>
              ))}
            </div>
          )}
          <div className="mt-2 max-h-60 overflow-y-auto pr-1">
            {[
              {
                key: "primary",
                label: t.chatInputBox.collaboratorsCoreGroup,
                agents: primaryAgents,
                onDemand: false,
              },
              {
                key: "on-demand",
                label: t.chatInputBox.collaboratorsOnDemandGroup,
                agents: onDemandAgents.slice(0, 18),
                onDemand: true,
              },
            ].map((group) =>
              group.agents.length > 0 ? (
                <section
                  key={group.key}
                  className="mb-2 last:mb-0"
                  aria-label={group.label}
                >
                  <div className="sticky top-0 z-10 flex items-center gap-2 bg-popover/95 px-2 py-1 text-xs font-semibold text-muted-foreground backdrop-blur">
                    <span className="min-w-0 flex-1 truncate">
                      {group.label}
                    </span>
                    <span className="font-normal tabular-nums opacity-70">
                      {group.agents.length}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {group.agents.map((agent) => {
                      const selected = selectedSet.has(agent.name);
                      const label = agent.display_name ?? agent.name;
                      return (
                        <button
                          key={agent.name}
                          type="button"
                          data-capability-kind={
                            group.onDemand ? "on-demand" : "primary"
                          }
                          aria-pressed={selected}
                          onClick={() => toggleAgent(agent)}
                          disabled={disabled}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-all duration-base",
                            selected ? "bg-primary/8" : "hover:bg-muted/55",
                          )}
                        >
                          <AgentAvatar
                            agent={agent}
                            className="size-7 rounded-md text-xs"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                                {label}
                              </span>
                              {group.onDemand ? (
                                <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
                                  {t.chatInputBox.collaboratorsOnDemandBadge}
                                </span>
                              ) : null}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {agent.description || agent.name}
                            </span>
                          </span>
                          <span
                            className={cn(
                              "grid size-5 shrink-0 place-items-center rounded-md border transition-all duration-base",
                              selected
                                ? "border-primary/30 bg-primary/10 text-primary"
                                : "border-border-default text-transparent",
                            )}
                          >
                            <CheckIcon className="size-3.5" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null,
            )}
          </div>
          {humanInviteAction || externalBotAction ? (
            <div
              data-testid="collaborator-remote-invite"
              className="mt-2 space-y-1 border-t border-border-subtle pt-2 [&_[data-slot=button]]:w-full [&_[data-slot=button]]:justify-start"
            >
              {humanInviteAction}
              {externalBotAction}
            </div>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t p-3">
          <span className="text-xs text-muted-foreground">{avatarCopy.selected(effectiveIds.length)}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => changeOpen(false)}>{t.common.cancel}</Button>
              <Button size="sm" disabled={disabled || !changed} onClick={() => {
                if (!changed || disabled) return;
                if (selectedAgentIds.length === 0 && effectiveIds.length > 0) onTeamModeChange("cluster");
                onSelectedAgentIdsChange(effectiveIds);
                changeOpen(false);
              }}>{selectedAgentIds.length === 0 && effectiveIds.length > 0 ? avatarCopy.createGroup : avatarCopy.confirm}</Button>
            </div>
          </div>
          </>
        )}
        {onOpenCoordination && (
          <button type="button" className="mt-2 w-full rounded-md border-t px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => { onOpenChange?.(false); onOpenCoordination(); }}>
            {avatarCopy.history}
          </button>
        )}
      </DropdownMenuContent>
    </DropdownMenu>

    </div>
  );
}
