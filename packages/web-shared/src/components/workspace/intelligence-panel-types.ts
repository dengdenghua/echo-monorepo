import { untypedApi } from "@/core/api/request";
import type { Translations } from "@/core/i18n/locales/types";

export type IntelligenceSubscription = {
  id: string;
  topic: string;
  display_name?: string;
  keywords?: string[];
  enabled?: boolean;
  last_run?: string | null;
  cadence?: string;
  schedule_time?: string;
  schedule_day?: string;
  timezone?: string;
  instructions?: string;
  sources?: string[];
};

export type IntelligenceReport = {
  id?: string;
  topic?: string;
  title?: string;
  summary?: string;
  created_at?: string;
  items_analyzed?: number;
  skills_created?: number;
  findings?: string[];
  recommendations?: string[];
  source_errors?: string[];
  markdown?: string;
  items?: Array<{
    id?: string;
    title?: string;
    url?: string;
    snippet?: string;
    source?: string;
    score?: number;
  }>;
};

export type SubscriptionDraft = {
  topic: string;
  display_name: string;
  keywords: string[];
  cadence: string;
  schedule_time: string;
  schedule_day: string;
  timezone: string;
  instructions: string;
  sources: string[];
};

export type CreateSubscriptionPayload = {
  topic: string;
  display_name?: string;
  keywords?: string[];
  cadence?: string;
  schedule_time?: string;
  schedule_day?: string;
  timezone?: string;
  instructions?: string;
  sources?: string[];
};

export const subscriptionsKey = ["intelligence", "subscriptions"] as const;
export const reportsKey = ["intelligence", "reports"] as const;
export const EMPTY_SUBSCRIPTIONS: IntelligenceSubscription[] = [];
export const EMPTY_REPORTS: IntelligenceReport[] = [];
export const MONTHDAY_OPTIONS = Array.from({ length: 31 }, (_, index) =>
  String(index + 1),
);

export function localTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
}

export function normalizeDraft(
  draft: SubscriptionDraft,
  defaultCadence: string,
): SubscriptionDraft {
  return {
    ...draft,
    cadence: draft.cadence || defaultCadence,
    schedule_time: draft.schedule_time || "09:00",
    schedule_day: draft.schedule_day || "1",
    timezone: draft.timezone || localTimezone(),
  };
}

export function inferScheduleFromGoal(
  goal: string,
  t: Translations,
): Partial<SubscriptionDraft> {
  const patch: Partial<SubscriptionDraft> = {};
  const timeMatch = goal.match(/\b([01]?\d|2[0-3])[:：]([0-5]\d)\b/);
  if (timeMatch) {
    patch.schedule_time = `${String(Number(timeMatch[1])).padStart(2, "0")}:${timeMatch[2]}`;
  } else if (/晚上|晚间|夜间/i.test(goal)) {
    patch.schedule_time = "20:00";
  } else if (/下午/i.test(goal)) {
    patch.schedule_time = "15:00";
  } else if (/中午/i.test(goal)) {
    patch.schedule_time = "12:00";
  }

  if (/每周|周报|weekly/i.test(goal)) {
    patch.cadence = t.intelligencePanel.cadenceWeekly;
    const weekdayMatch = goal.match(
      /(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/,
    );
    const weekdayMap: Record<string, string> = {
      一: "1",
      "1": "1",
      二: "2",
      "2": "2",
      三: "3",
      "3": "3",
      四: "4",
      "4": "4",
      五: "5",
      "5": "5",
      六: "6",
      "6": "6",
      日: "7",
      天: "7",
      "7": "7",
    };
    const weekdayToken = weekdayMatch?.[1];
    if (weekdayToken) patch.schedule_day = weekdayMap[weekdayToken] ?? "1";
  } else if (/每月|月报|monthly/i.test(goal)) {
    patch.cadence = t.intelligencePanel.cadenceMonthly;
    const monthDayMatch = goal.match(/(?:每月|月)\s*(\d{1,2})\s*(?:号|日)?/);
    if (monthDayMatch) {
      patch.schedule_day = String(
        Math.max(1, Math.min(Number(monthDayMatch[1]), 31)),
      );
    }
  } else if (/高频|实时|hourly|real-time/i.test(goal)) {
    patch.cadence = t.intelligencePanel.cadenceHighFrequency;
  } else if (/每天|每日|daily/i.test(goal)) {
    patch.cadence = t.intelligencePanel.cadenceDaily;
  }

  return patch;
}

export async function apiFetch<T>(
  path: string,
  options?: { method?: "get" | "post" | "patch" | "delete"; body?: unknown },
): Promise<T> {
  return untypedApi[options?.method ?? "get"]<T>(path, {
    reason: "Intelligence monitoring endpoint",
    credentials: "include",
    body: options?.body,
    errorMessage: (f) => `Request failed: ${f.status}`,
  });
}

export function fmtDate(value: string | null | undefined, locale: string) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString(locale);
}

function safeDate(value?: string | null) {
  const parsed = value ? new Date(value) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

export function reportDateParts(
  value: string | null | undefined,
  t: Translations,
) {
  const d = safeDate(value);
  const weekday = [
    t.intelligencePanel.reportWeekdaySunday,
    t.intelligencePanel.reportWeekdayMonday,
    t.intelligencePanel.reportWeekdayTuesday,
    t.intelligencePanel.reportWeekdayWednesday,
    t.intelligencePanel.reportWeekdayThursday,
    t.intelligencePanel.reportWeekdayFriday,
    t.intelligencePanel.reportWeekdaySaturday,
  ][d.getDay()];
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hours = String(d.getHours()).padStart(2, "0");
  const minutes = String(d.getMinutes()).padStart(2, "0");
  return {
    day,
    monthDay: `${month}.${day}`,
    shortDate: `${month}/${day}`,
    time: `${hours}:${minutes}`,
    weekday,
  };
}

export function stripMd(text?: string) {
  return (text ?? "")
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/#+\s*/g, "")
    .trim();
}

export function reportHeadline(report: IntelligenceReport, fallback: string) {
  return stripMd(report.title || report.topic || fallback);
}

export function reportTopic(report: IntelligenceReport, fallback: string) {
  return stripMd(report.topic || report.title || fallback);
}

export function reportPreview(report: IntelligenceReport) {
  const text =
    report.summary ||
    report.findings?.find(Boolean) ||
    report.recommendations?.find(Boolean) ||
    report.items?.find((item) => item.snippet)?.snippet ||
    "";
  return stripMd(text);
}

export function scheduleText(
  item: Pick<
    IntelligenceSubscription,
    "cadence" | "schedule_time" | "schedule_day" | "timezone"
  >,
  t: Translations,
) {
  const cadence = item.cadence || t.intelligencePanel.cadenceDaily;
  const time = item.schedule_time || "09:00";
  const timezone = item.timezone || localTimezone();
  if (cadence.includes("高频") || cadence.toLowerCase().includes("hour")) {
    return t.intelligencePanel.scheduleHighFrequency(timezone);
  }
  if (cadence.includes("周") || cadence.toLowerCase().includes("week")) {
    const weekdayMap: Record<string, string> = {
      "1": t.intelligencePanel.weekdayMonday,
      "2": t.intelligencePanel.weekdayTuesday,
      "3": t.intelligencePanel.weekdayWednesday,
      "4": t.intelligencePanel.weekdayThursday,
      "5": t.intelligencePanel.weekdayFriday,
      "6": t.intelligencePanel.weekdaySaturday,
      "7": t.intelligencePanel.weekdaySunday,
    };
    const weekday =
      weekdayMap[String(item.schedule_day || "1")] ??
      t.intelligencePanel.weekdayMonday;
    return t.intelligencePanel.scheduleWeekly(weekday, time, timezone);
  }
  if (cadence.includes("月") || cadence.toLowerCase().includes("month")) {
    return t.intelligencePanel.scheduleMonthly(
      item.schedule_day || "1",
      time,
      timezone,
    );
  }
  return t.intelligencePanel.scheduleDaily(time, timezone);
}

export function articleContent(report: IntelligenceReport, t: Translations) {
  if (report.markdown?.trim()) return report.markdown.trim();
  const sections: string[] = [];
  if (report.summary) sections.push(report.summary);
  if (report.findings?.length) {
    sections.push(
      [
        `## ${t.intelligencePanel.keyFindingsHeading}`,
        ...report.findings.map((item) => `- ${item}`),
      ].join("\n"),
    );
  }
  if (report.recommendations?.length) {
    sections.push(
      [
        `## ${t.intelligencePanel.recommendationsHeading}`,
        ...report.recommendations.map((item) => `- ${item}`),
      ].join("\n"),
    );
  }
  return sections.join("\n\n");
}

export function reportKey(report: IntelligenceReport, index: number) {
  return report.id ?? `${report.topic ?? "report"}-${index}`;
}
