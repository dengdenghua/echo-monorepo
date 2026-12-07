// Read-only companion projection of server-confirmed turns. Never starts work.
type Row = { task_id: string; thread_id: string; title: string; status: string; phase?: "thinking" | "working"; updated_at: string };
type RecordRow = { row: Row; owner: object; scope: string };
const rows = new Map<string, RecordRow>();
const text = (v: unknown, n = 160) => typeof v === "string" ? v.slice(0, n) : "";
const account = () => typeof sessionStorage === "undefined" ? "" : sessionStorage.getItem("echo_auth_token") || "";
const live = new Set(["running", "pending", "waiting_approval", "paused"]);
const STATUS_MAP: Record<string, string> = {
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  canceled: "cancelled",
  interrupted: "disconnected",
  paused: "paused",
};
const ITEM_WORKING_KINDS = new Set([
  "agentMessage",
  "commandExecution",
  "fileChange",
  "mcpToolCall",
  "dynamicToolCall",
  "webSearch",
  "computerToolCall",
  "toolCall",
]);
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export const COMPANION_ACTIVITY_EVENT = "echo:companion-activity-change";

function notifyCompanionActivity(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(COMPANION_ACTIVITY_EVENT));
  } catch {
    /* Ignore in restricted or non-DOM test environments. */
  }
}

export function companionActivitySnapshot(): Row[] {
  const scope = account();
  for (const [id, value] of rows) if (value.scope !== scope) rows.delete(id);
  return [...rows.values()].map(({ row }) => ({ ...row }));
}
if (typeof window !== "undefined") {
  Object.defineProperty(window, "echoCompanionActivity", { configurable: true, value: companionActivitySnapshot });
}

export function createCompanionActivityObserver() {
  const owner = {}, scope = account();
  return {
    response(method: string, value: unknown) {
      if (method !== 'thread/resume' || account() !== scope || !isRecord(value)) return;
      const threadId = isRecord(value.thread) ? text(value.thread.id) : "";
      if (!threadId || !Array.isArray(value.turns)) return;
      for (const turn of value.turns) {
        if (!isRecord(turn)) continue;
        const id=text(turn.id), existing=rows.get(id), status=text(turn.status);
        // Resume is server evidence, but opening old history is not a new success.
        if (!id || (status !== 'inProgress' && !existing)) continue;
        this.notification({method:status==='inProgress'?'turn/started':'turn/completed',params:{threadId,turn}});
        if (status==='inProgress' && Array.isArray(turn.items)) {
          const item=turn.items.filter((i): i is Record<string, unknown> => isRecord(i) && i.type!=='userMessage').at(-1);
          if(item)this.notification({method:'item/started',params:{threadId,turnId:id,item}});
        }
      }
    },
    notification(note: { method: string; params?: unknown }) {
      if (account() !== scope || !isRecord(note.params)) return;
      const p = note.params;
      if (["item/started", "item/completed", "item/agentMessage/delta", "item/reasoning/textDelta", "item/reasoning/summaryTextDelta"].includes(note.method)) {
        const record = rows.get(text(p.turnId));
        if (!record || record.scope !== scope || record.row.thread_id !== p.threadId || !live.has(record.row.status)) return;
        const kind = isRecord(p.item) ? text(p.item.type) : "";
        const thinking = kind === "reasoning" || note.method.startsWith("item/reasoning/");
        const working = ITEM_WORKING_KINDS.has(kind) || note.method === "item/agentMessage/delta";
        if (thinking || working) {
          const nextPhase = thinking ? "thinking" : "working";
          if (record.row.phase !== nextPhase) {
            record.row = { ...record.row, phase: nextPhase };
            notifyCompanionActivity();
          }
        }
        return;
      }
      if (!["turn/started", "turn/completed", "turn/interrupted"].includes(note.method)) return;
      const turn = isRecord(p.turn) ? p.turn : null;
      const id = text(turn?.id ?? p.turnId);
      const thread = text(p.threadId ?? turn?.threadId);
      if (!id || !thread) return;
      const old = rows.get(id)?.row;
      const raw = text(turn?.status);
      const status = note.method === "turn/interrupted" ? "disconnected" : note.method === "turn/started" ? "running" : STATUS_MAP[raw] || "unknown";
      // Late replay of a start cannot resurrect a terminal run.
      if (old && !live.has(old.status) && old.status !== "disconnected" && status === "running") return;
      const firstUser = Array.isArray(turn?.items)
        ? turn.items.find((i): i is Record<string, unknown> => isRecord(i) && i.type === "userMessage")
        : undefined;
      rows.set(id, { owner, scope, row: { task_id: id, thread_id: thread, title: text(firstUser?.text, 100) || old?.title || "当前对话", status, phase: status === "running" ? old?.phase || "thinking" : undefined, updated_at: new Date().toISOString() } });
      while (rows.size > 100) rows.delete(rows.keys().next().value!);
      notifyCompanionActivity();
    },
    disconnect() {
      let changed = false;
      for (const value of rows.values()) {
        if (value.owner === owner && live.has(value.row.status)) {
          value.row = { ...value.row, status: "disconnected", updated_at: new Date().toISOString() };
          changed = true;
        }
      }
      if (changed) notifyCompanionActivity();
    },
  };
}
