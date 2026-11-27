import { AlertTriangleIcon, PlusIcon, RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import type { ModelSettingsPageCopy } from "@/core/i18n/locales/model-settings";
import { cn } from "@/lib/utils";

import { SettingsSection } from "../settings-section";
import {
  customModelEntryId,
  customModelMatchesSelection,
  customModelPreferredSelection,
  type ModelConfig,
} from "./custom-models";

function isFreeModelEntry(displayName: string, modelId: string): boolean {
  return (
    displayName.includes("免费") ||
    /(?:^|[-_])free(?:$|[-_])/i.test(modelId)
  );
}

/**
 * Renders the user's connected API model configurations and a guided empty state.
 */
export function ConnectedServicesList({
  copy,
  models,
  loading,
  modelsLoadError,
  defaultModelName,
  onRetry,
  onSetDefault,
  onEdit,
  onDelete,
  onAddModel,
  onOpenSources,
}: {
  copy: ModelSettingsPageCopy;
  models: ModelConfig[];
  loading: boolean;
  modelsLoadError: boolean;
  defaultModelName: string;
  onRetry: () => void;
  onSetDefault: (selection: string) => void;
  onEdit: (modelId: string) => void;
  onDelete: (modelId: string) => void;
  onAddModel: () => void;
  onOpenSources: () => void;
}) {
  const { t } = useI18n();

  return (
    <SettingsSection
      className="scroll-mt-6"
      title={<span id="model-settings-custom">{copy.connectionsTitle}</span>}
      description={copy.connectionsSubtitle}
    >
      {loading ? (
        <div role="status" className="text-sm text-muted-foreground">
          {t.common.loading}
        </div>
      ) : (
        <div className="flex w-full flex-col gap-3">
          {modelsLoadError ? (
            <div
              role="alert"
              className="flex flex-col items-start justify-between gap-3 rounded-lg border border-destructive/20 bg-destructive/[0.04] px-4 py-3 text-sm sm:flex-row sm:items-center"
            >
              <span className="flex items-center gap-2 text-destructive">
                <AlertTriangleIcon className="size-4 shrink-0" />
                {t.settings.model.loadFailed}
              </span>
              <Button
                size="sm"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={onRetry}
              >
                <RefreshCwIcon className="mr-1.5 size-3.5" />
                {copy.retryLoad}
              </Button>
            </div>
          ) : null}

          {models.length > 0 || !modelsLoadError ? (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {models.map((m) => {
                const modelId = customModelEntryId(m);
                const list = Array.isArray(m.models) ? m.models : [];
                const displayName = m.display_name || m.name;
                const isDefault = customModelMatchesSelection(
                  m,
                  defaultModelName,
                );
                const modelSlots = (
                  <ul className="mt-2 space-y-1 font-mono text-xs text-foreground/80">
                    {list.map((id, idx) => (
                      <li
                        key={`${modelId}:${idx}:${id}`}
                        className="flex min-w-0 items-center gap-2"
                      >
                        <span className="shrink-0 rounded border border-border/70 bg-muted/40 px-1.5 py-0.5 font-sans text-xs font-medium text-muted-foreground">
                          {idx === 0
                            ? t.settings.model.modelList.pickerDefault
                            : idx === list.length - 1
                              ? t.settings.model.modelList.performanceTier
                              : t.settings.model.modelList.fallback}
                        </span>
                        <code
                          className={cn(
                            "truncate rounded bg-muted/60 px-1.5 py-0.5",
                            isFreeModelEntry(displayName, id) &&
                              "text-success",
                          )}
                        >
                          {id}
                        </code>
                      </li>
                    ))}
                  </ul>
                );

                return (
                  <li
                    key={modelId}
                    className={cn(
                      "overflow-hidden",
                      isDefault && "bg-success/50/[0.035]",
                    )}
                  >
                    <div className="flex flex-col items-stretch justify-between gap-4 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <div className="truncate text-sm font-medium">
                            {displayName}
                          </div>
                          {list.length > 1 ? (
                            <span
                              className="shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
                              title={t.settings.model.modelList.hint}
                            >
                              {t.settings.model.modelCount(list.length)}
                            </span>
                          ) : null}
                        </div>
                        {m.name !== displayName && (
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">
                            {m.name}
                          </div>
                        )}
                        {list.length === 1 && list[0] ? (
                          <div className="mt-1.5 flex items-center gap-2 font-mono text-xs text-foreground/80">
                            <code
                              className={cn(
                                "truncate rounded bg-muted/60 px-1.5 py-0.5",
                                isFreeModelEntry(displayName, list[0]) &&
                                  "text-success",
                              )}
                            >
                              {list[0]}
                            </code>
                          </div>
                        ) : null}
                        {list.length > 1 ? (
                          <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
                            <code
                              className={cn(
                                "truncate rounded bg-muted/60 px-1.5 py-0.5 font-mono text-xs text-foreground/80",
                                list[0] &&
                                  isFreeModelEntry(displayName, list[0]) &&
                                  "text-success",
                              )}
                            >
                              {list[0]}
                            </code>
                            <details className="group/models">
                              <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
                                {copy.viewMoreModels(list.length - 1)}
                              </summary>
                              {modelSlots}
                            </details>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center justify-start gap-2 sm:max-w-64 sm:justify-end">
                        {isDefault ? (
                          <span className="inline-flex items-center rounded-lg bg-success/10 px-3 py-1 text-xs font-medium text-success dark:bg-success/20 dark:text-success">
                            {t.settings.model.systemDefault}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="min-h-8 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() =>
                              onSetDefault(customModelPreferredSelection(m))
                            }
                            aria-label={`${t.settings.model.setAsDefault}: ${displayName}`}
                          >
                            {t.settings.model.setAsDefault}
                          </button>
                        )}
                        <button
                          type="button"
                          className="min-h-8 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => onEdit(modelId)}
                          aria-label={`${t.common.edit}: ${displayName}`}
                        >
                          {t.common.edit}
                        </button>
                        <button
                          type="button"
                          className="min-h-8 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground shadow-sm transition-colors hover:border-destructive/30 hover:bg-destructive/5 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => onDelete(modelId)}
                          aria-label={`${t.common.delete}: ${displayName}`}
                        >
                          {t.common.delete}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}

              {models.length === 0 && (
                <li className="px-5 py-7 text-center">
                  <div className="text-sm font-medium text-foreground">
                    {t.settings.model.emptyCustomModels}
                  </div>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted-foreground">
                    {copy.emptyConnectionsHint}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={onAddModel}
                    >
                      <PlusIcon className="size-3.5" />
                      {copy.addApiModel}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={onOpenSources}
                    >
                      {copy.goToAccountsAndLocal}
                    </Button>
                  </div>
                </li>
              )}
            </ul>
          ) : null}
        </div>
      )}
    </SettingsSection>
  );
}
