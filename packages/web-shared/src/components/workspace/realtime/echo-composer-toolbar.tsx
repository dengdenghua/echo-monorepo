import { QueryClientContext } from "@tanstack/react-query";
import { AtSignIcon, ChevronLeftIcon, ChevronRightIcon, RadioIcon, UsersIcon } from "lucide-react";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useAgents, type Agent } from "@/core/agents";
import { WHITE_GHOST_AGENT_ORDER } from "@/core/agents/persona-policy";
import { useI18n } from "@/core/i18n/hooks";
import { companionCopy, type CompanionCopy } from "@/core/i18n/locales/companion";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline-types";
import { extractDelegationDispatches } from "@/components/workspace/realtime/delegation-dispatch-cards";
import {
  EchoLiveCompanionPills,
  EchoLiveCompanionStatusStrip,
  useEchoLiveCompanion,
} from "@/components/workspace/realtime/echo-live-companion-controls";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import "./echo-composer-toolbar.css";

const ROLE_NAMES: Record<string, string> = {
  eve: "Eve", kane: "Kane", luna: "Luna", raven: "Raven",
  zero: "Zero", leon: "Leon", shion: "Shion", noah: "Noah",
};

const QUICK_ROLE_ORDER = [
  "eve",
  "kane",
  "luna",
  "raven",
  "zero",
  "leon",
  "shion",
  "noah",
] as const;

export interface EchoComposerToolbarProps {
  isLoading: boolean;
  events: readonly LiveToolEvent[];
  onInsertMention: (text: string) => void;
  onOpenTeamRoster?: () => void;
  ownerName?: string;
  latestAssistantText?: string;
  onVoiceAutoSend?: (message: { text: string; images?: File[] }) => void | boolean;
}

function resolveQuickRoles(agents: Agent[], tags: CompanionCopy["roleTags"]): { id: string; chipLabel: string }[] {
  const byId = new Map<string, Agent>();
  for (const agent of agents) {
    if (agent.name === "echo" || agent.name.startsWith("nonexistent_")) continue;
    byId.set(agent.name, agent);
  }
  const out: { id: string; chipLabel: string }[] = [];
  for (const id of QUICK_ROLE_ORDER) {
    const found = byId.get(id);
    const display = found?.display_name?.split("/")[0]?.trim() || ROLE_NAMES[id];
    out.push({ id, chipLabel: `${display} ${tags[id]}` });
    byId.delete(id);
  }
  for (const extra of Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name))) {
    const display = extra.display_name?.trim() || extra.name;
    out.push({ id: extra.name, chipLabel: display });
  }
  return out;
}

function EchoComposerToolbarInner({
  isLoading,
  events,
  onInsertMention,
  onOpenTeamRoster,
  ownerName = "Echo",
  latestAssistantText,
  onVoiceAutoSend,
  agents,
}: EchoComposerToolbarProps & { agents: Agent[] }) {
  const copy = companionCopy(useI18n().locale);
  const roles = useMemo(() => resolveQuickRoles(agents, copy.roleTags), [agents, copy]);
  const liveCompanion = useEchoLiveCompanion({
    isLoading,
    latestAssistantText,
    onVoiceTranscript: onInsertMention,
    onVoiceAutoSend,
  });
  const viewportRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [rolesExpanded, setRolesExpanded] = useState(false);

  const runningDispatches = useMemo(
    () => extractDelegationDispatches(events).filter((d) => d.status === "running"),
    [events],
  );
  const showRoleRail = rolesExpanded || runningDispatches.length > 0;

  useLayoutEffect(() => {
    if (!showRoleRail) {
      setEdges((old) => (old.left || old.right ? { left: false, right: false } : old));
      return;
    }
    const viewport = viewportRef.current;
    const chips = chipsRef.current;
    if (!viewport || !chips) return;
    const measure = () => {
      const left = viewport.scrollLeft > 1;
      const right = viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft > 1;
      setEdges((old) => old.left === left && old.right === right ? old : { left, right });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(viewport);
    observer?.observe(chips);
    viewport.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer?.disconnect();
      viewport.removeEventListener("scroll", measure);
    };
  }, [showRoleRail]);

  function scrollRoles(direction: number) {
    const viewport = viewportRef.current;
    if (viewport) viewport.scrollBy({ left: direction * Math.max(1, viewport.clientWidth - 80) });
  }

  const runningLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) {
      map.set(a.name.toLowerCase(), a.display_name?.trim() || a.name);
    }
    const seen = new Set<string>();
    const names: string[] = [];
    for (const d of runningDispatches) {
      const key = d.agentId.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(map.get(key) ?? ROLE_NAMES[key] ?? d.agentId);
    }
    return names;
  }, [agents, runningDispatches]);

  return (
    <div className="mb-1.5 space-y-1.5">
      <EchoLiveCompanionStatusStrip companion={liveCompanion} />

      {(isLoading || runningDispatches.length > 0) && (
        <div
          data-testid="echo-live-coordination-strip"
          className="flex items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs"
        >
          <div className="flex min-w-0 items-center gap-2 text-foreground/90">
            <RadioIcon
              className="size-3.5 shrink-0 animate-pulse text-primary"
              aria-hidden="true"
            />
            <span className="truncate">
              {runningLabels.length > 0
                ? copy.coordinating(runningLabels, runningDispatches.length)
                : copy.thinking}
            </span>
          </div>
          {onOpenTeamRoster && (
            <button
              type="button"
              onClick={onOpenTeamRoster}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-micro font-medium text-primary hover:bg-primary/10"
            >
              <UsersIcon className="size-3" aria-hidden="true" />
              <span>{copy.roster}</span>
            </button>
          )}
        </div>
      )}

      <div className="flex min-w-0 items-center gap-2 sm:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border-subtle px-2.5 text-xs">
              <AtSignIcon className="size-3" aria-hidden="true" />{copy.assignTo}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="max-h-[45dvh] overflow-y-auto">
            {roles.map(role => <DropdownMenuItem key={role.id} onSelect={() => onInsertMention(`@${role.id} `)}>@{role.chipLabel}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{ownerName}</span>
        <EchoLiveCompanionPills companion={liveCompanion} compact />
      </div>
      <div
        data-testid="echo-quick-mention-bar"
        className="hidden min-w-0 items-center gap-1.5 pb-0.5 sm:flex"
      >
        <button
          type="button"
          data-testid="echo-roles-toggle"
          aria-expanded={showRoleRail}
          onClick={() => setRolesExpanded((prev) => !prev)}
          className={cn(
            "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2.5 text-micro font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
            showRoleRail
              ? "border-primary/30 bg-primary/8 text-foreground"
              : "border-border-subtle bg-card/70 text-muted-foreground hover:border-primary/35 hover:bg-muted/70 hover:text-foreground",
          )}
        >
          <AtSignIcon className="size-3" aria-hidden="true" />
          <span>{copy.assignTo}</span>
          <ChevronRightIcon
            className={cn(
              "size-3 opacity-70 transition-transform motion-reduce:transition-none",
              showRoleRail && "rotate-90",
            )}
            aria-hidden="true"
          />
        </button>
        {showRoleRail ? (
          <div className="relative min-w-0 flex-1">
            <div
              ref={viewportRef}
              data-before={edges.left || undefined}
              data-after={edges.right || undefined}
              className="echo-quick-role-viewport overflow-x-auto overscroll-x-contain scroll-px-11 motion-safe:scroll-smooth [scrollbar-width:none]"
            >
              <div ref={chipsRef} className="flex w-max items-center gap-1.5">
                {roles.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => onInsertMention(`@${role.id} `)}
                    className="inline-flex h-6 shrink-0 items-center rounded-full border border-border-subtle bg-card/80 px-2.5 text-micro font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/70 hover:text-foreground focus-visible:outline-offset-[-2px]"
                  >
                    @{role.chipLabel}
                  </button>
                ))}
              </div>
            </div>
            {(["left", "right"] as const).map((side) => {
              const before = side === "left";
              const Icon = before ? ChevronLeftIcon : ChevronRightIcon;
              return (
                <button
                  key={side}
                  type="button"
                  aria-label={before ? copy.previousRoles : copy.nextRoles}
                  aria-hidden={!edges[side]}
                  disabled={!edges[side]}
                  onClick={() => scrollRoles(before ? -1 : 1)}
                  className={cn(
                    "absolute inset-y-0 flex w-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground motion-safe:transition-opacity disabled:pointer-events-none disabled:opacity-0",
                    before ? "left-0" : "right-0",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="min-w-0 flex-1" />
        )}
        <EchoLiveCompanionPills companion={liveCompanion} />
      </div>
    </div>
  );
}

function EchoComposerToolbarWithQuery(props: EchoComposerToolbarProps) {
  const { agents } = useAgents();
  return <EchoComposerToolbarInner {...props} agents={agents} />;
}

export function EchoComposerToolbar(props: EchoComposerToolbarProps) {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) {
    return (
      <EchoComposerToolbarInner
        {...props}
        agents={WHITE_GHOST_AGENT_ORDER.map((id) => ({
          name: id,
          display_name: ROLE_NAMES[id] ?? id,
          description: "",
          model: "auto",
          tool_groups: null,
        }))}
      />
    );
  }
  return <EchoComposerToolbarWithQuery {...props} />;
}
