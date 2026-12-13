/**
 * A quiet line above the composer while no model can answer yet (or an
 * external engine needs setup), so a new user learns what to do before the
 * first turn fails rather than after.
 */
import { ModelSetupButtons } from "@/components/workspace/messages/model-setup-actions";
import { emitOpenSettings } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { FIRST_TASK_COPY } from "@/core/i18n/locales/first-task";
import { turnFailureCopy } from "@/core/i18n/locales/turn-failure";
import { useModels } from "@/core/models/hooks";
import { hasAnsweringModel } from "@/core/models/readiness";
import { openCustomModelSetup } from "@/core/models/setup";
import { cn } from "@/lib/utils";

type ExecutionEngineId =
  | "echo"
  | "codex"
  | "opencode"
  | "codebuddy"
  | "antigravity"
  | "dsh"
  | "acp";

const EXTERNAL_ENGINE_LABELS: Record<string, string> = {
  codex: "Codex",
  codebuddy: "CodeBuddy",
  antigravity: "Antigravity",
  dsh: "DSH",
  acp: "ACP",
};

export function FirstModelHint({
  executionEngine,
  engineReady,
  onSwitchToEcho,
  className,
}: {
  executionEngine?: ExecutionEngineId;
  /** The selected engine can answer; null while its readiness loads. */
  engineReady?: boolean | null;
  /** Quick-switch callback back to Echo engine when external engine is unready. */
  onSwitchToEcho?: () => void;
  className?: string;
}) {
  const { locale } = useI18n();
  const { models, isLoading, error } = useModels();
  if (isLoading || error) return null;
  if (engineReady === true || engineReady === null) return null;

  const isExternalEngine =
    executionEngine !== undefined &&
    Object.prototype.hasOwnProperty.call(
      EXTERNAL_ENGINE_LABELS,
      executionEngine,
    );

  if (isExternalEngine) {
    // Only show when explicit readiness check confirms the selected external
    // engine cannot answer yet (preserving undefined/loading states).
    if (engineReady !== false) return null;
    const engineLabel =
      EXTERNAL_ENGINE_LABELS[executionEngine] ?? executionEngine;
    const hasEchoModel = hasAnsweringModel(models);
    const engineCopy = FIRST_TASK_COPY[locale];
    const title = engineCopy.unavailable(engineLabel);
    const desc = hasEchoModel ? engineCopy.switchHint : engineCopy.configureHint;
    const ghostBtn =
      "inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-default/80 bg-background/85 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-border hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
    return (
      <div
        role="status"
        data-testid="first-model-hint"
        data-hint-kind="engine-unready"
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-warning/25 bg-warning/[0.06] px-2.5 py-1.5 text-xs text-muted-foreground",
          className,
        )}
      >
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full bg-warning"
        />
        <span className="min-w-0">
          <span className="font-medium text-foreground/85">{title}</span>
          <span className="mx-1.5 text-border" aria-hidden="true">
            ·
          </span>
          {desc}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-1">
          {hasEchoModel && onSwitchToEcho ? (
            <button
              type="button"
              data-testid="first-model-hint-switch-echo"
              onClick={onSwitchToEcho}
              className={ghostBtn}
            >
              {engineCopy.switchModel}
            </button>
          ) : null}
          {!hasEchoModel ? (
            <button
              type="button"
              data-testid="first-model-hint-add-model"
              onClick={openCustomModelSetup}
              className={ghostBtn}
            >
              {engineCopy.addModel}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="first-model-hint-open-settings"
            onClick={() => emitOpenSettings("models")}
            className={ghostBtn}
          >
            {engineCopy.settings}
          </button>
        </span>
      </div>
    );
  }

  if (hasAnsweringModel(models)) return null;
  const copy = turnFailureCopy(locale);
  return (
    <div
      role="status"
      data-testid="first-model-hint"
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-warning/25 bg-warning/[0.06] px-2.5 py-1.5 text-xs text-muted-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="size-1.5 shrink-0 rounded-full bg-warning"
      />
      <span className="min-w-0">
        <span className="font-medium text-foreground/85">
          {copy.noModelTitle}
        </span>
        <span className="mx-1.5 text-border" aria-hidden="true">
          ·
        </span>
        {copy.noModelHint}
      </span>
      <ModelSetupButtons quiet className="ml-auto" />
    </div>
  );
}
