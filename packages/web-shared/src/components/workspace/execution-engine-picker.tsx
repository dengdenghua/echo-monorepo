import { CheckIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  engineMegabytes,
  useEngineAction,
  useEngines,
  type EngineStatus,
} from "@/core/engines/api";
import {
  engineNeedsInstall,
  engineStatusLine,
} from "@/core/engines/status-line";
import { useI18n } from "@/core/i18n/hooks";
import { engineStoreCopy } from "@/core/i18n/locales/engine-store";
import { executionEngineCopy } from "@/core/i18n/locales/execution-engine";
import { workbenchActionErrorMessage } from "@/core/workbench/workbench-permissions";
import {
  engineVerificationLabel,
  type EngineCapabilityChecks,
} from "@/core/agents/engine-capability-checks";
import type { ExecutionEnginePreference } from "@/core/realtime/execution-policy";

/** Official OpenCode square mark.
 * Source: anomalyco/opencode packages/ui/src/assets/favicon/favicon.svg
 */
export function OpenCodeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 512 512"
      className={className}
      data-testid="opencode-logo"
      aria-hidden="true"
    >
      <rect width="512" height="512" fill="#131010" />
      <path d="M320 224V352H192V224H320Z" fill="#5A5858" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

/** Exact light/dark Blossom assets shipped with the official Codex desktop app. */
export function CodexIcon({ className }: { className?: string }) {
  return (
    <span className={className} data-testid="codex-logo" aria-hidden="true">
      <img
        src="/brands/codex-blossom-on-light.png"
        alt=""
        className="size-full object-contain dark:hidden"
      />
      <img
        src="/brands/codex-blossom-on-dark.png"
        alt=""
        className="hidden size-full object-contain dark:block"
      />
    </span>
  );
}

/** Official mark from codebuddy.cn's favicon asset; see brands/README.md. */
export function CodeBuddyIcon({ className }: { className?: string }) {
  return (
    <img
      src="/brands/codebuddy.svg"
      width={40}
      height={40}
      alt=""
      aria-hidden="true"
      data-testid="codebuddy-logo"
      className={className}
    />
  );
}

/** Official mark from antigravity.google; see brands/README.md. */
export function AntigravityIcon({ className }: { className?: string }) {
  return (
    <img
      src="/brands/antigravity.png"
      width={276}
      height={276}
      alt=""
      aria-hidden="true"
      data-testid="antigravity-logo"
      className={className ? `object-contain ${className}` : "object-contain"}
    />
  );
}

/** Official 4-pointed Gemini sparkle mark with Google Gemini gradient. */
export function GeminiIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      data-testid="gemini-logo"
      className={className}
    >
      <defs>
        <linearGradient
          id="gemini-sparkle-gradient"
          x1="2"
          y1="2"
          x2="22"
          y2="22"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="50%" stopColor="#9B72CB" />
          <stop offset="100%" stopColor="#D96570" />
        </linearGradient>
      </defs>
      <path
        d="M12 2C12.35 7.45 16.55 11.65 22 12C16.55 12.35 12.35 16.55 12 22C11.65 16.55 7.45 12.35 2 12C7.45 11.65 11.65 7.45 12 2Z"
        fill="url(#gemini-sparkle-gradient)"
      />
    </svg>
  );
}

/** DeepSeek Harness (dsh) emblem using DeepSeek brand accent indigo. */
export function DshIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      data-testid="dsh-logo"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="14" fill="#4D6BFE" />
      <path
        d="M21 20h12c7.732 0 14 5.373 14 12s-6.268 12-14 12H21V20zm7 6.5v11h5c4.142 0 7.5-2.462 7.5-5.5S37.142 26.5 33 26.5h-5z"
        fill="#FFFFFF"
      />
      <circle cx="20" cy="48" r="3" fill="#FFFFFF" opacity="0.85" />
    </svg>
  );
}

export function ExecutionEnginePicker({
  value,
  resolvedEngine,
  onChange,
  codexAvailable,
  unavailableReason,
  opencodeAvailable = false,
  opencodeUnavailableReason,
  codexCapabilityChecks,
  opencodeCapabilityChecks,
  codebuddyAvailable = false,
  codebuddyUnavailableReason,
  antigravityAvailable = false,
  antigravityUnavailableReason,
  antigravityCapabilityChecks,
  dshAvailable = false,
  dshUnavailableReason,
  dshCapabilityChecks,
  geminiAvailable = false,
  geminiUnavailableReason,
  disabled,
  checking = false,
}: {
  value: ExecutionEnginePreference;
  /** Engine selected by Auto for this turn. The picker remains on Auto, while
   * the trigger tells the user which native identity will actually run. */
  resolvedEngine?: Exclude<ExecutionEnginePreference, "auto">;
  onChange: (value: ExecutionEnginePreference) => void;
  codexAvailable: boolean;
  unavailableReason?: string | null;
  opencodeAvailable?: boolean;
  opencodeUnavailableReason?: string | null;
  codexCapabilityChecks?: EngineCapabilityChecks;
  opencodeCapabilityChecks?: EngineCapabilityChecks;
  codebuddyAvailable?: boolean;
  codebuddyUnavailableReason?: string | null;
  antigravityAvailable?: boolean;
  antigravityUnavailableReason?: string | null;
  antigravityCapabilityChecks?: EngineCapabilityChecks;
  dshAvailable?: boolean;
  dshUnavailableReason?: string | null;
  dshCapabilityChecks?: EngineCapabilityChecks;
  geminiAvailable?: boolean;
  geminiUnavailableReason?: string | null;
  disabled?: boolean;
  /** Readiness is still loading: no warning dot or reason until it is known. */
  checking?: boolean;
}) {
  const { locale } = useI18n();
  const copy = executionEngineCopy(locale);
  // Model readiness gates execution, not access to the engine's model picker.
  const codexSelectable =
    codexAvailable || unavailableReason === "model_incompatible";
  const title = copy.title;
  const labels = {
    auto: copy.auto,
    echo: copy.legacyNative,
    codex: "Codex",
    opencode: "OpenCode",
    codebuddy: "CodeBuddy",
    antigravity: "Antigravity CLI",
    dsh: "DeepSeek Harness (DSH)",
    acp: "ACP Harness",
    gemini: "Google Gemini",
  };
  // Auto on Echo's own models (no OpenCode installed yet) reads as "Echo",
  // not as the legacy native mode a stored preference can select.
  const resolvedLabel =
    resolvedEngine === "echo"
      ? "Echo"
      : resolvedEngine
        ? labels[resolvedEngine]
        : undefined;
  // Reason codes come from the backend; unknown ones read as unavailable.
  const reasonTexts: Partial<Record<string, string>> = copy.reasons;
  const unavailable = !codexAvailable
    ? (reasonTexts[unavailableReason ?? "configuration_unavailable"] ??
      copy.reasons.configuration_unavailable)
    : null;
  const selectedUnavailable = checking
    ? null
    : value === "codex"
      ? unavailable
      : value === "codebuddy" && !codebuddyAvailable
        ? codebuddyUnavailableReason || copy.codebuddyCheckSetup
      : value === "antigravity" && !antigravityAvailable
        ? antigravityUnavailableReason || copy.antigravityCheckSetup
      : value === "dsh" && !dshAvailable
        ? dshUnavailableReason || copy.dshCheckSetup
      : value === "gemini" && !geminiAvailable
        ? geminiUnavailableReason || copy.geminiCheckSetup
      : value === "opencode" && !opencodeAvailable
        ? opencodeUnavailableReason || copy.opencodeCheckSetup
        : null;
  const visibleEngine = value === "auto" ? resolvedEngine : value;
  // An engine this computer does not have yet installs right from the menu.
  const store = engineStoreCopy(locale);
  const engines = useEngines();
  const engineAction = useEngineAction();
  // A download of 60–170 MB starts on the second click of the row, so a
  // stray click (or one meant to pick the engine) only asks.
  const [armedInstall, setArmedInstall] = useState<string | null>(null);
  const installable = (
    engine:
      | "auto"
      | "codex"
      | "opencode"
      | "codebuddy"
      | "antigravity"
      | "dsh"
      | "gemini",
  ): EngineStatus | undefined => {
    if (engine === "auto" || engine === "codebuddy" || engine === "gemini")
      return undefined;
    if (
      engine === "codex"
        ? codexAvailable
        : engine === "antigravity"
          ? antigravityAvailable
          : engine === "dsh"
            ? dshAvailable
            : opencodeAvailable
    )
      return undefined;
    const status = engines.data?.engines.find((item) => item.id === engine);
    return status?.state === "installing" || engineNeedsInstall(status)
      ? status
      : undefined;
  };
  const installText = (status: EngineStatus) =>
    status.state === "installing" || status.job?.state === "failed"
      ? engineStatusLine(status, store).text
      : status.state === "update_available"
        ? store.updateAvailable(status.version)
        : armedInstall === status.id
          ? store.menuConfirmInstall(engineMegabytes(status.download_size))
          : store.menuInstall(engineMegabytes(status.download_size));
  const triggerTitle =
    selectedUnavailable ||
    `${title}: ${labels[value]}${value === "auto" && resolvedLabel ? ` · ${resolvedLabel}` : ""}`;
  return (
    <DropdownMenu onOpenChange={(open) => open || setArmedInstall(null)}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`${title}: ${labels[value]}${selectedUnavailable ? copy.unavailableSuffix(selectedUnavailable) : ""}`}
          title={triggerTitle}
          data-testid="execution-engine-trigger"
          className="relative flex size-[42px] shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition hover:bg-muted/60 sm:size-8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
        >
          {visibleEngine === "opencode" ? (
            <OpenCodeIcon className="size-3.5 shrink-0" />
          ) : visibleEngine === "codebuddy" ? (
            <CodeBuddyIcon className="size-4 shrink-0" />
          ) : visibleEngine === "antigravity" ? (
            <AntigravityIcon className="size-3.5 shrink-0" />
          ) : visibleEngine === "dsh" ? (
            <DshIcon className="size-3.5 shrink-0" />
          ) : visibleEngine === "gemini" ? (
            <GeminiIcon className="size-3.5 shrink-0" />
          ) : visibleEngine === "codex" ? (
            <CodexIcon className="size-3.5 shrink-0" />
          ) : (
            <SparklesIcon className="size-3.5 shrink-0" />
          )}
          {selectedUnavailable ? (
            <span
              className="absolute right-1 top-1 size-1.5 rounded-full bg-destructive"
              aria-hidden="true"
            />
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <p className="px-2 py-2 text-ui font-medium">{title}</p>
        {/* The red dot on the trigger means this; say it where it is read. */}
        {selectedUnavailable ? (
          <p
            role="status"
            className="mx-2 mb-2 rounded-md bg-destructive/10 px-2 py-1.5 text-ui leading-relaxed text-destructive"
          >
            {copy.selectedUnavailable(labels[value], selectedUnavailable)}
          </p>
        ) : null}
        {value === "echo" ? (
          <p className="px-2 pb-2 text-ui text-muted-foreground">
            {copy.legacyNotice}
          </p>
        ) : null}
        {(["auto", "opencode", "codex", "codebuddy", "antigravity", "dsh", "gemini"] as const).map((engine) => {
          const missing = installable(engine);
          const storeEngine =
            engine === "auto"
              ? undefined
              : engines.data?.engines.find((item) => item.id === engine);
          const readyUpdateVersion =
            !missing &&
            storeEngine?.supported &&
            storeEngine.state === "ready" &&
            storeEngine.update_available &&
            storeEngine.latest_version
              ? storeEngine.latest_version
              : null;
          return (
            <DropdownMenuItem
              key={engine}
              disabled={
                !missing &&
                ((engine === "codex" && !codexSelectable) ||
                  (engine === "opencode" && !opencodeAvailable) ||
                  (engine === "codebuddy" && !codebuddyAvailable) ||
                  (engine === "antigravity" && !antigravityAvailable) ||
                  (engine === "dsh" && !dshAvailable) ||
                  (engine === "gemini" && !geminiAvailable))
              }
              onSelect={(event) => {
                if (!missing) return onChange(engine);
                // Stay open so the row can show the download's progress.
                event.preventDefault();
                if (missing.state === "installing") return;
                if (armedInstall !== missing.id) {
                  setArmedInstall(missing.id);
                  return;
                }
                setArmedInstall(null);
                engineAction.mutate(
                  { id: missing.id, action: "install" },
                  {
                    onError: (error) =>
                      toast.error(workbenchActionErrorMessage(error)),
                  },
                );
              }}
              className={`items-start gap-2.5 py-2 ${value === engine ? "bg-accent" : ""}`}
            >
              {engine === "auto" ? (
                <SparklesIcon className="mt-0.5 size-4 shrink-0" />
              ) : engine === "opencode" ? (
                <OpenCodeIcon className="mt-0.5 size-4 shrink-0" />
              ) : engine === "codebuddy" ? (
                <CodeBuddyIcon className="mt-0.5 size-4 shrink-0" />
              ) : engine === "antigravity" ? (
                <AntigravityIcon className="mt-0.5 size-4 shrink-0" />
              ) : engine === "dsh" ? (
                <DshIcon className="mt-0.5 size-4 shrink-0" />
              ) : engine === "gemini" ? (
                <GeminiIcon className="mt-0.5 size-4 shrink-0" />
              ) : (
                <CodexIcon className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{labels[engine]}</span>
                <span className="mt-0.5 block text-ui leading-relaxed text-muted-foreground">
                  {missing
                    ? installText(missing)
                    : engine === "auto"
                      ? copy.autoDescription(resolvedLabel)
                      : engine === "opencode"
                        ? !opencodeAvailable
                          ? opencodeUnavailableReason || copy.opencodeCheckSetup
                          : copy.opencodeDescription
                        : engine === "codebuddy"
                          ? codebuddyAvailable
                            ? copy.codebuddyDescription
                            : codebuddyUnavailableReason || copy.codebuddyCheckSetup
                        : engine === "antigravity"
                          ? antigravityAvailable
                            ? copy.antigravityDescription
                            : antigravityUnavailableReason || copy.antigravityCheckSetup
                        : engine === "dsh"
                          ? dshAvailable
                            ? copy.dshDescription
                            : dshUnavailableReason || copy.dshCheckSetup
                        : engine === "gemini"
                          ? geminiAvailable
                            ? copy.geminiDescription
                            : geminiUnavailableReason || copy.geminiCheckSetup
                        : (unavailable ?? copy.codexDescription)}
                </span>
                {(engine === "codex" && codexAvailable) ||
                (engine === "opencode" && opencodeAvailable) ||
                (engine === "antigravity" && antigravityAvailable) ||
                (engine === "dsh" && dshAvailable) ? (
                  <span className="mt-0.5 block text-ui leading-relaxed text-muted-foreground">
                    {engineVerificationLabel(
                      engine === "codex"
                        ? codexCapabilityChecks
                        : engine === "antigravity"
                          ? antigravityCapabilityChecks
                          : engine === "dsh"
                            ? dshCapabilityChecks
                            : opencodeCapabilityChecks,
                      locale,
                    )}
                  </span>
                ) : null}
                {readyUpdateVersion ? (
                  <span className="mt-0.5 block text-ui leading-relaxed text-primary">
                    {store.menuUpdateHint(readyUpdateVersion)}
                  </span>
                ) : null}
              </span>
              {value === engine ? (
                <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
              ) : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Historical evidence only. Never infer an engine from today's role or setting. */
export function ExecutionEngineBadge({ engine }: { engine: unknown }) {
  const { locale } = useI18n();
  if (
    engine !== "codex" &&
    engine !== "echo" &&
    engine !== "opencode" &&
    engine !== "codebuddy" &&
    engine !== "antigravity" &&
    engine !== "dsh" &&
    engine !== "gemini"
  )
    return null;
  const name =
    engine === "codebuddy"
      ? "CodeBuddy"
      : engine === "antigravity"
        ? "Antigravity CLI"
        : engine === "dsh"
          ? "DeepSeek Harness"
          : engine === "gemini"
            ? "Google Gemini"
            : engine === "opencode"
              ? "OpenCode"
              : engine === "codex"
                ? "Codex"
                : "Echo";
  const Icon =
    engine === "opencode"
      ? OpenCodeIcon
      : engine === "codebuddy"
        ? CodeBuddyIcon
        : engine === "antigravity"
          ? AntigravityIcon
          : engine === "dsh"
            ? DshIcon
            : engine === "gemini"
              ? GeminiIcon
              : engine === "codex"
                ? CodexIcon
                : SparklesIcon;
  const copy = executionEngineCopy(locale);
  // Compact inline meta pill sitting beside the speaker name cleanly without
  // overwhelming the assistant header.
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-muted/55 px-2 py-0.5 text-xs font-medium leading-4 text-muted-foreground"
      title={copy.executedBy(name)}
      data-execution-engine={engine}
    >
      <Icon className="size-3 shrink-0" />
      {copy.engineBadge(name)}
    </span>
  );
}
