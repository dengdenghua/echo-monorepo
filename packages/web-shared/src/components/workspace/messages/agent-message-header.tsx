import { Badge } from "@/components/ui/badge";
import { EchoPetAvatar } from "@/components/companion/echo-pet-avatar";
import { getBackendBaseURL } from "@/core/config";
import { isEchoAgentId, PersonaGlyph } from "@/components/brand/persona-glyph";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";
import { emitAgentWorkbenchFocus } from "../agent-workbench-events";

interface AgentMessageHeaderProps {
  agentDisplayName: string;
  agentId?: string;
  avatarUrl?: string;
  icon?: string | null;
  role?: "tl" | "member";
  onInspectProcess?: () => void;
}

export function AgentAvatar({
  agentDisplayName,
  agentId,
  avatarUrl,
  className = "h-6 w-6 rounded-xl",
}: {
  agentDisplayName: string;
  /** Lets the default Echo agent wear the synced 回芽 pet portrait. */
  agentId?: string | null;
  avatarUrl?: string;
  /** Legacy emoji icon; accepted for callers but never drawn (BRAND.md). */
  icon?: string | null;
  className?: string;
}) {
  const backendBase = getBackendBaseURL();
  const fullAvatarUrl = avatarUrl
    ? avatarUrl.startsWith("http")
      ? avatarUrl
      : `${backendBase}${avatarUrl}`
    : null;
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [loadedAvatarUrl, setLoadedAvatarUrl] = useState<string | null>(null);
  useEffect(() => {
    setFailedAvatarUrl(null);
    setLoadedAvatarUrl(null);
  }, [fullAvatarUrl]);
  const isEcho = isEchoAgentId(agentId);
  const showImage =
    !isEcho && Boolean(fullAvatarUrl && failedAvatarUrl !== fullAvatarUrl);

  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border text-xs leading-none shadow-[0_1px_2px_rgba(15,23,42,0.05)]",
        isEcho
          ? "border-primary/20 bg-primary/10 text-primary"
          : "border-border-subtle bg-card text-foreground",
        className,
      )}
    >
      {isEcho ? (
        <EchoPetAvatar size="fill" alt={agentDisplayName} />
      ) : (
        <>
          <PersonaGlyph agentId={agentId} name={agentDisplayName} />
          {showImage && fullAvatarUrl ? (
            <img
              src={fullAvatarUrl}
              alt={agentDisplayName}
              className={cn(
                "absolute inset-0 h-full w-full object-cover transition-opacity duration-150",
                loadedAvatarUrl === fullAvatarUrl ? "opacity-100" : "opacity-0",
              )}
              onLoad={() => setLoadedAvatarUrl(fullAvatarUrl)}
              onError={() => setFailedAvatarUrl(fullAvatarUrl)}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

export function AgentMessageHeader({
  agentDisplayName,
  agentId,
  avatarUrl,
  icon,
  role,
  onInspectProcess,
}: AgentMessageHeaderProps) {
  const canInspect = Boolean(onInspectProcess || agentId?.trim());
  const handleInspect = () => {
    if (onInspectProcess) {
      onInspectProcess();
      return;
    }
    if (!agentId?.trim()) return;
    emitAgentWorkbenchFocus({
      agentId,
      agent: {
        id: agentId,
        name: agentDisplayName,
        profileId: agentId,
        role,
        status: "done",
        task: "",
      },
      tab: "agent",
      view: "screen",
    });
  };
  return (
    <div className="mt-3 mb-1 flex items-center gap-2 first:mt-0">
      {canInspect ? (
        <button
          type="button"
          onClick={handleInspect}
          title="查看独立进程"
          className="group inline-flex items-center gap-2 rounded-md text-left hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <AgentAvatar
            agentDisplayName={agentDisplayName}
            agentId={agentId}
            avatarUrl={avatarUrl}
            icon={icon}
          />
          <span className="text-sm font-semibold group-hover:underline">
            {agentDisplayName}
          </span>
        </button>
      ) : (
        <>
          <AgentAvatar
            agentDisplayName={agentDisplayName}
            avatarUrl={avatarUrl}
            icon={icon}
          />
          <span className="text-sm font-semibold">{agentDisplayName}</span>
        </>
      )}
      {role === "tl" && (
        <Badge
          variant="outline"
          className="border-border bg-muted/60 text-muted-foreground px-1.5 py-0 text-xs leading-4"
        >
          TL
        </Badge>
      )}
    </div>
  );
}
