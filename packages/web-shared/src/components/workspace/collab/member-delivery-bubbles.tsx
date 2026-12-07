import { ArrowUpRightIcon } from "lucide-react";

import { AgentAvatar } from "@/components/workspace/agent-avatar";
import { emitAgentWorkbenchFocus } from "@/components/workspace/agent-workbench-events";
import { canonicalAgentId } from "@/core/agents/aliases";
import { useAgents } from "@/core/agents/hooks";
import { builtinPersonaDisplayName } from "@/core/agents/persona-display";
import type { CoordinationTask } from "@/core/cowork/coordination";

export function MemberDeliveryBubbles({
  tasks,
  members,
}: {
  tasks: CoordinationTask[];
  members: { id: string; name: string; owner?: string }[];
}) {
  const { agents: profiles } = useAgents();
  if (tasks.length === 0) return null;

  const memberName = (id: string) => {
    const canonical = canonicalAgentId(id);
    const listed = members.find(
      (m) => m.id === id || canonicalAgentId(m.id) === canonical,
    )?.name;
    return (listed || builtinPersonaDisplayName(canonical) || id).trim();
  };

  return (
    <div
      className="divide-y divide-border/40 border-t border-border/40"
      data-testid="member-delivery-bubbles"
    >
      {tasks.map((task) => {
        const canonicalId = canonicalAgentId(task.member_id);
        const displayName = memberName(task.member_id);
        const profile = profiles.find(
          (item) => canonicalAgentId(item.name) === canonicalId,
        );
        const preview = (task.result || "").trim();
        const inlinePreview = preview.replace(/\s+/g, " ");
        const inspectMember = () =>
          emitAgentWorkbenchFocus({
            agentId: task.member_id,
            agent: {
              id: task.member_id,
              name: displayName,
              profileId: task.member_id,
              status: "done",
              task: task.title,
              summary: preview || undefined,
            },
            tab: "agent",
            view: "screen",
          });

        return (
          <button
            key={task.id}
            type="button"
            onClick={inspectMember}
            aria-label={`查看 ${displayName} 独立进程`}
            title="查看独立进程"
            className="group flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-muted/35"
          >
            <AgentAvatar
              agent={{
                name: canonicalId || task.member_id,
                display_name: displayName,
                avatar_url: profile?.avatar_url,
                icon: profile?.icon,
              }}
              className="size-5 rounded-full"
            />
            <span className="shrink-0 text-xs font-medium text-foreground">
              {displayName}
            </span>
            {inlinePreview ? (
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground/80">
                {inlinePreview}
              </span>
            ) : (
              <span className="min-w-0 flex-1" />
            )}
            <ArrowUpRightIcon
              className="size-3 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-foreground"
              aria-hidden="true"
            />
          </button>
        );
      })}
    </div>
  );
}
