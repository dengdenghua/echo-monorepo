import {
  objectOf,
  isString,
  isNumber,
  isBoolean,
  isStringArray,
  arrayOf,
  isRecord,
  nullable,
  hasOwnKey,
} from "@/core/utils/guards";
import { useEffect, useState } from "react";

import { getBackendBaseURL } from "@/core/config";
import { openSseStream } from "@/core/streaming/sse";
import { swallow } from "@/core/utils/log";

export type QuestPhase =
  | "pending"
  | "analyzing"
  | "planning"
  | "awaiting_approval"
  | "executing"
  | "verifying"
  | "reporting"
  | "completed"
  | "failed"
  | "cancelled";

export interface QuestStep {
  step_id: string;
  order: number;
  title: string;
  description: string;
  tool_hint: string;
  status: string;
  estimated_complexity: string;
}

export interface QuestStepResult {
  step_id: string;
  status: string;
  output: string;
  files_changed: string[];
  error: string | null;
  duration_ms: number;
}

export interface QuestVerification {
  passed: boolean;
  tests_run: number;
  tests_passed: number;
  tests_failed: number;
  lint_errors: number;
  type_errors: number;
  requirement_checks: Array<{
    description: string;
    passed: boolean;
    details: string;
  }>;
  issues_found: string[];
  fix_attempts: number;
}

export interface QuestReport {
  quest_id: string;
  requirement: string;
  status: string;
  summary: string;
  steps_completed: number;
  steps_total: number;
  files_changed: string[];
  verification: QuestVerification | null;
  duration_ms: number;
  remaining_todos: string[];
  error: string | null;
}

export interface QuestPlan {
  steps: QuestStep[];
  total_estimated_complexity: string;
  strategy_notes: string;
}

export interface QuestState {
  questId: string | null;
  phase: QuestPhase;
  plan: QuestPlan | null;
  stepResults: QuestStepResult[];
  currentStepIndex: number;
  verification: QuestVerification | null;
  report: QuestReport | null;
  error: string | null;
}

const isQuestPlan = objectOf({
  steps: arrayOf(
    objectOf({
      step_id: isString,
      order: isNumber,
      title: isString,
      description: isString,
      tool_hint: isString,
      status: isString,
      estimated_complexity: isString,
    }),
  ),
  total_estimated_complexity: isString,
  strategy_notes: isString,
});
const isStepResult = objectOf({
  step_id: isString,
  status: isString,
  output: isString,
  files_changed: isStringArray,
  error: nullable(isString),
  duration_ms: isNumber,
});
const isVerification = objectOf({
  passed: isBoolean,
  tests_run: isNumber,
  tests_passed: isNumber,
  tests_failed: isNumber,
  lint_errors: isNumber,
  type_errors: isNumber,
  issues_found: isStringArray,
  fix_attempts: isNumber,
  requirement_checks: arrayOf(
    objectOf({ description: isString, passed: isBoolean, details: isString }),
  ),
});
const isReport = objectOf({
  quest_id: isString,
  requirement: isString,
  status: isString,
  summary: isString,
  steps_completed: isNumber,
  steps_total: isNumber,
  files_changed: isStringArray,
  verification: nullable(isVerification),
  duration_ms: isNumber,
  remaining_todos: isStringArray,
  error: nullable(isString),
});

const PHASE_ORDER: Record<QuestPhase, number> = {
  pending: -1,
  analyzing: 0,
  planning: 1,
  awaiting_approval: 1.5,
  executing: 2,
  verifying: 3,
  reporting: 4,
  completed: 5,
  failed: 5,
  cancelled: 5,
};

export function getPhaseIndex(phase: QuestPhase): number {
  return PHASE_ORDER[phase] ?? -1;
}

export async function startQuest(
  requirement: string,
  options?: {
    workspacePath?: string;
    modelName?: string;
    autoApprove?: boolean;
  },
): Promise<{ quest_id: string; stream_url: string }> {
  const base = getBackendBaseURL();
  const resp = await fetch(`${base}/api/quest/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requirement,
      workspace_path: options?.workspacePath ?? "",
      model_name: options?.modelName ?? null,
      auto_approve: options?.autoApprove ?? false,
    }),
  });
  if (!resp.ok) throw new Error(`Failed to start quest: ${resp.statusText}`);
  return resp.json();
}

async function postQuestAction(
  questId: string,
  action: "approve" | "reject" | "cancel",
  label: string,
): Promise<void> {
  const base = getBackendBaseURL();
  const resp = await fetch(`${base}/api/quest/${questId}/${action}`, {
    method: "POST",
  });
  if (!resp.ok) throw new Error(`Failed to ${label}: ${resp.statusText}`);
}

export function approvePlan(questId: string): Promise<void> {
  return postQuestAction(questId, "approve", "approve plan");
}

export function rejectPlan(questId: string): Promise<void> {
  return postQuestAction(questId, "reject", "reject plan");
}

export function cancelQuest(questId: string): Promise<void> {
  return postQuestAction(questId, "cancel", "cancel quest");
}

export function useQuestStream(questId: string | null): QuestState {
  const [state, setState] = useState<QuestState>({
    questId: null,
    phase: "pending",
    plan: null,
    stepResults: [],
    currentStepIndex: 0,
    verification: null,
    report: null,
    error: null,
  });

  useEffect(() => {
    if (!questId) return;

    setState((s) => ({ ...s, questId }));

    const base = getBackendBaseURL();
    const url = `${base}/api/quest/${questId}/stream`;

    return openSseStream({
      url,
      onEvent: (msg) => {
        if (msg.event === "complete") {
          // Quest finished — close cleanly, no reconnect.
          return true;
        }
        if (["phase", "plan_ready", "step_progress", "verification", "report"].includes(msg.event ?? "")) {
          let data: Record<string, unknown>;
          try {
            const payload: unknown = JSON.parse(msg.data);
            if (!isRecord(payload)) return;
            data = payload;
          } catch (error) {
            swallow(error, `quest.${msg.event}`);
            return;
          }
          const {
            phase,
            plan,
            result,
            step_index: index,
            verification,
            report,
          } = data;
          switch (msg.event) {
            case "phase":
              if (typeof phase === "string" && hasOwnKey(PHASE_ORDER, phase))
                setState((s) => ({ ...s, phase }));
              break;
            case "plan_ready":
              if (isQuestPlan(plan))
                setState((s) => ({ ...s, phase: "awaiting_approval", plan }));
              break;
            case "step_progress":
              setState((s) => ({
                ...s,
                currentStepIndex:
                  typeof index === "number" ? index : s.currentStepIndex,
                stepResults:
                  isStepResult(result) &&
                  !s.stepResults.some((step) => step.step_id === result.step_id)
                    ? [...s.stepResults, result]
                    : s.stepResults,
              }));
              break;
            case "verification":
              if (isVerification(verification))
                setState((s) => ({ ...s, verification }));
              break;
            case "report":
              if (isReport(report)) setState((s) => ({ ...s, report }));
              break;
          }
          return;
        }
        if (msg.event === "error") {
          try {
            const data = JSON.parse(msg.data);
            setState((s) => ({
              ...s,
              phase: "failed",
              error: data.error ?? "Unknown error",
            }));
          } catch (e) {
            swallow(e);
            setState((s) => ({
              ...s,
              phase: "failed",
              error: "Connection lost",
            }));
          }
          // Server reported a terminal quest failure — no reconnect.
          return true;
        }
      },
      onError: () => {
        setState((s) => ({
          ...s,
          phase: "failed",
          error: "Connection lost",
        }));
      },
    });
  }, [questId]);

  return state;
}
