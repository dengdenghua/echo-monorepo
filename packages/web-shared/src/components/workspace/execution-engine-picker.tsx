import { CheckIcon, SparklesIcon } from "lucide-react";
import { useState, type ComponentType } from "react";
import { toast } from "sonner";

import { EchoMark } from "@/components/brand/echo-mark";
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
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return (
    <span
      className={
        className
          ? `relative inline-flex items-center justify-center ${className}`
          : "relative inline-flex size-4 items-center justify-center"
      }
      data-testid="codex-logo"
      aria-hidden="true"
    >
      {(!loaded || failed) && (
        <span className="pointer-events-none absolute inset-0 inline-grid place-items-center rounded bg-zinc-900 text-micro font-bold leading-none text-white dark:bg-zinc-100 dark:text-zinc-900">
          C
        </span>
      )}
      {!failed ? (
        <>
          <img
            src="/brands/codex-blossom-on-light.png"
            width={44}
            height={44}
            alt=""
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={`size-full object-contain dark:hidden ${loaded ? "opacity-100" : "opacity-0"}`}
          />
          <img
            src="/brands/codex-blossom-on-dark.png"
            width={44}
            height={44}
            alt=""
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={`hidden size-full object-contain dark:block ${loaded ? "opacity-100" : "opacity-0"}`}
          />
        </>
      ) : null}
    </span>
  );
}

/** Official mark from codebuddy.cn's favicon asset; see brands/README.md. */
export function CodeBuddyIcon({ className }: { className?: string }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return (
    <span
      className={
        className
          ? `relative inline-flex items-center justify-center overflow-hidden rounded-full ${className}`
          : "relative inline-flex size-4 items-center justify-center overflow-hidden rounded-full"
      }
      data-testid="codebuddy-logo"
      aria-hidden="true"
    >
      {(!loaded || failed) && (
        <span
          className="pointer-events-none absolute inset-0 inline-flex items-center justify-center rounded-full"
          style={{
            background: "linear-gradient(135deg, #6C4DFF 0%, #32E6B9 100%)",
          }}
        >
          <span className="h-[38%] w-[56%] -rotate-12 rounded-full bg-white/95" />
        </span>
      )}
      {!failed ? (
        <img
          src="/brands/codebuddy.svg"
          width={40}
          height={40}
          alt=""
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`size-full object-contain transition-opacity duration-150 ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
    </span>
  );
}

/** Official mark from antigravity.google; see brands/README.md. */
export function AntigravityIcon({ className }: { className?: string }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return (
    <span
      className={
        className
          ? `relative inline-flex items-center justify-center ${className}`
          : "relative inline-flex size-4 items-center justify-center"
      }
      data-testid="antigravity-logo"
      aria-hidden="true"
    >
      {(!loaded || failed) && (
        <span className="pointer-events-none absolute inset-0 inline-grid place-items-center rounded bg-indigo-600 text-micro font-bold leading-none text-white">
          A
        </span>
      )}
      {!failed ? (
        <img
          src="/brands/antigravity.png"
          width={276}
          height={276}
          alt=""
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`block size-full object-contain ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
    </span>
  );
}

/** Official DeepSeek whale emblem (Lobe Icons / DeepSeek). */
export function DshIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      data-testid="dsh-logo"
      aria-hidden="true"
    >
      <path
        d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z"
        fill="#4D6BFE"
      />
    </svg>
  );
}

/** Generic Standard ACP (Agent Client Protocol) badge emblem. */
export function AcpIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      data-testid="acp-logo"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="14" fill="#0F766E" />
      <path
        d="M20 44L32 18l12 26h-6.5l-2.1-5H28.6l-2.1 5H20zm10.8-10.5h2.4L32 29.8l-1.2 3.7z"
        fill="#FFFFFF"
      />
      <circle cx="48" cy="18" r="4" fill="#5EEAD4" />
    </svg>
  );
}

const engineIcons = {
  auto: SparklesIcon,
  echo: EchoMark,
  codex: CodexIcon,
  opencode: OpenCodeIcon,
  codebuddy: CodeBuddyIcon,
  antigravity: AntigravityIcon,
  dsh: DshIcon,
  acp: AcpIcon,
} satisfies Record<ExecutionEnginePreference, ComponentType<{ className?: string }>>;

export function EngineBrandIcon({
  engine,
  className,
}: {
  engine: ExecutionEnginePreference;
  className?: string;
}) {
  const Icon = engineIcons[engine];
  return <Icon className={className} aria-hidden="true" />;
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
  acpAvailable = false,
  acpUnavailableReason,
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
  acpAvailable?: boolean;
  acpUnavailableReason?: string | null;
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
    acp: "Custom ACP",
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
      : value === "acp" && !acpAvailable
        ? acpUnavailableReason || copy.acpCheckSetup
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
      | "acp",
  ): EngineStatus | undefined => {
    if (engine === "auto" || engine === "codebuddy" || engine === "acp")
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
  const visibleMenuEngines = (
    ["auto", "opencode", "codex", "codebuddy", "antigravity", "dsh", "acp"] as const
  ).filter((engine) => {
    if (engine !== "opencode" && engine !== "dsh" && engine !== "acp") {
      return true;
    }
    const available =
      engine === "opencode"
        ? opencodeAvailable
        : engine === "dsh"
          ? dshAvailable
          : acpAvailable;
    if (available || value === engine || (value === "auto" && resolvedEngine === engine)) {
      return true;
    }
    const storeStatus = engines.data?.engines.find((item) => item.id === engine);
    return Boolean(
      storeStatus &&
        (storeStatus.state !== "not_installed" ||
          storeStatus.job?.state === "failed"),
    );
  });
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
          <EngineBrandIcon
            engine={visibleEngine ?? "auto"}
            className={visibleEngine === "codebuddy" ? "size-4 shrink-0" : "size-3.5 shrink-0"}
          />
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
        {visibleMenuEngines.map((engine) => {
          const missing = installable(engine);
          const storeEngine =
            engine === "auto" || engine === "acp"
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
                  (engine === "acp" && !acpAvailable))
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
              <EngineBrandIcon engine={engine} className="mt-0.5 size-4 shrink-0" />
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
                          ? codebuddyAvailable ? copy.codebuddyDescription : codebuddyUnavailableReason || copy.codebuddyCheckSetup
                        : engine === "antigravity"
                          ? antigravityAvailable ? copy.antigravityDescription : antigravityUnavailableReason || copy.antigravityCheckSetup
                        : engine === "dsh"
                          ? dshAvailable ? copy.dshDescription : dshUnavailableReason || copy.dshCheckSetup
                        : engine === "acp"
                          ? acpAvailable ? copy.acpDescription : acpUnavailableReason || copy.acpCheckSetup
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
  if (engine !== "codex" && engine !== "echo" && engine !== "opencode" && engine !== "codebuddy" && engine !== "antigravity" && engine !== "dsh" && engine !== "acp")
    return null;
  const name =
    engine === "codebuddy"
      ? "CodeBuddy"
      : engine === "antigravity"
        ? "Antigravity CLI"
        : engine === "dsh"
          ? "DeepSeek Harness"
          : engine === "acp"
            ? "Custom ACP"
            : engine === "opencode"
              ? "OpenCode"
              : engine === "codex"
                ? "Codex"
                : "Echo";
  const copy = executionEngineCopy(locale);
  // Compact inline meta pill sitting beside the speaker name cleanly without
  // overwhelming the assistant header.
  return (
    <span
      className="inline-flex items-center gap-1 text-micro font-normal leading-4 text-muted-foreground"
      title={copy.executedBy(name)}
      data-execution-engine={engine}
    >
      <EngineBrandIcon engine={engine} className="size-3 shrink-0" />
      {copy.engineBadge(name)}
    </span>
  );
}
