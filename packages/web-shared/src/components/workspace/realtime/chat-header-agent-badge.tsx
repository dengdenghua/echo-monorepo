/**
 * ChatHeaderAgentBadge — extracted from `workspace/realtime/[thread_id]/page.tsx`
 * (P3 decomposition). Behavior-preserving move.
 */
import { useState, type ReactNode } from "react";
import type { useAgent } from "@/core/agents";
import { isEchoAgentId } from "@/components/brand/persona-glyph";
import type { CompanionMood } from "@/components/companion/companion-clips";
import { EchoPetAvatar } from "@/components/companion/echo-pet-avatar";
import { useAssistantDisplayName } from "@/core/agents/assistant-naming";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { getBackendBaseURL } from "@/core/config";
import { cn } from "@/lib/utils";

import type { ChatCollaborationRosterEntry } from "./task-collaborator-control";

function HeaderAvatarImage({
  src,
  alt,
  fallback,
}: {
  src: string;
  alt: string;
  fallback: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return <>{fallback}</>;
  }
  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailedSrc(src)}
      className="size-full object-cover"
    />
  );
}

export function ChatHeaderAgentBadge({
  agent,
  agentId,
  collaborators,
  petMood,
  animatedPet = false,
}: {
  agent: ReturnType<typeof useAgent>["agent"];
  agentId: string;
  collaborators?: ChatCollaborationRosterEntry[];
  petMood?: CompanionMood;
  animatedPet?: boolean;
}) {
  const isEcho = isEchoAgentId(agentId);
  const assistantDisplayName = useAssistantDisplayName();
  const label = isEcho
    ? assistantDisplayName
    : agent?.display_name?.trim() || agent?.name?.trim() || agentId;
  const icon = agent?.icon?.trim() || "";
  const initial = label.trim().charAt(0).toUpperCase() || "A";
  const avatarUrl = agent?.avatar_url
    ? withAgentAvatarVersion(
        agent.avatar_url.startsWith("http://") ||
          agent.avatar_url.startsWith("https://")
          ? agent.avatar_url
          : `${getBackendBaseURL()}${agent.avatar_url}`,
      )
    : "";

  const resolveAvatarUrl = (url?: string | null): string => {
    if (!url) return "";
    return withAgentAvatarVersion(
      url.startsWith("http://") || url.startsWith("https://")
        ? url
        : `${getBackendBaseURL()}${url}`,
    );
  };

  // Multi-agent mode: show avatars side by side
  if (collaborators && collaborators.length > 1) {
    const displayAgents = collaborators.slice(0, 4);
    const extraCount = collaborators.length - displayAgents.length;
    const displayLabel =
      collaborators.length === 2
        ? collaborators.map((a) => a.display_name).join("、")
        : `${collaborators[0]?.display_name || label} 等${collaborators.length}人`;
    return (
      <div
        className="inline-flex h-8 max-w-[220px] shrink-0 items-center gap-1.5 px-1.5 text-xs text-foreground/88"
        title={collaborators.map((a) => a.display_name).join("、")}
      >
        <span className="flex items-center -space-x-1.5">
          {displayAgents.map((collab, index) => {
            const collabAvatar = resolveAvatarUrl(collab.avatar_url);
            const collabInitial = (collab.display_name || collab.name)
              .charAt(0)
              .toUpperCase();
            return (
              <span
                key={collab.agent_id}
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-background bg-muted text-xs font-semibold text-muted-foreground",
                  index === 0 && "z-30",
                  index === 1 && "z-20",
                  index === 2 && "z-10",
                )}
              >
                {isEchoAgentId(collab.agent_id) ? (
                  <EchoPetAvatar size="fill" alt={collab.display_name} />
                ) : collabAvatar ? (
                  <HeaderAvatarImage
                    src={collabAvatar}
                    alt={collab.display_name}
                    fallback={
                      collab.icon?.trim() ? (
                        <span className="text-micro leading-none">
                          {collab.icon.trim()}
                        </span>
                      ) : (
                        collabInitial
                      )
                    }
                  />
                ) : collab.icon?.trim() ? (
                  <span className="text-micro leading-none">
                    {collab.icon.trim()}
                  </span>
                ) : (
                  collabInitial
                )}
              </span>
            );
          })}
          {extraCount > 0 && (
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 border-background bg-muted text-micro font-semibold text-muted-foreground z-0">
              +{extraCount}
            </span>
          )}
        </span>
        <span className="truncate">{displayLabel}</span>
      </div>
    );
  }

  if (!label || label === "general") return null;
  return (
    <div
      className="inline-flex h-8 max-w-[180px] shrink-0 items-center gap-1.5 px-1.5 text-xs text-foreground/88"
      title={label}
    >
      {isEcho ? (
        <EchoPetAvatar
          size="xs"
          mood={petMood}
          animated={animatedPet}
          showStatusDot={Boolean(petMood)}
          alt={label}
        />
      ) : (
        <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xs font-semibold text-muted-foreground">
          {avatarUrl ? (
            <HeaderAvatarImage
              src={avatarUrl}
              alt={label}
              fallback={icon || initial}
            />
          ) : icon ? (
            icon
          ) : (
            initial
          )}
        </span>
      )}
      <span className="truncate">{label}</span>
    </div>
  );
}
