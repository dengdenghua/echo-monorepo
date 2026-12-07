import type { PageAgentRunResult } from "@/core/page-agent-bridge";
import { isBoolean, isRecord, isString } from "@/core/utils/guards";
import { swallow } from "@/core/utils/log";

export const WORKBENCH_STAGE_SELECTOR = "[data-testid='workbench-stage']";

export type WorkbenchAction =
  | {
      type: "pageCapability";
      id: string;
      input?: Record<string, unknown>;
      confirm?: boolean;
    }
  | { type: "pageAction"; id: string; confirm?: boolean }
  | { type: "pageInput"; id: string; text: string; clear?: boolean }
  | { type: "navigate"; route: string }
  | { type: "extract" };

export interface WorkbenchActionResult {
  action: WorkbenchAction;
  ok: boolean;
  error?: string;
  requiresConfirmation?: boolean;
  riskReasons?: string[];
  detail?: unknown;
}

export const WORKBENCH_ACTION_PROTOCOL = `\
[ECHO AI · 工作台协同协议]
你是 ECHO 工作台内的助手，可直接读取当前工作台应用的状态并**执行安全操作**。
需要操作工作台时，请在回复中包含 \`\`\`action ... \`\`\` 代码块，每行一条 JSON 指令：

- {"type":"pageCapability","id":"能力ID","input":{}}   // 首选：执行工作台应用语义能力（见 pageAgent.capabilities）
- {"type":"pageAction","id":"动作ID"}                 // 点击当前页面工作区中的按钮/链接（见 pageAgent.actions）
- {"type":"pageInput","id":"字段ID","text":"...","clear":true}  // 向当前工作区输入框/筛选框填入内容（见 pageAgent.fields）
- {"type":"navigate","route":"/workspace/..."}        // 切换到工作台其他应用（如 /workspace/mail、/workspace/projects、/workspace/workbench）
- {"type":"extract"}                                  // 重新读取当前工作台页面状态与可用能力

安全约束：
1. 优先使用 pageCapability，其次使用 pageAction / pageInput。
2. 高风险能力或敏感按钮会返回 requiresConfirmation，**绝不要擅自传 confirm:true**；请先向用户说明原因并请用户在界面确认卡片点击确认。
3. 每次执行完成后系统会把执行结果与最新的工作台快照发回给你；任务完成时请直接自然语言答复用户（不再输出 action 块）。\
`;

const ACTION_BLOCK_RE = /```action\s*\n([\s\S]*?)```/g;

function parseWorkbenchActionLine(raw: unknown): WorkbenchAction | null {
  if (!isRecord(raw) || !isString(raw.type)) return null;
  switch (raw.type) {
    case "pageCapability": {
      if (!isString(raw.id) || !raw.id.trim()) return null;
      return {
        type: "pageCapability",
        id: raw.id.trim(),
        ...(isRecord(raw.input) ? { input: raw.input } : {}),
        ...(isBoolean(raw.confirm) ? { confirm: raw.confirm } : {}),
      };
    }
    case "pageAction": {
      if (!isString(raw.id) || !raw.id.trim()) return null;
      return {
        type: "pageAction",
        id: raw.id.trim(),
        ...(isBoolean(raw.confirm) ? { confirm: raw.confirm } : {}),
      };
    }
    case "pageInput": {
      if (!isString(raw.id) || !raw.id.trim() || typeof raw.text !== "string") {
        return null;
      }
      return {
        type: "pageInput",
        id: raw.id.trim(),
        text: raw.text,
        ...(isBoolean(raw.clear) ? { clear: raw.clear } : {}),
      };
    }
    case "navigate": {
      const route = isString(raw.route)
        ? raw.route.trim()
        : isString(raw.url)
          ? raw.url.trim()
          : "";
      if (!route) return null;
      return { type: "navigate", route };
    }
    case "extract":
      return { type: "extract" };
    default:
      return null;
  }
}

export function parseWorkbenchActions(text: string): WorkbenchAction[] {
  const out: WorkbenchAction[] = [];
  ACTION_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ACTION_BLOCK_RE.exec(text)) !== null) {
    const block = match[1] ?? "";
    for (const rawLine of block.split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("//") || line.startsWith("#")) continue;
      try {
        const parsed: unknown = JSON.parse(line);
        const action = parseWorkbenchActionLine(parsed);
        if (action) out.push(action);
      } catch (error) {
        swallow(error);
      }
    }
  }
  return out;
}

export function stripActionBlocks(text: string): string {
  return text.replace(ACTION_BLOCK_RE, "").replace(/\n{3,}/g, "\n\n").trim();
}

export function isSafeWorkbenchRoute(route: string): boolean {
  const trimmed = route.trim();
  if (!trimmed.startsWith("/workspace/")) return false;
  if (trimmed.startsWith("//")) return false;
  if (/[\r\n]/.test(trimmed)) return false;
  return true;
}

export function captureWorkbenchSnapshot(appLabel: string, route: string): string {
  const bridge = typeof window !== "undefined" ? window.__echoPageAgent : undefined;
  if (!bridge) {
    return `[当前工作台上下文]\n应用：${appLabel}\n路由：${route}`;
  }
  const snap = bridge.snapshot({ rootSelector: WORKBENCH_STAGE_SELECTOR });
  const capabilities = snap.capabilities.map((cap) => ({
    id: cap.id,
    label: cap.label,
    description: cap.description,
    requiresConfirmation: cap.requiresConfirmation,
    ...(cap.inputSchema ? { inputSchema: cap.inputSchema } : {}),
  }));
  const fields = snap.fields.slice(0, 24).map((f) => ({
    id: f.id,
    kind: f.kind,
    label: f.label,
    ...(f.placeholder ? { placeholder: f.placeholder } : {}),
    ...(f.disabled ? { disabled: true } : {}),
  }));
  const actions = snap.actions.slice(0, 32).map((a) => ({
    id: a.id,
    kind: a.kind,
    label: a.label,
    requiresConfirmation: a.requiresConfirmation,
    ...(a.disabled ? { disabled: true } : {}),
  }));
  const textSnippet = snap.text.slice(0, 4500);
  const pageAgentPayload = JSON.stringify({
    capabilities,
    fields,
    actions,
  }).slice(0, 8000);

  return [
    `[当前工作台上下文]`,
    `应用：${appLabel}`,
    `路由：${route}`,
    `可见文本：\n${textSnippet || "（暂无可见文本）"}`,
    `pageAgent:\n${pageAgentPayload}`,
  ].join("\n");
}

function fromBridgeResult(
  action: WorkbenchAction,
  res: PageAgentRunResult,
): WorkbenchActionResult {
  return {
    action,
    ok: res.ok,
    ...(res.error ? { error: res.error } : {}),
    ...(res.requiresConfirmation ? { requiresConfirmation: true } : {}),
    ...(Array.isArray(res.riskReasons) ? { riskReasons: res.riskReasons } : {}),
    detail: res.result ?? {
      changed: res.changed,
      url: res.url,
      title: res.title,
    },
  };
}

export async function runWorkbenchAction(
  action: WorkbenchAction,
  options: {
    navigate: (to: string) => void;
    confirm?: boolean;
  },
): Promise<WorkbenchActionResult> {
  if (action.type === "navigate") {
    if (!isSafeWorkbenchRoute(action.route)) {
      return {
        action,
        ok: false,
        error: `disallowed workbench route: ${action.route}`,
      };
    }
    options.navigate(action.route);
    return { action, ok: true, detail: { route: action.route } };
  }

  const bridge = typeof window !== "undefined" ? window.__echoPageAgent : undefined;
  if (!bridge) {
    return { action, ok: false, error: "page agent bridge is unavailable" };
  }

  if (action.type === "extract") {
    return {
      action,
      ok: true,
      detail: { extracted: true },
    };
  }

  const confirmed = options.confirm === true;

  if (action.type === "pageCapability") {
    const res = await bridge.run({
      type: "capability",
      id: action.id,
      input: action.input,
      confirm: confirmed,
    });
    return fromBridgeResult(action, res);
  }

  if (action.type === "pageAction") {
    const res = await bridge.run({
      type: "click",
      id: action.id,
      confirm: confirmed,
    });
    return fromBridgeResult(action, res);
  }

  const res = await bridge.run({
    type: "input",
    id: action.id,
    text: action.text,
    clear: action.clear,
  });
  return fromBridgeResult(action, res);
}

export function describeWorkbenchAction(action: WorkbenchAction): string {
  switch (action.type) {
    case "pageCapability": {
      return `${action.id}${
        action.input ? ` (${JSON.stringify(action.input).slice(0, 120)})` : ""
      }`;
    }
    case "pageAction":
      return `点击控件 ${action.id}`;
    case "pageInput":
      return `输入 ${action.id}: ${action.text.slice(0, 60)}`;
    case "navigate":
      return `跳转到 ${action.route}`;
    case "extract":
      return "刷新读取工作台状态";
  }
}

export function formatWorkbenchActionResults(
  results: readonly WorkbenchActionResult[],
  snapshotText: string,
): string {
  const lines: string[] = ["[工作台操作执行结果]"];
  for (const r of results) {
    const mark = r.ok ? "✓" : "✗";
    const summary = r.error
      ? `error=${r.error}`
      : JSON.stringify(r.detail ?? { ok: true }).slice(0, 800);
    lines.push(`${mark} ${r.action.type}: ${summary}`);
  }
  if (snapshotText.trim()) {
    lines.push("", snapshotText);
  }
  return lines.join("\n");
}
