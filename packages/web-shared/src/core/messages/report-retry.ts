import type { Message } from "@/core/api/types";
import { isReportConfirmation } from "./quick-reply";

// A transcript can suggest the original question for a new review. It
// never supplies authority, a destination or a previous choice to the host.
export const REPORT_REVIEW_ZH =
  "先展示核对结果，等我回复「确认生成文件」再写入。";
export const REPORT_RECOVERY_ZH =
  "允许在此工作区加密暂存已核验文件 30 分钟，重启后重新确认。";
const ZH_END = REPORT_REVIEW_ZH + REPORT_RECOVERY_ZH;
const EN_END =
  "Show the verified results first and wait for me to say “create the files” before writing. Keep verified files encrypted in this workspace for 30 minutes and ask again after restart.";

export function approvalNotice(zh: boolean): string {
  return zh
    ? "上次的授权不会再次发送。请重新核对任务后手动确认。"
    : "Previous approval won’t be sent again. Review the task before confirming it again.";
}

type Owner = { actor?: string | null; participant?: string | null };

function ownPlainRequest(message: Message, owner: Owner): string | null {
  const meta = message.additional_kwargs;
  const actor =
    typeof meta?.sender_actor_id === "string"
      ? meta.sender_actor_id.trim() || null
      : meta?.sender_actor_id;
  const participant =
    typeof meta?.sender_participant_id === "string"
      ? meta.sender_participant_id.trim() || null
      : meta?.sender_participant_id;
  if (
    (actor != null && (!owner.actor || actor !== owner.actor)) ||
    (participant != null &&
      !(owner.participant && participant === owner.participant) &&
      !(owner.actor && participant === `actor-${owner.actor}`)) ||
    (!actor && !participant && !!meta?.sender_display_name) ||
    meta?.delivery_state ||
    (Array.isArray(meta?.attachments)
      ? meta.attachments.length
      : meta?.attachments) ||
    (Array.isArray(meta?.files) ? meta.files.length : meta?.files)
  )
    return null;
  const text = message.content;
  if (
    typeof text !== "string" ||
    text.length > 4096 ||
    /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text) ||
    /<uploaded_files\b/i.test(text)
  )
    return null;
  return text.trim();
}

function isReviewStep(text: string): boolean {
  return (
    isReportConfirmation(text) ||
    /^(?:继续|continue)[。.!！]?$/i.test(text) ||
    /^继续调研，选表(?: [AB])?「[^「」]{1,70}」$/u.test(text) ||
    /^Continue research(?: on [AB])? in section "[^"]{1,70}"$/i.test(text)
  );
}

/** Only cross short, recognizable review replies from this user. An
 * unrelated message, a missing request or a different author ends the search. */
export function reportRestartDraft(
  history: readonly Message[],
  approval: string,
  owner: Owner,
): string | null {
  if (!isReportConfirmation(approval)) return null;
  let turns = 0;
  for (let i = history.length - 1; i >= 0 && turns < 7; i--) {
    const entry = history[i];
    if (!entry || entry.type !== "human") continue;
    const text = ownPlainRequest(entry, owner);
    if (!text || (!turns && text !== approval.trim())) return null;
    turns++;
    if (isReviewStep(text)) continue;
    if (
      !/^https:\/\/[^\s\\]+ /i.test(text) ||
      !/\bWPS\b/i.test(text.slice(text.indexOf(" "))) ||
      (!text.endsWith(ZH_END) && !text.endsWith(EN_END))
    )
      return null;
    try {
      const url = new URL(text.slice(0, text.indexOf(" ")));
      if (url.username || url.password) return null;
    } catch {
      return null;
    }
    return text;
  }
  return null;
}
