import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { currentActorId } from "../auth/api";
import { getAPIClient } from "../api";
import {
  EchoAPIError,
  apiDelete,
  apiFetch,
  apiGet,
  apiPost,
  untypedApi,
  type ApiFailure,
} from "../api/request";
import { isPrimaryPersonaAgentId } from "../agents/persona-policy";
import { type PortfolioEntry, normalizePortfolio } from "./portfolio";
import {
  ensureCollabRoom,
  getCoworkGroup,
  replaceCoworkRoster,
} from "../cowork/api";
import type { CoworkMode } from "../cowork/types";

export type ProjectAutonomyMode = "autopilot" | "milestone_gate" | "governed";
export type ProjectModelTierPreset = "balanced" | "fast" | "frontier";
export type ProjectTaskExecutionDepth = "fast" | "standard" | "persistent";

export interface AcceptanceDeliverable {
  task_id: string;
  goal: string;
  status: string;
  review_mode?: string;
  qa_approved?: boolean | null;
  qa_reason?: string;
  output_preview: string;
}

export interface Project {
  id: string;
  name: string;
  goal?: string;
  status?: string;
  /** Canonical project-group thread. Project OS keeps this in sync when a
   * thread is bound; older projects may not have one until first open. */
  execution_thread_id?: string;
  /** Line-icon id picked at creation (`ProjectIcon`); null on older projects. */
  icon?: string | null;
  /** Category picked at creation, e.g. "travel"; null when none was picked. */
  category?: string | null;
  autonomy_mode?: ProjectAutonomyMode;
  model_tier_preset?: ProjectModelTierPreset;
  created_at?: string;
  thread_ids?: string[];
}

export interface ProjectHome {
  project: Project;
  threadId: string;
}

export interface DetachedProjectBinding {
  ok: boolean;
  thread_id: string;
  project_id: string;
  detached: boolean;
  project?: Project | null;
}

export class ProjectBindingRequestError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code?: string | null) {
    super(message);
    this.name = "ProjectBindingRequestError";
    this.status = status;
    this.code = code?.trim() || null;
  }
}

export interface ProjectInitialAgent {
  id: string;
  displayName?: string;
  description?: string;
  avatarUrl?: string | null;
  icon?: string | null;
}

export interface ProjectHomeOptions {
  /** Complete initial AI roster for a newly-created project group. Omit this
   * when merely opening an existing project so its durable roster is kept. */
  initialAgents?: readonly ProjectInitialAgent[];
}

export const DEFAULT_PROJECT_AGENT_ID = "general";

/** ``"<label>: <statusText>"`` — this module's historical error wording. */
function failed(label: string) {
  return (failure: ApiFailure): string => `${label}: ${failure.statusText}`;
}

/** Read the detach failure's ``detail`` / ``message`` / ``code`` fields. */
function projectBindingError(failure: ApiFailure): ProjectBindingRequestError {
  let detail = "";
  let code: string | null = null;
  // Some deployments return an empty/plain response for errors (no payload).
  // The status remains available to render the conflict-specific message.
  if (failure.payload && typeof failure.payload === "object") {
    const payload = failure.payload as {
      detail?: unknown;
      message?: unknown;
      code?: unknown;
    };
    const rawDetail = payload.detail ?? payload.message;
    if (typeof rawDetail === "string") {
      detail = rawDetail.trim();
    } else if (rawDetail && typeof rawDetail === "object") {
      const structured = rawDetail as {
        code?: unknown;
        message?: unknown;
      };
      if (typeof structured.message === "string") {
        detail = structured.message.trim();
      }
      if (typeof structured.code === "string") {
        code = structured.code.trim();
      }
    }
    if (!code && typeof payload.code === "string") {
      code = payload.code.trim();
    }
  }
  return new ProjectBindingRequestError(
    detail || `Failed to detach project from group: ${failure.statusText}`,
    failure.status,
    code,
  );
}

function normalizedInitialAgents(
  agents: readonly ProjectInitialAgent[] | undefined,
): ProjectInitialAgent[] | undefined {
  if (agents === undefined) return undefined;
  const seen = new Set<string>();
  const normalized: ProjectInitialAgent[] = [];
  for (const agent of agents) {
    const id = agent.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    normalized.push({ ...agent, id });
  }
  if (normalized.length === 0) {
    return [{ id: DEFAULT_PROJECT_AGENT_ID, displayName: "通用助手" }];
  }
  const leaderIndex = normalized.findIndex((agent) =>
    isPrimaryPersonaAgentId(agent.id),
  );
  if (leaderIndex < 0) {
    normalized.unshift({
      id: DEFAULT_PROJECT_AGENT_ID,
      displayName: "通用助手",
    });
  } else if (leaderIndex > 0) {
    const [leader] = normalized.splice(leaderIndex, 1);
    if (leader) normalized.unshift(leader);
  }
  return normalized;
}

function rosterMode(agentCount: number): CoworkMode {
  return agentCount > 1 ? "cluster" : "chat";
}

function roomMember(agent: ProjectInitialAgent) {
  return {
    name: agent.id,
    display_name:
      agent.displayName?.trim() ||
      (agent.id === DEFAULT_PROJECT_AGENT_ID ? "通用助手" : agent.id),
    ...(agent.description?.trim()
      ? { description: agent.description.trim() }
      : {}),
    ...(agent.avatarUrl ? { avatar_url: agent.avatarUrl } : {}),
    ...(agent.icon?.trim() ? { icon: agent.icon.trim() } : {}),
  };
}

function projectGroupAgent(agent: ProjectInitialAgent) {
  return {
    id: agent.id,
    ...(agent.displayName?.trim()
      ? { display_name: agent.displayName.trim() }
      : {}),
    ...(agent.description?.trim()
      ? { description: agent.description.trim() }
      : {}),
    ...(agent.avatarUrl ? { avatar_url: agent.avatarUrl } : {}),
    ...(agent.icon?.trim() ? { icon: agent.icon.trim() } : {}),
  };
}

async function moveThreadToProject(
  threadId: string,
  projectId: string,
): Promise<void> {
  // The success body is not read, exactly as before.
  await apiFetch("post", "/api/projects/move", {
    body: { thread_id: threadId, project_id: projectId },
    errorMessage: failed("Failed to bind project home"),
  });
}

/** Ensure every project has one durable, directly-openable work group.
 *
 * Thread creation goes through the canonical threads API so authenticated
 * deployments still provision the server-owned workspace. The linked room is
 * the persistent human/group transcript surface; Project OS remains the source
 * of truth for milestones and tasks.
 */
export async function ensureProjectHome(
  project: Project,
  options: ProjectHomeOptions = {},
): Promise<ProjectHome> {
  const api = getAPIClient();
  let threadId = project.execution_thread_id?.trim() ?? "";
  let createdThread = false;
  const requestedAgents = normalizedInitialAgents(options.initialAgents);
  const primaryAgentId = requestedAgents?.[0]?.id ?? DEFAULT_PROJECT_AGENT_ID;

  try {
    if (threadId) {
      try {
        await api.threads.get(threadId);
      } catch {
        // A project may outlive a manually-deleted execution thread. Repair it
        // in place instead of leaving the sidebar entry permanently broken.
        threadId = "";
      }
    }
    if (!threadId) {
      const thread = await api.threads.create({
        metadata: {
          mode: "code",
          agent_name: primaryAgentId,
          project_home: true,
          project_id: project.id,
          title: project.name,
        },
        values: {
          title: project.name,
          agent_name: primaryAgentId,
          project_id: project.id,
          project_home: true,
        },
      });
      threadId = thread.thread_id;
      createdThread = true;
    }

    await moveThreadToProject(threadId, project.id);
    await api.threads.updateState(threadId, {
      metadata: {
        project_home: true,
        project_id: project.id,
        title: project.name,
      },
      values: {
        project_home: true,
        project_id: project.id,
        title: project.name,
      },
    });

    const group = await getCoworkGroup(threadId).catch(() => null);
    let roomMembers = (group?.state.roster ?? [])
      .filter(
        (member) =>
          // 数字员工 (kind="role") count as AI-side room members too.
          member.kind !== "human" &&
          member.role === "participant" &&
          !member.muted,
      )
      .map((member) => roomMember({ id: member.id }));
    let mode: CoworkMode = group?.state.mode ?? "chat";

    if (requestedAgents !== undefined) {
      roomMembers = requestedAgents.map(roomMember);
      mode = rosterMode(roomMembers.length);
      await replaceCoworkRoster(threadId, {
        agent_ids: requestedAgents.map((agent) => agent.id),
        mode,
      });
    } else if (!group?.state.room_id && roomMembers.length === 0) {
      const fallbackAgent = {
        id: DEFAULT_PROJECT_AGENT_ID,
        displayName: "通用助手",
      };
      roomMembers = [roomMember(fallbackAgent)];
      mode = "chat";
      await replaceCoworkRoster(threadId, {
        agent_ids: [fallbackAgent.id],
        mode,
      });
    }

    await ensureCollabRoom(threadId, {
      id: `collab-${threadId}`,
      name: project.name,
      members: roomMembers,
      leaderId: roomMembers[0]?.name ?? primaryAgentId,
      mode,
    });

    return {
      project: { ...project, execution_thread_id: threadId },
      threadId,
    };
  } catch (error) {
    // A newly-created but unbound thread is an implementation detail of this
    // operation. Roll it back so a failed project-home creation does not leave
    // a ghost conversation in Recents. Existing project threads are preserved.
    if (createdThread && threadId) {
      await api.threads.delete(threadId).catch(() => undefined);
    }
    throw error;
  }
}

export function projectsQueryKey(actor = currentActorId()) {
  return ["projects", actor] as const;
}

export function projectQueryKey(
  projectId: string,
  actor = currentActorId(),
) {
  return ["project", actor, projectId] as const;
}

export function projectByThreadQueryKey(
  threadId: string,
  actor = currentActorId(),
) {
  return ["project", "by-thread", actor, threadId] as const;
}

export function threadMapQueryKey(actor = currentActorId()) {
  return ["thread-map", actor] as const;
}

export function useProjects(enabled = true) {
  return useQuery<Project[]>({
    queryKey: projectsQueryKey(),
    enabled,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const data = await apiGet("/api/projects", {
        errorMessage: failed("Failed to load projects"),
      });
      if (Array.isArray(data)) return data as Project[];
      if (
        data &&
        typeof data === "object" &&
        Array.isArray((data as { projects?: unknown }).projects)
      ) {
        return (data as { projects: Project[] }).projects;
      }
      return [];
    },
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      name: string;
      goal?: string;
      icon?: string;
      category?: string;
      initialAgents?: ProjectInitialAgent[];
      /** Optional USD cap on AI spend across all phases; omitted = no cap. */
      aiBudgetUsd?: number;
      autonomyMode?: ProjectAutonomyMode;
      modelTierPreset?: ProjectModelTierPreset;
    }) => {
      const initialAgents =
        normalizedInitialAgents(data.initialAgents ?? []) ?? [];
      const payloadBody = {
        name: data.name,
        goal: data.goal?.trim() || data.name,
        initial_agents: initialAgents.map(projectGroupAgent),
        ...(data.aiBudgetUsd !== undefined
          ? { ai_budget_usd: data.aiBudgetUsd }
          : {}),
        ...(data.icon?.trim() ? { icon: data.icon.trim() } : {}),
        ...(data.category?.trim() ? { category: data.category.trim() } : {}),
        ...(data.autonomyMode ? { autonomy_mode: data.autonomyMode } : {}),
        ...(data.modelTierPreset ? { model_tier_preset: data.modelTierPreset } : {}),
      };
      const state = (
        data.autonomyMode || data.modelTierPreset
          ? await untypedApi.fetch("post", "/api/projects/group", {
              reason: "Create project group with autonomy_mode and model_tier_preset",
              body: payloadBody,
              errorMessage: failed("Failed to create project"),
            })
          : await apiPost("/api/projects/group", {
              body: payloadBody,
              errorMessage: failed("Failed to create project"),
            })
      ) as {
        project: Project;
        thread_id: string;
      };
      const threadId = state.thread_id?.trim();
      if (!threadId) {
        throw new Error("Failed to create project: missing canonical thread");
      }
      return {
        project: { ...state.project, execution_thread_id: threadId },
        threadId,
      };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: threadMapQueryKey() });
      void qc.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function usePromoteGroupToProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      threadId,
      name,
      goal,
    }: {
      threadId: string;
      name: string;
      goal: string;
    }) => {
      return (await apiPost("/api/projects/from-group/{thread_id}", {
        path: { thread_id: threadId },
        body: { name, goal, run: false },
        errorMessage: failed("Failed to create project from group"),
      })) as { project: Project };
    },
    onSuccess: (_result, input) => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: threadMapQueryKey() });
      void qc.invalidateQueries({ queryKey: ["threads"] });
      void qc.invalidateQueries({
        queryKey: projectByThreadQueryKey(input.threadId),
      });
    },
  });
}

/** Remove only the Project OS binding from a work group.
 *
 * The canonical group thread, room, members, invitations, and transcript are
 * deliberately outside this mutation. Keeping the lifecycle operation in one
 * hook also makes the DELETE contract easy to adapt without leaking endpoint
 * details into the realtime page.
 */
export function useDetachProjectFromGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      threadId,
      expectedProjectId,
      force = false,
    }: {
      threadId: string;
      expectedProjectId: string;
      force?: boolean;
    }) => {
      const raised: { error?: ProjectBindingRequestError } = {};
      try {
        return (await apiDelete("/api/projects/from-group/{thread_id}", {
          path: { thread_id: threadId },
          body: { force, expected_project_id: expectedProjectId },
          errorMessage: (failure) => {
            raised.error = projectBindingError(failure);
            return raised.error.message;
          },
        })) as DetachedProjectBinding;
      } catch (error) {
        // HTTP failures surface as ProjectBindingRequestError (status + code);
        // network errors propagate unchanged.
        if (error instanceof EchoAPIError && raised.error) throw raised.error;
        throw error;
      }
    },
    onSuccess: (_result, input) => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: threadMapQueryKey() });
      void qc.invalidateQueries({ queryKey: ["threads"] });
      void qc.invalidateQueries({
        queryKey: projectByThreadQueryKey(input.threadId),
      });
    },
  });
}

export function useEnsureProjectHome() {
  const qc = useQueryClient();
  return useMutation({
    // React Query reserves mutationFn's second argument for its own context;
    // opening an existing project must intentionally omit creation options.
    mutationFn: (project: Project) => ensureProjectHome(project),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: threadMapQueryKey() });
      void qc.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      // The success body is not read, exactly as before.
      await apiFetch("delete", "/api/projects/{project_id}", {
        path: { project_id: id },
        errorMessage: failed("Failed to delete project"),
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: projectsQueryKey() }),
  });
}

/**
 * Abandon a project: it becomes terminal, any in-flight execution is voided,
 * and it can then be deleted. This is the way out for a blocked project,
 * which the backend refuses to delete while it is still recoverable.
 */
export function useCancelProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason?: string }) => {
      await apiFetch("post", "/api/projects/{project_id}/cancel", {
        path: { project_id: id },
        body: { reason: reason ?? "" },
        errorMessage: failed("Failed to cancel project"),
      });
    },
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: projectQueryKey(id) });
    },
  });
}

/** What a governed project waits on (``governance`` in the project state). */
export interface ProjectGovernance {
  initiation: {
    state: "pending" | "approved" | "legacy" | "exempt";
    required: boolean;
    fingerprint: string;
    proposed_phase_agents: string[];
    staffing_available: boolean;
  };
  phase: {
    milestone_id: string;
    name: string;
    authorized: boolean;
    fingerprint: string;
    phase_agents: string[];
    ai_budget_usd: number | null;
    success_criteria: string[];
    budget: { paused?: boolean; reason?: string | null };
  } | null;
  acceptance: Array<{
    milestone_id: string;
    name: string;
    fingerprint: string;
    success_criteria: string[];
    has_content: boolean;
    deliverables?: AcceptanceDeliverable[];
  }>;
  plan_fingerprint: string;
  blocked_reason:
    | "initiation"
    | "phase_authorization"
    | "owner_acceptance"
    | "budget"
    | null;
}

export type ProjectOwnerDecision =
  | {
      kind: "initiation";
      fingerprint: string;
      aiBudgetUsd?: number | null;
      autoRun?: boolean;
    }
  | {
      kind: "phase";
      milestoneId: string;
      fingerprint: string;
      autoRun?: boolean;
    }
  | {
      kind: "acceptance";
      milestoneId: string;
      fingerprint: string;
      autoRun?: boolean;
    };

/**
 * Record one owner decision — the project page's counterpart of the chat's
 * approval prompts. Each call carries the fingerprint of what the owner saw;
 * when ``autoRun`` is true, the server advances execution immediately.
 */
export function useProjectOwnerDecision() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      projectId,
      decision,
    }: {
      projectId: string;
      decision: ProjectOwnerDecision;
    }) => {
      const path = { project_id: projectId };
      const errorMessage = failed("Failed to record the owner decision");
      if (decision.autoRun) {
        const route =
          decision.kind === "initiation"
            ? `/api/projects/${encodeURIComponent(projectId)}/initiation/approve`
            : decision.kind === "phase"
              ? `/api/projects/${encodeURIComponent(projectId)}/phases/${encodeURIComponent(decision.milestoneId)}/authorize`
              : `/api/projects/${encodeURIComponent(projectId)}/milestones/${encodeURIComponent(decision.milestoneId)}/accept`;
        await untypedApi.fetch("post", route, {
          reason: "Owner decision with immediate auto_run execution",
          body: {
            expected_fingerprint: decision.fingerprint,
            auto_run: true,
            ...(decision.kind === "initiation" && decision.aiBudgetUsd !== undefined
              ? { ai_budget_usd: decision.aiBudgetUsd }
              : {}),
          },
          errorMessage,
        });
        return;
      }
      if (decision.kind === "initiation") {
        await apiFetch(
          "post",
          "/api/projects/{project_id}/initiation/approve",
          {
            path,
            body: {
              expected_fingerprint: decision.fingerprint,
              ...(decision.aiBudgetUsd !== undefined
                ? { ai_budget_usd: decision.aiBudgetUsd }
                : {}),
            },
            errorMessage,
          },
        );
      } else if (decision.kind === "phase") {
        await apiFetch(
          "post",
          "/api/projects/{project_id}/phases/{milestone_id}/authorize",
          {
            path: { ...path, milestone_id: decision.milestoneId },
            body: { expected_fingerprint: decision.fingerprint },
            errorMessage,
          },
        );
      } else {
        await apiFetch(
          "post",
          "/api/projects/{project_id}/milestones/{milestone_id}/accept",
          {
            path: { ...path, milestone_id: decision.milestoneId },
            body: { expected_fingerprint: decision.fingerprint },
            errorMessage,
          },
        );
      }
    },
    onSuccess: (_data, { projectId }) => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: projectQueryKey(projectId) });
      void qc.invalidateQueries({ queryKey: ["project-execution", projectId] });
    },
  });
}

export function useUpdateProjectPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      projectId,
      autonomyMode,
      modelTierPreset,
    }: {
      projectId: string;
      autonomyMode?: ProjectAutonomyMode;
      modelTierPreset?: ProjectModelTierPreset;
    }) => {
      await untypedApi.fetch(
        "patch",
        `/api/projects/${encodeURIComponent(projectId)}/policy`,
        {
          reason: "Update project autonomy_mode or model_tier_preset",
          body: {
            ...(autonomyMode ? { autonomy_mode: autonomyMode } : {}),
            ...(modelTierPreset ? { model_tier_preset: modelTierPreset } : {}),
          },
          errorMessage: failed("Failed to update project policy"),
        },
      );
    },
    onSuccess: (_data, { projectId }) => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: projectQueryKey(projectId) });
      void qc.invalidateQueries({ queryKey: ["project", "by-thread"] });
    },
  });
}

export function useInterveneProjectTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      projectId,
      taskId,
      action,
      teamMode,
      executionDepth,
      steeringNote,
      assignedAgent,
      run,
      background,
    }: {
      projectId: string;
      taskId: string;
      action: string;
      teamMode?: string;
      executionDepth?: ProjectTaskExecutionDepth;
      steeringNote?: string;
      assignedAgent?: string;
      run?: boolean;
      background?: boolean;
    }) => {
      await untypedApi.fetch(
        "post",
        `/api/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/intervene`,
        {
          reason: "Inline project task configuration, steering, or reset",
          body: {
            action,
            ...(teamMode !== undefined ? { team_mode: teamMode } : {}),
            ...(executionDepth !== undefined
              ? { execution_depth: executionDepth }
              : {}),
            ...(steeringNote !== undefined ? { steering_note: steeringNote } : {}),
            ...(assignedAgent !== undefined
              ? { assigned_agent: assignedAgent }
              : {}),
            ...(run !== undefined ? { run } : {}),
            ...(background !== undefined ? { background } : {}),
          },
          errorMessage: failed("Failed to update task"),
        },
      );
    },
    onSuccess: (_data, { projectId }) => {
      void qc.invalidateQueries({ queryKey: projectQueryKey(projectId) });
      void qc.invalidateQueries({ queryKey: ["project", "by-thread"] });
      void qc.invalidateQueries({ queryKey: ["project-execution", projectId] });
    },
  });
}

export function useMoveThreadToProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      threadId,
      projectId,
    }: {
      threadId: string;
      projectId: string;
    }) => {
      await moveThreadToProject(threadId, projectId);
      return { ok: true, thread_id: threadId, project_id: projectId };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: projectsQueryKey() });
      void qc.invalidateQueries({ queryKey: threadMapQueryKey() });
      void qc.invalidateQueries({ queryKey: ["threads"] });
    },
  });
}

/** 跨项目 PM 汇总：一次请求拿到所有可见项目的进度 / 健康度 / 逾期 / 风险。
 *
 * 后端见 `GET /api/projects/portfolio`。查询键挂在 `["projects", actor]` 之下，
 * 因此既有的 `invalidateQueries({queryKey: projectsQueryKey()})` 会自动带上它，
 * 新建 / 删除 / 打开项目后无需再补失效逻辑。
 */
export function usePortfolio(enabled = true) {
  return useQuery<PortfolioEntry[]>({
    queryKey: [...projectsQueryKey(), "portfolio"],
    enabled,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      return normalizePortfolio(
        await apiGet("/api/projects/portfolio", {
          errorMessage: failed("Failed to load project portfolio"),
        }),
      );
    },
  });
}

export const THREAD_MAP_QUERY_KEY = ["thread-map"] as const;

/** ``{thread_id: project_id}`` for every thread this principal can read. */
export async function fetchThreadMap(): Promise<Record<string, string>> {
  return apiGet("/api/projects/thread-map", {
    errorMessage: failed("Failed to load thread map"),
  });
}

export function useThreadMap() {
  return useQuery<Record<string, string>>({
    queryKey: threadMapQueryKey(),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: fetchThreadMap,
  });
}
