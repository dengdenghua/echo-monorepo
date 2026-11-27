import { readCodexContextBudget } from "@/core/models/codex-context-budget";
import { codeBuddyTurnPreferences } from "@/core/models/codebuddy-preferences";
import { applyCodexComposerModeContext } from "./codex-composer-mode";
import type { ReasoningEffort } from "./types";

export function reasoningEffortValue(
  value: unknown,
): ReasoningEffort | undefined {
  // `off` is a UI/provider capability value, not a valid public
  // turn/start effort. Preserve it in metadata so the selected provider can
  // disable thinking, but never forward it as the protocol-level `effort`
  // field (which only accepts concrete reasoning tiers).
  if (value === "off") return undefined;
  if (
    value === "minimal" ||
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "xhigh" ||
    value === "max"
  ) {
    return value;
  }
  return undefined;
}

export function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function topologyIdValue(
  value: Record<string, unknown>,
): string | undefined {
  return stringValue(value.topology_id) ?? stringValue(value.topologyId);
}

export function stripUndefinedValues(
  value: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  );
}

export interface BuildOutboundMetadataInput {
  rawContext: Record<string, unknown>;
  model: string | undefined;
  budgetModel: string | undefined;
  modelControlPrincipal: string;
  composerMode: Parameters<typeof applyCodexComposerModeContext>[1];
  permissionRuntime: {
    mode: string;
    approvalReviewer: string;
    sandbox_mode: string;
    execution_environment: string;
  };
}

export function buildOutboundMetadataContext({
  rawContext,
  model,
  budgetModel,
  modelControlPrincipal,
  composerMode,
  permissionRuntime,
}: BuildOutboundMetadataInput): {
  metadataContext: Record<string, unknown>;
  reasoningEffort: ReasoningEffort | undefined;
  topologyId: string | undefined;
  projectCwd: string | undefined;
} {
  const explicitMode = stringValue(rawContext.mode);
  const selectedMode = explicitMode ?? "code";
  const explicitCapabilityMode = stringValue(rawContext.capability_mode);
  const explicitCodeMode = stringValue(rawContext.code_mode);
  const shouldDefaultCodeCapability = !explicitMode || selectedMode === "code";
  const runtimeContext = applyCodexComposerModeContext(
    stripUndefinedValues({
      ...rawContext,
      codex_autocompact: readCodexContextBudget(
        modelControlPrincipal,
        budgetModel || "auto",
      ),
      ...codeBuddyTurnPreferences(
        modelControlPrincipal,
        model || "auto",
        rawContext.execution_engine_preference,
      ),
      mode: selectedMode,
      capability_mode:
        explicitCapabilityMode ??
        (shouldDefaultCodeCapability ? "code" : undefined),
      code_mode:
        explicitCodeMode ?? (shouldDefaultCodeCapability ? "solo" : undefined),
      permission_mode: permissionRuntime.mode,
      approvals_reviewer: permissionRuntime.approvalReviewer,
      sandbox_mode: permissionRuntime.sandbox_mode,
      execution_environment: permissionRuntime.execution_environment,
    }),
    composerMode,
  );
  const reasoningEffort = reasoningEffortValue(rawContext["reasoning_effort"]);
  const topologyId = topologyIdValue(rawContext);
  const metadataContext = reasoningEffort
    ? { ...runtimeContext, reasoning_effort: reasoningEffort }
    : runtimeContext;
  const projectCwd = stringValue(metadataContext.workspace_path);
  return { metadataContext, reasoningEffort, topologyId, projectCwd };
}
