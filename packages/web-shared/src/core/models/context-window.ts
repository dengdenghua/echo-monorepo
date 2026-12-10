type ModelContextHints = Partial<
  Record<
    | (typeof EXPLICIT_CONTEXT_WINDOW_KEYS)[number]
    | "id"
    | "name"
    | "model"
    | "display_name"
    | "description",
    unknown
  >
>;

export const DEFAULT_CONTEXT_WINDOW_TOKENS = 128000;

const EXPLICIT_CONTEXT_WINDOW_KEYS = [
  "context_window",
  "contextWindow",
  "context_length",
  "contextLength",
  "context_size",
  "contextSize",
  "max_context_tokens",
  "maxContextTokens",
  "max_input_tokens",
  "maxInputTokens",
] as const;

function positiveInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseInt(value.replace(/[, _]/g, ""), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function modelProbe(model: ModelContextHints | undefined | null): string {
  if (!model) return "";
  return [
    model.id,
    model.name,
    model.model,
    model.display_name,
    model.description,
  ]
    .filter((part): part is string => typeof part === "string")
    .join(" ")
    .toLowerCase();
}

function inferContextWindowFromName(
  model: ModelContextHints | undefined | null,
): number | null {
  const probe = modelProbe(model);
  if (!probe) return null;
  if (/\b2m\b|2000k|2,000k|2000000|2m-token/.test(probe)) return 2_000_000;
  if (/gpt-6\.1-sol/.test(probe)) return 500_000;
  if (/gpt-6|gpt-5\.6-(?:terra|luna)/.test(probe)) return 1_050_000;
  if (/\b1m\b|1000k|1,000k|1000000|1m-token/.test(probe)) return 1_000_000;
  if (/gpt-4\.1|gemini.*(1\.5|2\.0|2\.5|3)|deepseek.*v4/.test(probe)) {
    return 1_000_000;
  }
  if (/gpt-5/.test(probe)) return 400_000;
  if (/glm-5|glm-4\.5|glm-4\.6/.test(probe)) return 256_000;
  if (/claude|anthropic|\bo[34]\b/.test(probe)) return 200_000;
  if (/kimi|moonshot|gpt-4o|\bo1\b|openai|deepseek|qwen/.test(probe)) {
    return 128_000;
  }
  return null;
}

export function resolveModelContextWindow(
  model: ModelContextHints | undefined | null,
): number {
  if (model) {
    for (const key of EXPLICIT_CONTEXT_WINDOW_KEYS) {
      const value = positiveInteger(model[key]);
      if (value) return value;
    }
  }
  return inferContextWindowFromName(model) ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
}

export function resolveKeepRecentTurnsForWindow(contextWindow: number): number {
  if (contextWindow <= 64_000) return 6;
  if (contextWindow <= 160_000) return 8;
  if (contextWindow <= 300_000) return 12;
  return 16;
}
