import { PlusIcon, SparklesIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  AntigravityIcon,
  CodeBuddyIcon,
  CodexIcon,
  DshIcon,
  OpenCodeIcon,
} from "@/components/workspace/execution-engine-picker";
import { cn } from "@/lib/utils";
import type { ModelSettingsPageCopy } from "@/core/i18n/locales/model-settings";

type QuickEngineId = "codebuddy" | "antigravity" | "dsh" | "codex" | "opencode";

const ENGINE_QUICK_ITEMS: ReadonlyArray<{
  id: QuickEngineId;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "codebuddy", label: "CodeBuddy", Icon: CodeBuddyIcon },
  { id: "antigravity", label: "Antigravity", Icon: AntigravityIcon },
  { id: "dsh", label: "DeepSeek 服务", Icon: DshIcon },
  { id: "codex", label: "Codex", Icon: CodexIcon },
  { id: "opencode", label: "OpenCode", Icon: OpenCodeIcon },
];

export function ModelSettingsOverview({
  copy,
  modelPicker,
  customModelCount,
  modelCount,
  activeAccountEngine,
  gatewayStatus,
  onAddModel,
  onOpenEngine,
  onOpenEchoMedia,
}: {
  copy: ModelSettingsPageCopy;
  modelPicker: React.ReactNode;
  customModelCount: number;
  modelCount: number;
  activeAccountEngine?: string | null;
  gatewayStatus: "connected" | "disconnected" | "checking";
  onAddModel: () => void;
  onOpenEngine?: (engine: QuickEngineId) => void;
  onOpenEchoMedia?: () => void;
}) {
  const gatewayLabel =
    gatewayStatus === "connected"
      ? copy.gatewayConnected
      : gatewayStatus === "checking"
        ? copy.gatewayChecking
        : copy.gatewayDisconnected;

  const summaryText =
    customModelCount > 0
      ? copy.configuredSummary(customModelCount, modelCount)
      : activeAccountEngine
        ? copy.accountActiveSummary(activeAccountEngine)
        : copy.noCustomSummary;

  return (
    <section className="rounded-lg border border-border bg-card/45 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{copy.overviewTitle}</h2>
          <p className="mt-0.5 max-w-3xl text-xs leading-5 text-muted-foreground">
            {copy.overviewSubtitle}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={onAddModel}
          className="shrink-0 gap-1.5"
        >
          <PlusIcon className="size-3.5" />
          {copy.addModel}
        </Button>
      </div>
      <div className="mt-4">{modelPicker}</div>
      {onOpenEngine || onOpenEchoMedia ? (
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/45 px-2.5 py-2"
          data-testid="model-settings-quick-strip"
        >
          {onOpenEngine ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">
                {copy.quickEnginesLabel}
              </span>
              {ENGINE_QUICK_ITEMS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`quick-engine-${id}`}
                  onClick={() => onOpenEngine(id)}
                  className="inline-flex h-6 items-center gap-1 rounded border border-border/70 bg-card/80 px-2 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          ) : null}
          {onOpenEchoMedia ? (
            <button
              type="button"
              data-testid="quick-open-echo-media"
              onClick={onOpenEchoMedia}
              title={copy.echoMediaPluginHint}
              className="inline-flex h-6 items-center gap-1 rounded border border-border/70 bg-card/80 px-2 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <SparklesIcon className="size-3 shrink-0" />
              <span>{copy.echoMediaPluginAction}</span>
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{summaryText}</span>
        {gatewayStatus !== "connected" ? (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "inline-flex items-center gap-1.5 text-xs font-medium",
              gatewayStatus === "checking" && "text-info",
              gatewayStatus === "disconnected" && "text-destructive",
            )}
          >
            <span className="size-1.5 rounded-full bg-current" />
            {gatewayLabel}
          </div>
        ) : null}
      </div>
    </section>
  );
}
