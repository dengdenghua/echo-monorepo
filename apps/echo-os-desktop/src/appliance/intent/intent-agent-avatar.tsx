import { useState } from "react";
import { BotIcon } from "lucide-react";

import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { getBackendBaseURL } from "@/core/config";
import { cn } from "@/lib/utils";
import type { DesktopAgentOption } from "./intent-surface-helpers";

export function resolveMenuAgentAvatarSrc(url?: string | null): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return withAgentAvatarVersion(trimmed);
  }
  if (trimmed.startsWith("/api/") || trimmed.startsWith("api/")) {
    const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return withAgentAvatarVersion(`${getBackendBaseURL()}${path}`);
  }
  return withAgentAvatarVersion(trimmed);
}

export function AgentMenuAvatar({
  agent,
  sizeClassName,
  iconClassName,
}: {
  agent?: DesktopAgentOption | null;
  sizeClassName: string;
  iconClassName: string;
}) {
  const src = resolveMenuAgentAvatarSrc(agent?.avatarUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return <BotIcon className={iconClassName} aria-hidden />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-full bg-black/5 ring-1 ring-black/10 dark:bg-white/10 dark:ring-white/15",
        sizeClassName,
      )}
    >
      <img
        src={src}
        alt=""
        className="size-full object-cover"
        decoding="async"
        onError={() => setFailedSrc(src)}
      />
    </span>
  );
}
