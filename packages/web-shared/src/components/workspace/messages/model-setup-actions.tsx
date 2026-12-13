/**
 * What a failed turn offers when the trouble is the model rather than the
 * task. With no model at all, 重试 can only fail again, so the card offers
 * the ways to get one: connect OpenCode (Zen's free models, which need an
 * OpenCode Zen API Key) or add the user's own model. Other model problems
 * keep the single 打开模型设置 action.
 */
import { PlugIcon, PlusIcon, Settings2Icon } from "lucide-react";

import type { Message } from "@/core/api/types";
import { emitOpenSettings } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { turnFailureCopy } from "@/core/i18n/locales/turn-failure";
import { openCustomModelSetup, openOpencodeSetup } from "@/core/models/setup";
import { isNoModelConfigured } from "@/core/threads/errors";
import { cn } from "@/lib/utils";

const PREPARATION_REASONS = new Set([
  "account_required",
  "account_unavailable",
  "auth_expired",
  "unauthenticated",
  "model_incompatible",
  "configuration_unavailable",
  "executable_unavailable",
  "not_installed",
  "disabled",
  "unavailable",
]);

const KNOWN_PREPARATION_ENGINES = new Set([
  "codex",
  "opencode",
  "opencode-v2",
  "claude-code",
  "codebuddy",
  "antigravity",
  "dsh",
  "qwen-code",
  "kimi-code",
  "pi",
  "zcode",
  "hermes",
]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

export function extractPreparationEngine(messages: Message[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const info = record(record(messages[i]?.additional_kwargs?.error)?.info);
    if (!info) continue;
    if (
      info.code === "execution_unavailable" &&
      KNOWN_PREPARATION_ENGINES.has(String(info.engine ?? "")) &&
      PREPARATION_REASONS.has(String(info.reason ?? ""))
    ) {
      return String(info.engine);
    }
    if (info.code === "role_connections_unavailable") {
      return "connectors";
    }
  }
  return null;
}

/** An engine or connector turn that could not start until setup completes. */
export function hasModelPreparationIssue(messages: Message[]): boolean {
  return extractPreparationEngine(messages) !== null;
}

export function isNoModelFailure(
  failure: { detail?: string } | null | undefined,
): boolean {
  return isNoModelConfigured(failure?.detail ?? "");
}

const BUTTON =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
const PRIMARY =
  "border-transparent bg-foreground text-background hover:bg-foreground/90";
const SECONDARY =
  "border-border-default bg-background/80 text-foreground/85 hover:border-border hover:bg-muted/60 hover:text-foreground";

/** 连接 OpenCode (free models with a Zen key) and 添加模型 (own API). */
export function ModelSetupButtons({
  quiet = false,
  className,
}: {
  /** Ghost buttons for the composer's first-run line. */
  quiet?: boolean;
  className?: string;
}) {
  const { locale } = useI18n();
  const copy = turnFailureCopy(locale).setup;
  const ghost =
    "border-border-default/80 bg-background/85 text-foreground hover:border-border hover:bg-muted/70";
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      <button
        type="button"
        data-testid="model-setup-connect-opencode"
        onClick={openOpencodeSetup}
        title={copy.connectOpencodeHint}
        className={cn(BUTTON, quiet ? ghost : PRIMARY)}
      >
        <PlugIcon className="size-3.5" aria-hidden="true" />
        {copy.connectOpencode}
      </button>
      <button
        type="button"
        data-testid="model-setup-add-model"
        onClick={openCustomModelSetup}
        className={cn(BUTTON, quiet ? ghost : SECONDARY)}
      >
        <PlusIcon className="size-3.5" aria-hidden="true" />
        {copy.addModel}
      </button>
    </span>
  );
}

export function ModelSetupActions({
  noModel,
  quota = false,
  indent = false,
}: {
  noModel: boolean;
  quota?: boolean;
  /** Line the row up with the message text after the card's status icon. */
  indent?: boolean;
}) {
  const { t, locale } = useI18n();
  const setupCopy = turnFailureCopy(locale).setup;
  if (!noModel) {
    return (
      <button
        type="button"
        onClick={() => emitOpenSettings("models")}
        title={quota ? setupCopy.switchEngine : t.streaming.openModelSettings}
        className={cn(
          BUTTON,
          "border-warning/35 bg-warning/[0.08] text-warning hover:border-warning/55 hover:bg-warning/15",
        )}
      >
        <Settings2Icon className="size-3" />
        {quota ? setupCopy.switchEngine : t.streaming.openModelSettings}
      </button>
    );
  }
  return (
    <div
      data-testid="model-setup-actions"
      // A row of its own: beside the message it squeezed the text to one
      // character per line.
      className={cn("flex w-full min-w-0 basis-full", indent && "pl-6")}
    >
      <ModelSetupButtons />
    </div>
  );
}
