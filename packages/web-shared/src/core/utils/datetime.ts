import { format, formatDistanceToNow } from "date-fns";
import { enUS as dateFnsEnUS } from "date-fns/locale/en-US";
import { zhCN as dateFnsZhCN } from "date-fns/locale/zh-CN";

import { getLocaleFromCookie } from "@/core/i18n/cookies";
import { detectLocale, type Locale } from "@/core/i18n/locale";
import { datetimeWeatherCopy } from "@/core/i18n/locales/datetime-weather";

/**
 * Server timestamps are part of the live-stream surface and may briefly be
 * absent while a new thread is being created. Never let an invalid timestamp
 * take down the whole chat tree (date-fns throws for Invalid Date).
 */
function toValidDate(value: Date | string | number): Date | null {
  const date =
    value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function getDateFnsLocale(locale: Locale) {
  switch (locale) {
    case "zh-CN":
      return dateFnsZhCN;
    case "en-US":
    default:
      return dateFnsEnUS;
  }
}

export function formatTimeAgo(date: Date | string | number, locale?: Locale) {
  const safeDate = toValidDate(date);
  if (!safeDate) return "";
  const effectiveLocale =
    locale ??
    (getLocaleFromCookie() as Locale | null) ??
    // Fallback when cookie is missing (or on first render)
    detectLocale();
  return formatDistanceToNow(safeDate, {
    addSuffix: true,
    locale: getDateFnsLocale(effectiveLocale),
  });
}

export function formatDate(
  date: Date | string | number,
  locale?: Locale,
): string {
  const d = toValidDate(date);
  if (!d) return "";
  const effectiveLocale =
    locale ?? (getLocaleFromCookie() as Locale | null) ?? detectLocale();

  return format(d, datetimeWeatherCopy(effectiveLocale).datetime.dateFormat);
}

/* Implementation note. */
export function formatRelativeTimestamp(
  date: Date | string | number,
  locale?: Locale,
): string {
  const d = toValidDate(date);
  if (!d) return "";
  const effectiveLocale =
    locale ?? (getLocaleFromCookie() as Locale | null) ?? detectLocale();

  const deltaSec = Math.max(0, (Date.now() - d.getTime()) / 1000);
  const dtCopy = datetimeWeatherCopy(effectiveLocale).datetime;

  // Under a minute stays "just now" so the label never reads "0 分钟前".
  if (deltaSec < 60) return dtCopy.justNow;
  if (deltaSec < 3600) {
    return dtCopy.minutesAgo(Math.floor(deltaSec / 60));
  }
  if (deltaSec < 86400) {
    return dtCopy.hoursAgo(Math.floor(deltaSec / 3600));
  }
  if (deltaSec < 7 * 86400) {
    return format(d, "EEE", { locale: getDateFnsLocale(effectiveLocale) });
  }
  return formatDate(d, effectiveLocale);
}

/** The sidebar's short age in the reader's language: 13 分钟, 13分, 13m. */
function compactUnit(
  value: number,
  unit: "minute" | "hour",
  locale: Locale,
): string {
  const minute = unit === "minute";
  switch (locale) {
    case "zh-CN":
      return `${value} ${minute ? "分钟" : "小时"}`;
    case "ja-JP":
      return `${value}${minute ? "分" : "時間"}`;
    case "ko-KR":
      return `${value}${minute ? "분" : "시간"}`;
    default:
      return `${value}${minute ? "m" : "h"}`;
  }
}

export function formatCompactRelativeTimestamp(
  date: Date | string | number,
  locale?: Locale,
): string {
  const d = toValidDate(date);
  if (!d) return "";
  const effectiveLocale =
    locale ?? (getLocaleFromCookie() as Locale | null) ?? detectLocale();

  const deltaSec = Math.max(0, (Date.now() - d.getTime()) / 1000);
  const dtCopy = datetimeWeatherCopy(effectiveLocale).datetime;

  // Under a minute stays "now"; 30–59 s used to render as "0m".
  if (deltaSec < 60) return dtCopy.now;
  if (deltaSec < 3600) {
    return compactUnit(Math.floor(deltaSec / 60), "minute", effectiveLocale);
  }
  if (deltaSec < 86400) {
    return compactUnit(Math.floor(deltaSec / 3600), "hour", effectiveLocale);
  }
  if (deltaSec < 7 * 86400) {
    return format(d, "EEE", { locale: getDateFnsLocale(effectiveLocale) });
  }
  return format(d, "M/d", {
    locale: getDateFnsLocale(effectiveLocale),
  });
}

export function formatDurationMs(ms: number): string {
  if (ms <= 0) return "--";
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (minutes < 60) return `${minutes}m ${secs}s`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours}h ${mins}m`;
}

export function formatCurrency(
  amount: string | number,
  currency = "USD",
  locale?: Locale,
): string {
  const value = typeof amount === "string" ? parseFloat(amount) : amount;
  const effectiveLocale =
    locale ?? (getLocaleFromCookie() as Locale | null) ?? detectLocale();

  return new Intl.NumberFormat(
    datetimeWeatherCopy(effectiveLocale).datetime.numberLocale,
    {
      style: "currency",
      currency,
    },
  ).format(Math.abs(value));
}
