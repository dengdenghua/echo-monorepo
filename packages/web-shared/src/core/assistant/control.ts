import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";

export type ApprovalPolicyMode =
  | "auto_readonly"
  | "draft_for_approval"
  | "ask_before_action";

export interface AssistantDuty {
  id: string;
  title: string;
  instruction: string;
  schedule: string;
  approval_policy: ApprovalPolicyMode;
  enabled: boolean;
  paused: boolean;
  last_run_at?: string | null;
  last_run_summary?: string | null;
  last_status?: string | null;
  last_summary?: string | null;
}

export interface AssistantBriefingItem {
  id: string;
  kind: "briefing" | "email_draft" | "watch_alert" | "suggestion";
  title: string;
  summary: string;
  source_duty_id?: string | null;
  action_payload?: Record<string, unknown> | null;
  execution_result?: Record<string, unknown> | null;
  status: "unread" | "approved" | "dismissed";
  created_at: string;
  resolved_at?: string | null;
}

export interface AssistantDutiesState {
  schema: string;
  global_paused: boolean;
  paused_at?: string | null;
  job_description: string;
  duties: AssistantDuty[];
  briefing_items: AssistantBriefingItem[];
  updated_at: string;
}

export interface PrivacyFact {
  id: string;
  title: string;
  content: string;
  category: string;
  created_at: string;
}

export interface PrivacyVaultEntry {
  id: string;
  handle: string;
  label: string;
  domain: string;
}

export interface SentinelRule {
  effect: "allow" | "deny";
  tool: string;
  args_contains?: string;
  reason?: string;
}

export type SentinelPreset = "strict_sentinel" | "balanced" | "manual_all";

export interface AssistantPrivacyState {
  schema: string;
  facts: PrivacyFact[];
  preferences: Array<{ key: string; value: string }>;
  vault: {
    entry_count: number;
    entries: PrivacyVaultEntry[];
  };
  sentinel: {
    preset: string;
    rules: SentinelRule[];
  };
}

export interface TaughtSkillItem {
  id: string;
  name: string;
  title: string;
  description: string;
  parameters: string[];
  vault_handles: string[];
  steps: Array<Record<string, unknown>>;
  skill_md: string;
  status: "quarantined" | "approved";
  created_at: string;
  approved_at?: string | null;
  materialized_path?: string | null;
}

async function fetchJson<T>(
  method: "get" | "post" | "put" | "patch" | "delete",
  path: string,
  body?: unknown,
): Promise<T> {
  return untypedApi[method]<T>(path, {
    baseUrl: getBackendBaseURL(),
    body,
    reason: "assistant control endpoints pending OpenAPI snapshot regeneration",
  });
}

export function useAssistantDuties(enabled: boolean) {
  return useQuery({
    queryKey: ["assistant-duties", getBackendBaseURL()],
    queryFn: () => fetchJson<AssistantDutiesState>("get", "/api/assistant/duties"),
    enabled,
    retry: false,
    staleTime: 10_000,
  });
}

export function useToggleAssistantPause() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (paused: boolean) =>
      fetchJson<AssistantDutiesState>("post", "/api/assistant/pause", { paused }),
    onSuccess: (next) => {
      qc.setQueryData(["assistant-duties", getBackendBaseURL()], next);
    },
  });
}

export function useUpdateJobDescription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (job_description: string) =>
      fetchJson<AssistantDutiesState>("put", "/api/assistant/job-description", {
        job_description,
      }),
    onSuccess: (next) => {
      qc.setQueryData(["assistant-duties", getBackendBaseURL()], next);
    },
  });
}

export function useUpsertDuty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      title: string;
      instruction: string;
      schedule?: string;
      approval_policy?: ApprovalPolicyMode;
    }) => fetchJson<{ duty: AssistantDuty }>("post", "/api/assistant/duties", payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-duties"] });
    },
  });
}

export function usePatchDuty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      dutyId,
      patch,
    }: {
      dutyId: string;
      patch: Partial<Pick<AssistantDuty, "enabled" | "paused" | "approval_policy">>;
    }) =>
      fetchJson<{ duty: AssistantDuty }>(
        "patch",
        `/api/assistant/duties/${encodeURIComponent(dutyId)}`,
        patch,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-duties"] });
    },
  });
}

export function useDeleteDuty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dutyId: string) =>
      fetchJson<{ ok: boolean }>(
        "delete",
        `/api/assistant/duties/${encodeURIComponent(dutyId)}`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-duties"] });
    },
  });
}

export function useResolveBriefing() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      itemId,
      status,
      send_now = true,
      draft_override,
    }: {
      itemId: string;
      status: "approved" | "dismissed";
      send_now?: boolean;
      draft_override?: Record<string, unknown>;
    }) =>
      fetchJson<{ item: AssistantBriefingItem; already_sent?: boolean }>(
        "post",
        `/api/assistant/briefings/${encodeURIComponent(itemId)}/resolve`,
        { status, send_now, draft_override },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-duties"] });
    },
  });
}

export function useRunDutyNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dutyId: string) =>
      fetchJson<{ duty: AssistantDuty; briefing: AssistantBriefingItem }>(
        "post",
        `/api/assistant/duties/${encodeURIComponent(dutyId)}/run-now`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-duties"] });
    },
  });
}

export function useReplayTaughtSkill() {
  return useMutation({
    mutationFn: ({
      skillId,
      params = {},
      dry_run = true,
    }: {
      skillId: string;
      params?: Record<string, string>;
      dry_run?: boolean;
    }) =>
      fetchJson<{
        ok: boolean;
        skill_id: string;
        dry_run: boolean;
        missing_parameters: string[];
        steps_executed: number;
        trace: Array<Record<string, unknown>>;
      }>("post", `/api/assistant/teach/skills/${encodeURIComponent(skillId)}/replay`, {
        params,
        dry_run,
      }),
  });
}

export function useImportRelayRecording() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      let activities: Array<Record<string, unknown>> | undefined;
      let active_tab: Record<string, unknown> | undefined;
      try {
        const relay = await fetchJson<{
          recent_human_activity?: Array<Record<string, unknown>>;
          active_tab?: Record<string, unknown>;
        }>("get", "/api/browser/relay/status");
        if (Array.isArray(relay.recent_human_activity)) {
          activities = relay.recent_human_activity;
        }
        if (relay.active_tab) {
          active_tab = relay.active_tab;
        }
      } catch {
        // Fall back to server-side relay state when status polling is unavailable.
      }
      return fetchJson<TeachRecorderSession>("post", "/api/assistant/teach/recorder/import-relay", {
        activities,
        active_tab,
      });
    },
    onSuccess: (next) => {
      qc.setQueryData(["assistant-teach-recorder", getBackendBaseURL()], next);
    },
  });
}

export function useAssistantPrivacy(enabled: boolean) {
  return useQuery({
    queryKey: ["assistant-privacy", getBackendBaseURL()],
    queryFn: () => fetchJson<AssistantPrivacyState>("get", "/api/assistant/privacy"),
    enabled,
    retry: false,
    staleTime: 10_000,
  });
}

export function useDeleteMemoryFact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (factId: string) =>
      fetchJson<{ ok: boolean }>(
        "delete",
        `/api/assistant/privacy/memories/${encodeURIComponent(factId)}`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-privacy"] });
    },
  });
}

export function useApplySentinelPreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (preset: SentinelPreset) =>
      fetchJson<{ preset: string; rule_count: number }>(
        "post",
        "/api/assistant/privacy/sentinel-preset",
        { preset },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-privacy"] });
    },
  });
}

export function useTaughtSkills(enabled: boolean) {
  return useQuery({
    queryKey: ["assistant-taught-skills", getBackendBaseURL()],
    queryFn: () =>
      fetchJson<{ skills: TaughtSkillItem[] }>("get", "/api/assistant/teach/skills"),
    enabled,
    retry: false,
    staleTime: 10_000,
  });
}

export function useCompileTaughtSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      title: string;
      description?: string;
      steps: Array<Record<string, unknown>>;
    }) => fetchJson<{ skill: TaughtSkillItem }>("post", "/api/assistant/teach/compile", payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-taught-skills"] });
    },
  });
}

export function useApproveTaughtSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (skillId: string) =>
      fetchJson<{ skill: TaughtSkillItem }>(
        "post",
        `/api/assistant/teach/skills/${encodeURIComponent(skillId)}/approve`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-taught-skills"] });
    },
  });
}

export function useDeleteTaughtSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (skillId: string) =>
      fetchJson<{ ok: boolean }>(
        "delete",
        `/api/assistant/teach/skills/${encodeURIComponent(skillId)}`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-taught-skills"] });
    },
  });
}

export type PushTargetKind =
  | "ntfy"
  | "bark"
  | "webhook"
  | "feishu"
  | "dingtalk"
  | "slack"
  | "telegram";

export interface AssistantPushTarget {
  id: string;
  kind: PushTargetKind;
  label: string;
  enabled: boolean;
  events: string[];
  quiet_hours?: { start_hour: number; end_hour: number } | null;
  config: Record<string, string>;
  created_at: string;
  updated_at: string;
}

export interface AssistantPushDelivery {
  id: string;
  target_id: string;
  kind: string;
  event_kind: string;
  title: string;
  status: string;
  http_status?: number | null;
  error?: string | null;
  created_at: string;
}

export interface TeachRecordedStep {
  id: string;
  action: "navigate" | "click" | "type" | "select" | "extract" | "wait";
  url?: string;
  selector?: string;
  label?: string;
  value?: string;
  param_name?: string;
  secret_handle?: string;
  parameterize?: boolean;
  is_secret?: boolean;
  ms?: number;
}

export interface TeachRecorderSession {
  schema: string;
  session_id: string;
  status: "idle" | "recording";
  title: string;
  start_url: string;
  steps: TeachRecordedStep[];
  started_at?: string | null;
  updated_at: string;
}

export function useAssistantPushTargets(enabled: boolean) {
  return useQuery({
    queryKey: ["assistant-push-targets", getBackendBaseURL()],
    queryFn: () =>
      fetchJson<{
        targets: AssistantPushTarget[];
        deliveries: AssistantPushDelivery[];
      }>("get", "/api/assistant/push/targets"),
    enabled,
    retry: false,
    staleTime: 10_000,
  });
}

export function useUpsertPushTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      id?: string;
      kind: PushTargetKind;
      label: string;
      config: Record<string, string>;
      events?: string[];
      enabled?: boolean;
    }) => fetchJson<{ target: AssistantPushTarget }>("post", "/api/assistant/push/targets", payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-push-targets"] });
    },
  });
}

export function useDeletePushTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (targetId: string) =>
      fetchJson<{ ok: boolean }>(
        "delete",
        `/api/assistant/push/targets/${encodeURIComponent(targetId)}`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-push-targets"] });
    },
  });
}

export function useTestAssistantPush() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload?: { target_id?: string; title?: string; body?: string; dry_run?: boolean }) =>
      fetchJson<{ ok: boolean; sent: number; results: AssistantPushDelivery[] }>(
        "post",
        "/api/assistant/push/test",
        payload ?? {},
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-push-targets"] });
    },
  });
}

export function useTeachRecorderSession(enabled: boolean) {
  return useQuery({
    queryKey: ["assistant-teach-recorder", getBackendBaseURL()],
    queryFn: () => fetchJson<TeachRecorderSession>("get", "/api/assistant/teach/recorder"),
    enabled,
    retry: false,
    staleTime: 2_000,
    refetchInterval: (query) => (query.state.data?.status === "recording" ? 2_000 : false),
  });
}

export function useStartTeachRecorder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { title?: string; start_url?: string }) =>
      fetchJson<TeachRecorderSession>("post", "/api/assistant/teach/recorder/start", payload),
    onSuccess: (next) => {
      qc.setQueryData(["assistant-teach-recorder", getBackendBaseURL()], next);
    },
  });
}

export function useAppendTeachStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      action: TeachRecordedStep["action"];
      url?: string;
      selector?: string;
      label?: string;
      value?: string;
      param_name?: string;
      secret_handle?: string;
      parameterize?: boolean;
      auto_start?: boolean;
    }) => fetchJson<TeachRecorderSession>("post", "/api/assistant/teach/recorder/step", payload),
    onSuccess: (next) => {
      qc.setQueryData(["assistant-teach-recorder", getBackendBaseURL()], next);
    },
  });
}

export function useUpdateTeachStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      index,
      patch,
    }: {
      index: number;
      patch: Partial<TeachRecordedStep>;
    }) =>
      fetchJson<TeachRecorderSession>(
        "patch",
        `/api/assistant/teach/recorder/step/${index}`,
        patch,
      ),
    onSuccess: (next) => {
      qc.setQueryData(["assistant-teach-recorder", getBackendBaseURL()], next);
    },
  });
}

export function useRemoveTeachStep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (index: number) =>
      fetchJson<TeachRecorderSession>("delete", `/api/assistant/teach/recorder/step/${index}`),
    onSuccess: (next) => {
      qc.setQueryData(["assistant-teach-recorder", getBackendBaseURL()], next);
    },
  });
}

export function useStopTeachRecorder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { title?: string; description?: string }) =>
      fetchJson<{ skill: TaughtSkillItem; session: TeachRecorderSession }>(
        "post",
        "/api/assistant/teach/recorder/stop",
        payload,
      ),
    onSuccess: (data) => {
      qc.setQueryData(["assistant-teach-recorder", getBackendBaseURL()], data.session);
      void qc.invalidateQueries({ queryKey: ["assistant-taught-skills"] });
    },
  });
}
