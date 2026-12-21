import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { untypedApi } from "@/core/api/request";
import { getAuthSessionRevision } from "@/core/auth/api";
import { getBackendBaseURL } from "@/core/config";
import { isRecord } from "@/core/utils/guards";
import { useAssistantScope } from "./scope";

export type ApprovalPolicyMode =
  | "auto_readonly"
  | "draft_for_approval"
  | "ask_before_action";

export interface AssistantDuty {
  last_scheduled_for?: string | null;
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
  supports_local_patrol?: boolean;
  schema: string;
  global_paused: boolean;
  paused_at?: string | null;
  job_description: string;
  duties: AssistantDuty[];
  briefing_items: AssistantBriefingItem[];
  updated_at: string;
}

export type AssistantPulseCategory = "attention" | "briefing" | "goal" | "context";
export type AssistantPulsePriority = "high" | "normal" | "low";

export interface LocalPatrolReceipt {
  counts: { pending: number; goals: number };
  scheduled_for: string | null;
  catch_up: boolean;
}

export interface AssistantPulseCitation {
  title: string;
  url: string;
  snippet?: string;
}

export interface AssistantPulseTopic {
  id: string;
  label: string;
  query: string;
  enabled: boolean;
  created_at: string;
  last_run_at?: string | null;
}

export interface AssistantPulseNightlyConfig {
  enabled: boolean;
  schedule: string;
}

export interface AssistantVoiceStatus {
  schema: string;
  neural_tts_available: boolean;
  neural_stt_available: boolean;
  realtime_webrtc_available?: boolean;
  realtime_live_available?: boolean;
  realtime_transport?: string;
  realtime_ws_path?: string | null;
  realtime_model?: string | null;
  provider: string;
  config_source?: "env" | "custom_models" | null;
  tts_model?: string | null;
  stt_model?: string | null;
  default_voice: string;
  voices: Array<{ id: string; label: string; language: string }>;
}

export interface AssistantPulseCard {
  patrol?: LocalPatrolReceipt;
  id: string;
  kind: string;
  category: AssistantPulseCategory;
  priority: AssistantPulsePriority;
  title: string;
  summary: string;
  created_at: string;
  source_item_id?: string | null;
  duty_id?: string | null;
  can_resolve: boolean;
  follow_up_prompt: string;
  action_route?: string | null;
  citations?: AssistantPulseCitation[];
}

export interface AssistantPulseStats {
  unread_briefings: number;
  enabled_duties: number;
  active_goals: number;
  connected_channels: number;
}

export interface AssistantPulseState {
  schema: string;
  period: "morning" | "afternoon" | "evening";
  generated_at: string;
  global_paused: boolean;
  stats: AssistantPulseStats;
  topics?: AssistantPulseTopic[];
  nightly_research?: AssistantPulseNightlyConfig;
  cards: AssistantPulseCard[];
  refreshed?: boolean;
  researched_topics?: number;
  created_cards?: number;
  deduped_cards?: number;
  push_notified?: boolean;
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
  const { queryKey, available } = useAssistantScope("assistant-duties");
  return useQuery({
    queryKey,
    queryFn: () => fetchJson<AssistantDutiesState>("get", "/api/assistant/duties"),
    enabled: enabled && available,
    refetchOnReconnect: "always",
    refetchInterval: (q) =>
      !q.state.data?.global_paused &&
      q.state.data?.duties?.some((d) => d.id === "echo_local_patrol" && d.enabled && !d.paused)
        ? 30_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
    staleTime: 10_000,
  });
}

export function useAssistantPulse(enabled: boolean) {
  const { queryKey, available } = useAssistantScope("assistant-pulse");
  return useQuery({
    queryKey,
    queryFn: () => fetchJson<AssistantPulseState>("get", "/api/assistant/pulse"),
    enabled: enabled && available,
    refetchOnReconnect: "always",
    refetchInterval: (query) => query.state.data?.stats?.enabled_duties ? 30_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
    staleTime: 20_000,
  });
}

export function useGenerateAssistantPulse() {
  const qc = useQueryClient();
  const { queryKey } = useAssistantScope("assistant-pulse");
  return useMutation({
    onMutate: () => queryKey,
    mutationFn: () =>
      fetchJson<AssistantPulseState>("post", "/api/assistant/pulse/generate"),
    onSuccess: (next, _variables, originalKey) => {
      if (originalKey) qc.setQueryData(originalKey, next);
      void qc.invalidateQueries({ queryKey: ["assistant-duties"] });
      void qc.invalidateQueries({ queryKey: ["assistant-activity"] });
      void qc.invalidateQueries({ queryKey: ["automations-briefing"] });
      void qc.invalidateQueries({ queryKey: ["memory"] });
    },
  });
}

export function useRunPulseResearch() {
  const qc = useQueryClient();
  const { queryKey } = useAssistantScope("assistant-pulse");
  return useMutation({
    onMutate: () => queryKey,
    mutationFn: (topics?: string[]) =>
      fetchJson<AssistantPulseState>("post", "/api/assistant/pulse/research", {
        topics,
      }),
    onSuccess: (next, _variables, originalKey) => {
      if (originalKey) qc.setQueryData(originalKey, next);
      void qc.invalidateQueries({ queryKey: ["assistant-duties"] });
    },
  });
}

export function useAddPulseTopic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { label: string; query?: string }) =>
      fetchJson<{ topic: AssistantPulseTopic }>(
        "post",
        "/api/assistant/pulse/topics",
        payload,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-pulse"] });
    },
  });
}

export function useDeletePulseTopic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (topicId: string) =>
      fetchJson<{ ok: boolean }>(
        "delete",
        `/api/assistant/pulse/topics/${encodeURIComponent(topicId)}`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-pulse"] });
    },
  });
}

export function useSetPulseSchedule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { enabled: boolean; schedule?: string }) =>
      fetchJson<{
        state: {
          nightly_research_enabled: boolean;
          schedule: string;
          topics: AssistantPulseTopic[];
        };
      }>("post", "/api/assistant/pulse/schedule", payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["assistant-pulse"] });
    },
  });
}

export function useAssistantVoiceStatus(enabled: boolean) {
  const { queryKey, available } = useAssistantScope("assistant-voice-status");
  return useQuery({
    queryKey,
    queryFn: () =>
      fetchJson<AssistantVoiceStatus>("get", "/api/assistant/voice/status"),
    enabled: enabled && available,
    retry: false,
    staleTime: 300_000,
  });
}

export async function requestNeuralSpeechAudio(
  text: string,
  opts: { voice?: string; speed?: number; signal?: AbortSignal } = {},
): Promise<Blob | null> {
  const clean = text.trim();
  if (!clean) return null;
  try {
    const response = await untypedApi.fetch("post", "/api/assistant/voice/speak", {
      baseUrl: getBackendBaseURL(),
      body: {
        text: clean.slice(0, 1000),
        voice: opts.voice ?? "nova",
        speed: opts.speed ?? 1.0,
      },
      signal: opts.signal,
      reason: "assistant neural TTS endpoint pending OpenAPI snapshot regeneration",
    });
    return await response.blob();
  } catch {
    return null;
  }
}

export async function requestNeuralTranscription(
  audio: Blob,
  opts: { language?: string; filename?: string; signal?: AbortSignal } = {},
): Promise<string | null> {
  if (!audio || audio.size === 0) return null;
  try {
    const formData = new FormData();
    formData.append("file", audio, opts.filename ?? "speech.webm");
    const langCode = (opts.language ?? "zh").trim().split("-")[0] || "zh";
    formData.append("language", langCode);
    const response = await untypedApi.fetch("post", "/api/assistant/voice/transcribe", {
      baseUrl: getBackendBaseURL(),
      body: formData,
      signal: opts.signal,
      reason: "assistant neural STT endpoint pending OpenAPI snapshot regeneration",
    });
    const parsed: unknown = await response.json();
    const transcript = isRecord(parsed) && typeof parsed.text === "string" ? parsed.text.trim() : "";
    return transcript || null;
  } catch {
    return null;
  }
}

export function useToggleAssistantPause() {
  const qc = useQueryClient();
  const { queryKey } = useAssistantScope("assistant-duties");
  return useMutation({
    onMutate: () => queryKey,
    mutationFn: (paused: boolean) =>
      fetchJson<AssistantDutiesState>("post", "/api/assistant/pause", { paused }),
    onSuccess: (next, _variables, originalKey) => {
      if (originalKey) qc.setQueryData(originalKey, next);
      void qc.invalidateQueries({queryKey: ["assistant-pulse"]});
    },
  });
}

export function useUpdateJobDescription() {
  const qc = useQueryClient();
  const { queryKey } = useAssistantScope("assistant-duties");
  return useMutation({
    onMutate: () => queryKey,
    mutationFn: (job_description: string) =>
      fetchJson<AssistantDutiesState>("put", "/api/assistant/job-description", {
        job_description,
      }),
    onSuccess: (next, _variables, originalKey) => {
      if (originalKey) qc.setQueryData(originalKey, next);
    },
  });
}

// Do not defer a personal duty or approval to a later, possibly different login.
function useDutyMutation<Input, Result>(operation: string, execute: (value: Input) => Promise<Result>) {
  const qc = useQueryClient();
  const { queryKey, available, baseURL } = useAssistantScope("assistant-duties");
  const revision = getAuthSessionRevision();
  return useMutation({
    mutationKey: [...queryKey, revision, operation],
    networkMode: "always",
    retry: false,
    mutationFn: (value: Input) => {
      if (!available || revision !== getAuthSessionRevision() || baseURL !== getBackendBaseURL()) {
        throw new Error("Assistant session unavailable");
      }
      return execute(value);
    },
    onMutate: () => queryKey,
    onSuccess: async (_, _input, key) => {
      if (!key) return;
      await Promise.all([
        qc.invalidateQueries({queryKey: key}),
        qc.invalidateQueries({queryKey: ["assistant-pulse", ...key.slice(1)]}),
      ]);
    },
  });
}

export function useUpsertDuty() {
  return useDutyMutation("upsert", (payload: {
      id?: string;
      enabled?: boolean;
      paused?: boolean;
      title: string;
      instruction: string;
      schedule?: string;
      approval_policy?: ApprovalPolicyMode;
    }) => fetchJson<{ duty: AssistantDuty }>("post", "/api/assistant/duties", payload));
}

export function usePatchDuty() {
  return useDutyMutation("patch", ({
      dutyId,
      patch,
    }: {
      dutyId: string;
      patch: Partial<Pick<AssistantDuty, "enabled" | "paused" | "approval_policy" | "schedule">>;
    }) =>
      fetchJson<{ duty: AssistantDuty }>(
        "patch",
        `/api/assistant/duties/${encodeURIComponent(dutyId)}`,
        patch,
      ));
}

export function useDeleteDuty() {
  return useDutyMutation("delete", (dutyId: string) =>
      fetchJson<{ ok: boolean }>(
        "delete",
        `/api/assistant/duties/${encodeURIComponent(dutyId)}`,
      ));
}

export function useResolveBriefing() {
  return useDutyMutation("resolve", ({
      itemId,
      status,
      send_now = false,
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
      ));
}

export function useRunDutyNow() {
  return useDutyMutation("run", (dutyId: string) =>
      fetchJson<{ duty: AssistantDuty; briefing: AssistantBriefingItem }>(
        "post",
        `/api/assistant/duties/${encodeURIComponent(dutyId)}/run-now`,
      ));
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
  const { queryKey, available } = useAssistantScope("assistant-privacy");
  return useQuery({
    queryKey,
    queryFn: () => fetchJson<AssistantPrivacyState>("get", "/api/assistant/privacy"),
    enabled: enabled && available,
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
      for (const resource of ["memory", "memory-assets", "memory-search", "memory-asset-trace", "assistant-privacy", "assistant-pulse"]) {
        void qc.invalidateQueries({queryKey:[resource]});
      }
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
      void qc.invalidateQueries({ queryKey: ["assistant-teach-recorder", getBackendBaseURL()] });
      void qc.invalidateQueries({ queryKey: ["assistant-taught-skills"] });
    },
  });
}

export interface ProactiveContextSuggestion {
  id: string;
  category: string;
  title: string;
  prompt: string;
  confidence: number;
  app_name: string;
  local_only: boolean;
}

export interface ProactiveContextResponse {
  schema: string;
  paused: boolean;
  privacy_redacted: boolean;
  local_only: boolean;
  active_app: string;
  active_title: string;
  suggestions: ProactiveContextSuggestion[];
  elapsed_ms: number;
}

export interface OsPostureResponse {
  schema: string;
  readiness_score: number;
  local_first: {
    ollama_ready: boolean;
    offline_tts_ready: boolean;
    cloud_voice_ready: boolean;
    auto_failover: boolean;
    score: number;
  };
  proactive_context: {
    enabled: boolean;
    paused: boolean;
    local_only: boolean;
    privacy_blackout: boolean;
    score: number;
  };
  desktop_copilot: {
    uia_fast_path: boolean;
    capability_count: number;
    score: number;
  };
  system_resources: {
    rss_mb: number;
    memory_status: "healthy" | "elevated" | "high" | string;
    score: number;
  };
  next_actions: string[];
}

export async function fetchProactiveContext(
  locale = "zh-CN",
): Promise<ProactiveContextResponse> {
  return untypedApi.get<ProactiveContextResponse>(
    `/api/assistant/proactive-context?locale=${encodeURIComponent(locale)}`,
    {
      baseUrl: getBackendBaseURL(),
      reason: "Fetch local-only proactive foreground context suggestions",
    },
  );
}

export async function setProactiveContextPaused(
  paused: boolean,
): Promise<{ ok: boolean; paused: boolean }> {
  return untypedApi.post<{ ok: boolean; paused: boolean }>(
    "/api/assistant/proactive-context/pause",
    {
      baseUrl: getBackendBaseURL(),
      body: { paused },
      reason: "Toggle local proactive context pause state",
    },
  );
}

export async function fetchOsPosture(): Promise<OsPostureResponse> {
  return untypedApi.get<OsPostureResponse>("/api/assistant/os-posture", {
    baseUrl: getBackendBaseURL(),
    reason: "Fetch live Next-Gen OS readiness posture",
  });
}
