import type {
  ContinuitySnapshot,
  EventTriggerRuleConfig,
} from "@/appliance/context-graph";
import { isTriggerEnabledByRules } from "@/appliance/context-graph";
import type { ServiceHealthStatus } from "@/appliance/diagnostics";
import { formatSize, type StorageUsage } from "@/appliance/files";
import type { EchoTaskProjection } from "@/appliance/task-space";
import type { CrossScreenHandoff } from "@/core/ambient";
import { currentActorId } from "@/core/auth/api";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import type { BrowserRelayStatus } from "@/core/settings/automation-status-api";
import type { AmbientSuggestion } from "@/hooks/use-ambient-suggestions";

const PROACTIVE_SNOOZE_KEY = "echo:proactive-snooze:v1";
const SNOOZE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SNOOZE_ENTRIES = 60;
const BROWSER_ACTIVITY_WINDOW_MS = 15 * 60 * 1000;

export type ProactiveWhisperCategory =
  | "handoff"
  | "health"
  | "recovery"
  | "storage"
  | "ambient"
  | "browser"
  | "superhub"
  | "rollback"
  | "continuity"
  | "event-trigger"
  | "context-graph";

export interface ProactiveWhisper {
  id: string;
  category: ProactiveWhisperCategory;
  priority: number;
  eyebrow: string;
  title: string;
  detail: string;
  preparedPrompt: string;
  actionLabel: string;
  ambientId?: string;
  taskId?: string;
  triggerId?: string;
  triggerReason?: string;
}

export interface ProactiveSignalSnapshot {
  incomingTvHandoffs?: readonly CrossScreenHandoff[];
  serviceHealth?: ServiceHealthStatus | null;
  failedCount?: number;
  storageUsage?: StorageUsage | null;
  trashCount?: number;
  trashBytes?: number;
  pendingAmbientSuggestions?: readonly AmbientSuggestion[];
  relayHumanActivity?: BrowserRelayStatus["recent_human_activity"];
  stagedHubCount?: number;
  stagedHubPreview?: string;
  reversibleTask?: EchoTaskProjection | null;
  recentIntentPrompt?: string | null;
  continuitySnapshot?: ContinuitySnapshot | null;
  eventTriggerRules?: EventTriggerRuleConfig;
}

type SnoozeMap = Record<string, number>;

function readSnoozeMap(actor = currentActorId()): SnoozeMap {
  const raw = readActorScopedStorageValue(PROACTIVE_SNOOZE_KEY, actor);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: SnoozeMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function isProactiveSignalDismissed(
  actor: string,
  signalId: string,
  now = Date.now(),
): boolean {
  const map = readSnoozeMap(actor);
  const dismissedAt = map[signalId];
  if (!dismissedAt) return false;
  return now - dismissedAt < SNOOZE_TTL_MS;
}

export function dismissProactiveSignal(
  actor: string,
  signalId: string,
  now = Date.now(),
): void {
  if (typeof window === "undefined" || !signalId.trim()) return;
  const current = readSnoozeMap(actor);
  const nextEntries = Object.entries({ ...current, [signalId]: now })
    .filter(([, ts]) => now - ts < SNOOZE_TTL_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SNOOZE_ENTRIES);
  try {
    window.localStorage.setItem(
      actorScopedStorageKey(PROACTIVE_SNOOZE_KEY, actor),
      JSON.stringify(Object.fromEntries(nextEntries)),
    );
  } catch {
    // Ignore storage errors cleanly.
  }
}

function normalizeEventMs(ts: number | undefined): number {
  if (!ts || !Number.isFinite(ts)) return 0;
  return ts < 10_000_000_000 ? ts * 1000 : ts;
}

function collectProactiveCandidates(
  snapshot: ProactiveSignalSnapshot,
  now: number,
): ProactiveWhisper[] {
  const candidates: ProactiveWhisper[] = [];

  const handoff = snapshot.incomingTvHandoffs?.[0];
  if (handoff) {
    candidates.push({
      id: `tv-handoff:${handoff.id}`,
      category: "handoff",
      priority: 100,
      eyebrow: "主动感知 · 跨屏接力",
      title: `客厅大屏待接力：${handoff.title}`,
      detail: handoff.summary?.trim() || "已准备好从客厅大屏无缝接续到工作桌面",
      preparedPrompt:
        handoff.prompt?.trim() ||
        `继续处理从客厅大屏接力过来的任务：${handoff.title}${handoff.summary ? `（${handoff.summary}）` : ""}`,
      actionLabel: "一键接续",
    });
  }

  const health = snapshot.serviceHealth;
  if (
    health &&
    (health.state === "warning" ||
      health.state === "critical" ||
      health.alerts.total > 0)
  ) {
    const count = Math.max(1, health.alerts.total);
    const codes = health.alerts.codes.slice(0, 3).join(", ");
    candidates.push({
      id: `health-alerts:${count}:${codes}`,
      category: "health",
      priority: 90,
      eyebrow: "主动感知 · 服务诊断",
      title: `检测到 ${count} 项系统服务健康告警`,
      detail: codes ? `告警代码：${codes}` : "建议立即检查服务状态与恢复方案",
      preparedPrompt: `帮我检查系统服务健康告警（共 ${count} 项${codes ? `：${codes}` : ""}），定位原因并给出安全恢复方案`,
      actionLabel: "一键诊断",
    });
  }

  const failedCount = snapshot.failedCount ?? 0;
  if (failedCount > 0) {
    candidates.push({
      id: `failed-tasks:${failedCount}`,
      category: "recovery",
      priority: 80,
      eyebrow: "主动感知 · 故障归因",
      title: `最近有 ${failedCount} 个后台任务未能完成`,
      detail: "已整理最近失败任务上下文，可一键核查根因或重试",
      preparedPrompt: `帮我检查最近失败的 ${failedCount} 个任务，分析阻塞点并给出可行的重试建议`,
      actionLabel: "排查原因",
    });
  }

  const disk = snapshot.storageUsage?.disk;
  const usedPct = disk?.usedPercent ?? 0;
  const trashCount = snapshot.trashCount ?? 0;
  const trashBytes =
    snapshot.trashBytes ?? snapshot.storageUsage?.trash.bytes ?? 0;
  if (usedPct >= 80 || trashCount >= 5) {
    const parts: string[] = [];
    if (disk && usedPct >= 80) {
      // The API already rounds to one decimal. A nonempty disk can even round to 100%.
      const usage =
        usedPct >= 100 && disk.freeBytes > 0
          ? "磁盘即将用满"
          : `磁盘已用 ${usedPct}%`;
      parts.push(
        disk.freeBytes >= 0
          ? `${usage}，剩余 ${formatSize(disk.freeBytes)}`
          : usage,
      );
    }
    if (trashCount >= 5) {
      parts.push(
        `废纸篓共 ${trashCount} 项${trashBytes > 0 ? ` (${formatSize(trashBytes)})` : ""}`,
      );
    }
    candidates.push({
      // Keep the existing dismissal key stable across fractional changes.
      id: `storage:${usedPct >= 80 ? Math.round(usedPct) : "ok"}:${trashCount}`,
      category: "storage",
      priority: 70,
      eyebrow: "主动感知 · 存储健康",
      title: parts.join(" · "),
      detail: "先按安全策略体检并列清单供你勾选清理，绝不盲删",
      preparedPrompt: `请审计当前存储状况（${parts.join("，")}），列出大体积临时文件与废纸篓建议清理清单供我确认`,
      actionLabel: "生成清理清单",
    });
  }

  const stagedHubCount = snapshot.stagedHubCount ?? 0;
  if (stagedHubCount > 0) {
    const preview = snapshot.stagedHubPreview?.trim();
    candidates.push({
      id: `superhub:${stagedHubCount}:${preview?.slice(0, 24) ?? ""}`,
      category: "superhub",
      priority: 65,
      eyebrow: "情境自驱 · 超级中转站",
      title: `中转站有 ${stagedHubCount} 项待处理暂存`,
      detail: preview || "可直接打包喂给 Echo 总结、对比或归档整理",
      preparedPrompt: preview
        ? `请处理我在超级中转站暂存的 ${stagedHubCount} 项内容：\n\n${preview}`
        : `请协助我整理超级中转站当前暂存的 ${stagedHubCount} 项内容并给出处理建议`,
      actionLabel: "打包交由 Echo",
    });
  }

  const pendingAmbient = (snapshot.pendingAmbientSuggestions ?? []).find(
    (item) => item.status === "pending",
  );
  if (pendingAmbient) {
    candidates.push({
      id: `ambient:${pendingAmbient.id}`,
      category: "ambient",
      priority: 60,
      eyebrow: "主动感知 · AI 洞察",
      title: pendingAmbient.title,
      detail: pendingAmbient.description || pendingAmbient.prompt,
      preparedPrompt: pendingAmbient.prompt,
      actionLabel: "一键执行",
      ambientId: pendingAmbient.id,
    });
  }

  const recentWeb = [...(snapshot.relayHumanActivity ?? [])]
    .reverse()
    .find((entry) => {
      if (!entry.url || !/^https?:\/\//i.test(entry.url)) return false;
      const ms = normalizeEventMs(entry.at);
      return ms === 0 || now - ms <= BROWSER_ACTIVITY_WINDOW_MS;
    });
  if (recentWeb && recentWeb.url) {
    const label = recentWeb.title?.trim() || recentWeb.url;
    candidates.push({
      id: `browser:${recentWeb.tabId ?? recentWeb.url}`,
      category: "browser",
      priority: 55,
      eyebrow: "主动感知 · 浏览协同",
      title: `刚在 Chrome 浏览「${label}」`,
      detail: recentWeb.url,
      preparedPrompt: `请结合我刚查看的网页 ${recentWeb.url}（${label}），帮我提炼关键信息、对比重点或生成待办`,
      actionLabel: "提炼要点",
    });
  }

  const reversible = snapshot.reversibleTask;
  if (reversible) {
    candidates.push({
      id: `rollback:${reversible.id}:${reversible.updatedAt ?? ""}`,
      category: "rollback",
      priority: 48,
      eyebrow: "可观测 · 安全回滚",
      title: `核验「${reversible.title}」执行改动`,
      detail: "支持对照执行前后位置与 Diff 证据，并可随时生成撤销/安全回滚",
      preparedPrompt: `请复核任务「${reversible.title}」产生的文件改动与结果`,
      actionLabel: "核验与回滚",
      taskId: reversible.id,
    });
  }

  const recentPrompt = snapshot.recentIntentPrompt?.trim();
  if (recentPrompt && recentPrompt.length >= 2) {
    const shortLabel =
      recentPrompt.length > 26 ? `${recentPrompt.slice(0, 25)}…` : recentPrompt;
    candidates.push({
      id: `continuity:${shortLabel}`,
      category: "continuity",
      priority: 30,
      eyebrow: "情境续接 · 最近意图",
      title: `继续上次：${shortLabel}`,
      detail: recentPrompt,
      preparedPrompt: recentPrompt,
      actionLabel: "一键续跑",
    });
  }

  const triggers = snapshot.continuitySnapshot?.proactive_triggers ?? [];
  const rules = snapshot.eventTriggerRules;
  for (const trigger of triggers) {
    if (rules && !isTriggerEnabledByRules(trigger.kind, rules)) continue;
    candidates.push({
      id: `trigger:${trigger.id}`,
      category: "event-trigger",
      priority: trigger.priority,
      eyebrow: trigger.eyebrow || "事件自驱 · 实时触发",
      title: trigger.title,
      detail: trigger.detail,
      preparedPrompt: trigger.prepared_prompt,
      actionLabel: trigger.action_label || "立即处理",
      taskId: trigger.task_id ?? undefined,
      triggerId: trigger.id,
      triggerReason: trigger.trigger_reason ?? undefined,
    });
  }

  const graphNodes = snapshot.continuitySnapshot?.context_graph?.nodes ?? [];
  const topGraphNode = graphNodes.find((node) =>
    [
      "region_capture",
      "window",
      "file",
      "url",
      "selection",
      "superhub",
    ].includes(node.kind),
  );
  if (topGraphNode) {
    const summaryText = topGraphNode.summary?.trim();
    candidates.push({
      id: `ctx-graph:${topGraphNode.id}`,
      category: "context-graph",
      priority: 52,
      eyebrow: "上下文图谱 · 实时感知",
      title: `刚关注：${topGraphNode.label}`,
      detail: summaryText || `来自 ${topGraphNode.source}`,
      preparedPrompt: `结合我刚才关注的「${topGraphNode.label}」${summaryText ? `（${summaryText.slice(0, 180)}）` : ""}，请整理关键内容并建议下一步操作`,
      actionLabel: "基于此继续",
    });
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates;
}

export function selectTopProactiveWhisper(
  snapshot: ProactiveSignalSnapshot,
  actor = currentActorId(),
  now = Date.now(),
): ProactiveWhisper | null {
  for (const candidate of collectProactiveCandidates(snapshot, now)) {
    // Only surface high-signal proactive whispers on the primary whisper slot;
    // ambient continuity/rollback/context-graph cards appear cleanly in AmbientContextRack.
    if (
      candidate.category === "superhub" ||
      candidate.category === "rollback" ||
      candidate.category === "continuity" ||
      candidate.category === "context-graph"
    ) {
      continue;
    }
    if (!isProactiveSignalDismissed(actor, candidate.id, now)) {
      return candidate;
    }
  }
  return null;
}

export function selectAmbientContextCards(
  snapshot: ProactiveSignalSnapshot,
  actor = currentActorId(),
  now = Date.now(),
  maxCards = 3,
  excludeIds: ReadonlySet<string> = new Set(),
): ProactiveWhisper[] {
  const result: ProactiveWhisper[] = [];
  for (const candidate of collectProactiveCandidates(snapshot, now)) {
    if (excludeIds.has(candidate.id)) continue;
    if (isProactiveSignalDismissed(actor, candidate.id, now)) continue;
    result.push(candidate);
    if (result.length >= maxCards) break;
  }
  return result;
}
