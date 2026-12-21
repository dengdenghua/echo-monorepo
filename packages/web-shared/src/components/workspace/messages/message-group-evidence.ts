import { builtinPersonaDisplayName } from "@/core/agents/persona-display";
import { type useI18n } from "@/core/i18n/hooks";
import {
  stripInternalToolProtocol,
  stripLeakedRendererMarkup,
} from "@/core/messages/utils";

import { friendlyRoleName } from "../agent-workbench-pages";
import { isAutoVerificationToolName } from "../process-trace-events";
import {
  canonicalToolName,
  isFileMutationToolName,
  isReadToolName,
  isShellToolName,
  shellCommandFromInput,
} from "../tool-name-groups";
import { researchOrigin } from "./action-display";
import { type FactSummary } from "./fact-summary";
import { stripTraceLabelPrefixes } from "./trace-labels";

const HIDDEN_TIMELINE_TOOL_NAMES = new Set([
  "task",
  "todo_write",
  "write_todos",
  "bb_keys",
  "bb_write",
  "query_skill",
  "skill_search",
  "apply_skill",
  "deep-research",
  "deep_research",
  "deep-research-swarm",
  "recall",
]);
const INTERNAL_PROCESS_BLOCK_RE =
  /`?<(?:(?:Reasoning|ToolCall|ToolResult|Thinking|Execution)Block)\b[^<>`]*>[\s\S]*?<\/(?:(?:Reasoning|ToolCall|ToolResult|Thinking|Execution)Block)>`?/g;
const PROCESS_TEXT_SECRET_RE =
  /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|xox[baprs])[-_][A-Za-z0-9]{8,}\b|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}|\b(?:Bearer|Authorization:?)\s+[A-Za-z0-9._-]{10,}|(["']?(?:api[_-]?key|secret|password|passwd|token)["']?\s*[:=]\s*)["']?[^\s"',}]{4,}/gi;
const PROCESS_TEXT_RAW_TOOL_RE =
  /\b(?:read_file|glob_files|find_files|exec_shell|shell_command|run_command|todo_write|apply_patch|write_file|edit_file|str_replace|web_search|fetch_url|web_fetch)\b/gi;
const PROCESS_TEXT_PROTOCOL_PREFIX_RE =
  /\b(?:Thought|Action|Observation|Final Answer|Tool|Tool Result)\s*:\s*/gi;
export const RAW_PUBLIC_TOOL_CALLBACK_RE =
  /^(web_search|fetch_url|web_fetch|read_file|glob_files|find_files|exec_shell|shell_command|run_command|todo_write|apply_patch|write_file|edit_file|str_replace)(?:\s*\([^)]*\))?$/i;

const _PATH_KEYS = [
  "path",
  "file_path",
  "filepath",
  "filename",
  "root",
  "directory",
  "cwd",
  "command",
  "url",
  "query",
] as const;
const _DESC_KEYS = ["description", "desc", "purpose", "reason"] as const;
const _SAFE_CONTEXT_KEYS = [
  "path",
  "file_path",
  "filepath",
  "filename",
  "directory",
  "url",
  "query",
] as const;
const SENSITIVE_ARG_VALUE_RE =
  /(sk-[\w-]+|token|secret|credential|password|passwd|api[_-]?key|bearer\s+[a-z0-9._-]+|id_rsa|id_ed25519|\.pem\b|\.key\b)/i;

export function isHiddenTimelineToolName(name: string): boolean {
  const normalized = canonicalToolName(name);
  return (
    HIDDEN_TIMELINE_TOOL_NAMES.has(normalized) ||
    isAutoVerificationToolName(normalized)
  );
}

export function isTeamCallToolName(name: string): boolean {
  const normalized = canonicalToolName(name);
  return (
    normalized === "call_agent_parallel" ||
    normalized === "call_agent" ||
    normalized === "delegate_agent" ||
    normalized === "spawn_agent" ||
    normalized.includes("__subagent_spawned__") ||
    normalized.includes("__subagent_finished__")
  );
}

export function roleIconFromId(roleId: string): string | null {
  const map: Record<string, string> = {
    architect: "🏗️",
    critic: "⚖️",
    debugger: "🐛",
    designer: "🎨",
    implementer: "🛠️",
    planner: "🗺️",
    researcher: "🔍",
    reviewer: "👁️",
    security: "🛡️",
    "security-review": "🛡️",
    synthesizer: "🧩",
    writer: "✍️",
  };
  return map[roleId.toLowerCase()] ?? null;
}

export function subagentIdentityFromArgs(args: Record<string, unknown>): {
  name: string;
  icon?: string | null;
  avatarUrl?: string;
} {
  const explicitIcon =
    (typeof args.icon === "string" && args.icon) ||
    (typeof args.avatar === "string" && args.avatar) ||
    null;
  const avatarUrl =
    typeof args.avatar_url === "string" ? args.avatar_url : undefined;

  const pickDisplay = (source: Record<string, unknown>): string => {
    const value =
      (typeof source.agent_name === "string" && source.agent_name.trim()) ||
      (typeof source.display_name === "string" && source.display_name.trim()) ||
      (typeof source.role_display_name === "string" &&
        source.role_display_name.trim()) ||
      (typeof source.codename === "string" && source.codename.trim()) ||
      "";
    return builtinPersonaDisplayName(value) ?? value;
  };

  const pickRaw = (source: Record<string, unknown>): string => {
    return (
      pickDisplay(source) ||
      (typeof source.subagent_type === "string" &&
        source.subagent_type.trim()) ||
      (typeof source.agent_id === "string" && source.agent_id.trim()) ||
      (typeof source.name === "string" && source.name.trim()) ||
      (typeof source.role === "string" && source.role.trim()) ||
      ""
    );
  };

  const displayTop = pickDisplay(args);
  const rawTop = pickRaw(args);
  if (rawTop) {
    const roleForIcon =
      typeof args.role === "string" && args.role.trim()
        ? args.role.trim()
        : rawTop;
    return {
      name: displayTop || friendlyRoleName(rawTop),
      icon: explicitIcon ?? roleIconFromId(roleForIcon),
      avatarUrl,
    };
  }

  const specs = args.specs;
  if (Array.isArray(specs) && specs.length > 0) {
    const first = specs[0];
    if (first && typeof first === "object") {
      const record = first as Record<string, unknown>;
      const rawFirst = pickRaw(record);
      if (rawFirst) {
        const displayFirst = pickDisplay(record);
        const name = displayFirst || friendlyRoleName(rawFirst);
        return {
          name: specs.length > 1 ? `${name} 等` : name,
          icon: explicitIcon ?? roleIconFromId(rawFirst),
          avatarUrl,
        };
      }
    }
  }

  return { name: "", icon: explicitIcon, avatarUrl };
}

export function publicActionTextFromTraceTool(
  name: string,
  target: string | undefined,
  t: ReturnType<typeof useI18n>["t"] | undefined,
): string | null {
  if (!t || isHiddenTimelineToolName(name)) return null;
  const normalized = canonicalToolName(name);
  const withTarget = (label: string) =>
    target ? `${label}: ${target}` : label;
  if (isTeamCallToolName(normalized)) {
    return withTarget(t.messageGrouping.callTeammate);
  }
  if (normalized.includes("search") || normalized.includes("glob")) {
    return withTarget(t.messageGrouping.searchSources);
  }
  if (normalized.includes("fetch") || normalized.includes("web_fetch")) {
    return withTarget(t.messageGrouping.readWebpage);
  }
  if (
    normalized.includes("read") ||
    normalized === "ls" ||
    normalized === "list_cwd"
  ) {
    return withTarget(t.messageGrouping.readFile);
  }
  if (
    normalized.includes("write") ||
    normalized.includes("edit") ||
    normalized.includes("replace")
  ) {
    return withTarget(t.messageGrouping.updateFile);
  }
  if (isShellToolName(normalized)) {
    return t.toolCalls.executeCommand;
  }
  return null;
}

export function normalizePublicTimelineChunk(chunk: string): string | null {
  const compact = chunk.replace(/\s+/g, "").trim();
  if (/^(?:\*\*[^*\n]{2,180}\*\*){1,6}$/.test(compact)) return null;
  const stripped = stripTraceLabelPrefixes(
    stripLeakedRendererMarkup(
      stripInternalToolProtocol(chunk.replace(INTERNAL_PROCESS_BLOCK_RE, "")),
    )
      .replace(/<\/?(?:tool|tool_call|function|thought|thinking)[^>]*>/gi, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  const cleaned = redactPublicProcessText(stripped);
  return cleaned || null;
}

export function redactPublicProcessText(value: string): string {
  return value
    .replace(PROCESS_TEXT_SECRET_RE, (_match, prefix?: string) =>
      prefix ? `${prefix}«redacted»` : "«redacted»",
    )
    .replace(PROCESS_TEXT_RAW_TOOL_RE, "operation")
    .replace(PROCESS_TEXT_PROTOCOL_PREFIX_RE, "")
    .trim();
}

/** 公开进度文案：剥离内部协议标记 + 敏感信息，保留换行。 */
export function publicProcessText(value: string): string {
  const normalized = normalizePublicTimelineChunk(value);
  if (normalized) return normalized;

  return redactPublicProcessText(
    stripTraceLabelPrefixes(
      stripLeakedRendererMarkup(
        stripInternalToolProtocol(value.replace(INTERNAL_PROCESS_BLOCK_RE, "")),
      ),
    ).replace(/[^\S\n]+/g, " "),
  );
}

export function dedupeTimelineChunks(chunks: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const chunk of chunks) {
    const normalized = stripTraceLabelPrefixes(chunk)
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(chunk);
  }
  return result;
}

export function timelineNarrativeFingerprint(value: string): string {
  return stripTraceLabelPrefixes(value)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function compactReasoningSummary(
  value: string,
  max = 120,
  t?: ReturnType<typeof useI18n>["t"],
): string {
  const normalized = value
    .replace(/\s+/g, " ")
    .replace(/^\s*[-*•]\s+/, "")
    .trim();
  if (!normalized)
    return t?.messageGrouping.reasoningFallback ?? "Summarize public progress";
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max).trimEnd()}...`;
}

export function extractPathFromArgs(
  args: Record<string, unknown>,
  toolName?: string,
): string | undefined {
  const ownName = toolName?.trim().toLowerCase();
  for (const key of _PATH_KEYS) {
    const val = args[key];
    if (typeof val !== "string" || !val.trim()) continue;
    if (ownName && val.trim().toLowerCase() === ownName) continue;
    return val.trim();
  }
  return undefined;
}

export function extractDescFromArgs(
  args: Record<string, unknown>,
): string | undefined {
  for (const key of _DESC_KEYS) {
    const val = args[key];
    if (typeof val !== "string") continue;
    const text = val.trim();
    if (!text || SENSITIVE_ARG_VALUE_RE.test(text)) continue;
    return text;
  }
  return undefined;
}

export function extractSafeContextFromArgs(
  args: Record<string, unknown>,
): string | undefined {
  for (const key of _SAFE_CONTEXT_KEYS) {
    const val = args[key];
    if (typeof val !== "string") continue;
    const text = val.trim();
    if (!text || SENSITIVE_ARG_VALUE_RE.test(text)) continue;
    return text;
  }
  return undefined;
}

export function extractTeamCallTarget(
  args: Record<string, unknown>,
): string | undefined {
  for (const key of ["agent_name", "display_name"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  for (const key of ["agent", "agent_id", "subagent_type", "name", "role"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) {
      return friendlyRoleName(value.trim());
    }
  }
  for (const key of ["agents", "roles", "team", "specs"]) {
    const value = args[key];
    if (!Array.isArray(value)) continue;
    const names = value
      .map((item) => {
        if (typeof item === "string") return friendlyRoleName(item.trim());
        if (typeof item !== "object" || item === null) return "";
        const record = item as Record<string, unknown>;
        for (const nestedKey of [
          "agent_name",
          "display_name",
          "agent_id",
          "agent",
          "name",
          "role",
        ]) {
          const nested = record[nestedKey];
          if (typeof nested === "string" && nested.trim()) {
            return nestedKey === "agent_name" || nestedKey === "display_name"
              ? nested.trim()
              : friendlyRoleName(nested.trim());
          }
        }
        return "";
      })
      .filter(Boolean);
    if (names.length > 0) return names.join(", ");
  }
  const knownAgentMatch = JSON.stringify(args).match(
    /(Zero|Eve|Kane|Raven|Noah|Luna|Shion|Leon|Market Researcher|Coder|Vibe Selling|Ecommerce Mind)/i,
  );
  return knownAgentMatch?.[1];
}

export function teammateLabelFromArgs(args: Record<string, unknown>): string {
  for (const key of [
    "agent_name",
    "display_name",
    "role_display_name",
    "codename",
    "agent_id",
    "subagent_type",
    "name",
    "role",
  ]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) {
      return friendlyRoleName(value.trim());
    }
  }
  return "other";
}

/** 渲染层拼句子：按事实 kind 选择 i18n 模板，null 直接透传。 */
export function formatFactSummary(
  fact: FactSummary | null,
  t: ReturnType<typeof useI18n>["t"],
): string | null {
  if (!fact) return null;
  switch (fact.kind) {
    case "path":
      return t.messageGrouping.factSummaryPath(fact.value);
    case "count":
      return t.messageGrouping.factSummaryCount(fact.value);
    case "status":
      return t.messageGrouping.factSummaryStatus(fact.value);
    case "title":
      return t.messageGrouping.factSummaryTitle(fact.value);
    case "text":
      return t.messageGrouping.factSummaryText(fact.value);
    case "duration":
      return t.messageGrouping.factSummaryDuration(fact.value);
    case "lines":
      return t.messageGrouping.factSummaryLines(fact.value);
    case "research":
      return t.messageGrouping.factSummaryResearch(fact.value, fact.files ?? 0);
    case "desktop_files":
      return t.messageGrouping.factSummaryDesktopFiles(fact.value);
    case "matches":
      return t.messageGrouping.factSummaryMatches(fact.value);
    case "succeeded":
      return t.messageGrouping.factSummarySucceeded;
    case "failed":
      return t.messageGrouping.factSummaryFailed;
    case "exit_code":
      return t.messageGrouping.factSummaryExitCode(fact.value);
  }
}

export function compactToolTargets(step: {
  name: string;
  args: Record<string, unknown>;
}): string[] {
  const toolName = canonicalToolName(step.name);
  if (toolName === "computer_use_loop") return [];
  if (toolName === "browser_research" || toolName === "browser_office_report") {
    const host = researchOrigin(step.args);
    return host && isPublicCompactEvidenceTarget(host) ? [host] : [];
  }
  if (isShellToolName(toolName)) {
    const command = shellCommandFromInput(step.args, step.name);
    if (!command) return [];
    const targets = shellEvidenceTargets(command);
    if (targets.length > 0) {
      return targets.filter(isPublicCompactEvidenceTarget).slice(0, 1);
    }
    return [];
  }
  const target = isReadToolName(toolName)
    ? extractReadEvidenceTarget(step.args)
    : (extractPathFromArgs(step.args, step.name) ??
      extractTeamCallTarget(step.args));
  if (!target) return [];
  if (/^https?:\/\//i.test(target)) {
    const page = compactUrlTarget(target);
    return page && isPublicCompactEvidenceTarget(page) ? [page] : [];
  }
  if (
    isReadToolName(toolName) ||
    isFileMutationToolName(toolName) ||
    isPathLikeEvidence(target)
  ) {
    const basename = target.split(/[\\/]/).filter(Boolean).at(-1) ?? target;
    return isPublicCompactEvidenceTarget(basename) ? [basename] : [];
  }
  const summary = compactReasoningSummary(target, 64);
  return isPublicCompactEvidenceTarget(summary) ? [summary] : [];
}

export function compactToolTarget(step: {
  name: string;
  args: Record<string, unknown>;
}): string | null {
  const targets = compactToolTargets(step);
  return targets.length > 0 ? targets.join(" · ") : null;
}

function compactUrlTarget(url: string): string | null {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return compactReasoningSummary(`${parsed.hostname}${path}`, 48);
  } catch {
    return null;
  }
}

export function isPublicCompactEvidenceTarget(target: string): boolean {
  const basename = target.split(/[\\/]/).filter(Boolean).at(-1) ?? target;
  return !(
    /^(?:plan|todos?)\.md$/i.test(basename) ||
    /-full\.jsonl$/i.test(basename) ||
    /\.lock$/i.test(basename)
  );
}

function extractReadEvidenceTarget(
  args: Record<string, unknown>,
): string | undefined {
  for (const key of [
    "file_path",
    "filepath",
    "filename",
    "pattern",
    "query",
    "url",
    "path",
    "root",
    "directory",
    "cwd",
  ]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function isPathLikeEvidence(target: string): boolean {
  return !/^https?:\/\//i.test(target) && /[\\/]/.test(target);
}

function shellEvidenceTargets(command: string): string[] {
  const targets: string[] = [];
  const seen = new Set<string>();
  const pathPattern =
    /(?:^|[\s"'=])((?:~|\.{1,2})?\/[\w.@+%:,\-\/]+|[\w.@+%:,\-]+(?:\/[\w.@+%:,\-]+)+)(?=$|[\s"'`;|&<>()[\]{}])/g;
  for (const match of command.matchAll(pathPattern)) {
    const raw = match[1]?.replace(/[,:]+$/, "");
    if (!raw) continue;
    if (isSensitiveShellEvidencePath(raw)) continue;
    const target = raw.split("/").filter(Boolean).at(-1)?.trim();
    if (!target || target === "." || target === "..") continue;
    if (isSensitiveShellEvidenceTarget(target)) continue;
    const key = target.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(target);
  }
  return targets;
}

function isSensitiveShellEvidencePath(raw: string): boolean {
  const normalized = raw.replace(/\\/g, "/").toLowerCase();
  return (
    normalized.startsWith("~/.") ||
    normalized.includes("/.ssh/") ||
    normalized.includes("/.gnupg/") ||
    normalized.includes("/keychain/") ||
    normalized.includes("/secrets/") ||
    normalized.includes("/private/var/") ||
    normalized.startsWith("/tmp/") ||
    normalized.includes("/etc/") ||
    /^\/(?:var|private|etc)\//i.test(normalized)
  );
}

function isSensitiveShellEvidenceTarget(target: string): boolean {
  return /(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|known_hosts|authorized_keys|\.pem|\.key|token|secret|credential|password)/i.test(
    target,
  );
}

export function isFileArtifactEvidence(target: string): boolean {
  return /(?:^|[\\/])[\w@+%:,\-]+\.[a-z0-9]{1,12}$/i.test(target);
}
