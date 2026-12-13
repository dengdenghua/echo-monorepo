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
import type { ReasoningEffort } from "@/core/threads";
import { cn } from "@/lib/utils";
import { moveTabFocusWithin } from "@/lib/menu-tab-focus";

import {
  cleanModelName,
  MIX_META,
  ModelContextSetting,
  ModelPickerList,
  OpenCodeSourceTabs,
  PickerRow,
  ReasoningEffortSetting,
  reasoningEffortLabel,
  renderDefaultModelRowRight,
  type ModelPickerRowState,
  type OpenCodeSource,
} from "./model-picker-controls";
import {
  deduplicatePickerModels,
  filterPickerModelsByTerms,
  isFreePickerModel,
  modelFamilyKey,
  modelMatchesValue,
  partitionModelReleases,
  selectionValue,
  uniquePickerModels,
  type PickerModel,
} from "./model-picker-selection";

// Kept as a re-export: ChatComposer / coder-engine-control import these from
// this module, and moving the implementation must not move the import site.
export type { PickerModel } from "./model-picker-selection";
export { isFreePickerModel, partitionModelReleases } from "./model-picker-selection";
export {
  ModelContextSetting,
  reasoningEffortLabel,
  type ModelPickerRowState,
} from "./model-picker-controls";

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
  const [openCodeSource, setOpenCodeSource] = useState<OpenCodeSource>(() =>
    models.some(
      (m) => m.entry_id === "opencode-go" && modelMatchesValue(m, value),
    )
      ? "opencode-go"
      : "opencode-zen",
  );
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const [nativeEfforts, setNativeEfforts] = useState<{
    model: string;
    efforts: string[];
  } | null>(null);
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
    const defaultRight = renderDefaultModelRowRight(m, engineSource, showSources);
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
        collisionPadding={12}
        className={cn(
          "flex max-h-[min(calc(var(--radix-dropdown-menu-content-available-height)-8px),540px)] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden p-1.5",
          showSources ? "w-80" : "w-72",
          panelClassName,
        )}
        onKeyDown={moveTabFocusWithin}
        onFocus={(event) => {
          if (event.target === event.currentTarget) searchRef.current?.focus();
        }}
      >
        <div className="mb-1 flex shrink-0 items-center gap-2 border-b border-border-subtle px-2 py-2">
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
        {header ? <div className="shrink-0">{header}</div> : null}
        {engineSource && (
          <div className="shrink-0">
            <OpenCodeSourceTabs
              locale={locale}
              openCodeSource={openCodeSource}
              tabCustomLabel={t.modelPicker.tabCustom}
              onSelectSource={(source) => {
                setOpenCodeSource(source);
                setShowOlder(false);
              }}
            />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto p-1 pt-0.5">
          {/* Echo routing is not a concrete OpenCode provider model. */}
          {!engineSource && showAutoOption && (
            <div className="pb-0.5">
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
              efforts={
                engineSource === "opencode"
                  ? supportedReasoningEfforts({
                      reasoning_efforts:
                        nativeEfforts && nativeEfforts.model === value
                          ? nativeEfforts.efforts
                          : [],
                    })
                  : supportedReasoningEfforts(selected)
              }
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

          <ModelPickerList
            resultsRef={resultsRef}
            searchResults={searchResults}
            hasSearchModels={Boolean(searchModels)}
            flatEntriesEmpty={flatEntries.length === 0}
            emptyMessage={emptyMessage}
            engineSource={engineSource}
            openCodeSource={openCodeSource}
            visibleRecentModels={visibleRecentModels}
            currentReleaseModels={currentReleaseModels}
            olderReleaseModels={olderReleaseModels}
            showOlder={showOlder}
            onToggleOlder={() => setShowOlder((v) => !v)}
            onClosePicker={() => setOpen(false)}
            renderModelRow={renderModelRow}
            searchMatchesLabel={
              searchResults && searchModels
                ? ux.searchMatchesAcrossEngines(searchResults.length)
                : null
            }
            searchNoResultsLabel={ux.searchNoResults}
            recentModelsLabel={ux.recentModels}
            olderModelsLabel={ux.olderModels}
            t={t}
          />
        </div>
        {(showSettingsLink || footer) && (
          <div className="shrink-0 px-1 pb-0.5">
            {showSettingsLink && (
              <div className="mt-1 border-t pt-1">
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
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
