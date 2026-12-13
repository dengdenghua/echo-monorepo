import {
  BrainIcon,
  ChevronDownIcon,
  Loader2Icon,
  RefreshCwIcon,
} from "lucide-react";
import type { ComponentPropsWithRef } from "react";

import { engineMegabytes, type EngineStatus } from "@/core/engines/api";
import { engineNeedsInstall, engineStatusLine } from "@/core/engines/status-line";
import { useI18n } from "@/core/i18n/hooks";
import { engineStoreCopy } from "@/core/i18n/locales/engine-store";
import { modelSelectorUxCopy } from "@/core/i18n/locales/model-selector-ux";
import type { ReasoningEffort } from "@/core/threads";
import { supportedReasoningEfforts } from "@/core/models/execution-capabilities";
import { cn } from "@/lib/utils";

import { EngineBrandIcon } from "./execution-engine-picker";
import { reasoningEffortLabel } from "./model-picker";
import {
  formatContextWindow,
  isFreePickerModel,
  type PickerModel,
} from "./model-picker-selection";
import { isModelEngine, type ModelEngine } from "./unified-model-catalog";

export const ENGINE_ORDER = [
  "codebuddy",
  "antigravity",
  "dsh",
  "acp",
  "codex",
  "opencode",
] as const;

export const PRIMARY_UNIFIED_ENGINES: ReadonlySet<ModelEngine> = new Set([
  "codebuddy",
  "antigravity",
  "codex",
  "echo",
]);

export type VisibleModelEngine = (typeof ENGINE_ORDER)[number];

export function filterVisibleEngineTabs(
  engines: readonly ModelEngine[],
  {
    activeEngine,
    sourceFilter,
    summaries,
  }: {
    activeEngine: ModelEngine;
    sourceFilter: ModelEngine;
    summaries: Record<ModelEngine, EngineTabSummary>;
  },
): ModelEngine[] {
  return engines.filter((source) => {
    if (
      PRIMARY_UNIFIED_ENGINES.has(source) ||
      source === activeEngine ||
      source === sourceFilter
    ) {
      return true;
    }
    const summary = summaries[source];
    if (summary.count > 0) return true;
    const storeEngine = summary.storeEngine;
    return Boolean(
      storeEngine &&
        (storeEngine.state !== "not_installed" ||
          storeEngine.job?.state === "failed"),
    );
  });
}

export function engineTabLabel(engine: ModelEngine): string {
  switch (engine) {
    case "codebuddy":
      return "CodeBuddy";
    case "antigravity":
      return "AGY";
    case "dsh":
      return "DSH";
    case "acp":
      return "ACP";
    case "codex":
      return "Codex";
    case "opencode":
      return "OpenCode";
    default:
      return "Echo";
  }
}

export interface EngineTabSummary {
  count: number;
  loading: boolean;
  error: boolean;
  storeEngine?: EngineStatus;
}

export function UnifiedEngineTabs({
  activeEngine,
  sourceFilter,
  engines = ENGINE_ORDER,
  onSelectSource,
  summaries,
}: {
  activeEngine: ModelEngine;
  sourceFilter: ModelEngine;
  engines?: readonly ModelEngine[];
  onSelectSource: (source: ModelEngine) => void;
  summaries: Record<ModelEngine, EngineTabSummary>;
}) {
  const { locale } = useI18n();
  const ux = modelSelectorUxCopy(locale);

  const visibleTabs = filterVisibleEngineTabs(engines, {
    activeEngine,
    sourceFilter,
    summaries,
  });

  return (
    <div
      className="mb-1 flex items-center justify-between gap-0.5 overflow-x-auto border-b border-border-subtle px-0.5 [&::-webkit-scrollbar]:hidden"
    >
      {visibleTabs.map((source) => {
        const summary = summaries[source];
        const installing =
          summary.storeEngine?.state === "installing" ||
          summary.storeEngine?.state === "pending_activation";
        const notInstalled = engineNeedsInstall(summary.storeEngine);
        const ready = !summary.error && summary.count > 0;
        const statusLabel = installing
          ? ux.engineStatusInstalling
          : summary.loading
            ? ""
            : ready
              ? ux.engineStatusReady
              : notInstalled
                ? ux.engineStatusNotInstalled
                : ux.engineStatusNeedsSetup;
        const dotClass = installing
          ? "bg-primary animate-pulse"
          : summary.loading
            ? "bg-muted-foreground opacity-60 animate-pulse"
            : ready
              ? "bg-emerald-500"
              : "bg-amber-500";
        const tabName = engineTabLabel(source);
        const titleParts = [
          source === "antigravity"
            ? "Antigravity CLI (AGY)"
            : source === "dsh"
              ? "DeepSeek Harness (DSH)"
              : source === "acp"
                ? "Custom ACP"
                : tabName,
        ];
        if (statusLabel) titleParts.push(statusLabel);
        if (summary.count > 0) {
          titleParts.push(ux.modelCountSummary(summary.count));
        }

        return (
          <button
            key={source}
            type="button"
            aria-pressed={sourceFilter === source}
            title={titleParts.join(" · ")}
            onClick={() => onSelectSource(source)}
            className={cn(
              "-mb-px inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap border-b-2 px-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              sourceFilter === source
                ? "border-primary text-foreground"
                : activeEngine === source
                  ? "border-transparent bg-muted/45 text-foreground rounded-t-md"
                  : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="relative inline-flex shrink-0" aria-hidden="true">
              <EngineBrandIcon engine={source} className="size-3.5 shrink-0" />
              <span
                className={cn(
                  "absolute -right-0.5 -top-0.5 size-1.5 rounded-full ring-1 ring-popover",
                  dotClass,
                )}
              />
            </span>
            <span>{tabName}</span>
            {sourceFilter === source && summary.count > 0 ? (
              <span
                aria-hidden="true"
                className="text-xs tabular-nums text-muted-foreground"
              >
                {summary.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function UnifiedEngineEmptyState({
  source,
  loading,
  error,
  fallbackMessage,
  storeEngine,
  installing,
  quickCustomKeyLabel,
  onUseCustomKey,
  onAddCustomKey,
  onInstall,
  onRefresh,
  onOpenSettings,
}: {
  source?: ModelEngine;
  loading: boolean;
  error: boolean;
  fallbackMessage: string;
  storeEngine?: EngineStatus;
  installing: boolean;
  quickCustomKeyLabel?: string | null;
  onUseCustomKey?: () => void;
  onAddCustomKey?: () => void;
  onInstall: (engineId: string) => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
}) {
  const { locale } = useI18n();
  const ux = modelSelectorUxCopy(locale);
  const storeCopy = engineStoreCopy(locale);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-2 py-5 text-ui text-muted-foreground">
        <Loader2Icon className="size-3.5 animate-spin" aria-hidden="true" />
        <span>{fallbackMessage}</span>
      </div>
    );
  }

  const needsInstall = engineNeedsInstall(storeEngine);
  const storeLine =
    storeEngine &&
    (storeEngine.state === "installing" ||
      storeEngine.state === "pending_activation" ||
      storeEngine.job?.state === "failed" ||
      needsInstall)
      ? engineStatusLine(storeEngine, storeCopy)
      : null;
  const mb =
    typeof storeEngine?.download_size === "number" &&
    storeEngine.download_size > 0
      ? engineMegabytes(storeEngine.download_size)
      : null;
  const hasQuickSwitch = Boolean(
    source !== "echo" && quickCustomKeyLabel && onUseCustomKey,
  );
  const primaryTaken =
    (needsInstall && storeEngine && storeEngine.state !== "installing" && !installing) ||
    hasQuickSwitch;
  const settingsCtaLabel =
    source === "echo"
      ? ux.addCustomModelCta
      : source === "acp"
        ? ux.configureAcpCta
        : ux.connectOrSignInCta;

  return (
    <div className="space-y-2.5 px-2 py-4 text-center text-ui text-muted-foreground">
      <p className="leading-relaxed">
        {storeLine && storeLine.tone !== "muted"
          ? storeLine.text
          : fallbackMessage}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {hasQuickSwitch && quickCustomKeyLabel && onUseCustomKey ? (
          <button
            type="button"
            onClick={onUseCustomKey}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {ux.useMyCustomKeyCta(quickCustomKeyLabel)}
          </button>
        ) : null}
        {needsInstall &&
        storeEngine &&
        storeEngine.state !== "installing" &&
        !installing ? (
          <button
            type="button"
            onClick={() => onInstall(storeEngine.id)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              hasQuickSwitch
                ? "border border-border text-foreground hover:bg-accent"
                : "bg-primary text-primary-foreground hover:opacity-90",
            )}
          >
            {ux.installEngineCta(mb)}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onOpenSettings}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            primaryTaken
              ? "border border-border text-foreground hover:bg-accent"
              : "bg-primary text-primary-foreground hover:opacity-90",
          )}
        >
          {settingsCtaLabel}
        </button>
        {source !== "echo" && !hasQuickSwitch && onAddCustomKey ? (
          <button
            type="button"
            onClick={onAddCustomKey}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {ux.addCustomKeyFallbackCta}
          </button>
        ) : null}
        {storeEngine?.state !== "installing" ? (
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground"
          >
            <RefreshCwIcon
              className={cn("size-3", error && "text-amber-500")}
              aria-hidden="true"
            />
            {ux.refreshStatusCta}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function UnifiedModelRowMeta({
  model,
  sourceFilter,
  searching,
  recent,
  freeBadge,
  sharedSourceLabel,
}: {
  model: PickerModel & { executionEngine?: ModelEngine };
  sourceFilter: ModelEngine;
  searching: boolean;
  recent: boolean;
  freeBadge: string;
  sharedSourceLabel: string;
}) {
  const rowEngine =
    typeof model.executionEngine === "string" && isModelEngine(model.executionEngine)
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
  const isSharedKey =
    (rowEngine === "codex" || rowEngine === "opencode") &&
    model.source_display_name === sharedSourceLabel;
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
    >
      {free ? <span className="font-medium text-core">{freeBadge}</span> : null}
      {isSharedKey ? (
        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-micro font-medium text-primary">
          {sharedSourceLabel}
        </span>
      ) : null}
      {supportsEffort ? <BrainIcon className="size-3 shrink-0" /> : null}
      {hasContext ? <span className="tabular-nums">{formatContextWindow(tokens)}</span> : null}
      {channelTag ? <span>{channelTag}</span> : null}
      {searching || recent ? (
        <span className="inline-flex items-center gap-1 rounded bg-muted/65 px-1.5 py-0.5 text-xs text-foreground">
          <EngineBrandIcon engine={rowEngine} className="size-3 shrink-0" />
          <span>{engineTabLabel(rowEngine)}</span>
        </span>
      ) : rowEngine === "echo" &&
        model.source_display_name &&
        model.source_display_name !== "Echo" ? (
        <span className="max-w-24 truncate">{model.source_display_name}</span>
      ) : null}
    </span>
  );
}

export interface UnifiedModelTriggerButtonProps
  extends Omit<ComponentPropsWithRef<"button">, "title"> {
  engine: ModelEngine;
  label: string;
  isFree?: boolean;
  loading?: boolean;
  engineReady?: boolean | null;
  sourceDisplayName?: string;
}

export function UnifiedModelTriggerButton({
  engine,
  label,
  isFree = false,
  loading = false,
  engineReady,
  sourceDisplayName,
  className,
  ...buttonProps
}: UnifiedModelTriggerButtonProps) {
  const { locale } = useI18n();
  const ux = modelSelectorUxCopy(locale);
  const engineName = engineTabLabel(engine);
  const unready = engineReady === false;
  const titleText = unready
    ? `${engineName} · ${ux.engineNotReadyTitle}`
    : `${sourceDisplayName || engineName} · ${label}`;

  return (
    <button
      type="button"
      data-testid="unified-model-trigger"
      aria-label={`${engine} · ${label}`}
      title={titleText}
      {...buttonProps}
      className={cn(
        "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg border border-transparent px-2 text-ui text-muted-foreground transition hover:bg-muted/60 hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        unready && "border-amber-500/40 bg-amber-500/5",
        className,
      )}
    >
      <span className="relative inline-flex shrink-0" aria-hidden="true">
        <EngineBrandIcon engine={engine} className="size-4 shrink-0" />
        {unready ? (
          <span
            data-testid="unified-engine-unready-dot"
            className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-amber-500 ring-1 ring-background"
          />
        ) : null}
      </span>
      <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
        {engineName}
      </span>
      <span
        aria-hidden="true"
        className="hidden shrink-0 text-xs text-muted-foreground sm:inline"
      >
        ·
      </span>
      {loading ? (
        <>
          <span
            aria-hidden="true"
            className="inline-block h-3 w-11 animate-pulse rounded bg-muted-foreground/20"
          />
          <span className="sr-only">{label}</span>
        </>
      ) : (
        <span
          className={cn(
            "max-w-32 truncate font-medium text-foreground sm:max-w-40",
            isFree && "text-core",
          )}
        >
          {label}
        </span>
      )}
      {isFree ? (
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full bg-core"
        />
      ) : null}
      <ChevronDownIcon className="size-3 shrink-0 opacity-60" aria-hidden="true" />
    </button>
  );
}

export function UnifiedEffortQuickToggle({
  effort,
  automatic = false,
  disabled = false,
  onCycle,
}: {
  effort: ReasoningEffort;
  automatic?: boolean;
  disabled?: boolean;
  onCycle: () => void;
}) {
  const { t, locale } = useI18n();
  const ux = modelSelectorUxCopy(locale);
  const displayLabel = automatic
    ? ux.reasoningFollowEngine
    : reasoningEffortLabel(effort, t);

  return (
    <button
      type="button"
      data-testid="unified-effort-quick-toggle"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onCycle();
      }}
      title={ux.reasoningQuickToggleTitle(displayLabel)}
      aria-label={`${t.inputBox.reasoningEffort}: ${displayLabel}`}
      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-muted-foreground transition hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <BrainIcon className="size-3 shrink-0" aria-hidden="true" />
      <span>{displayLabel}</span>
    </button>
  );
}
