/** API client for the unified Task Board. */

import {
  isOneOf,
  objectOf,
  isNumber,
  isString,
  isRecord,
  nullable,
  isBoolean,
  arrayOf,
} from "@/core/utils/guards";
import { getBackendBaseURL } from "@/core/config";
import { authHeaders } from "@/core/auth/api";

import type {
  TaskType, BoardStatus, TaskBoardAllResponse,
  TaskBoardStats,
  TaskBoardTimelineResponse,
} from "./types";

const isTaskType = (value: unknown): value is TaskType =>
  isOneOf(value, ["background", "quest", "scheduled", "intelligence"]);
const isStatus = (value: unknown): value is BoardStatus =>
  isOneOf(value, [
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
    "paused",
  ]);
const taskFields = {
  id: isString,
  name: isString,
  type: isTaskType,
  status: isStatus,
};
const isTaskList = objectOf({
  total: isNumber,
  tasks: arrayOf(
    objectOf({
      ...taskFields,
      phase: isString,
      progress_pct: isNumber,
      created_at: isString,
      updated_at: isString,
      started_at: nullable(isString),
      finished_at: nullable(isString),
      duration_ms: isNumber,
      error: nullable(isString),
      extra: isRecord,
    }),
  ),
});
const isTimeline = objectOf({
  earliest_ms: isNumber,
  latest_ms: isNumber,
  tasks: arrayOf(
    objectOf({
      ...taskFields,
      start_ms: isNumber,
      end_ms: isNumber,
      duration_ms: isNumber,
      is_running: isBoolean,
    }),
  ),
});
const isCounts = (value: unknown): value is Record<string, number> =>
  isRecord(value) && Object.values(value).every(isNumber);
const isStats = objectOf({
  total: isNumber,
  by_status: isCounts,
  by_type: isCounts,
  avg_duration_ms: isNumber,
  success_rate: isNumber,
  running_count: isNumber,
  queued_count: isNumber,
});

const BASE = () => `${getBackendBaseURL()}/api/task-board`;

/**
 * Fetch all tasks in a unified format.
 */
export async function fetchAllTasks(params?: {
  type?: string;
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<TaskBoardAllResponse> {
  const sp = new URLSearchParams();
  if (params?.type) sp.set("type", params.type);
  if (params?.status) sp.set("status", params.status);
  if (params?.limit) sp.set("limit", String(params.limit));
  if (params?.offset) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  const url = `${BASE()}/all${qs ? `?${qs}` : ""}`;

  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Failed to fetch tasks: ${res.statusText}`);
  const data: unknown = await res.json();
  if (!isTaskList(data)) throw new Error("Invalid task board response");
  return data;
}

/**
 * Fetch aggregate statistics.
 */
export async function fetchStats(): Promise<TaskBoardStats> {
  const res = await fetch(`${BASE()}/stats`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Failed to fetch stats: ${res.statusText}`);
  const data: unknown = await res.json();
  if (!isStats(data)) throw new Error("Invalid task board response");
  return data;
}

/**
 * Fetch tasks formatted for a timeline view.
 */
export async function fetchTimeline(params?: {
  type?: string;
  hours?: number;
}): Promise<TaskBoardTimelineResponse> {
  const sp = new URLSearchParams();
  if (params?.type) sp.set("type", params.type);
  if (params?.hours) sp.set("hours", String(params.hours));
  const qs = sp.toString();
  const url = `${BASE()}/timeline${qs ? `?${qs}` : ""}`;

  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) throw new Error(`Failed to fetch timeline: ${res.statusText}`);
  const data: unknown = await res.json();
  if (!isTimeline(data)) throw new Error("Invalid task board response");
  return data;
}
