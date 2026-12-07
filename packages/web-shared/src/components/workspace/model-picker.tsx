import { apiGet } from "@/core/api/request";
import { openCustomModelSetup } from "@/core/models/setup";
import { supportedReasoningEfforts } from "@/core/models/execution-capabilities";
import {
  ChevronDownIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/core/i18n/hooks";
import { coderEngineCopy } from "@/core/i18n/locales/coder-engine";
import { modelSelectorUxCopy } from "@/core/i18n/locales/model-selector-ux";
import type { Translations } from "@/core/i18n/locales/types";
import type { ReasoningEffort } from "@/core/threads";
import { cn } from "@/lib/utils";
import { moveTabFocusWithin } from "@/lib/menu-tab-focus";

import {
  contextSelectionValue,
  contextWindowTokens,
  deduplicatePickerModels,
  filterPickerModelsByTerms,
  formatContextWindow,
  isFreePickerModel,
  modelFamilyKey,
  modelMatchesValue,
  partitionModelReleases,
  resolveEffectiveEffort,
  selectionValue,
  uniquePickerModels,
  type PickerModel,
} from "./model-picker-selection";

// Kept as a re-export: ChatComposer / coder-engine-control import these from
// this module, and moving the implementation must not move the import site.
export type { PickerModel } from "./model-picker-selection";
export { isFreePickerModel, partitionModelReleases } from "./model-picker-selection";


export function ModelContextSetting({
  models,
  selected,
  value,
  disabled,
  onChange,
  className,
}: {
  models: PickerModel[];
  selected: PickerModel | undefined;
  value?: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const options = useMemo(() => {
    if (!selected) return [];
    const family = modelFamilyKey(selected);
    const seen = new Set<string>();
    return models
      .filter((model) => modelFamilyKey(model) === family)
      .filter((model) => {
        const key = contextSelectionValue(model);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort(
        (left, right) => contextWindowTokens(left) - contextWindowTokens(right),
      );
  }, [models, selected]);

  // This is a quick *choice*, not a model-spec readout. Keep the existing
  // picker unchanged for models that only expose one context window.
  if (!selected || selected.unavailable) return null;
  if (options.length < 2) {
    const tokens = Number(selected.context_window);
    return <section data-testid="model-context-setting" className={cn("flex items-center justify-between gap-2 text-ui", className)}>
      <span className="text-muted-foreground">{t.modelPicker.contextLength}</span>
      <span>{Number.isFinite(tokens) && tokens > 0 ? `${formatContextWindow(tokens)}${selected.context_source === "official_api" ? "（官方 API 上限）" : selected.context_source === "engine_input" ? "（输入上限）" : ""}` : "由引擎管理（未上报上限）"}</span>
    </section>;
  }

  const current =
    options.find((model) => modelMatchesValue(model, value)) ??
    options.find(
      (model) => model.context_profile === selected.context_profile,
    ) ??
    options[0]!;
  const currentTokens = contextWindowTokens(current);
  return (
    <section
      data-testid="model-context-setting"
      className={cn("space-y-1", className)}
    >
      <div className="flex items-center justify-between gap-2 text-ui">
        <span className="font-medium text-muted-foreground/80">
          {t.modelPicker.contextLength}
        </span>
        <span className="tabular-nums text-foreground/80">
          {formatContextWindow(currentTokens)}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label={t.modelPicker.contextLength}
        className="grid gap-0.5 rounded-md bg-muted/40 p-0.5"
        style={{
          gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
        }}
      >
        {options.map((model) => {
          const optionValue = contextSelectionValue(model);
          const optionTokens = contextWindowTokens(model);
          const optionExpanded = model.context_profile === "1m";
          const optionSelected = model === current;
          const profileLabel = optionExpanded
            ? t.modelPicker.contextMax
            : t.modelPicker.contextStandard;
          const formatted = formatContextWindow(optionTokens);
          return (
            <button
              key={optionValue}
              type="button"
              role="radio"
              aria-label={`${profileLabel} · ${formatted}`}
              aria-checked={optionSelected}
              disabled={disabled}
              onClick={(event) => {
                event.preventDefault();
                if (!optionSelected) onChange(optionValue);
              }}
              className={cn(
                "flex h-7 min-w-0 items-center justify-center gap-1 rounded px-1.5 text-ui transition-colors",
                optionSelected
                  ? "bg-background text-foreground shadow-[var(--shadow-xs)]"
                  : "text-muted-foreground hover:text-foreground",
                "disabled:cursor-not-allowed disabled:opacity-45",
              )}
            >
              <span className="truncate">{profileLabel}</span>
              <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                {formatted}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

interface BuiltInMeta {
  key: string;
  displayName: string;
  id: string;
  multiplier: string;
  recommended: boolean;
}

/**
 * Echo Mix — the built-in mixture-of-agents virtual model. Surfaces in the
 * model list when the backend advertises ``echo-mix`` via /api/llm-models.
 */
const MIX_META: BuiltInMeta = {
  key: "echo-mix",
  id: "echo-mix",
  displayName: "mix",
  multiplier: "Mix",
  recommended: true,
};

export function reasoningEffortLabel(
  effort: ReasoningEffort,
  t: Translations,
): string {
  switch (effort) {
    case "off":
      return t.inputBox.reasoningEffortOff;
    case "minimal":
      return t.inputBox.reasoningEffortMinimal;
    case "low":
      return t.inputBox.reasoningEffortLow;
    case "medium":
      return t.inputBox.reasoningEffortMedium;
    case "high":
      return t.inputBox.reasoningEffortHigh;
    case "xhigh":
      return t.inputBox.reasoningEffortXHigh;
    case "ultra": return "Ultra";
    case "max":
      return t.inputBox.reasoningEffortMax;
  }
}

function ReasoningEffortSetting({
  automatic = false,
  value,
  disabled,
  efforts,
  onChange,
}: {
  value?: ReasoningEffort;
  disabled?: boolean;
  automatic?: boolean;
  efforts?: ReasoningEffort[] | null;
  onChange: (effort: ReasoningEffort) => void;
}) {
  const { t } = useI18n();
  const rawCurrent = value ?? "medium";
  const offered = supportedReasoningEfforts({ reasoning_efforts: efforts });
  if (offered.length === 0) return null;
  const effective = resolveEffectiveEffort(rawCurrent, offered);
  const mapped = effective !== rawCurrent;
  const title = t.inputBox.reasoningEffort;

  return (
    <div className="mx-1 mt-1 border-t border-border-default pt-1">
      <div className="mb-0.5 flex items-center justify-between px-1">
        <span className="text-ui font-medium text-muted-foreground">
          {title}
        </span>
        <span className="text-ui text-muted-foreground">
          {t.inputBox.reasoningEffortCurrent(
            automatic ? "跟随引擎" : reasoningEffortLabel(effective, t),
          )}
        </span>
      </div>
      {!automatic && mapped && (
        <div className="mb-1 px-1 text-xs text-muted-foreground">
          {t.inputBox.reasoningEffortMapped(
            reasoningEffortLabel(rawCurrent, t),
            reasoningEffortLabel(effective, t),
          )}
        </div>
      )}
      <div
        role="radiogroup"
        aria-label={title}
        className="grid gap-0.5 rounded-md bg-muted/35 p-0.5"
        style={{
          gridTemplateColumns: `repeat(${offered.length}, minmax(0, 1fr))`,
        }}
      >
        {offered.map((effort) => {
          const selected = !automatic && effort === effective;
          return (
            <button
              key={effort}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={(event) => {
                event.preventDefault();
                onChange(effort);
              }}
              className={cn(
                "h-5 rounded-md px-1 text-ui transition-colors",
                selected
                  ? "bg-background text-foreground shadow-[var(--shadow-xs)]"
                  : "text-muted-foreground hover:text-foreground",
                "disabled:cursor-not-allowed disabled:opacity-45",
              )}
            >
              {reasoningEffortLabel(effort, t)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Single row in the list. The primary action and any trailing action are
 * sibling buttons so each option remains valid, independently focusable HTML.
 * `right` is reserved for passive content that belongs to the primary action.
 */
function PickerRow({
  label,
  right,
  trailingAction,
  badge,
  selected,
  disabled,
  onSelect,
}: {
  label: ReactNode;
  right?: ReactNode;
  trailingAction?: ReactNode;
  badge?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      className={cn(
        // Match sidebar NavRow language: h-8, opacity-based emphasis,
        // monochrome. No color accent — selection reads via opacity and
        // a 2px leading bar the way active nav items do.
        "group/row relative flex h-7 w-full items-stretch rounded-md text-ui opacity-75 transition-[opacity,background-color]",
        "hover:bg-muted/40 hover:opacity-100 focus-within:bg-muted/40 focus-within:opacity-100",
        disabled &&
          "cursor-not-allowed opacity-35 hover:opacity-35 hover:bg-transparent",
        selected &&
          !disabled &&
          "opacity-100 bg-[color:color-mix(in_oklab,var(--sidebar-accent)_55%,transparent)] before:absolute before:left-0 before:top-1 before:bottom-1 before:w-[2px] before:rounded-r before:bg-primary/70",
      )}
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-left",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
          trailingAction && "rounded-r-none pr-1",
          disabled && "cursor-not-allowed",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
          <span className="truncate">{label}</span>
          {badge}
        </span>
        {right !== undefined && (
          <span className="shrink-0 text-ui tabular-nums text-muted-foreground transition-colors group-hover/row:text-muted-foreground">
            {right}
          </span>
        )}
      </button>
      {trailingAction}
    </div>
  );
}

export interface ModelPickerRowState {
  searching: boolean;
  recent: boolean;
}

export interface ModelPickerProps {
  models: PickerModel[];
  searchModels?: PickerModel[];
  searchPlaceholder?: string;
  recentModels?: PickerModel[];
  value?: string | null;
  onChange: (name: string) => void;
  reasoningEffort?: ReasoningEffort;
  reasoningEffortAutomatic?: boolean;
  reasoningEffortDisabled?: boolean;
  onReasoningEffortChange?: (effort: ReasoningEffort) => void;
  /** Render prop for a custom trigger. */
  renderTrigger?: (selected: PickerModel | undefined) => ReactNode;
  renderRowRight?: (model: PickerModel, state: ModelPickerRowState) => ReactNode;
  showSettingsLink?: boolean;
  showSources?: boolean;
  showAutoOption?: boolean;
  panelClassName?: string;
  footer?: ReactNode;
  header?: ReactNode;
  emptyMessage?: ReactNode;
  disabled?: boolean;
  engineSource?: "opencode";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function ModelPicker({
  models,
  searchModels,
  searchPlaceholder,
  recentModels,
  value,
  onChange,
  reasoningEffort,
  reasoningEffortAutomatic,
  reasoningEffortDisabled,
  onReasoningEffortChange,
  renderTrigger,
  renderRowRight,
  showSettingsLink = true,
  showSources = false,
  showAutoOption = true,
  panelClassName,
  footer,
  header,
  emptyMessage,
  disabled,
  engineSource,
  open: controlledOpen,
  onOpenChange,
}: ModelPickerProps) {
  const { t, locale } = useI18n();
  const ux = modelSelectorUxCopy(locale);
  const [showOlder, setShowOlder] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const searchCopy = {
    "zh-CN": ["搜索模型或提供商", "没有匹配的模型"],
    "ja-JP": ["モデルやプロバイダーを検索", "一致するモデルがありません"],
    "ko-KR": ["모델 또는 제공업체 검색", "일치하는 모델이 없습니다"],
    "en-US": ["Search models or providers", "No matching models"],
  }[locale];
  const searchPlaceholderText = searchPlaceholder ?? searchCopy[0];
  const [openCodeSource, setOpenCodeSource] = useState<
    "opencode-zen" | "opencode-go" | "custom"
  >(() =>
    models.some(
      (m) => m.entry_id === "opencode-go" && modelMatchesValue(m, value),
    )
      ? "opencode-go"
      : "opencode-zen",
  );
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const [nativeEfforts, setNativeEfforts] = useState<{model: string; efforts: string[]} | null>(null);
  useEffect(() => {
    if (!open || engineSource !== "opencode" || !value) return;
    const controller = new AbortController();
    setNativeEfforts(null);
    void apiGet("/api/opencode/reasoning-variants", {
      query: { model: value },
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        const raw =
          typeof data === "object" && data !== null
            ? Reflect.get(data, "reasoning_efforts")
            : undefined;
        const efforts = Array.isArray(raw)
          ? raw.filter((item): item is string => typeof item === "string")
          : [];
        setNativeEfforts({ model: value, efforts });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [open, engineSource, value]);
  const setOpen = (nextOpen: boolean) => {
    if (!nextOpen) setQuery("");
    (onOpenChange ?? setUncontrolledOpen)(nextOpen);
  };

  // "auto" is a UI-only sentinel — the backend reads it as "let the
  // ModelRouter middleware pick per-task". We resolve it to a synthetic
  // PickerModel so the trigger + highlighted row can render a label.
  const isAutoMode = (value ?? "").trim().toLowerCase() === "auto";
  const selected = useMemo(() => {
    if (isAutoMode) {
      return {
        name: "auto",
        display_name: t.modelPicker.autoModelLabel,
        description: t.modelPicker.autoModelDescription,
      };
    }
    if (value) {
      const matched = models.find(
        (m) =>
          m.name === value ||
          m.model === value ||
          ("id" in m && m.id === value) ||
          m.entry_id === value ||
          m.selection_id === value,
      );
      // A stored selection the current catalog no longer advertises (a
      // removed/renamed custom model, or the list still loading) must stay
      // visible as-is — silently snapping to the first row (Mix) would make
      // the picker lie about what the thread actually uses after a reload.
      return (
        matched ?? {
          name: value,
          display_name: value,
          unavailable: true,
        }
      );
    }
    return models[0];
  }, [
    isAutoMode,
    value,
    models,
    t.modelPicker.autoModelLabel,
    t.modelPicker.autoModelDescription,
  ]);

  const builtInMetas = useMemo(() => {
    // Surface the built-in Mix model only when the
    // backend actually advertises it (via /api/llm-models).
    const hasMix = models.some(
      (m) => m.name === MIX_META.id || m.model === MIX_META.id,
    );
    return hasMix ? [MIX_META] : [];
  }, [models]);

  const selectedMeta = useMemo(() => {
    if (!selected) return null;
    return (
      builtInMetas.find(
        (meta) =>
          meta.id === selected.name ||
          meta.id === selected.model ||
          meta.displayName === selected.display_name,
      ) ?? null
    );
  }, [builtInMetas, selected]);

  /**
   * One flat list, in the order the backend returned.
   *
   * The dropdown used to split Official / Custom across tabs. With a handful
   * of configured endpoints that cost two clicks to reach a neighbouring
   * model and hid the selected row behind whichever tab opened by default.
   * Unconfigured rows are dropped here rather than rendered grey —
   * they are a settings concern, and a column of unclickable placeholders is
   * the bulk of what made this panel feel heavy.
   *
   * ``::1m`` variants are folded into the selected model's context-length
   * control, so one model still occupies one line without hiding Max mode.
   */
  const flatEntries = useMemo(
    () =>
      deduplicatePickerModels(models)
        .filter(
          (model) =>
            !engineSource ||
            (openCodeSource === "custom"
              ? Boolean(
                  model.entry_id &&
                  !["opencode-zen", "opencode-go"].includes(model.entry_id),
                )
              : model.entry_id === openCodeSource),
        )
        .sort((a, b) =>
          engineSource && openCodeSource !== "custom"
            ? Number(isFreePickerModel(b)) - Number(isFreePickerModel(a))
            : 0,
        ),
    [models, engineSource, openCodeSource],
  );

  const releaseGroups = useMemo(
    () =>
      engineSource && openCodeSource === "custom"
        ? { current: flatEntries, older: [] }
        : partitionModelReleases(flatEntries, value),
    [flatEntries, value, engineSource, openCodeSource],
  );
  const searchableModels = useMemo(
    () => (searchModels ? deduplicatePickerModels(searchModels) : flatEntries),
    [searchModels, flatEntries],
  );
  const searchTerms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searchResults = searchTerms.length
    ? filterPickerModelsByTerms(searchableModels, searchTerms)
    : null;
  const visibleRecentModels = useMemo(
    () => (recentModels?.length ? uniquePickerModels(recentModels) : []),
    [recentModels],
  );
  const recentKeys = useMemo(
    () => new Set(visibleRecentModels.map(selectionValue)),
    [visibleRecentModels],
  );
  const currentReleaseModels = useMemo(
    () => releaseGroups.current.filter((m) => !recentKeys.has(selectionValue(m))),
    [releaseGroups, recentKeys],
  );
  const olderReleaseModels = useMemo(
    () => releaseGroups.older.filter((m) => !recentKeys.has(selectionValue(m))),
    [releaseGroups, recentKeys],
  );
  const handleSelect = (name: string) => {
    onChange(name);
    setOpen(false);
  };

  // Clean up model name: remove trailing question marks and whitespace
  const cleanModelName = (name: string | undefined | null): string => {
    if (!name) return "";
    return name.replace(/\?+$/, "").trim();
  };

  // The trigger keeps the Auto sparkles + label + chevron (the
  // model-name + multiplier header and the in-list Auto row were the
  // red-box duplicates that got removed). The Auto toggle now lives
  // exclusively on the Auto row at the top of the dropdown panel
  // — one control, one backing state, two visible surfaces.
  const selectedDisplayLabel = isAutoMode
    ? t.modelPicker.autoModelLabel
    : cleanModelName(selectedMeta?.displayName) ||
      cleanModelName(selected?.display_name) ||
      cleanModelName(selected?.name) ||
      t.modelPicker.selectModel;
  const selectedIsFree = isFreePickerModel(selected);

  const renderModelRow = (
    m: PickerModel,
    state: ModelPickerRowState = { searching: false, recent: false },
  ) => {
    // selection_id identifies endpoint + upstream variant +
    // context profile. Legacy catalogs fall back to entry/name.
    const selectKey = selectionValue(m);
    const rowKey = `${state.recent ? "recent:" : state.searching ? "search:" : ""}${selectKey}`;
    const selectedFamily =
      !isAutoMode && selected && modelFamilyKey(m) === modelFamilyKey(selected);
    const defaultRight =
      engineSource &&
      ["opencode-zen", "opencode-go"].includes(m.entry_id || "") ? (
        <span aria-hidden="true" className="text-muted-foreground">
          {m.entry_id === "opencode-go" ? "Go" : "Zen"}
        </span>
      ) : showSources ? (
        <span className="max-w-28 truncate text-xs text-muted-foreground">
          {m.source_display_name}
        </span>
      ) : undefined;
    return (
      <PickerRow
        key={rowKey}
        label={
          <span className={cn(isFreePickerModel(m) && "text-core")}>
            {m.display_name || m.name}
          </span>
        }
        selected={Boolean(selectedFamily)}
        right={renderRowRight ? renderRowRight(m, state) : defaultRight}
        onSelect={() => handleSelect(selectKey)}
      />
    );
  };

  const triggerButton = (
    <button
      type="button"
      data-testid="model-picker-trigger"
      className={cn(
        "inline-flex h-[42px] min-w-0 items-center gap-1 rounded-lg border border-transparent sm:h-8",
        "bg-transparent px-1.5 py-1 text-ui text-muted-foreground transition outline-none",
        "hover:border-border-default hover:bg-muted/60 hover:text-foreground",
        "data-[state=open]:bg-muted data-[state=open]:text-foreground",
        "focus-visible:ring-2 focus-visible:ring-ring/50",
      )}
      aria-label={t.modelPicker.selectModel}
      disabled={disabled}
      title={
        selectedIsFree
          ? `${selectedDisplayLabel} · ${t.modelPicker.freeBadge}`
          : `${selectedDisplayLabel}${selected?.entry_id === "opencode-go" ? " · Go" : ""}`
      }
    >
      {isAutoMode && <SparklesIcon className="size-3 shrink-0 text-primary" />}
      <span className={cn("max-w-28 truncate", selectedIsFree && "text-core")}>
        {selectedDisplayLabel}
      </span>
      {selected?.entry_id === "opencode-go" && (
        <span className="text-xs text-muted-foreground">Go</span>
      )}
      {selectedIsFree ? (
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium leading-none text-core">
          <span className="size-1.5 rounded-full bg-core" aria-hidden="true" />
        </span>
      ) : null}
      <ChevronDownIcon className="size-3 opacity-60" />
    </button>
  );

  // Default trigger composition: the trigger button alone is
  // wrapped by DropdownMenuTrigger asChild. The Auto switch used
  // to sit to the left of the trigger, but it duplicates the Auto
  // row at the top of the dropdown panel — same backing state, same
  // "auto" sentinel — so the inline switch is redundant and removed.
  const defaultTriggerContainer = (
    <DropdownMenuTrigger asChild>{triggerButton}</DropdownMenuTrigger>
  );

  const recentSection =
    visibleRecentModels.length > 0 ? (
      <div
        className={
          flatEntries.length === 0
            ? "mt-1 border-t border-border-subtle pt-1"
            : "mb-1 border-b border-border-subtle pb-1"
        }
      >
        <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
          {ux.recentModels}
        </div>
        {visibleRecentModels.map((model) =>
          renderModelRow(model, { searching: false, recent: true }),
        )}
      </div>
    ) : null;

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(nextOpen) => {
        if (
          nextOpen &&
          ["opencode-zen", "opencode-go"].includes(selected?.entry_id || "")
        ) {
          setOpenCodeSource(
            selected!.entry_id as "opencode-zen" | "opencode-go",
          );
        } else if (nextOpen && selected?.entry_id) {
          setOpenCodeSource("custom");
        }
        setOpen(nextOpen);
      }}
    >
      {renderTrigger ? (
        <DropdownMenuTrigger asChild>
          {renderTrigger(selected)}
        </DropdownMenuTrigger>
      ) : (
        defaultTriggerContainer
      )}
      <DropdownMenuContent
        data-testid="model-picker-menu"
        align="end"
        side="top"
        sideOffset={6}
        className={cn(
          "max-w-[calc(100vw-1.5rem)] p-1.5",
          showSources ? "w-80" : "w-72",
          panelClassName,
        )}
        onKeyDown={moveTabFocusWithin}
        onFocus={(event) => {
          if (event.target === event.currentTarget) searchRef.current?.focus();
        }}
      >
        <div className="mb-1 flex items-center gap-2 border-b border-border-subtle px-2 py-2">
          <SearchIcon
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            ref={searchRef}
            // See settings-dialog: a bare text input invites the browser's
            // password manager to auto-fill the saved account, which would
            // then filter the model list by the user's own account name.
            type="search"
            name="echo-model-search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={query}
            aria-label={searchPlaceholderText}
            placeholder={searchPlaceholderText}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing)
                return;
              event.stopPropagation();
              if (
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              )
                return;
              if (event.key === "ArrowDown") {
                event.preventDefault();
                resultsRef.current
                  ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
                  ?.focus();
              }
              if (event.key === "Enter") {
                event.preventDefault();
                if (searchResults && searchResults.length > 0) {
                  handleSelect(selectionValue(searchResults[0]!));
                }
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-ui-caption outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
          />
        </div>
        {header}
        {engineSource && (
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/45 p-0.5">
            {(["custom", "opencode-zen"] as const).map((source) => (
              <button
                type="button"
                key={source}
                aria-pressed={
                  (openCodeSource === "custom") === (source === "custom")
                }
                onClick={() => {
                  setOpenCodeSource(source);
                  setShowOlder(false);
                }}
                className={cn(
                  "h-7 rounded-md text-xs",
                  (openCodeSource === "custom") === (source === "custom")
                    ? "bg-background font-medium shadow-sm"
                    : "text-muted-foreground",
                )}
              >
                {source === "custom" ? t.modelPicker.tabCustom : "OpenCode"}
              </button>
            ))}
          </div>
        )}
        {engineSource && openCodeSource !== "custom" && (
          <div className="my-1 flex gap-1 px-1" aria-label={coderEngineCopy(locale).opencodeService}>
            {(["opencode-zen", "opencode-go"] as const).map((source) => (
              <button
                key={source}
                type="button"
                aria-pressed={openCodeSource === source}
                onClick={() => {
                  setOpenCodeSource(source);
                  setShowOlder(false);
                }}
                className={cn(
                  "h-7 flex-1 rounded-md text-xs",
                  openCodeSource === source
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/50",
                )}
              >
                {source === "opencode-zen" ? "Zen" : "Go"}
              </button>
            ))}
          </div>
        )}
        {/* Echo routing is not a concrete OpenCode provider model. */}
        {!engineSource && showAutoOption && (
          <div className="p-1 pb-0">
            <PickerRow
              label={
                <span className="inline-flex items-center gap-1.5">
                  <SparklesIcon className="size-3 shrink-0 text-info" />
                  {t.modelPicker.autoModelLabel}
                </span>
              }
              right={
                <span className="rounded border border-info/40 px-1 py-0 text-ui text-info">
                  {t.modelPicker.autoModelBadge}
                </span>
              }
              selected={isAutoMode}
              onSelect={() => handleSelect("auto")}
            />
          </div>
        )}

        {onReasoningEffortChange && (
          <ReasoningEffortSetting
            automatic={reasoningEffortAutomatic}
            value={reasoningEffort}
            disabled={reasoningEffortDisabled}
            efforts={engineSource === "opencode"
              ? supportedReasoningEfforts({reasoning_efforts: nativeEfforts && nativeEfforts.model === value ? nativeEfforts.efforts : []})
              : supportedReasoningEfforts(selected)}
            onChange={onReasoningEffortChange}
          />
        )}
        {!engineSource && (
          <ModelContextSetting
            models={models}
            selected={selected}
            value={value}
            disabled={reasoningEffortDisabled}
            onChange={onChange}
            className="mx-1 mt-1 border-t border-border-default px-0.5 pt-1"
          />
        )}

        <div className="p-1 pt-0.5">
          <div
            ref={resultsRef}
            className="flex max-h-60 flex-col gap-0.5 overflow-y-auto"
          >
            {searchResults ? (
              searchResults.length ? (
                <>
                  {searchModels && (
                    <div className="px-2 py-1 text-xs text-muted-foreground">
                      {ux.searchMatchesAcrossEngines(searchResults.length)}
                    </div>
                  )}
                  {searchResults.map((m) =>
                    renderModelRow(m, { searching: true, recent: false }),
                  )}
                </>
              ) : (
                <div
                  role="status"
                  className="px-2 py-4 text-center text-ui text-muted-foreground"
                >
                  {ux.searchNoResults}
                </div>
              )
            ) : flatEntries.length === 0 ? (
              <>
                <div className="px-2 py-4 text-center text-ui text-muted-foreground">
                  {emptyMessage ?? (!engineSource
                    ? t.modelPicker.noCustomModels
                    : openCodeSource === "custom"
                      ? t.modelPicker.noCustomModels
                      : openCodeSource === "opencode-go"
                        ? t.modelPicker.openCodeGoEmpty
                        : t.modelPicker.openCodeZenEmpty)}
                  {engineSource && openCodeSource !== "custom" && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        // Zen and Go connections live in Settings → Models.
                        window.dispatchEvent(
                          new CustomEvent("echo:open-settings", {
                            detail: { tab: "models" },
                          }),
                        );
                      }}
                      className="mt-2 block w-full rounded-md px-2 py-1.5 text-ui text-foreground hover:bg-accent"
                    >
                      {t.modelPicker.connectOpenCode}
                    </button>
                  )}
                </div>
                {recentSection}
              </>
            ) : (
              <>
                {recentSection}
                {currentReleaseModels.map((m) =>
                  renderModelRow(m, { searching: false, recent: false }),
                )}
                {olderReleaseModels.length > 0 && (
                  <>
                    <button
                      type="button"
                      aria-expanded={showOlder}
                      onClick={() => setShowOlder((v) => !v)}
                      className="mt-1 flex w-full items-center justify-between rounded-md border-t border-border-subtle px-2 py-2 text-xs text-muted-foreground hover:bg-muted/60"
                    >
                      <span>
                        {ux.olderModels} · {olderReleaseModels.length}
                      </span>
                      <ChevronDownIcon
                        className={cn(
                          "size-3 transition-transform",
                          showOlder && "rotate-180",
                        )}
                      />
                    </button>
                    {showOlder &&
                      olderReleaseModels.map((m) =>
                        renderModelRow(m, { searching: false, recent: false }),
                      )}
                  </>
                )}
              </>
            )}
          </div>
          {showSettingsLink && (
            <div className="mt-1.5 border-t pt-1.5">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openCustomModelSetup();
                }}
                className={cn(
                  "flex w-full items-center justify-center gap-1.5 rounded-md",
                  "px-2 py-1.5 text-ui text-muted-foreground transition",
                  "hover:bg-accent hover:text-foreground",
                )}
              >
                <PlusIcon className="size-3.5" />
                {coderEngineCopy(locale).addCustomModel}
              </button>
            </div>
          )}
          {footer}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
