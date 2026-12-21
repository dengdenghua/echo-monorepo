import {
  type ComputerCopilotActiveRun,
  fetchComputerCopilotStatus,
} from "./api";

/** A reply for a previous run must never confirm an action on the current one. */
export function acknowledgesRun(
  reply: { ok: boolean; run_id?: string },
  runId: string,
): boolean {
  return Boolean(runId?.trim()) && reply.ok === true && reply.run_id === runId;
}

/** Keep at most one status request in flight and ignore replies after teardown. */
export function watchCopilotRun(
  onRun: (run: ComputerCopilotActiveRun | null) => void,
  interval = 2500,
) {
  let mounted = true;
  let pending = false;
  async function poll() {
    if (pending || !mounted) return;
    pending = true;
    try {
      const next = await fetchComputerCopilotStatus();
      if (mounted)
        onRun(
          next?.ok && next.active_run?.run_id?.trim() ? next.active_run : null,
        );
    } catch {
      // A transient network failure must not silently turn live steering into chat.
      // The server validates the visible ID even if its run has just ended.
    } finally {
      pending = false;
    }
  }
  void poll();
  const timer = window.setInterval(() => void poll(), interval);
  return () => {
    mounted = false;
    window.clearInterval(timer);
  };
}
