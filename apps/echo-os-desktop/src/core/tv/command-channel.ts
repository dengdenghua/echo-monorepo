import { isRecord } from "@/core/utils/guards";
import {
  pollPendingTVCommands,
  subscribeTVOSEvents,
  validateTVActionObject,
  type TVAction,
  type TVAutomationConfig,
} from "./tv-os";
import { HANDOFF_COMMAND, receiveWorkspaceHandoff } from "./workspace-handoff";

/** Subscribe first, then catch up the queue. The server retains at most 50
 * commands for 60 seconds. IDs survive overlapping reads and sequence resets. */
export function startTVCommandChannel(
  actor: string,
  onAction: (action: TVAction) => void,
  onAutomations: (config: TVAutomationConfig) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const seen = new Set<string>();
  let connected = false;
  let polling = false;
  let retry = false;

  function apply(cmd: unknown) {
    if (signal.aborted || !isRecord(cmd)) return;
    const { id, type, payload } = cmd;
    if (typeof id !== "string" || !id || seen.has(id)) return;
    seen.add(id);
    if (seen.size > 100) seen.delete(seen.values().next().value!);
    if (type === HANDOFF_COMMAND) {
      void receiveWorkspaceHandoff(id, payload, actor, signal).catch(() => false).then((ok) => {
        if (ok || signal.aborted) return;
        seen.delete(id);
        retry = true;
      });
      return;
    }
    const action = validateTVActionObject({ ...(isRecord(payload) ? payload : {}), type });
    if (action) onAction(action);
  }

  async function catchUp() {
    if (polling || signal.aborted) return;
    polling = true;
    retry = false;
    try {
      const result = await pollPendingTVCommands(0, AbortSignal.any([signal, AbortSignal.timeout(5000)]));
      for (const cmd of result?.commands ?? []) apply(cmd);
    } catch {
      retry = true;
    } finally {
      polling = false;
    }
  }

  if (typeof fetch === "function") {
    void subscribeTVOSEvents((event, data) => {
      if (signal.aborted) return;
      if (event === "ready") {
        connected = true;
        // Include commands sent before this connection opened.
        if (polling) retry = true;
        else void catchUp();
      } else if (event === "command") {
        apply(data.command);
      } else if (event === "automations.updated" && isRecord(data.automations)) {
        onAutomations(data.automations as unknown as TVAutomationConfig);
      }
    }, signal).catch(() => undefined).finally(() => {
      connected = false;
    });
  }
  const timer = window.setInterval(() => {
    if (!connected || retry) void catchUp();
  }, 2500);
  return () => {
    controller.abort();
    window.clearInterval(timer);
  };
}
