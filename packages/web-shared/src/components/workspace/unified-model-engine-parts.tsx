import {
  BrainIcon,
  ChevronDownIcon,
  Loader2Icon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import type { ComponentPropsWithRef, ReactNode } from "react";

import { engineMegabytes, type EngineStatus } from "@/core/engines/api";
import { engineNeedsInstall, engineStatusLine } from "@/core/engines/status-line";
import { useI18n } from "@/core/i18n/hooks";
import { engineStoreCopy } from "@/core/i18n/locales/engine-store";
import { modelSelectorUxCopy } from "@/core/i18n/locales/model-selector-ux";
import { modelSourceCopy } from "@/core/i18n/locales/model-sources";
import type { CodeBuddyPreferences } from "@/core/models/codebuddy-preferences";
import type { ReasoningEffort } from "@/core/threads";
import { cn } from "@/lib/utils";

import { AutoCompactBudgetControl } from "./auto-compact-budget-control";
import { CodexContextBudget } from "./codex-context-budget";

import {
  AntigravityIcon,
  CodeBuddyIcon,
  CodexIcon,
  DshIcon,
  GeminiIcon,
  OpenCodeIcon,
} from "./execution-engine-picker";
import { reasoningEffortLabel } from "./model-picker";
import type { ModelEngine } from "./unified-model-catalog";

export const ENGINE_ORDER = [
  "codebuddy",
  "antigravity",
  "dsh",
  "codex",
  "opencode",
] as const;

export type VisibleModelEngine = (typeof ENGINE_ORDER)[number];

export function engineTabLabel(engine: ModelEngine): string {
  switch (engine) {
    case "codebuddy":
      return "CodeBuddy";
    case "antigravity":
      return "AGY";
    case "dsh":
      return "DSH";
    case "gemini":
      return "Gemini";
    case "codex":
      return "Codex";
    case "opencode":
      return "OpenCode";
    default:
      return "Echo";
  }
}

export function EngineBrandIcon({
  engine,
  className,
}: {
  engine: ModelEngine;
  className?: string;
}) {
  if (engine === "codebuddy") {
    return <CodeBuddyIcon className={className} />;
  }
  if (engine === "antigravity") {
    return <AntigravityIcon className={className} />;
  }
  if (engine === "dsh") {
    return <DshIcon className={className} />;
  }
  if (engine === "gemini") {
    return <GeminiIcon className={className} />;
  }
  if (engine === "codex") {
    return <CodexIcon className={className} />;
  }
  if (engine === "opencode") {
    return <OpenCodeIcon className={className} />;
  }
  return <SparklesIcon className={className} aria-hidden="true" />;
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

  return (
    <div
      className="mb-1 flex items-center justify-between gap-0.5 overflow-x-auto border-b border-border-subtle px-0.5 [&::-webkit-scrollbar]:hidden"
    >
      {engines.map((source) => {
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
              : source === "gemini"
                ? "Google Gemini"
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
              <EngineBrandIcon engine={source} className="size-3 shrink-0" />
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
  loading,
  error,
  fallbackMessage,
  storeEngine,
  installing,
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

  return (
    <div className="space-y-2.5 px-2 py-4 text-center text-ui text-muted-foreground">
      <p className="leading-relaxed">
        {storeLine && storeLine.tone !== "muted"
          ? storeLine.text
          : fallbackMessage}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {needsInstall &&
        storeEngine &&
        storeEngine.state !== "installing" &&
        !installing ? (
          <button
            type="button"
            onClick={() => onInstall(storeEngine.id)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {ux.installEngineCta(mb)}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onOpenSettings}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            needsInstall
              ? "border border-border text-foreground hover:bg-accent"
              : "bg-primary text-primary-foreground hover:opacity-90",
          )}
        >
          {ux.connectOrSignInCta}
        </button>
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

export interface UnifiedModelTriggerButtonProps
  extends Omit<ComponentPropsWithRef<"button">, "title"> {
  engine: ModelEngine;
  label: string;
  isFree?: boolean;
  engineReady?: boolean | null;
  sourceDisplayName?: string;
}

export function UnifiedModelTriggerButton({
  engine,
  label,
  isFree = false,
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
        "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-ui text-muted-foreground transition hover:bg-muted/60 hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        unready && "border border-amber-500/40 bg-amber-500/5",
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
      <span
        className={cn(
          "max-w-32 truncate font-medium text-foreground sm:max-w-40",
          isFree && "text-core",
        )}
      >
        {label}
      </span>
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

export function UnifiedModelFooter({
  showCodexBudget,
  wireValue,
  pending,
  showCodebuddyControls,
  codebuddyHasAutocompact,
  buddyPreferences,
  codebuddyBudgetOptions,
  onSaveBuddyPreferences,
  showPreviewHint,
  sourceFilter,
  updateTarget,
  engineActionPending,
  onUpdateEngine,
  showSaveError,
  showSourceWarn,
  showBottomManage,
  onOpenManage,
}: {
  showCodexBudget: boolean;
  wireValue: string;
  pending: boolean;
  showCodebuddyControls: boolean;
  codebuddyHasAutocompact: boolean;
  buddyPreferences: CodeBuddyPreferences;
  codebuddyBudgetOptions: readonly number[];
  onSaveBuddyPreferences: (patch: CodeBuddyPreferences) => void;
  showPreviewHint: boolean;
  sourceFilter: ModelEngine;
  updateTarget?: EngineStatus | null;
  engineActionPending: boolean;
  onUpdateEngine: (id: string) => void;
  showSaveError: boolean;
  showSourceWarn: boolean;
  showBottomManage: boolean;
  onOpenManage: () => void;
}): ReactNode {
  const { locale } = useI18n();
  const copy = modelSourceCopy(locale);
  const ux = modelSelectorUxCopy(locale);

  return (
    <div className="mt-1 border-t border-border-subtle pt-1">
      {showCodexBudget ? (
        <CodexContextBudget model={wireValue} disabled={pending} />
      ) : null}
      {showCodebuddyControls ? (
        <div className="space-y-1.5">
          {codebuddyHasAutocompact ? (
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
                    onClick={() => onSaveBuddyPreferences({ effort: undefined })}
                  >
                    {ux.reasoningResetToEngine}
                  </button>
                ) : undefined
              }
              onChange={(nextBudget) =>
                onSaveBuddyPreferences({ autocompact: nextBudget })
              }
            />
          ) : buddyPreferences.effort ? (
            <div className="space-y-1.5 px-2 py-2 text-xs">
              <button
                type="button"
                disabled={pending}
                className="text-muted-foreground underline hover:text-foreground"
                onClick={() => onSaveBuddyPreferences({ effort: undefined })}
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
            onClick={() => onUpdateEngine(updateTarget.id)}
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
