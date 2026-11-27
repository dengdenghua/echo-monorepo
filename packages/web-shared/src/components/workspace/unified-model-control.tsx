import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrainIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { parseCodeBuddyModels } from "@/core/agents/codebuddy-status";
import { fetchAntigravityModels } from "@/core/agents/antigravity-status";
import { fetchDshModels } from "@/core/agents/dsh-status";
import { fetchGeminiModels, fetchGeminiStatus } from "@/core/agents/gemini-status";
import { apiGet } from "@/core/api/request";
import {
  coderQueryKeys,
  getCoderAccount,
  getCoderModelProfile,
  getCoderModels,
  updateCoderModelProfile,
} from "@/core/coder/api";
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
import { workbenchActionErrorMessage } from "@/core/workbench/workbench-permissions";
import { useAuth } from "@/providers/AuthProvider";

import { AutoCompactBudgetControl } from "./auto-compact-budget-control";
import { CodexContextBudget } from "./codex-context-budget";
import { ModelPicker, type PickerModel } from "./model-picker";
import {
  deduplicatePickerModels,
  formatContextWindow,
  isFreePickerModel,
  modelMatchesValue,
} from "./model-picker-selection";
import {
  CODEBUDDY_BUDGET_OPTIONS,
  belongsToOtherEngine,
  isModelEngine,
  nextReasoningEffort,
  openModelsSettings,
  resolveVisibleSourceTab,
  routedModel,
  routeNativeModels,
  type ModelEngine,
  type RoutedPickerModel,
} from "./unified-model-catalog";
import {
  ENGINE_ORDER,
  EngineBrandIcon,
  UnifiedEffortQuickToggle,
  UnifiedEngineEmptyState,
  UnifiedEngineTabs,
  UnifiedModelTriggerButton,
  engineTabLabel,
  type EngineTabSummary,
} from "./unified-model-engine-parts";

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
  const showCustomTab =
    includeCustomTab &&
    nativeRouted.some((item) => item.executionEngine === "echo");
  const visibleEngines: readonly ModelEngine[] = useMemo(
    () => (showCustomTab ? [...ENGINE_ORDER, "echo"] : ENGINE_ORDER),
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
  const geminiStatus = useQuery({
    enabled: (open && sourceFilter === "gemini") || engine === "gemini",
    queryKey: ["gemini-status"],
    queryFn: ({ signal }) => fetchGeminiStatus(signal),
    staleTime: 60_000,
  });
  const geminiModelsQuery = useQuery({
    enabled:
      ((open && sourceFilter === "gemini") || engine === "gemini") &&
      geminiStatus.data?.available === true,
    queryKey: ["gemini-models"],
    queryFn: ({ signal }) => fetchGeminiModels(signal),
    staleTime: 60_000,
  });
  const geminiModels = geminiStatus.data?.available
    ? geminiModelsQuery.data?.models?.length
      ? geminiModelsQuery.data.models
      : ["gemini-2.5-pro", "gemini-2.5-flash"]
    : [];
  const includeGeminiTab =
    geminiStatus.data?.available === true || engine === "gemini";
  const visibleEnginesWithGemini: readonly ModelEngine[] = useMemo(
    () =>
      includeGeminiTab
        ? showCustomTab
          ? [...ENGINE_ORDER, "gemini", "echo"]
          : [...ENGINE_ORDER, "gemini"]
        : visibleEngines,
    [includeGeminiTab, showCustomTab, visibleEngines],
  );
  const codexSignedOut =
    engine === "codex" && !account.isPending && !account.data?.account;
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

  const catalog = useMemo(() => {
    const items: RoutedPickerModel[] = [
      ...nativeRouted.map((item) =>
        engine === "opencode" &&
        item.executionEngine === "opencode" &&
        item.wireModel === wireValue &&
        (!item.reasoning_efforts || item.reasoning_efforts.length === 0) &&
        openCodeVariants.data?.length
          ? { ...item, reasoning_efforts: openCodeVariants.data }
          : item,
      ),
      ...(codebuddy.data?.models ?? []).map((id) =>
        routedModel(
          "codebuddy",
          `codebuddy/${id}`,
          {
            name: id,
            display_name: id,
            ...codebuddy.data?.model_capabilities?.[id],
            reasoning_efforts: codebuddy.data?.controls?.effort
              ? (
                  codebuddy.data.model_capabilities?.[id]?.reasoning_efforts ??
                  []
                ).filter(isReasoningEffort)
              : [],
          },
          copy.official,
        ),
      ),
      ...(antigravity.data?.models ?? []).map((id) => {
        const cap = antigravity.data?.model_capabilities?.[id];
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
      ...(dsh.data?.models ?? []).map((id) => {
        const cap = dsh.data?.model_capabilities?.[id];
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
      ...geminiModels.map((id) =>
        routedModel(
          "gemini",
          `gemini/${id}`,
          {
            name: id,
            display_name: id,
            supports_reasoning_effort: false,
          },
          "Google Gemini",
        ),
      ),
      ...(account.data?.account ? (codex.data?.models ?? []) : []).map(
        (model) =>
          routedModel(
            "codex",
            model.id,
            {
              name: model.id,
              display_name: model.display_name || model.id,
              context_window: model.context_window,
              context_source: model.context_source,
              default_reasoning_effort: model.default_reasoning_effort,
              reasoning_efforts:
                model.reasoning_efforts.filter(isReasoningEffort),
            },
            account.data?.account?.type === "apiKey"
              ? copy.api
              : copy.subscription,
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
            display_name: t.modelPicker.autoModelLabel,
            supports_reasoning_effort: false,
          },
          "Echo",
        ),
      );
    }
    if (codebuddy.data?.models.length) {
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
    if (antigravity.data?.models.length) {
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
    if (dsh.data?.models.length) {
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
    return items;
  }, [
    nativeRouted,
    showCustomTab,
    engine,
    wireValue,
    openCodeVariants.data,
    codebuddy.data,
    antigravity.data,
    dsh.data,
    geminiModels,
    account.data?.account,
    codex.data?.models,
    copy.official,
    copy.antigravityOfficial,
    copy.dshOfficial,
    copy.api,
    copy.subscription,
    copy.default,
    t.modelPicker.autoModelLabel,
  ]);

  const selected =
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
        const next = await updateCoderModelProfile({
          source: "codex_account",
          model: model.wireModel,
        });
        if (
          next.source !== "codex_account" ||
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
        source: "codex_account",
        model: selected.wireModel,
        reasoning_effort: nextEffort,
      });
      client.setQueryData(keys.profile, next);
    },
  });
  const codexLoading =
    engine === "codex" && (account.isPending || profile.isPending);
  const label = codexSignedOut
    ? ux.notSignedIn
    : codexLoading && !selected && (!wireValue || wireValue === "auto")
      ? "…"
      : selected?.display_name ||
        (wireValue && wireValue !== "auto"
          ? wireValue.replace(/^(?:codebuddy|antigravity|dsh|gemini)\//, "")
          : copy.default);
  const visibleCatalog = useMemo(
    () =>
      catalog.filter((model) =>
        visibleEnginesWithGemini.includes(model.executionEngine),
      ),
    [catalog, visibleEnginesWithGemini],
  );
  const pending = disabled || save.isPending || effort.isPending;
  const sourceModels = visibleCatalog.filter(
    (model) => model.executionEngine === sourceFilter,
  );
  const tabSummaries: Record<ModelEngine, EngineTabSummary> = {
    codebuddy: {
      count: deduplicatePickerModels(
        visibleCatalog.filter(
          (m) => m.executionEngine === "codebuddy" && m.wireModel !== "auto",
        ),
      ).length,
      loading: codebuddy.isPending || codebuddy.isFetching,
      error: codebuddy.isError,
      storeEngine: storeEngines.find((item) => item.id === "codebuddy"),
    },
    antigravity: {
      count: deduplicatePickerModels(
        visibleCatalog.filter(
          (m) => m.executionEngine === "antigravity" && m.wireModel !== "auto",
        ),
      ).length,
      loading: antigravity.isPending || antigravity.isFetching,
      error: antigravity.isError,
      storeEngine: storeEngines.find((item) => item.id === "antigravity"),
    },
    dsh: {
      count: deduplicatePickerModels(
        visibleCatalog.filter(
          (m) => m.executionEngine === "dsh" && m.wireModel !== "auto",
        ),
      ).length,
      loading: dsh.isPending || dsh.isFetching,
      error: dsh.isError,
      storeEngine: storeEngines.find((item) => item.id === "dsh"),
    },
    gemini: {
      count: deduplicatePickerModels(
        visibleCatalog.filter(
          (m) => m.executionEngine === "gemini" && m.wireModel !== "auto",
        ),
      ).length,
      loading:
        geminiStatus.isPending ||
        geminiStatus.isFetching ||
        geminiModelsQuery.isFetching,
      error: geminiStatus.isError || geminiModelsQuery.isError,
    },
    codex: {
      count: deduplicatePickerModels(
        visibleCatalog.filter(
          (m) => m.executionEngine === "codex" && m.wireModel !== "auto",
        ),
      ).length,
      loading:
        account.isPending ||
        account.isFetching ||
        Boolean(account.data?.account && (codex.isPending || codex.isFetching)),
      error: account.isError || codex.isError,
      storeEngine: storeEngines.find((item) => item.id === "codex"),
    },
    opencode: {
      count: deduplicatePickerModels(
        visibleCatalog.filter(
          (m) => m.executionEngine === "opencode" && m.wireModel !== "auto",
        ),
      ).length,
      loading: false,
      error: false,
      storeEngine: storeEngines.find((item) => item.id === "opencode"),
    },
    echo: {
      count: deduplicatePickerModels(
        visibleCatalog.filter(
          (m) => m.executionEngine === "echo" && m.wireModel !== "auto",
        ),
      ).length,
      loading: false,
      error: false,
    },
  };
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
            engine === "dsh"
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
    } else if (source === "gemini") {
      void client.invalidateQueries({ queryKey: ["gemini-status"] });
      void client.invalidateQueries({ queryKey: ["gemini-models"] });
    } else if (source === "codex") {
      void client.invalidateQueries({ queryKey: keys.account });
      void client.invalidateQueries({ queryKey: keys.models });
    }
  };

  const emptyCopy = sourceLoading
    ? copy.loading
    : sourceError
      ? copy.unavailable
      : sourceFilter === "codebuddy"
        ? copy.codebuddyEmpty
        : sourceFilter === "antigravity"
          ? copy.antigravityEmpty
          : sourceFilter === "dsh"
            ? copy.dshEmpty
            : sourceFilter === "gemini"
              ? geminiStatus.data?.reason || copy.noModels
              : sourceFilter === "codex"
                ? copy.codexEmpty
                : sourceFilter === "opencode"
                  ? copy.opencodeEmpty
                  : copy.noModels;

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
            resolveVisibleSourceTab(
              engine,
              visibleEnginesWithGemini,
              tabSummaries,
            ),
          );
        }
        setOpen(nextOpen);
      }}
      showSources
      showAutoOption={false}
      showSettingsLink={false}
      panelClassName={
        visibleEnginesWithGemini.length > 5
          ? "w-[29.5rem] max-w-[calc(100vw-1.5rem)]"
          : "w-[27.5rem] max-w-[calc(100vw-1.5rem)]"
      }
      renderRowRight={(model, { searching, recent }) => {
        const rowEngine =
          typeof model.executionEngine === "string" &&
          isModelEngine(model.executionEngine)
            ? model.executionEngine
            : sourceFilter;
        const tokens = Number(model.context_window);
        const hasContext = Number.isFinite(tokens) && tokens > 0;
        const supportsEffort = supportedReasoningEfforts(model).length > 0;
        const free = isFreePickerModel(model);
        const channelTag =
          model.entry_id === "opencode:opencode-go"
            ? "Go"
            : model.entry_id === "opencode:opencode-zen"
              ? "Zen"
              : null;
        return (
          <span
            aria-hidden="true"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
          >
            {free ? (
              <span className="font-medium text-core">
                {t.modelPicker.freeBadge}
              </span>
            ) : null}
            {supportsEffort ? <BrainIcon className="size-3 shrink-0" /> : null}
            {hasContext ? (
              <span className="tabular-nums">
                {formatContextWindow(tokens)}
              </span>
            ) : null}
            {channelTag ? <span>{channelTag}</span> : null}
            {searching || recent ? (
              <span className="inline-flex items-center gap-1 rounded bg-muted/65 px-1.5 py-0.5 text-xs text-foreground">
                <EngineBrandIcon engine={rowEngine} className="size-3 shrink-0" />
                <span>{engineTabLabel(rowEngine)}</span>
              </span>
            ) : rowEngine === "echo" &&
              model.source_display_name &&
              model.source_display_name !== "Echo" ? (
              <span className="max-w-24 truncate">
                {model.source_display_name}
              </span>
            ) : null}
          </span>
        );
      }}
      emptyMessage={
        <UnifiedEngineEmptyState
          source={sourceFilter}
          loading={sourceLoading}
          error={sourceError}
          fallbackMessage={emptyCopy}
          storeEngine={activeSummary.storeEngine}
          installing={engineAction.isPending}
          onInstall={(id) => {
            engineAction.mutate(
              { id, action: "install" },
              {
                onError: (err) => toast.error(workbenchActionErrorMessage(err)),
              },
            );
          }}
          onRefresh={() => handleRefreshSource(sourceFilter)}
          onOpenSettings={() => {
            setOpen(false);
            if (sourceFilter === "echo" || sourceFilter === "gemini") {
              openModelsSettings();
            } else {
              openEngineAccountSetup(sourceFilter);
            }
          }}
        />
      }
      disabled={pending}
      header={
        <div aria-label={copy.modelSourceLabel}>
          <UnifiedEngineTabs
            activeEngine={engine}
            sourceFilter={sourceFilter}
            engines={visibleEnginesWithGemini}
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
            isFree={isFreePickerModel(selected)}
            engineReady={codexSignedOut ? false : engineReady}
            sourceDisplayName={selected?.source_display_name ?? undefined}
            disabled={pending}
          />
        )
      }
      footer={
        hasFooter ? (
          <div className="mt-1 border-t border-border-subtle pt-1">
            {showCodexBudget ? (
              <CodexContextBudget model={wireValue} disabled={pending} />
            ) : null}
            {showCodebuddyControls ? (
              <div className="space-y-1.5">
                {codebuddy.data?.controls?.autocompact ? (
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
                          onClick={() =>
                            saveBuddyPreferences({ effort: undefined })
                          }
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
                      onClick={() =>
                        saveBuddyPreferences({ effort: undefined })
                      }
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
                  disabled={
                    updateTarget.state === "installing" ||
                    engineAction.isPending
                  }
                  onClick={() =>
                    engineAction.mutate(
                      { id: updateTarget.id, action: "update" },
                      {
                        onError: (err) =>
                          toast.error(workbenchActionErrorMessage(err)),
                      },
                    )
                  }
                  className="inline-flex h-6 shrink-0 items-center rounded border border-primary/40 bg-primary/10 px-2 text-xs font-medium text-primary transition hover:bg-primary/20 disabled:opacity-50"
                >
                  {updateTarget.state === "installing" ||
                  engineAction.isPending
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
              <p
                role="status"
                className="px-2 py-1 text-xs text-muted-foreground"
              >
                {copy.unavailable}
              </p>
            ) : null}
            {showBottomManage ? (
              <button
                type="button"
                className="w-full rounded-md px-2 py-1.5 text-ui text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => {
                  setOpen(false);
                  openModelsSettings();
                }}
              >
                {copy.manage}
              </button>
            ) : null}
          </div>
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
