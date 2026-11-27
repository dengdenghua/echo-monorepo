import type { ReasoningEffort } from "@/core/threads";

import { selectionValue, type PickerModel } from "./model-picker-selection";

export type ModelEngine =
  | "echo"
  | "codex"
  | "opencode"
  | "codebuddy"
  | "antigravity"
  | "dsh"
  | "gemini";
export interface RoutedPickerModel extends PickerModel {
  executionEngine: ModelEngine;
  wireModel: string;
}

export const CODEBUDDY_BUDGET_OPTIONS = [
  100000, 200000, 300000, 500000, 1000000,
] as const;

export function isModelEngine(value: unknown): value is ModelEngine {
  return (
    value === "echo" ||
    value === "codex" ||
    value === "opencode" ||
    value === "codebuddy" ||
    value === "antigravity" ||
    value === "dsh" ||
    value === "gemini"
  );
}

export function resolveVisibleSourceTab(
  engine: ModelEngine,
  visibleEngines: readonly ModelEngine[],
  summaries: Record<ModelEngine, { count: number }>,
): ModelEngine {
  if (visibleEngines.includes(engine)) {
    return engine;
  }
  const firstReady = visibleEngines.find((item) => summaries[item].count > 0);
  return firstReady ?? visibleEngines[0] ?? "codebuddy";
}

export function belongsToOtherEngine(
  currentEngine: ModelEngine,
  rawValue: string | undefined,
): boolean {
  if (!rawValue || rawValue === "auto") return false;
  if (rawValue.startsWith("codebuddy/") && currentEngine !== "codebuddy") {
    return true;
  }
  if (rawValue.startsWith("antigravity/") && currentEngine !== "antigravity") {
    return true;
  }
  if (rawValue.startsWith("dsh/") && currentEngine !== "dsh") {
    return true;
  }
  if (rawValue.startsWith("gemini/") && currentEngine !== "gemini") {
    return true;
  }
  return false;
}

export function nextReasoningEffort(
  current: ReasoningEffort | undefined,
  offered: readonly ReasoningEffort[],
): ReasoningEffort {
  if (offered.length === 0) return current ?? "medium";
  if (current && offered.includes(current)) {
    return offered[(offered.indexOf(current) + 1) % offered.length]!;
  }
  return offered[0]!;
}

export function openModelsSettings() {
  window.dispatchEvent(
    new CustomEvent("echo:open-settings", {
      detail: { tab: "models" },
    }),
  );
}

/** UI identities include the engine; wire identities remain owned by their provider. */
export function routedModel(
  engine: ModelEngine,
  wireModel: string,
  model: PickerModel,
  source: string,
): RoutedPickerModel {
  return {
    ...model,
    entry_id: `${engine}:${model.entry_id || wireModel}`,
    model: model.model || model.name,
    selection_id: JSON.stringify([engine, wireModel]),
    source_display_name: source,
    executionEngine: engine,
    wireModel,
  };
}

export function routeNativeModels(models: PickerModel[]): RoutedPickerModel[] {
  return models.map((model) => {
    const openCode = ["opencode-zen", "opencode-go"].includes(
      model.entry_id ?? "",
    );
    return routedModel(
      openCode ? "opencode" : "echo",
      selectionValue(model),
      model,
      openCode
        ? `OpenCode ${model.entry_id === "opencode-go" ? "Go" : "Zen"}`
        : model.source_display_name || "Echo",
    );
  });
}
