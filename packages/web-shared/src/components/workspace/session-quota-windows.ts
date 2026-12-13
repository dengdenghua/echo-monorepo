import type { SessionStatusCopy } from "@/core/i18n/locales/session-status";
import type { ExecutionEngine } from "@/core/realtime/execution-policy";

export const ENGINE_QUOTA_URLS: Partial<Record<ExecutionEngine, string>> = {
  antigravity: "https://antigravity.google/",
  codebuddy: "https://www.codebuddy.cn/profile/plans-usage",
  dsh: "https://platform.deepseek.com/usage",
  opencode: "https://opencode.ai/auth",
  codex: "https://platform.openai.com/usage",
};

export function formatWindowMinutes(mins: number, copy: SessionStatusCopy): string {
  if (mins >= 290 && mins <= 310) return copy.fiveHourWindow;
  if (mins >= 10000 && mins <= 10200) return copy.weeklyWindow;
  if (mins >= 1440 && mins % 1440 === 0) {
    return copy.quotaWindowDays(mins / 1440);
  }
  if (mins >= 60 && mins % 60 === 0) {
    return copy.quotaWindowHours(mins / 60);
  }
  return copy.quotaWindowMinutes(mins);
}

export function formatResetEpoch(epochSec: number, locale: string): string {
  const target = new Date(epochSec * 1000);
  const now = new Date();
  const timeText = target.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  if (
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate()
  ) {
    return timeText;
  }
  const dateText = target.toLocaleDateString(locale, {
    month: "numeric",
    day: "numeric",
  });
  return `${dateText} ${timeText}`;
}

export function formatResetIso(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return formatResetEpoch(ms / 1000, locale);
}
