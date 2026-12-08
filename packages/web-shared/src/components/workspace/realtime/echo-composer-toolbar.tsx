import { QueryClientContext } from "@tanstack/react-query";
import { AtSignIcon, RadioIcon, UsersIcon } from "lucide-react";
import { useContext, useMemo } from "react";

import { useAgents, type Agent } from "@/core/agents";
import { WHITE_GHOST_AGENT_ORDER } from "@/core/agents/persona-policy";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline-types";
import { extractDelegationDispatches } from "@/components/workspace/realtime/delegation-dispatch-cards";

const QUICK_ROLE_TAGS: Record<string, { label: string; tag: string }> = {
  eve: { label: "Eve", tag: "办公" },
  kane: { label: "Kane", tag: "工程" },
  luna: { label: "Luna", tag: "内容" },
  raven: { label: "Raven", tag: "自动化" },
  zero: { label: "Zero", tag: "科研" },
  leon: { label: "Leon", tag: "管家" },
  shion: { label: "Shion", tag: "电商" },
  noah: { label: "Noah", tag: "战略" },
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
}

function resolveQuickRoles(agents: Agent[]): { id: string; chipLabel: string }[] {
  if (agents.length === 0) {
    return QUICK_ROLE_ORDER.map((id) => {
      const meta = QUICK_ROLE_TAGS[id];
      return {
        id,
        chipLabel: meta ? `${meta.label} ${meta.tag}` : id,
      };
    });
  }
  const byId = new Map<string, Agent>();
  for (const agent of agents) {
    if (agent.name === "echo" || agent.name.startsWith("nonexistent_")) continue;
    byId.set(agent.name, agent);
  }
  const out: { id: string; chipLabel: string }[] = [];
  for (const id of QUICK_ROLE_ORDER) {
    const found = byId.get(id);
    const meta = QUICK_ROLE_TAGS[id];
    if (found) {
      const display = (found.display_name?.trim() || meta?.label || id).split("/")[0]?.trim() || id;
      out.push({
        id,
        chipLabel: meta ? `${display} ${meta.tag}` : display,
      });
      byId.delete(id);
    } else if (meta) {
      out.push({ id, chipLabel: `${meta.label} ${meta.tag}` });
    }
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
  agents,
}: EchoComposerToolbarProps & { agents: Agent[] }) {
  const roles = useMemo(() => resolveQuickRoles(agents), [agents]);

  const runningDispatches = useMemo(
    () => extractDelegationDispatches(events).filter((d) => d.status === "running"),
    [events],
  );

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
      names.push(map.get(key) ?? QUICK_ROLE_TAGS[key]?.label ?? d.agentId);
    }
    return names;
  }, [agents, runningDispatches]);

  return (
    <div className="mb-1.5 space-y-1.5">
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
                ? `小怪兽正在协调 ${runningLabels.join("、")} 并行处理中（${runningDispatches.length} 项）…`
                : "Echo 小怪兽正在思考并调配团队资源…"}
            </span>
          </div>
          {onOpenTeamRoster && (
            <button
              type="button"
              onClick={onOpenTeamRoster}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
            >
              <UsersIcon className="size-3" aria-hidden="true" />
              <span>团队值班表</span>
            </button>
          )}
        </div>
      )}

      <div
        data-testid="echo-quick-mention-bar"
        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]"
      >
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
          <AtSignIcon className="size-3" aria-hidden="true" />
          <span>派给</span>
        </span>
        {roles.map((role) => (
          <button
            key={role.id}
            type="button"
            onClick={() => onInsertMention(`@${role.id} `)}
            className="inline-flex h-6 shrink-0 items-center rounded-full border border-border-subtle bg-card/80 px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted/70 hover:text-foreground"
          >
            @{role.chipLabel}
          </button>
        ))}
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
          display_name: QUICK_ROLE_TAGS[id]?.label ?? id,
          description: "",
          model: "auto",
          tool_groups: null,
        }))}
      />
    );
  }
  return <EchoComposerToolbarWithQuery {...props} />;
}
