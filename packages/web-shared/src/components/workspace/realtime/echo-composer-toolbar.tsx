import { QueryClientContext } from "@tanstack/react-query";
import { RadioIcon, UsersIcon } from "lucide-react";
import { useContext, useMemo } from "react";

import { useAgents, type Agent } from "@/core/agents";
import { WHITE_GHOST_AGENT_ORDER } from "@/core/agents/persona-policy";
import { useI18n } from "@/core/i18n/hooks";
import { companionCopy } from "@/core/i18n/locales/companion";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline-types";
import { extractDelegationDispatches } from "@/components/workspace/realtime/delegation-dispatch-cards";
import {
  EchoLiveCompanionStatusStrip,
  useEchoLiveCompanion,
} from "@/components/workspace/realtime/echo-live-companion-controls";

const ROLE_NAMES: Record<string, string> = {
  eve: "Eve", kane: "Kane", luna: "Luna", raven: "Raven",
  zero: "Zero", leon: "Leon", shion: "Shion", noah: "Noah",
};

export interface EchoComposerToolbarProps {
  isLoading: boolean;
  events: readonly LiveToolEvent[];
  onInsertMention: (text: string) => void;
  onOpenTeamRoster?: () => void;
  ownerName?: string;
  latestAssistantText?: string;
  onVoiceAutoSend?: (message: { text: string; images?: File[] }) => void | boolean;
  /** Suppress the generic thinking strip when an explicit step-plan pill is already shown. */
  suppressGenericThinking?: boolean;
}

/**
 * Renders only active status strips above the composer (live voice/screen
 * companion state or running multi-agent coordination). When idle, it stays
 * completely invisible so the new-chat screen remains calm and uncluttered.
 */
function EchoComposerToolbarInner({
  isLoading,
  events,
  onInsertMention,
  onOpenTeamRoster,
  latestAssistantText,
  onVoiceAutoSend,
  suppressGenericThinking = false,
  agents,
}: EchoComposerToolbarProps & { agents: Agent[] }) {
  const copy = companionCopy(useI18n().locale);
  const liveCompanion = useEchoLiveCompanion({
    isLoading,
    latestAssistantText,
    onVoiceTranscript: onInsertMention,
    onVoiceAutoSend,
  });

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
      names.push(map.get(key) ?? ROLE_NAMES[key] ?? d.agentId);
    }
    return names;
  }, [agents, runningDispatches]);

  const showCoordination =
    runningDispatches.length > 0 || (isLoading && !suppressGenericThinking);
  if (!liveCompanion.showLiveStrip && !showCoordination) {
    return null;
  }

  return (
    <div className="mb-1.5 space-y-1.5">
      <EchoLiveCompanionStatusStrip companion={liveCompanion} />

      {showCoordination && (
        <div className="flex w-full justify-center">
          <div
            data-testid="echo-live-coordination-strip"
            className="inline-flex max-w-full items-center gap-2 rounded-full border border-border/60 bg-popover/92 py-1.5 pl-3 pr-2.5 text-xs shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)] backdrop-blur-xl"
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
                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-micro font-medium text-primary transition-colors hover:bg-primary/10"
              >
                <UsersIcon className="size-3" aria-hidden="true" />
                <span>{copy.roster}</span>
              </button>
            )}
          </div>
        </div>
      )}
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
