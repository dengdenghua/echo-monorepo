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

const PHASE_ORDER: Record<string, number> = {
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
        if (msg.event === "phase") {
          try {
            const data = JSON.parse(msg.data);
            setState((s) => ({
              ...s,
              phase: data.phase as QuestPhase,
            }));
          } catch (e) {
            swallow(e, "quest.phase");
          }
          return;
        }
        if (msg.event === "plan_ready") {
          try {
            const data = JSON.parse(msg.data);
            setState((s) => ({
              ...s,
              phase: "awaiting_approval" as QuestPhase,
              plan: data.plan as QuestPlan,
            }));
          } catch (e) {
            swallow(e, "quest.plan_ready");
          }
          return;
        }
        if (msg.event === "step_progress") {
          let data: { step_index?: number; result?: unknown };
          try {
            data = JSON.parse(msg.data);
          } catch (e) {
            swallow(e, "quest.step_progress");
            return;
          }
          setState((s) => {
            const updated = {
              ...s,
              currentStepIndex: data.step_index ?? s.currentStepIndex,
            };
            if (data.result) {
              // Avoid duplicates by step_id
              const existing = s.stepResults.find(
                (r) => r.step_id === (data.result as QuestStepResult).step_id,
              );
              if (!existing) {
                updated.stepResults = [
                  ...s.stepResults,
                  data.result as QuestStepResult,
                ];
              }
            }
            return updated;
          });
          return;
        }
        if (msg.event === "verification") {
          try {
            const data = JSON.parse(msg.data);
            setState((s) => ({
              ...s,
              verification: data.verification as QuestVerification,
            }));
          } catch (e) {
            swallow(e, "quest.verification");
          }
          return;
        }
        if (msg.event === "report") {
          try {
            const data = JSON.parse(msg.data);
            setState((s) => ({
              ...s,
              report: data.report as QuestReport,
            }));
          } catch (e) {
            swallow(e, "quest.report");
          }
          return;
        }
        if (msg.event === "error") {
          try {
            const data = JSON.parse(msg.data);
            setState((s) => ({
              ...s,
              phase: "failed" as QuestPhase,
              error: data.error ?? "Unknown error",
            }));
          } catch (e) {
            swallow(e);
            setState((s) => ({
              ...s,
              phase: "failed" as QuestPhase,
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
          phase: "failed" as QuestPhase,
          error: "Connection lost",
        }));
      },
    });
  }, [questId]);

  return state;
}
