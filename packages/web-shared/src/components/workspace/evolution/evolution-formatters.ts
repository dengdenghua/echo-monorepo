import type { EvolutionWorkbenchCopy } from "@/core/i18n/locales/evolution-workbench";
import { isString } from "@/core/utils/guards";

export function percent(value?: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value ?? 0)) * 100)}%`;
}

export function formatLedgerDescription(
  description: string,
  copy: EvolutionWorkbenchCopy,
): string {
  const value = description.trim();
  const completed = value.match(/^turn_success\s*\|\s*goal=(.*)$/i);
  if (completed && completed[1] !== undefined) {
    return copy.ledger.taskCompleted(completed[1]);
  }

  const payloadStart = value.search(/:\s*[\[{]/);
  if (payloadStart >= 0) {
    const eventName = value.slice(0, payloadStart).trim();
    if (/(?:failed|error)/i.test(eventName)) {
      const label =
        eventName === "react_failed"
          ? copy.ledger.taskExecutionFailed
          : eventName.replaceAll("_", " ");
      return `${label} · ${copy.ledger.errorDetailsHidden}`;
    }
  }

  return value;
}

export function formatPatchSummary(
  patch: Record<string, unknown> | undefined,
): { op: string; preview: string } {
  if (!patch) {
    return { op: "unknown", preview: "—" };
  }
  const op = isString(patch.op) ? patch.op : "patch";
  if ((op === "append_lesson" || op === "replace") && isString(patch.value)) {
    const tag = isString(patch.tag) ? `[${patch.tag}] ` : "";
    return { op, preview: `${tag}${patch.value.trim()}` };
  }
  if (op === "register_forged_skill") {
    const name = isString(patch.name) ? patch.name : "";
    const sequence = Array.isArray(patch.underlying_sequence)
      ? patch.underlying_sequence.filter(isString).join(" → ")
      : "";
    return {
      op,
      preview: [name, sequence].filter(Boolean).join(" : ") || op,
    };
  }
  try {
    return { op, preview: JSON.stringify(patch, null, 2) };
  } catch {
    return { op, preview: String(op) };
  }
}
