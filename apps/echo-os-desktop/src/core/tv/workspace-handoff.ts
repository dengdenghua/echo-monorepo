import {
  hasCrossScreenHandoff,
  pushCrossScreenHandoff,
  type CrossScreenHandoff,
} from "@/core/ambient/ambient-os";
import { tvRequest } from "@/core/tv/api";
import { isRecord } from "@/core/utils/guards";
import { uuid } from "@/core/utils/uuid";

export type HandoffInput = Pick<CrossScreenHandoff, "threadId" | "title" | "prompt" | "summary">;
type Receipt = { ok: boolean; received: boolean };
type Enqueued = { ok: boolean; command: { id: string; type: string } };
export type HandoffState = "queued" | "received" | "unconfirmed" | "local-only" | "failed";

const prefix = "/api/appliance/tv-os";
export const HANDOFF_COMMAND = "workspace.handoff";

function receipt(id: string, method: "GET" | "POST", signal: AbortSignal) {
  return tvRequest<Receipt>(
    `${prefix}/commands/${encodeURIComponent(id)}/receipt`, method, undefined, signal,
  );
}

/** Retain the on-device card even when the TV is offline. Only a receipt confirms delivery. */
export async function deliverWorkspaceHandoff(
  input: HandoffInput,
  actor: string,
  signal: AbortSignal,
  notify: (state: HandoffState) => void,
) {
  if (signal.aborted) return;
  const title = input.title.trim().slice(0, 160) || "桌面任务";
  const threadId = input.threadId?.trim() || null;
  const prompt = input.prompt?.trim().slice(0, 2000);
  if ((!threadId && !prompt) || (threadId && threadId.length > 256)) {
    notify("failed");
    return;
  }
  const handoffId = uuid();
  let local = false;
  try {
    pushCrossScreenHandoff({ ...input, title, threadId, direction: "desktop-to-tv" }, actor, handoffId);
    local = hasCrossScreenHandoff(handoffId, actor);
  } catch {
    // Remote delivery still works when browser storage is unavailable.
  }
  let queued = false;
  try {
    // A handoff is an invitation. Never send the original URL, query string,
    // or a private summary to the TV, or run the prompt as a remote action.
    const result = await tvRequest<Enqueued>(`${prefix}/handoffs`, "POST", {
      handoffId, title, threadId, ...(!threadId && prompt ? { prompt } : {}),
    }, AbortSignal.any([signal, AbortSignal.timeout(6000)]));
    if (signal.aborted) return;
    if (!result?.ok || !result.command?.id || result.command.type !== HANDOFF_COMMAND) {
      notify(local ? "local-only" : "failed");
      return;
    }
    queued = true;
    notify("queued");
    const waitSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
    for (const delay of [300, 600, 1000, 1500, 2000, 2400]) {
      await new Promise<void>((resolve) => {
        if (waitSignal.aborted) return resolve();
        const finish = () => {
          window.clearTimeout(timer);
          waitSignal.removeEventListener("abort", finish);
          resolve();
        };
        const timer = window.setTimeout(finish, delay);
        waitSignal.addEventListener("abort", finish, { once: true });
      });
      if (signal.aborted) return;
      if (waitSignal.aborted) break;
      const status = await receipt(result.command.id, "GET", waitSignal);
      if (signal.aborted) return;
      if (status?.ok && status.received) {
        notify("received");
        return;
      }
    }
    notify("unconfirmed");
  } catch {
    if (!signal.aborted) notify(queued ? "unconfirmed" : local ? "local-only" : "failed");
  }
}

/** Authenticated command bus only. Agent-authored TV actions never enter here. */
export async function receiveWorkspaceHandoff(
  commandId: string,
  payload: unknown,
  actor: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted || !commandId || !isRecord(payload)) return false;
  const { handoffId, title, threadId, prompt } = payload;
  if (
    typeof handoffId !== "string" || !handoffId.trim() || handoffId.length > 128 ||
    typeof title !== "string" || !title.trim() || title.length > 160 ||
    (threadId !== null && (typeof threadId !== "string" || !threadId.trim() || threadId.length > 256)) ||
    (prompt != null && (typeof prompt !== "string" || prompt.length > 2000)) ||
    (!threadId && !prompt?.trim())
  ) return false;
  pushCrossScreenHandoff({
    direction: "desktop-to-tv", title, threadId, prompt: prompt ?? null,
  }, actor, handoffId);
  if (!hasCrossScreenHandoff(handoffId, actor)) return false;
  const status = await receipt(commandId, "POST", AbortSignal.any([signal, AbortSignal.timeout(4000)]));
  return Boolean(status?.ok && status.received);
}
