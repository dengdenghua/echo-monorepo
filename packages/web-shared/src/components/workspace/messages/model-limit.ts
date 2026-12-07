import { turnFailureCopy } from "@/core/i18n/locales/turn-failure";

/** Provider quota is not transient throttling. Never infer a reset time. */
export function isQuotaExhausted(signal: string): boolean {
  return /usageLimitExceeded|usage_limit_exceeded|insufficient_quota|quota[_ ](?:exceeded|exhausted)|(?:hit|reached|exceeded) your usage limit|usage limit quota reached|额度(?:已)?(?:耗尽|用完)|用量(?:已)?(?:达到|达).*(?:上限)/i.test(signal);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function providerResetTime(detail: string): {value: string; timezoneKnown: boolean} | null {
  let record: Record<string, unknown> | null = null;
  try { const v: unknown = JSON.parse(detail); if (isPlainRecord(v)) record = v; } catch { /* Plain provider text. */ }
  const value = record?.resetsAt ?? record?.resets_at ?? record?.reset_at;
  if(typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const d=new Date(value < 1e12 ? value*1000 : value);
    if(!Number.isNaN(d.getTime())) return {value:d.toISOString(),timezoneKnown:true};
  }
  const message=typeof record?.message === 'string' ? record.message : detail;
  const raw=typeof value === 'string' ? value : message.match(/try again at\s+([^\r\n]+?)(?:\.\s|\."|\.$|$)/i)?.[1];
  if(!raw || raw.length>160) return null;
  const date=raw.trim().replace(/["}]+$/, '');
  // Accept date-like values only, not arbitrary provider instructions.
  if(!/\d/.test(date) || !/(?:\d{4}-\d{2}-\d{2}|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b)/i.test(date)) return null;
  return {value:date,timezoneKnown:/(?:Z|[+-]\d{2}:?\d{2}|\bUTC|\bGMT)\b/i.test(date)};
}

export function modelLimitMessage(
  detail: string,
  quota: boolean,
  locale: string,
): string {
  const limitCopy = turnFailureCopy(locale).limit;
  const reset = providerResetTime(detail);
  const main = quota ? limitCopy.quotaExhausted : limitCopy.rateLimited;
  return (
    main +
    (reset
      ? limitCopy.resetTime(reset.value) +
        (reset.timezoneKnown ? "" : limitCopy.timezoneUnknown)
      : limitCopy.noResetTime)
  );
}
