import { toast } from "sonner";

import type { CoderModelOption } from "@/core/coder/api";
import type { CustomAcpStatusResponse } from "@/core/engines/acp-api";
import type { EngineStatus } from "@/core/engines/api";
import type { modelSelectorUxCopy } from "@/core/i18n/locales/model-selector-ux";
import type { modelSourceCopy } from "@/core/i18n/locales/model-sources";
import type { CodeBuddyPreferences } from "@/core/models/codebuddy-preferences";
import type { ReasoningEffort } from "@/core/threads";
import { isReasoningEffort } from "@/core/threads/reasoning-effort";
import { workbenchActionErrorMessage } from "@/core/workbench/workbench-permissions";

import { AutoCompactBudgetControl } from "./auto-compact-budget-control";
import { CodexContextBudget } from "./codex-context-budget";
import { deduplicatePickerModels } from "./model-picker-selection";
import {
  routeCustomAcpModels,
  routedModel,
  sharedByokModelsForEngine,
  type ModelEngine,
  type RoutedPickerModel,
} from "./unified-model-catalog";
import { engineTabLabel, type EngineTabSummary } from "./unified-model-engine-parts";

type ModelSourcesCopy = ReturnType<typeof modelSourceCopy>;
type ModelSelectorUxCopy = ReturnType<typeof modelSelectorUxCopy>;

type HarnessCatalogInput = {
  models: string[];
  model_capabilities?: Record<
    string,
    {
      display_name?: string;
      context_window?: number | null;
      context_source?: string;
      default_reasoning_effort?: string;
      reasoning_efforts?: string[];
      supports_reasoning_effort?: boolean;
    }
  >;
  controls?: { effort?: boolean };
} | null;

export function buildUnifiedModelCatalog({
  nativeRouted,
  showCustomTab,
  engine,
  wireValue,
  openCodeVariants,
  codebuddyData,
  antigravityData,
  dshData,
  acpData,
  codexAccount,
  codexModels,
  autoModelLabel,
  copy,
  ux,
}: {
  nativeRouted: RoutedPickerModel[];
  showCustomTab: boolean;
  engine: ModelEngine;
  wireValue?: string;
  openCodeVariants?: ReasoningEffort[];
  codebuddyData?: HarnessCatalogInput;
  antigravityData?: HarnessCatalogInput;
  dshData?: HarnessCatalogInput;
  acpData?: CustomAcpStatusResponse;
  codexAccount?: { type?: string } | null;
  codexModels?: CoderModelOption[];
  autoModelLabel: string;
  copy: ModelSourcesCopy;
  ux: ModelSelectorUxCopy;
}): RoutedPickerModel[] {
  const items: RoutedPickerModel[] = [
    ...nativeRouted.map((item) =>
      engine === "opencode" &&
      item.executionEngine === "opencode" &&
      item.wireModel === wireValue &&
      (!item.reasoning_efforts || item.reasoning_efforts.length === 0) &&
      openCodeVariants?.length
        ? { ...item, reasoning_efforts: openCodeVariants }
        : item,
    ),
    ...(codebuddyData?.models ?? []).map((id) =>
      routedModel(
        "codebuddy",
        `codebuddy/${id}`,
        {
          name: id,
          display_name: id,
          ...codebuddyData?.model_capabilities?.[id],
          reasoning_efforts: codebuddyData?.controls?.effort
            ? (
                codebuddyData.model_capabilities?.[id]?.reasoning_efforts ?? []
              ).filter(isReasoningEffort)
            : [],
        },
        copy.official,
      ),
    ),
    ...(antigravityData?.models ?? []).map((id) => {
      const cap = antigravityData?.model_capabilities?.[id];
      return routedModel(
        "antigravity",
        `antigravity/${id}`,
        {
          name: id,
          display_name: cap?.display_name || id,
          context_window: cap?.context_window,
          context_source: cap?.context_source,
          default_reasoning_effort: cap?.default_reasoning_effort,
          reasoning_efforts: (cap?.reasoning_efforts ?? []).filter(
            isReasoningEffort,
          ),
        },
        copy.antigravityOfficial,
      );
    }),
    ...(dshData?.models ?? []).map((id) => {
      const cap = dshData?.model_capabilities?.[id];
      return routedModel(
        "dsh",
        `dsh/${id}`,
        {
          name: id,
          display_name: cap?.display_name || id,
          context_window: cap?.context_window,
          context_source: cap?.context_source,
          default_reasoning_effort: cap?.default_reasoning_effort,
          reasoning_efforts: (cap?.reasoning_efforts ?? []).filter(
            isReasoningEffort,
          ),
        },
        copy.dshOfficial,
      );
    }),
    ...(codexAccount ? (codexModels ?? []) : []).map((model) =>
      routedModel(
        "codex",
        model.id,
        {
          name: model.id,
          display_name: model.display_name || model.id,
          context_window: model.context_window,
          context_source: model.context_source,
          default_reasoning_effort: model.default_reasoning_effort ?? undefined,
          reasoning_efforts: model.reasoning_efforts.filter(isReasoningEffort),
        },
        codexAccount?.type === "apiKey" ? copy.api : copy.subscription,
      ),
    ),
  ];
  if (showCustomTab) {
    items.unshift(
      routedModel(
        "echo",
        "auto",
        {
          name: "echo-auto",
          display_name: autoModelLabel,
          supports_reasoning_effort: false,
        },
        "Echo",
      ),
    );
  }
  if (codebuddyData?.models.length) {
    items.push(
      routedModel(
        "codebuddy",
        "auto",
        {
          name: "codebuddy-auto",
          display_name: copy.default,
          supports_reasoning_effort: false,
        },
        copy.official,
      ),
    );
  }
  if (antigravityData?.models.length) {
    items.push(
      routedModel(
        "antigravity",
        "auto",
        {
          name: "antigravity-auto",
          display_name: copy.default,
          supports_reasoning_effort: false,
        },
        copy.antigravityOfficial,
      ),
    );
  }
  if (dshData?.models.length) {
    items.push(
      routedModel(
        "dsh",
        "auto",
        {
          name: "dsh-auto",
          display_name: copy.default,
          supports_reasoning_effort: false,
        },
        copy.dshOfficial,
      ),
    );
  }
  items.push(
    ...routeCustomAcpModels(acpData, copy.acpOfficial, copy.default),
    ...sharedByokModelsForEngine("opencode", nativeRouted, ux.byokSharedSource),
    ...sharedByokModelsForEngine("codex", nativeRouted, ux.byokSharedSource),
  );
  return items;
}

export function buildUnifiedEngineTabSummaries({
  visibleCatalog,
  storeEngines,
  codebuddy,
  antigravity,
  dsh,
  acp,
  codex,
  account,
}: {
  visibleCatalog: RoutedPickerModel[];
  storeEngines: EngineStatus[];
  codebuddy: { isPending: boolean; isFetching: boolean; isError: boolean };
  antigravity: { isPending: boolean; isFetching: boolean; isError: boolean };
  dsh: { isPending: boolean; isFetching: boolean; isError: boolean };
  acp: { isPending: boolean; isFetching: boolean; isError: boolean };
  codex: { isPending: boolean; isFetching: boolean; isError: boolean };
  account: {
    data?: { account?: unknown } | null;
    isPending: boolean;
    isFetching: boolean;
    isError: boolean;
  };
}): Record<ModelEngine, EngineTabSummary> {
  const countFor = (eng: ModelEngine) =>
    deduplicatePickerModels(
      visibleCatalog.filter(
        (m) => m.executionEngine === eng && m.wireModel !== "auto",
      ),
    ).length;
  const storeFor = (id: ModelEngine) =>
    storeEngines.find((item) => item.id === id);

  return {
    codebuddy: {
      count: countFor("codebuddy"),
      loading: codebuddy.isPending || codebuddy.isFetching,
      error: codebuddy.isError,
      storeEngine: storeFor("codebuddy"),
    },
    antigravity: {
      count: countFor("antigravity"),
      loading: antigravity.isPending || antigravity.isFetching,
      error: antigravity.isError,
      storeEngine: storeFor("antigravity"),
    },
    dsh: {
      count: countFor("dsh"),
      loading: dsh.isPending || dsh.isFetching,
      error: dsh.isError,
      storeEngine: storeFor("dsh"),
    },
    acp: {
      count: countFor("acp"),
      loading: acp.isPending || acp.isFetching,
      error: acp.isError,
    },
    codex: {
      count: countFor("codex"),
      loading:
        account.isPending ||
        account.isFetching ||
        Boolean(account.data?.account && (codex.isPending || codex.isFetching)),
      error: account.isError || codex.isError,
      storeEngine: storeFor("codex"),
    },
    opencode: {
      count: countFor("opencode"),
      loading: false,
      error: false,
      storeEngine: storeFor("opencode"),
    },
    echo: {
      count: countFor("echo"),
      loading: false,
      error: false,
    },
  };
}

export function resolveUnifiedEmptyCopy({
  sourceLoading,
  sourceError,
  sourceFilter,
  copy,
}: {
  sourceLoading: boolean;
  sourceError: boolean;
  sourceFilter: ModelEngine;
  copy: ModelSourcesCopy;
}): string {
  if (sourceLoading) return copy.loading;
  if (sourceError) return copy.unavailable;
  if (sourceFilter === "codebuddy") return copy.codebuddyEmpty;
  if (sourceFilter === "antigravity") return copy.antigravityEmpty;
  if (sourceFilter === "dsh") return copy.dshEmpty;
  if (sourceFilter === "acp") return copy.acpEmpty;
  if (sourceFilter === "codex") return copy.codexEmpty;
  if (sourceFilter === "opencode") return copy.opencodeEmpty;
  return copy.noModels;
}

export function UnifiedModelPickerFooter({
  showCodexBudget,
  wireValue,
  pending,
  showCodebuddyControls,
  hasCodebuddyAutocompact,
  buddyPreferences,
  codebuddyBudgetOptions,
  ux,
  copy,
  saveBuddyPreferences,
  showPreviewHint,
  sourceFilter,
  updateTarget,
  engineActionPending,
  onTriggerEngineUpdate,
  showSaveError,
  showSourceWarn,
  showBottomManage,
  onOpenManage,
}: {
  showCodexBudget: boolean;
  wireValue?: string;
  pending: boolean;
  showCodebuddyControls: boolean;
  hasCodebuddyAutocompact: boolean;
  buddyPreferences: CodeBuddyPreferences;
  codebuddyBudgetOptions: readonly number[];
  ux: ModelSelectorUxCopy;
  copy: ModelSourcesCopy;
  saveBuddyPreferences: (patch: Partial<CodeBuddyPreferences>) => void;
  showPreviewHint: boolean;
  sourceFilter: ModelEngine;
  updateTarget: EngineStatus | null;
  engineActionPending: boolean;
  onTriggerEngineUpdate: (id: string) => void;
  showSaveError: boolean;
  showSourceWarn: boolean;
  showBottomManage: boolean;
  onOpenManage: () => void;
}) {
  return (
    <div className="mt-1 border-t border-border-subtle pt-1">
      {showCodexBudget ? (
        <CodexContextBudget model={wireValue} disabled={pending} />
      ) : null}
      {showCodebuddyControls ? (
        <div className="space-y-1.5">
          {hasCodebuddyAutocompact ? (
            <AutoCompactBudgetControl
              value={buddyPreferences.autocompact}
              options={codebuddyBudgetOptions}
              disabled={pending}
              hint={ux.codebuddyControlsHint}
              trailingAction={
                buddyPreferences.effort ? (
                  <button
                    type="button"
                    disabled={pending}
                    className="text-muted-foreground underline hover:text-foreground"
                    onClick={() => saveBuddyPreferences({ effort: undefined })}
                  >
                    {ux.reasoningResetToEngine}
                  </button>
                ) : undefined
              }
              onChange={(nextBudget) =>
                saveBuddyPreferences({ autocompact: nextBudget })
              }
            />
          ) : buddyPreferences.effort ? (
            <div className="space-y-1.5 px-2 py-2 text-xs">
              <button
                type="button"
                disabled={pending}
                className="text-muted-foreground underline hover:text-foreground"
                onClick={() => saveBuddyPreferences({ effort: undefined })}
              >
                {ux.reasoningResetToEngine}
              </button>
              <p className="leading-relaxed text-muted-foreground">
                {ux.codebuddyControlsHint}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
      {showPreviewHint ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {ux.previewOtherEngineHint(engineTabLabel(sourceFilter))}
        </p>
      ) : null}
      {updateTarget?.latest_version ? (
        <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs">
          <span className="text-primary">
            {ux.engineUpdateAvailable(updateTarget.latest_version)}
          </span>
          <button
            type="button"
            disabled={updateTarget.state === "installing" || engineActionPending}
            onClick={() => onTriggerEngineUpdate(updateTarget.id)}
            className="inline-flex h-6 shrink-0 items-center rounded border border-primary/40 bg-primary/10 px-2 text-xs font-medium text-primary transition hover:bg-primary/20 disabled:opacity-50"
          >
            {updateTarget.state === "installing" || engineActionPending
              ? ux.updatingCta
              : ux.updateNowCta}
          </button>
        </div>
      ) : null}
      {showSaveError ? (
        <p role="alert" className="px-2 py-1 text-xs text-destructive">
          {copy.failed}
        </p>
      ) : null}
      {showSourceWarn ? (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          {copy.unavailable}
        </p>
      ) : null}
      {showBottomManage ? (
        <button
          type="button"
          className="w-full rounded-md px-2 py-1.5 text-ui text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={onOpenManage}
        >
          {copy.manage}
        </button>
      ) : null}
    </div>
  );
}

export function toastEngineActionError(error: unknown): void {
  toast.error(workbenchActionErrorMessage(error));
}
