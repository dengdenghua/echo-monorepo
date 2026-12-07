import type { CustomAcpStatusResponse } from "@/core/engines/acp-api";
import type { ReasoningEffort } from "@/core/threads";

import { selectionValue, type PickerModel } from "./model-picker-selection";

export type ModelEngine =
  | "echo"
  | "codex"
  | "opencode"
  | "codebuddy"
  | "antigravity"
  | "dsh"
  | "acp";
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
    value === "acp"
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
  if (rawValue.startsWith("acp/") && currentEngine !== "acp") {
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

/** Navigate to HUB → 应用 where Custom ACP engines are configured. */
export function openHubAcpEngines() {
  window.location.hash = "#/workspace/agents?surface=chat&tab=applications";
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

const REASONING_EFFORTS = new Set<string>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
]);

function isReasoningEffort(value: string): value is ReasoningEffort {
  return REASONING_EFFORTS.has(value);
}

export function routeCustomAcpModels(
  status: CustomAcpStatusResponse | undefined,
  sourceLabel: string,
  defaultLabel: string,
): RoutedPickerModel[] {
  const models = status?.models ?? [];
  if (models.length === 0) return [];
  const items: RoutedPickerModel[] = models.map((id) => {
    const cap = status?.model_capabilities?.[id];
    const efforts = (cap?.reasoning_efforts ?? []).filter(isReasoningEffort);
    return routedModel(
      "acp",
      `acp/${id}`,
      {
        name: id,
        display_name: cap?.display_name || id,
        context_window: cap?.context_window,
        context_source: cap?.context_source,
        ...(efforts.length > 0
          ? {
              reasoning_efforts: efforts,
              supports_reasoning_effort: true,
            }
          : {}),
      },
      sourceLabel,
    );
  });
  items.push(
    routedModel(
      "acp",
      "auto",
      {
        name: "acp-auto",
        display_name: defaultLabel,
        supports_reasoning_effort: false,
      },
      sourceLabel,
    ),
  );
  return items;
}
