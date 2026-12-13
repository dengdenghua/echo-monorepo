import type { components } from "@/core/api/openapi-types";
import { apiGet, apiPost } from "@/core/api/request";
import { sha256Text } from "@/core/artifacts/save";

import type { FileComparison } from "./comparisons";

export type ReportHandoff = components["schemas"]["ComparisonHandoff"];
const deliveries =
  "/api/threads/{thread_id}/comparisons/{comparison_id}/handoffs";

function validate(item: ReportHandoff) {
  if (
    !item.id ||
    !item.thread_id ||
    !item.comparison_id ||
    !/^[a-f0-9]{64}$/.test(item.report_sha256) ||
    !/^[a-f0-9]{64}$/.test(item.fingerprint) ||
    !Number.isFinite(Date.parse(item.created_at)) ||
    !(
      (item.status === "sent" && item.acknowledged_at === null) ||
      (item.status === "acknowledged" &&
        item.acknowledged_at &&
        Number.isFinite(Date.parse(item.acknowledged_at)))
    )
  )
    throw new Error("Invalid report delivery");
  return item;
}

function match(item: ReportHandoff, thread: string, record: FileComparison) {
  if (
    record.status !== "approved" ||
    item.thread_id !== thread ||
    item.comparison_id !== record.id ||
    item.fingerprint !== record.fingerprint ||
    item.report_sha256 !== record.report_sha256
  )
    throw new Error("Delivery does not match the approved report");
  return validate(item);
}

export async function listReportDeliveries(
  thread: string,
  record: FileComparison,
  signal: AbortSignal,
) {
  const result = await apiGet(deliveries, {
    path: { thread_id: thread, comparison_id: record.id },
    cache: "no-store",
    signal,
  });
  return result.items.map((item) => match(item, thread, record));
}

export async function sendReport(
  thread: string,
  record: FileComparison,
  code: string,
  clientId: string,
  signal: AbortSignal,
) {
  if (
    record.status !== "approved" ||
    !record.report_sha256 ||
    !/^[A-F0-9]{12}$/.test(code)
  )
    throw new Error("Invalid report delivery request");
  const result = await apiPost(deliveries, {
    path: { thread_id: thread, comparison_id: record.id },
    body: { code, client_id: clientId, report_sha256: record.report_sha256 },
    signal,
  });
  return match(result, thread, record);
}

export async function issueReportCode(signal: AbortSignal) {
  const result = await apiPost("/api/comparison-handoffs/pairing", { signal });
  if (
    !/^[A-F0-9]{12}$/.test(result.code) ||
    !(Date.parse(result.expires_at) > Date.now())
  )
    throw new Error("Invalid report pairing");
  return result;
}

export async function listIncomingReports(signal: AbortSignal) {
  const result = await apiGet("/api/comparison-handoffs/inbox", {
    cache: "no-store",
    signal,
  });
  return result.items.map(validate);
}

export async function openIncomingReport(
  item: ReportHandoff,
  signal: AbortSignal,
) {
  const report = await apiGet("/api/comparison-handoffs/{handoff_id}/report", {
    path: { handoff_id: item.id },
    cache: "no-store",
    signal,
  });
  if (
    typeof report.markdown !== "string" ||
    !report.markdown ||
    report.sha256 !== item.report_sha256 ||
    (await sha256Text(report.markdown)) !== item.report_sha256
  )
    throw new Error("Report digest mismatch");
  return report.markdown;
}

export async function confirmIncomingReport(
  item: ReportHandoff,
  signal: AbortSignal,
) {
  const result = await apiPost(
    "/api/comparison-handoffs/{handoff_id}/acknowledge",
    {
      path: { handoff_id: item.id },
      body: { report_sha256: item.report_sha256 },
      signal,
    },
  );
  if (
    result.status !== "acknowledged" ||
    result.id !== item.id ||
    result.report_sha256 !== item.report_sha256 ||
    result.fingerprint !== item.fingerprint ||
    result.thread_id !== item.thread_id ||
    result.comparison_id !== item.comparison_id
  )
    throw new Error("Receipt does not match the opened report");
  return validate(result);
}
