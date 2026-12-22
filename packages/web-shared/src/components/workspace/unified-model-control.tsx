import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { parseCodeBuddyModels } from "@/core/agents/codebuddy-status";
import { fetchAntigravityModels } from "@/core/agents/antigravity-status";
import { fetchDshModels } from "@/core/agents/dsh-status";
import { apiGet } from "@/core/api/request";
import {
  coderQueryKeys,
  getCoderAccount,
  getCoderModelProfile,
  getCoderModels,
  updateCoderModelProfile,
} from "@/core/coder/api";
import {
  CUSTOM_ACP_STATUS_KEY,
  useCustomAcpStatus,
} from "@/core/engines/acp-api";
import {
  ENGINES_QUERY_KEY,
  useEngineAction,
  useEngines,
  type EngineStatus,
} from "@/core/engines/api";
import { useI18n } from "@/core/i18n/hooks";
import { modelSelectorUxCopy } from "@/core/i18n/locales/model-selector-ux";
import { modelSourceCopy } from "@/core/i18n/locales/model-sources";
import {
  readCodeBuddyPreferences,
  writeCodeBuddyPreferences,
  type CodeBuddyPreferences,
} from "@/core/models/codebuddy-preferences";
import { supportedReasoningEfforts } from "@/core/models/execution-capabilities";
import {
  readRecentModelRoutes,
  recordRecentModelRoute,
  type RecentModelRoute,
} from "@/core/models/recent-models";
import { openEngineAccountSetup } from "@/core/models/setup";
import { rememberDefaultModelRoute } from "@/core/realtime/default-model-route";
import type { ReasoningEffort } from "@/core/threads";
import {
  isReasoningEffort,
  parseReasoningEffort,
} from "@/core/threads/reasoning-effort";
import { useAuth } from "@/providers/AuthProvider";

import { OPEN_INLINE_ENGINE_PICKER_EVENT } from "./messages/model-setup-actions";
import { ModelPicker, type PickerModel } from "./model-picker";
import { isFreePickerModel, modelMatchesValue } from "./model-picker-selection";
import {
  CODEBUDDY_BUDGET_OPTIONS,
  belongsToOtherEngine,
  nextReasoningEffort,
  openHubAcpEngines,
  openModelsSettings,
  pickQuickCustomKeyTarget,
  resolveVisibleSourceTab,
  routeNativeModels,
  type ModelEngine,
  type RoutedPickerModel,
} from "./unified-model-catalog";
import {
  ENGINE_ORDER,
  UnifiedEffortQuickToggle,
  UnifiedEngineEmptyState,
  UnifiedEngineTabs,
  UnifiedModelRowMeta,
  UnifiedModelTriggerButton,
  engineTabLabel,
} from "./unified-model-engine-parts";
import {
  UnifiedModelPickerFooter,
  buildUnifiedEngineTabSummaries,
  buildUnifiedModelCatalog,
  resolveUnifiedEmptyCopy,
  toastEngineActionError,
} from "./unified-model-picker-footer";

export function UnifiedModelControl({
  models,
  engine,
  value,
  disabled,
  engineReady,
  onEngineChange,
  onChange,
  onModelSwitchNotice,
  reasoningEffort,
  onReasoningEffortChange,
  lazy = false,
  renderTrigger,
  showManageLink = true,
  includeCustomTab = false,
}: {
  models: PickerModel[];
  engine: ModelEngine;
  value?: string;
  disabled?: boolean;
  engineReady?: boolean | null;
  onEngineChange: (engine: ModelEngine) => void;
  onChange?: (model: string) => void;
  onModelSwitchNotice?: (label: string) => void;
  reasoningEffort?: ReasoningEffort;
  onReasoningEffortChange?: (effort: ReasoningEffort) => void;
  lazy?: boolean;
  renderTrigger?: (label: string, disabled: boolean) => ReactNode;
  showManageLink?: boolean;
  includeCustomTab?: boolean;
}) {
  const { locale, t } = useI18n();
  const copy = modelSourceCopy(locale);
  const ux = modelSelectorUxCopy(locale);
  const { user, isLoading: authLoading } = useAuth();
  const principal = user?.actor_id || user?.user_id || "local";
  const nativeRouted = useMemo(() => routeNativeModels(models), [models]);
  const showCustomTab = includeCustomTab;
  const visibleEngines: readonly ModelEngine[] = useMemo(
    () => (showCustomTab ? ["echo", ...ENGINE_ORDER] : ENGINE_ORDER),
    [showCustomTab],
  );
  const [buddyPreferences, setBuddyPreferences] =
    useState<CodeBuddyPreferences>({});
  useEffect(() => {
    setBuddyPreferences(readCodeBuddyPreferences(principal, value || "auto"));
  }, [principal, value]);
  const saveBuddyPreferences = (patch: CodeBuddyPreferences) => {
    const next = { ...buddyPreferences, ...patch };
    try {
      writeCodeBuddyPreferences(principal, value || "auto", next);
      setBuddyPreferences(next);
    } catch {
      /* Keep the prior selection if persistence is unavailable. */
    }
  };
  const keys = coderQueryKeys(principal);
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpenInlineEnginePicker = (event: Event) => {
      if (disabled || renderTrigger || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener(
      OPEN_INLINE_ENGINE_PICKER_EVENT,
      onOpenInlineEnginePicker,
    );
    return () => {
      window.removeEventListener(
        OPEN_INLINE_ENGINE_PICKER_EVENT,
        onOpenInlineEnginePicker,
      );
    };
  }, [disabled, renderTrigger]);
  const [sourceFilter, setSourceFilter] = useState<ModelEngine>(() =>
    visibleEngines.includes(engine) ? engine : "codebuddy",
  );
  const [recentRoutes, setRecentRoutes] = useState<RecentModelRoute[]>(() =>
    readRecentModelRoutes(principal),
  );
  useEffect(() => {
    setRecentRoutes(readRecentModelRoutes(principal));
  }, [principal]);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const engines = useEngines(open);
  const engineAction = useEngineAction();
  const storeEngines: EngineStatus[] = Array.isArray(engines.data?.engines)
    ? engines.data.engines
    : [];

  const account = useQuery({
    queryKey: keys.account,
    queryFn: ({ signal }) => getCoderAccount(signal),
    enabled: !authLoading && (!lazy || open || engine === "codex"),
    staleTime: 30_000,
  });
  const profile = useQuery({
    queryKey: keys.profile,
    queryFn: ({ signal }) => getCoderModelProfile(signal),
    enabled: !authLoading && (!lazy || open || engine === "codex"),
    staleTime: 30_000,
  });
  const codex = useQuery({
    queryKey: keys.models,
    queryFn: ({ signal }) => getCoderModels(signal),
    enabled: Boolean(account.data?.account) && (!lazy || open),
    staleTime: 60_000,
  });
  const codebuddy = useQuery({
    enabled: !lazy || open,
    queryKey: ["codebuddy-models"],
    queryFn: async ({ signal }) =>
      parseCodeBuddyModels(
        await apiGet("/api/config/codebuddy/models", { signal }),
      ),
    staleTime: 60_000,
  });
  const antigravity = useQuery({
    enabled: !lazy || open,
    queryKey: ["antigravity-models"],
    queryFn: ({ signal }) => fetchAntigravityModels(signal),
    staleTime: 60_000,
  });
  const dsh = useQuery({
    enabled: !lazy || open,
    queryKey: ["dsh-models"],
    queryFn: ({ signal }) => fetchDshModels(signal),
    staleTime: 60_000,
  });
  const acp = useCustomAcpStatus(!lazy || open || engine === "acp");
  const codexUsingSharedKey = profile.data?.source === "follow_system";
  const codexSignedOut =
    engine === "codex" &&
    !codexUsingSharedKey &&
    !account.isPending &&
    !account.data?.account;
  const wireValue =
    engine === "codex"
      ? codexSignedOut
        ? undefined
        : profile.data?.selected_model ||
          profile.data?.effective_model ||
          (belongsToOtherEngine("codex", value) ? undefined : value)
      : belongsToOtherEngine(engine, value)
        ? undefined
        : value;
  const openCodeVariants = useQuery({
    enabled:
      engine === "opencode" &&
      Boolean(wireValue) &&
      wireValue !== "auto" &&
      (!lazy || open),
    queryKey: ["opencode-reasoning-variants", wireValue],
    queryFn: async ({ signal }) => {
      const data = await apiGet("/api/opencode/reasoning-variants", {
        query: { model: wireValue ?? "" },
        signal,
      });
      const raw =
        typeof data === "object" && data !== null
          ? Reflect.get(data, "reasoning_efforts")
          : undefined;
      return Array.isArray(raw)
        ? raw.filter(isReasoningEffort)
        : [];
    },
    retry: false,
    staleTime: 60_000,
  });

  const buddyCapability =
    codebuddy.data?.model_capabilities?.[
      (value || "").replace(/^codebuddy\//, "")
    ];
  useEffect(() => {
    if (engine !== "codebuddy" || !buddyCapability) return;
    const previous = readCodeBuddyPreferences(principal, value || "auto");
    const next = { ...previous };
    if (next.effort && !buddyCapability.reasoning_efforts.includes(next.effort)) {
      next.effort = parseReasoningEffort(buddyCapability.default_reasoning_effort);
    }
    if (
      next.autocompact &&
      buddyCapability.context_window &&
      next.autocompact > buddyCapability.context_window
    ) {
      next.autocompact = undefined;
    }
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      try {
        writeCodeBuddyPreferences(principal, value || "auto", next);
        setBuddyPreferences(next);
      } catch {
        /* Preserve saved state on write failure. */
      }
    }
  }, [buddyCapability, engine, principal, value]);

  const catalog = useMemo(
    () =>
      buildUnifiedModelCatalog({
        nativeRouted,
        showCustomTab,
        engine,
        wireValue,
        openCodeVariants: openCodeVariants.data,
        codebuddyData: codebuddy.data,
        antigravityData: antigravity.data,
        dshData: dsh.data,
        acpData: acp.data,
        codexAccount: account.data?.account,
        codexModels: codex.data?.models,
        autoModelLabel: t.modelPicker.autoModelLabel,
        copy,
        ux,
      }),
    [
      nativeRouted,
      showCustomTab,
      engine,
      wireValue,
      openCodeVariants.data,
      codebuddy.data,
      antigravity.data,
      dsh.data,
      acp.data,
      account.data?.account,
      codex.data?.models,
      copy,
      t.modelPicker.autoModelLabel,
      ux,
    ],
  );

  const expectedCodexSource = codexUsingSharedKey
    ? "follow_system"
    : "codex_account";
  const selected =
    (engine === "codex"
      ? catalog.find(
          (model) =>
            model.executionEngine === "codex" &&
            (model.codexSource ?? "codex_account") === expectedCodexSource &&
            model.wireModel === (wireValue || "auto"),
        )
      : undefined) ??
    catalog.find(
      (model) =>
        model.executionEngine === engine &&
        model.wireModel === (wireValue || "auto"),
    ) ??
    catalog.find(
      (model) =>
        model.executionEngine === engine && modelMatchesValue(model, wireValue),
    );
  const selectedValue =
    selected?.selection_id || JSON.stringify([engine, wireValue || "auto"]);

  const save = useMutation({
    scope: {
      id: `coder-model-profile:${principal}`,
    },
    mutationFn: async (selection: string) => {
      const model = catalog.find((row) => row.selection_id === selection);
      if (!model) throw new Error(copy.failed);
      // Confirm the server-owned Codex profile before publishing the engine
      // switch. A failed save must leave both current engine and model intact.
      if (model.executionEngine === "codex") {
        const targetSource = model.codexSource ?? "codex_account";
        const next = await updateCoderModelProfile({
          source: targetSource,
          model: model.wireModel,
        });
        if (
          next.source !== targetSource ||
          (next.selected_model || next.effective_model) !== model.wireModel
        ) {
          throw new Error(copy.failed);
        }
        client.setQueryData(keys.profile, next);
      }
      if (!mounted.current) return;
      const updatedRecent = recordRecentModelRoute(
        principal,
        model.executionEngine,
        model.wireModel,
      );
      setRecentRoutes(updatedRecent);
      rememberDefaultModelRoute(
        principal,
        model.wireModel,
        model.executionEngine,
      );
      const displayLabel = model.display_name || model.name;
      if (model.executionEngine !== engine || model.wireModel !== wireValue) {
        onModelSwitchNotice?.(displayLabel);
      }
      if (!renderTrigger && model.executionEngine !== engine) {
        toast.success(
          model.executionEngine === "codex"
            ? ux.switchCodexNotice(displayLabel)
            : ux.switchEngineNotice(
                engineTabLabel(model.executionEngine),
                displayLabel,
              ),
        );
      }
      onEngineChange(model.executionEngine);
      onChange?.(model.wireModel);
      setOpen(false);
    },
  });

  const effort = useMutation({
    scope: {
      id: `coder-model-profile:${principal}`,
    },
    mutationFn: async (nextEffort: ReasoningEffort) => {
      if (engine !== "codex" || !selected) return;
      const next = await updateCoderModelProfile({
        source: selected.codexSource ?? "codex_account",
        model: selected.wireModel,
        reasoning_effort: nextEffort,
      });
      client.setQueryData(keys.profile, next);
    },
  });

  const codexLoading =
    engine === "codex" && (account.isPending || profile.isPending);
  const cachedCodexModel = useMemo(
    () =>
      recentRoutes.find((route) => route.engine === "codex" && route.model)
        ?.model ?? null,
    [recentRoutes],
  );
  const triggerLoading =
    codexLoading &&
    !selected &&
    !cachedCodexModel &&
    Boolean(wireValue && wireValue !== "auto");
  const label = codexSignedOut
    ? ux.notSignedIn
    : triggerLoading
      ? "…"
      : selected?.display_name ||
        (wireValue && wireValue !== "auto"
          ? wireValue.replace(/^(?:codebuddy|antigravity|dsh|acp)\//, "")
          : cachedCodexModel && engine === "codex"
            ? cachedCodexModel
            : copy.default);
  const visibleCatalog = useMemo(
    () =>
      catalog.filter((model) => visibleEngines.includes(model.executionEngine)),
    [catalog, visibleEngines],
  );
  const pending = disabled || save.isPending || effort.isPending;
  const sourceModels = visibleCatalog.filter(
    (model) => model.executionEngine === sourceFilter,
  );
  const tabSummaries = buildUnifiedEngineTabSummaries({
    visibleCatalog,
    storeEngines,
    codebuddy,
    antigravity,
    dsh,
    acp,
    codex,
    account,
  });
  const activeSummary = tabSummaries[sourceFilter];
  const sourceLoading = activeSummary.loading;
  const sourceError = activeSummary.error;

  const recentModels = useMemo(
    () =>
      recentRoutes
        .map((route) =>
          visibleCatalog.find(
            (item) =>
              item.executionEngine === route.engine &&
              item.wireModel === route.model,
          ),
        )
        .filter((item): item is RoutedPickerModel =>
          Boolean(item && item.selection_id !== selectedValue),
        ),
    [recentRoutes, visibleCatalog, selectedValue],
  );

  const activeEffortValue =
    engine === "codex"
      ? parseReasoningEffort(
          profile.data?.reasoning_effort ?? selected?.default_reasoning_effort,
        )
      : engine === "codebuddy"
        ? buddyPreferences.effort
        : reasoningEffort;

  const activeEffortHandler =
    engine === "codebuddy" && codebuddy.data?.controls?.effort
      ? (next: ReasoningEffort) => saveBuddyPreferences({ effort: next })
      : engine === "codex"
        ? (next: ReasoningEffort) => effort.mutate(next)
        : engine === "echo" ||
            engine === "opencode" ||
            engine === "antigravity" ||
            engine === "dsh" ||
            engine === "acp"
          ? onReasoningEffortChange
          : undefined;

  const activeOfferedEfforts =
    activeEffortHandler && selected ? supportedReasoningEfforts(selected) : [];

  const handleRefreshSource = (source: ModelEngine) => {
    void client.invalidateQueries({ queryKey: ENGINES_QUERY_KEY });
    if (source === "codebuddy") {
      void client.invalidateQueries({ queryKey: ["codebuddy-models"] });
    } else if (source === "antigravity") {
      void client.invalidateQueries({ queryKey: ["antigravity-models"] });
    } else if (source === "dsh") {
      void client.invalidateQueries({ queryKey: ["dsh-models"] });
    } else if (source === "acp") {
      void client.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
    } else if (source === "codex") {
      void client.invalidateQueries({ queryKey: keys.account });
      void client.invalidateQueries({ queryKey: keys.models });
    }
  };

  const emptyCopy = resolveUnifiedEmptyCopy({
    sourceLoading,
    sourceError,
    sourceFilter,
    copy,
  });

  const codebuddyBudgetOptions = CODEBUDDY_BUDGET_OPTIONS.filter(
    (tokens) =>
      !buddyCapability?.context_window ||
      tokens <= buddyCapability.context_window,
  );

  const showCodexBudget =
    sourceFilter === engine &&
    engine === "codex" &&
    Boolean(account.data?.account) &&
    sourceModels.length > 0;
  const showCodebuddyControls =
    sourceFilter === engine &&
    engine === "codebuddy" &&
    sourceModels.length > 0 &&
    Boolean(codebuddy.data?.controls?.autocompact || buddyPreferences.effort);
  const showPreviewHint = sourceFilter !== engine && sourceModels.length > 0;
  const updateTarget =
    activeSummary.storeEngine?.update_available &&
    activeSummary.storeEngine.latest_version
      ? activeSummary.storeEngine
      : null;
  const showSaveError = save.isError || effort.isError;
  const showSourceWarn = sourceError && sourceModels.length > 0;
  const showBottomManage =
    showManageLink && (sourceModels.length > 0 || sourceLoading);
  const hasFooter =
    showCodexBudget ||
    showCodebuddyControls ||
    showPreviewHint ||
    Boolean(updateTarget) ||
    showSaveError ||
    showSourceWarn ||
    showBottomManage;

  const quickCustomModel = useMemo(
    () => pickQuickCustomKeyTarget(nativeRouted, recentRoutes),
    [nativeRouted, recentRoutes],
  );
  const pickerNode = (
    <ModelPicker
      models={sourceModels}
      searchModels={visibleCatalog}
      searchPlaceholder={ux.searchAllPlaceholder}
      recentModels={recentModels}
      value={selectedValue}
      onChange={(selection) => save.mutate(selection)}
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          setSourceFilter(
            resolveVisibleSourceTab(engine, visibleEngines, tabSummaries),
          );
        }
        setOpen(nextOpen);
      }}
      showSources
      showAutoOption={false}
      showSettingsLink={false}
      panelClassName={
        visibleEngines.length > 5
          ? "w-[29.5rem] max-w-[calc(100vw-1.5rem)]"
          : "w-[27.5rem] max-w-[calc(100vw-1.5rem)]"
      }
      renderRowRight={(model, { searching, recent }) => (
        <UnifiedModelRowMeta
          model={model}
          sourceFilter={sourceFilter}
          searching={searching}
          recent={recent}
          freeBadge={t.modelPicker.freeBadge}
          sharedSourceLabel={ux.byokSharedSource}
        />
      )}
      emptyMessage={
        <UnifiedEngineEmptyState
          source={sourceFilter}
          loading={sourceLoading}
          error={sourceError}
          fallbackMessage={emptyCopy}
          storeEngine={activeSummary.storeEngine}
          installing={engineAction.isPending}
          quickCustomKeyLabel={
            sourceFilter !== "echo"
              ? quickCustomModel?.display_name || quickCustomModel?.name || null
              : null
          }
          onUseCustomKey={
            quickCustomModel?.selection_id
              ? () => save.mutate(quickCustomModel.selection_id ?? "")
              : undefined
          }
          onAddCustomKey={
            sourceFilter !== "echo" && !quickCustomModel
              ? () => {
                  setOpen(false);
                  openModelsSettings();
                }
              : undefined
          }
          onInstall={(id) => {
            engineAction.mutate(
              { id, action: "install" },
              {
                onError: toastEngineActionError,
              },
            );
          }}
          onRefresh={() => handleRefreshSource(sourceFilter)}
          onOpenSettings={() => {
            setOpen(false);
            if (sourceFilter === "echo") openModelsSettings();
            else if (sourceFilter === "acp") openHubAcpEngines();
            else openEngineAccountSetup(sourceFilter);
          }}
        />
      }
      disabled={pending}
      header={
        <div aria-label={copy.modelSourceLabel}>
          <UnifiedEngineTabs
            activeEngine={engine}
            sourceFilter={sourceFilter}
            engines={visibleEngines}
            onSelectSource={setSourceFilter}
            summaries={tabSummaries}
          />
        </div>
      }
      reasoningEffort={activeEffortValue}
      reasoningEffortAutomatic={
        engine === "codebuddy" && !buddyPreferences.effort
      }
      reasoningEffortDisabled={pending}
      onReasoningEffortChange={
        sourceFilter !== engine ? undefined : activeEffortHandler
      }
      renderTrigger={() =>
        renderTrigger ? (
          renderTrigger(label, Boolean(pending))
        ) : (
          <UnifiedModelTriggerButton
            engine={engine}
            label={label}
            loading={triggerLoading}
            isFree={isFreePickerModel(selected)}
            engineReady={codexSignedOut ? false : engineReady}
            sourceDisplayName={selected?.source_display_name ?? undefined}
            disabled={pending}
          />
        )
      }
      footer={
        hasFooter ? (
          <UnifiedModelPickerFooter
            showCodexBudget={showCodexBudget}
            wireValue={wireValue}
            pending={pending}
            showCodebuddyControls={showCodebuddyControls}
            hasCodebuddyAutocompact={Boolean(codebuddy.data?.controls?.autocompact)}
            buddyPreferences={buddyPreferences}
            codebuddyBudgetOptions={codebuddyBudgetOptions}
            ux={ux}
            copy={copy}
            saveBuddyPreferences={saveBuddyPreferences}
            showPreviewHint={showPreviewHint}
            sourceFilter={sourceFilter}
            updateTarget={updateTarget}
            engineActionPending={engineAction.isPending}
            onTriggerEngineUpdate={(id) =>
              engineAction.mutate(
                { id, action: "update" },
                { onError: toastEngineActionError },
              )
            }
            showSaveError={showSaveError}
            showSourceWarn={showSourceWarn}
            showBottomManage={showBottomManage}
            onOpenManage={() => {
              setOpen(false);
              openModelsSettings();
            }}
          />
        ) : undefined
      }
    />
  );

  if (renderTrigger) {
    return pickerNode;
  }

  return (
    <div className="inline-flex min-w-0 max-w-full items-center gap-0.5">
      {pickerNode}
      {activeEffortHandler && activeOfferedEfforts.length >= 2 ? (
        <UnifiedEffortQuickToggle
          effort={
            activeEffortValue ??
            parseReasoningEffort(selected?.default_reasoning_effort) ??
            "medium"
          }
          automatic={engine === "codebuddy" && !buddyPreferences.effort}
          disabled={pending}
          onCycle={() =>
            activeEffortHandler(
              nextReasoningEffort(activeEffortValue, activeOfferedEfforts),
            )
          }
        />
      ) : null}
    </div>
  );
}
