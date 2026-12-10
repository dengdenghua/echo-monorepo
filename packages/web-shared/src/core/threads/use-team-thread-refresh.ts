import { objectLike } from "@/core/utils/guards";
import { useEffect } from "react";

const IGNORED_REASONS = new Set(["annotation", "reaction", "pin"]);

export function useTeamThreadUpdateRefresh(
  threadId: string,
  lastTurnStatus: string | undefined,
  resume: () => Promise<void>,
): void {
  useEffect(() => {
    if (typeof window === "undefined" || !threadId || threadId === "new") {
      return;
    }
    const handleTeamThreadUpdate = (event: Event) => {
      const detail =
        event instanceof CustomEvent ? objectLike(event.detail) : undefined;
      const targetThreadId =
        typeof detail?.threadId === "string" ? detail.threadId.trim() : "";
      if (targetThreadId && targetThreadId !== threadId) return;
      const reason = typeof detail?.reason === "string" ? detail.reason : "";
      if (IGNORED_REASONS.has(reason)) return;
      if (lastTurnStatus === "inProgress") return;
      void resume();
    };
    window.addEventListener("echo:team-thread-update", handleTeamThreadUpdate);
    return () => {
      window.removeEventListener(
        "echo:team-thread-update",
        handleTeamThreadUpdate,
      );
    };
  }, [lastTurnStatus, resume, threadId]);
}
