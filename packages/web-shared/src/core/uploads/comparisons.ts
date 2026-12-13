import { getAPIClient } from "@/core/api/api-client";
import type { components } from "@/core/api/openapi-types";
import { apiGet, apiPost } from "@/core/api/request";
import { markThreadBorn } from "@/core/api/unborn-threads";

import type { UploadedFileInfo } from "./api";

export type FileComparison = components["schemas"]["FileComparison"];
export type ComparisonDecision = "approve" | "reject";
export const MAX_COMPARISON_SIZE = 1024 * 1024;

const comparisons = "/api/threads/{thread_id}/comparisons";

export function comparisonFiles(threadId: string, files: UploadedFileInfo[]) {
  // Only v2 instances carry an owner and thread-generation binding. Legacy
  // attachments remain downloadable but must be re-uploaded for review.
  const prefix = "/api/threads/" + encodeURIComponent(threadId) + "/artifacts/";
  return files.filter(
    ({ filename, size, artifact_url }) =>
      filename.toLowerCase().endsWith(".json") &&
      size <= MAX_COMPARISON_SIZE &&
      artifact_url.startsWith(prefix) &&
      /^upload-v2-[0-9a-f]{32}-[\w-]+\/[^/?#]+\.json$/i.test(
        artifact_url.slice(prefix.length),
      ),
  );
}

export async function prepareComparisonThread(
  threadId: string,
  title: string,
  agent: string,
  active: () => boolean,
) {
  const { threads } = getAPIClient();
  const identity = {
    metadata: {
      title,
      mode: "chat",
      agent,
      agent_name: agent,
      file_comparison: true,
    },
    values: { title, agent_name: agent },
  };
  const thread = await threads.create({ draft_id: threadId, ...identity });
  if (thread.thread_id !== threadId)
    throw new Error("Unexpected comparison thread");
  if (!active()) return;
  // Uploading materializes a draft without a sidebar title or persona.
  // Reserving the same ID returns the existing record without merging.
  const previousTitle = thread.metadata?.title || thread.values?.title;
  if (!previousTitle || previousTitle === "New chat") {
    await threads.updateState(threadId, identity);
  }
  if (active()) markThreadBorn(threadId);
}

export function listComparisons(threadId: string, signal: AbortSignal) {
  return apiGet(comparisons, {
    path: { thread_id: threadId },
    cache: "no-store",
    signal,
  });
}

export function createComparison(
  threadId: string,
  body: { client_id: string; left: string; right: string; field: string },
  signal: AbortSignal,
) {
  return apiPost(comparisons, { path: { thread_id: threadId }, body, signal });
}

export function decideComparison(
  threadId: string,
  record: FileComparison,
  decision: ComparisonDecision,
  signal: AbortSignal,
) {
  return apiPost(
    "/api/threads/{thread_id}/comparisons/{comparison_id}/decision",
    {
      path: { thread_id: threadId, comparison_id: record.id },
      body: { decision, expected_fingerprint: record.fingerprint },
      signal,
    },
  );
}

export async function comparisonReport(
  threadId: string,
  record: FileComparison,
  signal: AbortSignal,
) {
  const report = await apiGet(
    "/api/threads/{thread_id}/comparisons/{comparison_id}/report",
    {
      path: { thread_id: threadId, comparison_id: record.id },
      cache: "no-store",
      signal,
    },
  );
  if (
    record.status !== "approved" ||
    !record.report_sha256 ||
    report.sha256 !== record.report_sha256 ||
    !/^[^/\\]+\.md$/i.test(report.filename)
  ) {
    throw new Error("Invalid comparison report");
  }
  if (crypto.subtle) {
    const bytes = new TextEncoder().encode(report.markdown);
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(hash), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    if (hex !== report.sha256) throw new Error("Report digest mismatch");
  }
  return report;
}
