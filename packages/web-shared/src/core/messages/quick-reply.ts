import type { Message } from "@/core/api/types";
import { isRecord } from "../utils/guards";
import { activeResearchReceipt } from "./research-choices";

export type QuickReplyDetail = {
  text?: unknown;
  threadId?: unknown;
  clientMessageId?: unknown;
  researchAnswer?: string;
  researchMenu?: string;
};

export const QUICK_REPLY_EVENT = "echo:quick-reply";

// A follow-up suggestion or a synthetic event cannot authorize a file write.
// Retain this association only for the synchronous dispatch of a real click.
const reviewClicks = new WeakMap<Event, string>();
const usedClicks = new WeakSet<MouseEvent>();

function manualReplyText(text: string): string {
  // Match the host's extra whitespace and Unicode case-insensitive forms.
  return text
    .replace(/[\u001c-\u001f\u0085]/g, " ")
    .replace(/[İı]/g, "i")
    .replace(/ſ/g, "s")
    .replace(/K/g, "k")
    .trim();
}

export function isReportConfirmation(text: string): boolean {
  return /^(?:确认生成文件|create the files)(?: #[a-f0-9]{16})?[。.!！]?$/i.test(
    manualReplyText(text),
  );
}

// A generated suggestion may never ask the host to switch windows or to
// repeat a table import. These grants belong in the user's own message.
export function isDesktopRecoveryGrant(text: string): boolean {
  const cleaned = manualReplyText(text);
  let end = cleaned.length;
  while (end && /[\s。.!！]/u.test(cleaned.charAt(end - 1))) end--;
  const value = cleaned.slice(0, end);
  if (
    /^(?:切回原窗口[，, ]+)?(?:重新导入暂停时的来源表|只补回缺失的 [1-6] 份来源表)并再次暂停$/u.test(value) ||
    /^(?:refocus the original window, )?reimport (?:the paused source tables|only the missing source tables \([1-6]\)) and pause again$/i.test(value)
  )
    return true;
  return (
    /^请?(?:继续|恢复)(?:上次的?|原来的?)?(?:桌面|跨应用)?(?:任务|操作)?[，, ]*(?:并且?)?切回(?:原来?的?|之前的)窗口$/u.test(value) ||
    /^请?切回(?:原来?的?|之前的)窗口[，, ]*并?(?:继续|恢复)(?:桌面|跨应用)?(?:任务|操作)?$/u.test(value) ||
    /^(?:please\s+)?(?:resume|continue)(?:\s+the\s+desktop\s+task)?\s+and\s+(?:refocus|switch\s+back\s+to)\s+the\s+(?:original|previous)\s+window$/i.test(value)
  );
}

export function requiresDirectApproval(text: string): boolean {
  return isReportConfirmation(text) || isDesktopRecoveryGrant(text);
}

function matchesReviewClick(event: Event, content: unknown): boolean {
  return typeof content === "string" && reviewClicks.get(event) === content;
}

export function dispatchReviewReply(
  detail: QuickReplyDetail,
  content: string,
  click: MouseEvent,
): boolean {
  if (
    !(click instanceof MouseEvent) ||
    click.type !== "click" ||
    !click.isTrusted ||
    usedClicks.has(click) ||
    !(click.target instanceof Element) ||
    !click.target.closest("button[data-report-confirm]") ||
    typeof detail.text !== "string" ||
    !isReportConfirmation(detail.text) ||
    !/ #[a-f0-9]{16}$/.test(detail.text) ||
    !detail.researchMenu?.startsWith("review.") ||
    !detail.researchAnswer ||
    !detail.threadId
  )
    return false;
  const event = new CustomEvent<QuickReplyDetail>(QUICK_REPLY_EVENT, {
    cancelable: true,
    detail: Object.freeze({ ...detail }),
  });
  usedClicks.add(click);
  reviewClicks.set(event, content);
  try {
    return !window.dispatchEvent(event);
  } finally {
    reviewClicks.delete(event);
  }
}

export function dispatchQuickReply(detail: QuickReplyDetail): boolean {
  if (
    typeof detail.researchMenu === "string" &&
    detail.researchMenu.startsWith("headings.")
  )
    return false;
  if (typeof detail.text === "string" && requiresDirectApproval(detail.text))
    return false;
  const event = new CustomEvent<QuickReplyDetail>(QUICK_REPLY_EVENT, {
    cancelable: true,
    detail,
  });
  return !window.dispatchEvent(event);
}

export function quickReplyTextForThread(
  detail: QuickReplyDetail | null | undefined,
  currentThreadId: string,
): string | null {
  if (
    typeof detail?.threadId === "string" &&
    detail.threadId !== currentThreadId
  ) {
    return null;
  }
  const text = typeof detail?.text === "string" ? detail.text.trim() : "";
  return text || null;
}

/** Both the live turn sender and the offline browser exercise this exact boundary. */
export function acceptQuickReply(
  event: Event,
  threadId: string,
  latest: Message | undefined,
): { text: string; clientMessageId?: string } | null {
  if (!(event instanceof CustomEvent)) return null;
  const detail: unknown = event.detail;
  if (
    !isRecord(detail) ||
    (detail.threadId !== undefined && typeof detail.threadId !== "string") ||
    (detail.researchAnswer !== undefined && typeof detail.researchAnswer !== "string") ||
    (detail.researchMenu !== undefined && typeof detail.researchMenu !== "string")
  )
    return null;
  const text = quickReplyTextForThread(detail, threadId);
  if (!text || event.defaultPrevented || isDesktopRecoveryGrant(text)) return null;
  const approval = isReportConfirmation(text);
  if (
    approval ||
    detail.researchAnswer !== undefined ||
    detail.researchMenu !== undefined
  ) {
    const menu = latest?.additional_kwargs?.research_menu;
    if (
      !event.cancelable ||
      detail.threadId !== threadId ||
      latest?.type !== "ai" ||
      !latest.id ||
      latest.id !== detail.researchAnswer ||
      !activeResearchReceipt(menu, threadId, latest.id) ||
      menu.key !== detail.researchMenu ||
      menu.key.startsWith("headings.") ||
      approval !== menu.key.startsWith("review.") ||
      (approval && !matchesReviewClick(event, latest.content))
    )
      return null;
  }
  event.preventDefault();
  return {
    text,
    clientMessageId:
      typeof detail.clientMessageId === "string" ? detail.clientMessageId : undefined,
  };
}
