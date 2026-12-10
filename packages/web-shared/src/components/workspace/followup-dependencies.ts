import {
  normalizeWorkspaceArtifactRef,
  urlOfArtifact,
} from "@/core/artifacts/utils";
import type { Turn } from "@/core/realtime/items";

export type FollowupProducer =
  { turnId: string } | { queuedId: string } | { text: string; after?: string };
export type FollowupEntry = {
  id: string;
  text: string;
  prerequisites?: string[];
  producer?: FollowupProducer;
};

// Only infer dependencies shared with the upstream request. A new filename
// mentioned solely by this entry may be its own intended output.
export function referencedOutputs(
  upstream: string,
  downstream: string,
): string[] {
  const paths = Array.from(
    upstream.matchAll(
      /[`"'](output\/final\/[^\r\n`"']+\.[a-z\d]+)[`"']|\b(output\/final\/(?:[\p{L}\p{N}_.-]+\/)*[\p{L}\p{N}_.-]+\.[a-z\d]+)/giu,
    ),
    (match) => match[1] ?? match[2]!,
  );
  return [...new Set(paths)].filter((path) => {
    if (path.split("/").includes("..")) return false;
    const name = path.split("/").pop()!;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return (
      downstream.includes(path) ||
      new RegExp(`(?<![\\w./-])${escaped}(?![\\w.-])`).test(downstream)
    );
  });
}

export function findProducer(entry: FollowupEntry, turns: readonly Turn[]) {
  const source = entry.producer;
  if (source && "turnId" in source)
    return turns.find((turn) => turn.id === source.turnId);
  if (source && "queuedId" in source) return undefined;
  const after = source?.after
    ? turns.findIndex((turn) => turn.id === source.after)
    : -1;
  if (source?.after && after === -1) return undefined;
  const matches = turns.slice(after + 1).filter((turn) =>
    turn.items.some((item) => {
      if (item.type !== "userMessage") return false;
      if (source) return item.text.trim() === source.text.trim();
      // Older saved queues carry paths only. Recover an unambiguous producer.
      const outputs = referencedOutputs(item.text, entry.text);
      return entry.prerequisites?.every((path) => outputs.includes(path));
    }),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function epochMicros(iso: string) {
  const micros =
    iso
      .match(/\.(\d+)/)?.[1]
      ?.padEnd(6, "0")
      .slice(3, 6) ?? "0";
  return Date.parse(iso) * 1000 + Number(micros);
}

function modifiedDuringTurn(
  headers: Headers,
  startedAt: string,
  completedAt: string,
) {
  const start = epochMicros(startedAt);
  const end = epochMicros(completedAt);
  const exact = headers.get("X-Echo-Modified-Us");
  if (exact && /^\d+$/.test(exact)) {
    const modified = Number(exact);
    return (
      Number.isSafeInteger(modified) && start <= modified && modified <= end
    );
  }
  // Older gateways expose whole seconds. Only accept an unambiguous interval.
  const second = Date.parse(headers.get("Last-Modified") ?? "") * 1000;
  return start <= second && second + 999999 <= end;
}

function hasOutputAction(turn: Turn, filepath: string) {
  const matches = (path: string) =>
    normalizeWorkspaceArtifactRef(path, turn.threadId) === filepath;
  if (
    turn.fileEdits?.some((edit) => edit.op !== "delete" && matches(edit.path))
  )
    return true;
  return turn.items.some((item) => {
    if (item.status !== "completed") return false;
    if (item.type === "artifact") return matches(item.path);
    if (item.type === "fileChange")
      return item.changes.some(
        (edit) => edit.op !== "delete" && matches(edit.path),
      );
    // Some engines only journal the tool call for a generated file.
    if (item.type === "commandExecution")
      return item.exitCode === 0 || item.exitCode === null;
    if (item.type === "mcpToolCall") return !item.error;
    return item.type === "subagent";
  });
}

export async function verifyUpstreamOutput(
  path: string,
  threadId: string,
  producer: Turn | undefined,
  signal: AbortSignal,
) {
  const filepath = normalizeWorkspaceArtifactRef(path, threadId);
  const response = await fetch(urlOfArtifact({ filepath, threadId }), {
    method: "HEAD",
    cache: "no-store",
    signal,
  });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? `等待上游生成文件：${path}`
        : `无法核验上游文件：${path}（HTTP ${response.status}）`,
    );
  if (!producer?.completedAt || producer.status !== "completed") {
    throw new Error(`无法确认依赖文件的上游轮次，请在「修改」中确认：${path}`);
  }
  if (
    !hasOutputAction(producer, filepath) ||
    !modifiedDuringTurn(
      response.headers,
      producer.startedAt,
      producer.completedAt,
    )
  ) {
    throw new Error(`未找到上游本轮发布的版本：${path}`);
  }
}
