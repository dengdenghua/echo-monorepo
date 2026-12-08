import type { ActionResult, AgentAction } from "./agentic-actions";

export interface PendingConfirmation {
  id: string;
  action: AgentAction;
  error?: string;
  detail?: Record<string, unknown>;
  createdAt: number;
}

export interface PendingSiteAccess {
  origin: string;
  aiMessageId: string;
}

export const SENSITIVE_ACTION_RE =
  /(submit|confirm|delete|remove|pay|payment|checkout|order|purchase|buy|login|signin|sign-in|logout|post|publish|send|save|upload|授权|确认|提交|删除|移除|支付|付款|下单|购买|登录|登出|发布|发送|保存|上传)/i;

export function confirmationPreflight(
  action: AgentAction,
  t: {
    browser: {
      assistant: {
        confirmInputContent: string;
        confirmSubmitForm: string;
        confirmSensitiveClick: string;
        confirmSensitiveAction: string;
      };
    };
  },
): ActionResult | null {
  const reasons: string[] = [];
  if (action.type === "type" || action.type === "pageInput") {
    reasons.push(t.browser.assistant.confirmInputContent);
  }
  if (action.type === "press" && /^(enter|return)$/i.test(action.key)) {
    reasons.push(t.browser.assistant.confirmSubmitForm);
  }
  if (action.type === "click" && SENSITIVE_ACTION_RE.test(action.selector)) {
    reasons.push(t.browser.assistant.confirmSensitiveClick);
  }
  if (
    (action.type === "pageAction" || action.type === "pageCapability") &&
    SENSITIVE_ACTION_RE.test(action.id)
  ) {
    reasons.push(t.browser.assistant.confirmSensitiveAction);
  }
  if (reasons.length === 0) return null;
  return {
    action,
    ok: false,
    error: "requires user confirmation",
    detail: {
      requiresConfirmation: true,
      riskReasons: reasons,
      source: "echo-preflight",
    },
  };
}

export function actionIdentity(action: AgentAction): string {
  if ("id" in action && typeof action.id === "string") {
    return `${action.type}:${action.id}`;
  }
  if ("selector" in action && typeof action.selector === "string") {
    return `${action.type}:${action.selector}`;
  }
  if (action.type === "press") return `${action.type}:${action.key}`;
  if (action.type === "navigate") return `${action.type}:${action.url}`;
  return action.type;
}

export function describePendingAction(pending: PendingConfirmation): string {
  const action = pending.action;
  const reasons = Array.isArray(pending.detail?.riskReasons)
    ? pending.detail.riskReasons.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
  const target =
    action.type === "pageCapability"
      ? `capability: ${action.id}`
      : action.type === "pageAction"
        ? `page action: ${action.id}`
        : action.type === "pageInput"
          ? `page input: ${action.id}`
          : action.type === "click"
            ? `click: ${action.selector}`
            : action.type === "type"
              ? `type: ${action.selector}`
              : action.type === "press"
                ? `press: ${action.key}`
                : action.type;
  const input =
    action.type === "pageCapability" && action.input
      ? ` · input=${JSON.stringify(action.input).slice(0, 180)}`
      : action.type === "pageInput"
        ? ` · text=${action.text.slice(0, 80)}`
        : action.type === "type"
          ? ` · text=${action.text.slice(0, 80)}`
          : "";
  const reasonText = reasons.length ? ` · risk=${reasons.join(", ")}` : "";
  return `${target}${input}${reasonText}`;
}
