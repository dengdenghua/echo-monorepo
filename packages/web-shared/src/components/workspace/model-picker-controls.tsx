import { ChevronDownIcon } from "lucide-react";
import { useMemo, type ReactNode, type RefObject } from "react";

import { supportedReasoningEfforts } from "@/core/models/execution-capabilities";
import { useI18n } from "@/core/i18n/hooks";
import type { Locale } from "@/core/i18n";
import { coderEngineCopy } from "@/core/i18n/locales/coder-engine";
import type { Translations } from "@/core/i18n/locales/types";
import type { ReasoningEffort } from "@/core/threads";
import { cn } from "@/lib/utils";

import {
  contextSelectionValue,
  contextWindowTokens,
  formatContextWindow,
  modelFamilyKey,
  modelMatchesValue,
  resolveEffectiveEffort,
  type PickerModel,
} from "./model-picker-selection";

export interface BuiltInMeta {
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
export const MIX_META: BuiltInMeta = {
  key: "echo-mix",
  id: "echo-mix",
  displayName: "mix",
  multiplier: "Mix",
  recommended: true,
};

export interface ModelPickerRowState {
  searching: boolean;
  recent: boolean;
}

export type OpenCodeSource = "opencode-zen" | "opencode-go" | "custom";

export function cleanModelName(name: string | undefined | null): string {
  if (!name) return "";
  return name.replace(/\?+$/, "").trim();
}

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
    return (
      <section
        data-testid="model-context-setting"
        className={cn(
          "flex items-center justify-between gap-2 text-ui",
          className,
        )}
      >
        <span className="text-muted-foreground">
          {t.modelPicker.contextLength}
        </span>
        <span>
          {Number.isFinite(tokens) && tokens > 0
            ? `${formatContextWindow(tokens)}${selected.context_source === "official_api" ? "（官方 API 上限）" : selected.context_source === "engine_input" ? "（输入上限）" : ""}`
            : "由引擎管理（未上报上限）"}
        </span>
      </section>
    );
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
                  ? "bg-background text-foreground shadow-[var(--shadow-xs)] ring-1 ring-border/70 dark:bg-card dark:ring-border"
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
    case "ultra":
      return "Ultra";
    case "max":
      return t.inputBox.reasoningEffortMax;
  }
}

export function ReasoningEffortSetting({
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
                  ? "bg-background text-foreground shadow-[var(--shadow-xs)] ring-1 ring-border/70 dark:bg-card dark:ring-border"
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
export function PickerRow({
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

export function OpenCodeSourceTabs({
  locale,
  openCodeSource,
  tabCustomLabel,
  onSelectSource,
}: {
  locale: Locale;
  openCodeSource: OpenCodeSource;
  tabCustomLabel: string;
  onSelectSource: (source: OpenCodeSource) => void;
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted/45 p-0.5">
        {(["custom", "opencode-zen"] as const).map((source) => (
          <button
            type="button"
            key={source}
            aria-pressed={
              (openCodeSource === "custom") === (source === "custom")
            }
            onClick={() => onSelectSource(source)}
            className={cn(
              "h-7 rounded-md text-xs",
              (openCodeSource === "custom") === (source === "custom")
                ? "bg-background font-medium shadow-sm"
                : "text-muted-foreground",
            )}
          >
            {source === "custom" ? tabCustomLabel : "OpenCode"}
          </button>
        ))}
      </div>
      {openCodeSource !== "custom" && (
        <div
          className="my-1 flex gap-1 px-1"
          aria-label={coderEngineCopy(locale).opencodeService}
        >
          {(["opencode-zen", "opencode-go"] as const).map((source) => (
            <button
              key={source}
              type="button"
              aria-pressed={openCodeSource === source}
              onClick={() => onSelectSource(source)}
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
    </>
  );
}

export function ModelPickerList({
  resultsRef,
  searchResults,
  hasSearchModels,
  flatEntriesEmpty,
  emptyMessage,
  engineSource,
  openCodeSource,
  visibleRecentModels,
  currentReleaseModels,
  olderReleaseModels,
  showOlder,
  onToggleOlder,
  onClosePicker,
  renderModelRow,
  searchMatchesLabel,
  searchNoResultsLabel,
  recentModelsLabel,
  olderModelsLabel,
  t,
}: {
  resultsRef: RefObject<HTMLDivElement | null>;
  searchResults: PickerModel[] | null;
  hasSearchModels: boolean;
  flatEntriesEmpty: boolean;
  emptyMessage?: ReactNode;
  engineSource?: "opencode";
  openCodeSource: OpenCodeSource;
  visibleRecentModels: PickerModel[];
  currentReleaseModels: PickerModel[];
  olderReleaseModels: PickerModel[];
  showOlder: boolean;
  onToggleOlder: () => void;
  onClosePicker: () => void;
  renderModelRow: (model: PickerModel, state?: ModelPickerRowState) => ReactNode;
  searchMatchesLabel: string | null;
  searchNoResultsLabel: string;
  recentModelsLabel: string;
  olderModelsLabel: string;
  t: Translations;
}) {
  const recentSection =
    visibleRecentModels.length > 0 ? (
      <div
        className={
          flatEntriesEmpty
            ? "mt-1 border-t border-border-subtle pt-1"
            : "mb-1 border-b border-border-subtle pb-1"
        }
      >
        <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
          {recentModelsLabel}
        </div>
        {visibleRecentModels.map((model) =>
          renderModelRow(model, { searching: false, recent: true }),
        )}
      </div>
    ) : null;

  return (
    <div
      ref={resultsRef}
      className="flex max-h-60 flex-col gap-0.5 overflow-y-auto pb-1.5 scroll-pb-1.5 [mask-image:linear-gradient(to_bottom,black_calc(100%-20px),transparent)]"
    >
      {searchResults ? (
        searchResults.length ? (
          <>
            {hasSearchModels && searchMatchesLabel && (
              <div className="px-2 py-1 text-xs text-muted-foreground">
                {searchMatchesLabel}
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
            {searchNoResultsLabel}
          </div>
        )
      ) : flatEntriesEmpty ? (
        <>
          <div className="px-2 py-4 text-center text-ui text-muted-foreground">
            {emptyMessage ??
              (!engineSource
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
                  onClosePicker();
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
                onClick={onToggleOlder}
                className="mt-1 flex w-full items-center justify-between rounded-md border-t border-border-subtle px-2 py-2 text-xs text-muted-foreground hover:bg-muted/60"
              >
                <span>
                  {olderModelsLabel} · {olderReleaseModels.length}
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
  );
}

export function renderDefaultModelRowRight(
  model: PickerModel,
  engineSource: "opencode" | undefined,
  showSources: boolean,
): ReactNode {
  if (
    engineSource &&
    ["opencode-zen", "opencode-go"].includes(model.entry_id || "")
  ) {
    return (
      <span aria-hidden="true" className="text-muted-foreground">
        {model.entry_id === "opencode-go" ? "Go" : "Zen"}
      </span>
    );
  }
  if (showSources) {
    return (
      <span className="max-w-28 truncate text-xs text-muted-foreground">
        {model.source_display_name}
      </span>
    );
  }
  return undefined;
}
