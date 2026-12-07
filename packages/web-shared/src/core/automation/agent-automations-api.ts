import { untypedApi } from "@/core/api/request";

export type ScheduleKind = "daily" | "weekly" | "interval" | "cron";
export type InboxState = "unread" | "read" | "archived";
export type SandboxMode = "workspaceWrite" | "readOnly";
export type AutomationRunStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface AgentAutomation {
  id: string;
  name: string;
  prompt: string;
  cwd: string;
  use_worktree: boolean;
  execution_engine: string;
  model: string;
  sandbox_mode: SandboxMode;
  schedule_kind: ScheduleKind;
  cron_expression: string;
  timezone: string;
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentAutomationRun {
  id: string;
  automation_id: string;
  automation_name: string;
  trigger: "manual" | "schedule" | string;
  thread_id: string;
  turn_id: string | null;
  status: AutomationRunStatus;
  inbox_state: InboxState;
  execution_engine: string;
  model: string;
  cwd: string;
  worktree_path: string;
  worktree_branch: string;
  summary: string;
  changed_files: string[];
  error: string | null;
  duration_ms: number | null;
  started_at: string;
  finished_at: string | null;
}

export interface AgentAutomationSummary {
  total: number;
  enabled: number;
  unread_runs: number;
  running_runs: number;
}

export interface AgentAutomationPayload {
  name: string;
  prompt: string;
  cwd: string;
  use_worktree: boolean;
  execution_engine: string;
  model: string;
  sandbox_mode: SandboxMode;
  schedule_kind: ScheduleKind;
  cron_expression: string;
  timezone: string;
  enabled: boolean;
}

export interface AgentAutomationPreset {
  id: string;
  title: string;
  description: string;
  prompt: string;
  schedule_kind: ScheduleKind;
  cron_expression: string;
  sandbox_mode: SandboxMode;
  use_worktree: boolean;
}

export const AGENT_AUTOMATION_PRESETS: readonly AgentAutomationPreset[] = [
  {
    id: "daily-ci-patrol",
    title: "每日代码巡检与测试",
    description: "定时检查最近改动、运行核心单测并把异常汇总到收件箱。",
    prompt:
      "检查当前工作区最近 24 小时的 git 提交与未提交改动，运行相关测试与静态检查，归纳失败原因与建议修复项。",
    schedule_kind: "daily",
    cron_expression: "0 9 * * *",
    sandbox_mode: "readOnly",
    use_worktree: false,
  },
  {
    id: "weekly-security-audit",
    title: "每周依赖与安全审计",
    description: "在隔离工作树中扫描依赖漏洞、过期包与潜在配置风险。",
    prompt:
      "对项目依赖与配置文件做一次安全与健康检查，列出高危依赖、过期库和可升级建议（不要直接改动主分支）。",
    schedule_kind: "weekly",
    cron_expression: "0 10 * * 1",
    sandbox_mode: "workspaceWrite",
    use_worktree: true,
  },
  {
    id: "daily-todo-digest",
    title: "每日 TODO 与收尾清单",
    description: "梳理代码库新增 TODO / FIXME 与未完成事项，生成优先级清单。",
    prompt:
      "扫描仓库中近期新增或高优先级的 TODO、FIXME 和未完成收尾项，按影响面整理成今日待办清单。",
    schedule_kind: "daily",
    cron_expression: "30 9 * * *",
    sandbox_mode: "readOnly",
    use_worktree: false,
  },
  {
    id: "worktree-fix-draft",
    title: "独立分支自动修复与文档同步",
    description: "在独立 Git Worktree 沙箱中自动跑通检查并提交修复草案待审。",
    prompt:
      "检查最近变更涉及的接口文档与测试覆盖缺口，在隔离 Worktree 中补齐小步修复并运行验证，最后给出改动摘要与差异文件列表。",
    schedule_kind: "daily",
    cron_expression: "0 18 * * 1-5",
    sandbox_mode: "workspaceWrite",
    use_worktree: true,
  },
];

export const BUILTIN_AUTOMATION_ENGINES: readonly {
  id: string;
  label: string;
}[] = [
  { id: "auto", label: "自动路由（默认）" },
  { id: "echo", label: "Echo 原生引擎" },
  { id: "codex", label: "Codex" },
  { id: "codebuddy", label: "CodeBuddy" },
  { id: "antigravity", label: "Antigravity" },
  { id: "opencode", label: "OpenCode" },
  { id: "dsh", label: "DeepSeek (DSH)" },
  { id: "acp", label: "ACP" },
];

export function buildCronExpression(
  kind: ScheduleKind,
  opts: {
    intervalHours: number;
    time: string;
    weekday: string;
    customCron: string;
  },
): string {
  if (kind === "cron") {
    return opts.customCron.trim() || "0 9 * * *";
  }
  if (kind === "interval") {
    const hours = Math.max(1, Math.min(23, Math.round(opts.intervalHours || 1)));
    return `0 */${hours} * * *`;
  }
  const [rawHour = "9", rawMinute = "0"] = (opts.time || "09:00").split(":");
  const hour = Math.max(0, Math.min(23, Number.parseInt(rawHour, 10) || 0));
  const minute = Math.max(0, Math.min(59, Number.parseInt(rawMinute, 10) || 0));
  if (kind === "weekly") {
    const day = Math.max(0, Math.min(6, Number.parseInt(opts.weekday, 10) || 1));
    return `${minute} ${hour} * * ${day}`;
  }
  return `${minute} ${hour} * * *`;
}

const WEEKDAY_NAMES: Record<string, string> = {
  "0": "周日",
  "1": "周一",
  "2": "周二",
  "3": "周三",
  "4": "周四",
  "5": "周五",
  "6": "周六",
};

export function formatScheduleLabel(
  automation: Pick<AgentAutomation, "schedule_kind" | "cron_expression">,
): string {
  const parts = automation.cron_expression.trim().split(/\s+/);
  if (parts.length !== 5) return automation.cron_expression;
  const [minute = "0", hour = "9", , , weekday = "*"] = parts;
  if (hour.startsWith("*/")) {
    return `每 ${hour.slice(2)} 小时`;
  }
  const hh = hour.padStart(2, "0");
  const mm = minute.padStart(2, "0");
  if (automation.schedule_kind === "weekly" && weekday in WEEKDAY_NAMES) {
    return `每${WEEKDAY_NAMES[weekday]} ${hh}:${mm}`;
  }
  if (weekday === "1-5") {
    return `工作日 ${hh}:${mm}`;
  }
  if (weekday === "*") {
    return `每天 ${hh}:${mm}`;
  }
  return automation.cron_expression;
}

const REASON = "Agent automations management";

export function listAutomations() {
  return untypedApi.get<{
    automations: AgentAutomation[];
    summary: AgentAutomationSummary;
  }>("/api/automations", {
    reason: REASON,
    credentials: "include",
  });
}

export function createAutomation(body: AgentAutomationPayload) {
  return untypedApi.post<{ automation: AgentAutomation }>("/api/automations", {
    reason: REASON,
    credentials: "include",
    body,
  });
}

export function updateAutomation(
  id: string,
  body: Partial<AgentAutomationPayload>,
) {
  return untypedApi.patch<{ automation: AgentAutomation }>(
    `/api/automations/${encodeURIComponent(id)}`,
    {
      reason: REASON,
      credentials: "include",
      body,
    },
  );
}

export function deleteAutomation(id: string) {
  return untypedApi.delete<{ deleted: boolean; id: string }>(
    `/api/automations/${encodeURIComponent(id)}`,
    {
      reason: REASON,
      credentials: "include",
    },
  );
}

export function runAutomationNow(id: string) {
  return untypedApi.post<{ run: AgentAutomationRun }>(
    `/api/automations/${encodeURIComponent(id)}/run`,
    {
      reason: REASON,
      credentials: "include",
    },
  );
}

export function listAutomationRuns(inboxState?: InboxState) {
  const query = inboxState
    ? `?inbox_state=${encodeURIComponent(inboxState)}&limit=80`
    : "?limit=80";
  return untypedApi.get<{ runs: AgentAutomationRun[] }>(
    `/api/automations/runs${query}`,
    {
      reason: REASON,
      credentials: "include",
    },
  );
}

export function updateAutomationRunInbox(runId: string, inboxState: InboxState) {
  return untypedApi.patch<{ run: AgentAutomationRun }>(
    `/api/automations/runs/${encodeURIComponent(runId)}`,
    {
      reason: REASON,
      credentials: "include",
      body: { inbox_state: inboxState },
    },
  );
}

export function cancelAutomationRun(runId: string) {
  return untypedApi.post<{ run: AgentAutomationRun }>(
    `/api/automations/runs/${encodeURIComponent(runId)}/cancel`,
    {
      reason: REASON,
      credentials: "include",
    },
  );
}

export function deleteAutomationRun(runId: string) {
  return untypedApi.delete<{ deleted: boolean; id: string }>(
    `/api/automations/runs/${encodeURIComponent(runId)}`,
    {
      reason: REASON,
      credentials: "include",
    },
  );
}
