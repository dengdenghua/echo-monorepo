/** Privacy and security controls backed by live runtime policy endpoints. */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  ChevronRightIcon,
  PlusIcon,
  RefreshCwIcon,
  TrashIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { RoutedWebLink } from "@/components/ui/routed-web-link";
import { apiDelete, apiGet, apiPost, apiPut } from "@/core/api/request";
import {
  isArrayOf,
  isBoolean,
  isRecord,
  isStringArray,
  objectOf,
} from "@/core/utils/guards";
import { useI18n } from "@/core/i18n/hooks";
import { settingsPagesCopy } from "@/core/i18n/locales/settings-pages";
import { cn } from "@/lib/utils";
import { ReachControl } from "@/components/workspace/reach-control";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { formatAiModeDevice, type AiModeDevice } from "./settings-resilience";
import { getSettingsUxCopy } from "./settings-ux-copy";
import { PersonalSpaceFolderSettings } from "./personal-space-settings-page";
import {
  AddDenylistPathDialog,
  FactoryResetDialog,
  RemoveDenylistPathDialog,
} from "./privacy-settings/privacy-dialogs";
import {
  clearEchoBrowserState,
  isAbsoluteLikePath,
  isPathList,
} from "./privacy-settings/privacy-helpers";
import {
  FactoryResetSection,
  UnlockPathsDetails,
} from "./privacy-settings/privacy-sections";
import type {
  AiModeId,
  AiModeOption,
  AiModeStatus,
  ConstitutionProfile,
  ConstitutionProfileStatus,
  JudgeStatus,
  LoadState,
  LockStatus,
  PathDenylistStatus,
} from "./privacy-settings/privacy-types";
import { SettingsStateNotice } from "./privacy-settings/settings-state-notice";

const isJudgeStatus = objectOf({
  enabled: isBoolean,
  available: isBoolean,
});

function isLockSource(value: unknown): value is LockStatus["source"] {
  return value === "runtime" || value === "env" || value === "default";
}

function isConstitutionProfile(value: unknown): value is ConstitutionProfile {
  return value === "strict" || value === "normal" || value === "lax";
}

function parseConstitutionProfileStatus(
  value: unknown,
): ConstitutionProfileStatus | null {
  if (!isRecord(value) || !isConstitutionProfile(value.profile)) return null;
  if (
    !isArrayOf(value.available, isConstitutionProfile) ||
    value.available.length === 0 ||
    !value.available.includes(value.profile)
  ) {
    return null;
  }
  return {
    profile: value.profile,
    available: value.available,
  };
}

function isAiModeId(value: unknown): value is AiModeId {
  return value === "efficiency" || value === "privacy";
}

function parseAiModeDevice(value: unknown): AiModeDevice {
  if (value === null || value === undefined || typeof value === "string") {
    return value;
  }
  if (!isRecord(value)) return undefined;
  return {
    ...(typeof value.has_local_model === "boolean"
      ? { has_local_model: value.has_local_model }
      : {}),
    ...(typeof value.has_gpu === "boolean" ? { has_gpu: value.has_gpu } : {}),
    ...(typeof value.ram_gb === "number" ? { ram_gb: value.ram_gb } : {}),
    ...(typeof value.cpu_count === "number"
      ? { cpu_count: value.cpu_count }
      : {}),
    ...(typeof value.cloud_reachable === "boolean"
      ? { cloud_reachable: value.cloud_reachable }
      : {}),
    ...(isStringArray(value.notes) ? { notes: value.notes } : {}),
  };
}

function parseAiModeOptions(value: unknown): AiModeOption[] | null {
  if (!Array.isArray(value)) return null;
  const options: AiModeOption[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isAiModeId(item.id)) continue;
    options.push({
      id: item.id,
      label: typeof item.label === "string" ? item.label : "",
      description: typeof item.description === "string" ? item.description : "",
      ...(typeof item.recommended_default === "boolean"
        ? { recommended_default: item.recommended_default }
        : {}),
    });
  }
  return options;
}

function parseAiModeStatus(value: unknown): AiModeStatus | null {
  if (!isRecord(value)) return null;
  if (!isAiModeId(value.mode) || !isAiModeId(value.recommended)) return null;
  const modes = parseAiModeOptions(value.modes);
  if (
    !modes ||
    !modes.some((mode) => mode.id === "efficiency") ||
    !modes.some((mode) => mode.id === "privacy")
  ) {
    return null;
  }
  return {
    mode: value.mode,
    recommended: value.recommended,
    device: parseAiModeDevice(value.device),
    modes,
  };
}

export default function PrivacySettingsPage() {
  const { t, locale } = useI18n();
  const copy = getSettingsUxCopy(locale).privacy;
  const advancedCopy = settingsPagesCopy(locale).privacy;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<LockStatus | null>(null);
  const [statusLoadState, setStatusLoadState] = useState<LoadState>("loading");
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<ConstitutionProfileStatus | null>(
    null,
  );
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileLoadState, setProfileLoadState] =
    useState<LoadState>("loading");
  const [judge, setJudge] = useState<JudgeStatus | null>(null);
  const [judgeBusy, setJudgeBusy] = useState(false);
  const [judgeLoadState, setJudgeLoadState] = useState<LoadState>("loading");
  const [showFactoryResetDialog, setShowFactoryResetDialog] = useState(false);
  const [factoryResetConfirmText, setFactoryResetConfirmText] = useState("");
  const [factoryResetPending, setFactoryResetPending] = useState(false);

  // ── AI mode (efficiency / privacy) ──
  const [aiMode, setAiMode] = useState<AiModeStatus | null>(null);
  const [aiModeBusy, setAiModeBusy] = useState(false);
  const [aiModeLoadState, setAiModeLoadState] = useState<LoadState>("loading");

  // ── Path denylist ──
  const [denylist, setDenylist] = useState<PathDenylistStatus | null>(null);
  const [denylistLoadState, setDenylistLoadState] =
    useState<LoadState>("loading");
  const [showAddPathDialog, setShowAddPathDialog] = useState(false);
  const [newPath, setNewPath] = useState("");
  const [denylistBusy, setDenylistBusy] = useState(false);
  const [pathToRemove, setPathToRemove] = useState<string | null>(null);

  const fetchIdentityLock = useCallback(async () => {
    setStatusLoadState("loading");
    try {
      const raw = await apiGet("/api/config/identity-lock");
      if (typeof raw?.locked !== "boolean" || !isLockSource(raw.source)) {
        throw new Error("invalid data");
      }
      setStatus({ ...raw, source: raw.source });
      setStatusLoadState("ready");
    } catch {
      setStatus(null);
      setStatusLoadState("error");
    }
  }, []);

  const fetchProfile = useCallback(async () => {
    setProfileLoadState("loading");
    try {
      const raw = await apiGet("/api/safety/constitution-profile");
      const next = parseConstitutionProfileStatus(raw);
      if (!next) throw new Error("invalid data");
      setProfile(next);
      setProfileLoadState("ready");
    } catch {
      setProfile(null);
      setProfileLoadState("error");
    }
  }, []);

  const fetchJudge = useCallback(async () => {
    setJudgeLoadState("loading");
    try {
      const raw = await apiGet("/api/safety/llm-judge");
      if (!isJudgeStatus(raw)) {
        throw new Error("invalid data");
      }
      setJudge(raw);
      setJudgeLoadState("ready");
    } catch {
      setJudge(null);
      setJudgeLoadState("error");
    }
  }, []);

  const fetchAiMode = useCallback(async () => {
    setAiModeLoadState("loading");
    try {
      const raw = await apiGet("/api/ai-mode");
      const data = parseAiModeStatus(raw);
      if (!data) {
        throw new Error("invalid data");
      }
      setAiMode(data);
      setAiModeLoadState("ready");
    } catch {
      setAiMode(null);
      setAiModeLoadState("error");
    }
  }, []);

  const fetchDenylist = useCallback(async () => {
    setDenylistLoadState("loading");
    try {
      const data = await apiGet("/api/path-denylist");
      if (!isRecord(data) || !isPathList(data.paths)) {
        throw new Error("invalid data");
      }
      setDenylist({ paths: data.paths });
      setDenylistLoadState("ready");
    } catch {
      setDenylist(null);
      setDenylistLoadState("error");
    }
  }, []);

  useEffect(() => {
    void fetchIdentityLock();
    void fetchProfile();
    void fetchJudge();
    void fetchAiMode();
    void fetchDenylist();
  }, [fetchAiMode, fetchDenylist, fetchIdentityLock, fetchJudge, fetchProfile]);

  async function selectAiMode(mode: AiModeId) {
    if (aiModeBusy || !aiMode) return;
    if (aiMode.mode === mode) return;
    // Optimistic update — rollback on failure.
    const prev = aiMode;
    setAiMode({ ...aiMode, mode });
    setAiModeBusy(true);
    try {
      const payload = await apiPost("/api/ai-mode", {
        body: { mode },
      });
      const raw = isRecord(payload) ? payload : {};
      const resolvedMode: AiModeId = isAiModeId(raw.mode) ? raw.mode : mode;
      const recommended: AiModeId = isAiModeId(raw.recommended)
        ? raw.recommended
        : prev.recommended;
      const parsedModes = parseAiModeOptions(raw.modes);
      const next: AiModeStatus = {
        mode: resolvedMode,
        recommended,
        device:
          raw.device !== undefined
            ? parseAiModeDevice(raw.device)
            : prev.device,
        modes: parsedModes ?? prev.modes,
      };
      setAiMode(next);
      const label =
        mode === "efficiency"
          ? t.privacySettings.efficiencyMode
          : t.privacySettings.privacyMode;
      toast.success(t.privacySettings.toastAiModeSwitched(label));
    } catch {
      setAiMode(prev);
      toast.error(copy.restoreFailed);
    } finally {
      setAiModeBusy(false);
    }
  }

  async function addDenylistPath() {
    const path = newPath.trim();
    if (!isAbsoluteLikePath(path)) {
      toast.error(t.privacySettings.toastInvalidPath);
      return;
    }
    setDenylistBusy(true);
    try {
      const payload = await apiPost("/api/path-denylist", {
        body: { path },
      });
      if (isRecord(payload) && isPathList(payload.paths)) {
        setDenylist({ paths: payload.paths });
      } else {
        await fetchDenylist();
      }
      toast.success(t.privacySettings.toastPathAdded(path));
      setNewPath("");
      setShowAddPathDialog(false);
    } catch {
      toast.error(copy.restoreFailed);
    } finally {
      setDenylistBusy(false);
    }
  }

  async function removeDenylistPath(path: string): Promise<boolean> {
    setDenylistBusy(true);
    try {
      const payload = await apiDelete("/api/path-denylist", {
        body: { path },
      });
      if (isRecord(payload) && isPathList(payload.paths)) {
        setDenylist({ paths: payload.paths });
      } else {
        await fetchDenylist();
      }
      toast.success(t.privacySettings.toastPathRemoved(path));
      return true;
    } catch {
      toast.error(copy.restoreFailed);
      return false;
    } finally {
      setDenylistBusy(false);
    }
  }

  async function setConstitutionProfile(name: ConstitutionProfile) {
    setProfileBusy(true);
    try {
      const raw = await apiPut("/api/safety/constitution-profile", {
        body: { profile: name },
      });
      const next = parseConstitutionProfileStatus(raw);
      if (!next) throw new Error("invalid data");
      setProfile(next);
      setProfileLoadState("ready");
      toast.success(t.privacySettings.toastProfileSwitched(name));
    } catch {
      toast.error(copy.restoreFailed);
    } finally {
      setProfileBusy(false);
    }
  }

  async function setJudgeEnabled(enabled: boolean) {
    if (judgeBusy) return;
    setJudgeBusy(true);
    try {
      const next = await apiPut("/api/safety/llm-judge", {
        body: { enabled },
      });
      if (!isJudgeStatus(next)) {
        throw new Error("invalid data");
      }
      setJudge(next);
      setJudgeLoadState("ready");
      toast.success(
        next.enabled
          ? t.privacySettings.toastJudgeEnabled
          : t.privacySettings.toastJudgeDisabled,
      );
    } catch {
      toast.error(copy.restoreFailed);
    } finally {
      setJudgeBusy(false);
    }
  }

  async function toggle(newLocked: boolean | null) {
    setBusy(true);
    try {
      const raw = await apiPut("/api/config/identity-lock", {
        body: { locked: newLocked },
      });
      if (typeof raw?.locked !== "boolean" || !isLockSource(raw.source)) {
        throw new Error("invalid data");
      }
      setStatus({ ...raw, source: raw.source });
      setStatusLoadState("ready");
      toast.success(
        newLocked === null
          ? t.privacySettings.toastRestoreDefault
          : newLocked
            ? t.privacySettings.toastLockOn
            : t.privacySettings.toastLockOff,
      );
    } catch {
      toast.error(copy.restoreFailed);
    } finally {
      setBusy(false);
    }
  }

  async function handleFactoryReset() {
    if (factoryResetConfirmText !== "RESET ECHO") {
      toast.error(t.accountSettings.factoryResetTypeMismatch);
      return;
    }
    setFactoryResetPending(true);
    try {
      const result = await apiPost("/api/system/factory-reset", {
        body: {
          confirm: "RESET ECHO",
          clear_user_install_state: true,
        },
      });
      if (!isRecord(result) || result.ok !== true) {
        throw new Error("factory reset incomplete");
      }
      clearEchoBrowserState();
      queryClient.removeQueries({ queryKey: ["threads"] });
      queryClient.removeQueries({ queryKey: ["projects"] });
      toast.success(t.accountSettings.factoryResetSuccess);
      setShowFactoryResetDialog(false);
      setFactoryResetConfirmText("");
      void navigate("/workspace/realtime/new", { replace: true });
    } catch {
      toast.error(t.accountSettings.factoryResetFailed);
    } finally {
      setFactoryResetPending(false);
    }
  }

  const locked = status?.locked ?? true;
  const source = status?.source ?? "default";

  return (
    <section
      aria-labelledby="settings-privacy-title"
      className="flex flex-col gap-4 text-sm sm:gap-6"
    >
      <header className="space-y-1.5">
        <h2
          id="settings-privacy-title"
          className="text-lg font-semibold tracking-tight"
        >
          {t.settings.sections.privacy}
        </h2>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          {advancedCopy.pageDescription}
        </p>
      </header>
      <PersonalSpaceFolderSettings />

      {/* ─── Identity Lock toggle ─── */}
      <div
        data-testid="identity-protection-section"
        className="rounded-lg border border-border-default bg-card/50 p-4 sm:p-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <h3 className="text-base font-semibold text-foreground">
              {copy.identityTitle}
            </h3>
            <p className="mt-1 text-xs leading-4 text-muted-foreground sm:leading-normal">
              {copy.identityDescription}
            </p>
          </div>
          {statusLoadState === "ready" && status ? (
            <button
              type="button"
              onClick={() => toggle(!locked)}
              disabled={busy}
              aria-pressed={locked}
              aria-label={locked ? copy.disableIdentity : copy.enableIdentity}
              className={cn(
                "shrink-0 relative inline-flex h-7 w-12 items-center rounded-full transition-colors",
                locked ? "bg-primary" : "bg-muted",
                busy && "opacity-60 cursor-not-allowed",
              )}
            >
              <span
                className={cn(
                  "inline-block h-5 w-5 rounded-full bg-background shadow transition-transform",
                  locked ? "translate-x-6" : "translate-x-1",
                )}
              />
            </button>
          ) : null}
        </div>

        {statusLoadState === "ready" && status ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs sm:mt-3">
            <span
              className={cn(
                "rounded px-1.5 py-0.5 font-medium",
                locked
                  ? "bg-success/10 text-success"
                  : "bg-warning/10 text-warning",
              )}
            >
              {locked ? copy.identityOn : copy.identityOff}
            </span>
            <span className="text-muted-foreground/80">
              {copy.sourceLabel}：{copy.sources[source]}
            </span>
            {source === "runtime" && (
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
                onClick={() => toggle(null)}
                disabled={busy}
              >
                {t.privacySettings.restoreDefault}
              </button>
            )}
          </div>
        ) : (
          <SettingsStateNotice
            state={statusLoadState}
            copy={copy}
            onRetry={fetchIdentityLock}
          />
        )}
      </div>

      {/* ─── AI mode (efficiency / privacy) ─── */}
      <div
        data-testid="ai-mode-section"
        className="rounded-lg border border-border-default bg-card/50 p-4 sm:p-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <h3 className="text-base font-semibold text-foreground">
              {t.privacySettings.aiModeTitle}
            </h3>
            <p className="mt-1 text-xs leading-4 text-muted-foreground sm:leading-normal">
              {(() => {
                if (!aiMode) return t.privacySettings.aiModeDescScanning;
                const recLabel =
                  aiMode.recommended === "efficiency"
                    ? t.privacySettings.efficiencyMode
                    : t.privacySettings.privacyMode;
                return t.privacySettings.aiModeRecommended(recLabel);
              })()}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={fetchAiMode}
            disabled={aiModeBusy || aiModeLoadState === "loading"}
          >
            <RefreshCwIcon
              className={cn(
                "mr-1 h-3 w-3",
                aiModeLoadState === "loading" && "animate-spin",
              )}
            />{" "}
            {aiModeLoadState === "error"
              ? copy.retry
              : t.privacySettings.detectButton}
          </Button>
        </div>

        {aiModeLoadState === "ready" && aiMode ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:mt-4 sm:gap-3">
              {aiMode.modes
                .filter(
                  (opt) => opt.id === "efficiency" || opt.id === "privacy",
                )
                .map((opt) => {
                  const active = aiMode?.mode === opt.id;
                  const recommended =
                    !!opt.recommended_default || aiMode?.recommended === opt.id;
                  const label =
                    opt.id === "efficiency"
                      ? t.privacySettings.efficiencyMode
                      : t.privacySettings.privacyMode;
                  const description =
                    opt.id === "efficiency"
                      ? t.privacySettings.efficiencyModeDesc
                      : t.privacySettings.privacyModeDesc;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => selectAiMode(opt.id)}
                      disabled={aiModeBusy}
                      aria-pressed={active}
                      className={cn(
                        "flex flex-col gap-1.5 rounded-lg border p-3 text-left transition sm:gap-2 sm:p-4",
                        active
                          ? "border-primary bg-primary/5 ring-1 ring-primary/40"
                          : "border-border-default hover:border-primary/40",
                        aiModeBusy && "opacity-60 cursor-not-allowed",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 whitespace-nowrap">
                        <span className="text-sm font-medium">{label}</span>
                        <div className="flex items-center gap-1.5">
                          {recommended && (
                            <span className="rounded bg-success/10 px-1.5 py-0.5 text-xs font-medium text-success">
                              {t.privacySettings.recommendedTag}
                            </span>
                          )}
                          {active && (
                            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                              {t.privacySettings.enabledTag}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="line-clamp-2 text-xs leading-snug text-muted-foreground sm:line-clamp-none">
                        {description}
                      </p>
                    </button>
                  );
                })}
            </div>
            {formatAiModeDevice(aiMode.device, locale) && (
              <div className="mt-3 text-xs text-muted-foreground/80">
                {t.privacySettings.deviceLabel}{" "}
                <code>{formatAiModeDevice(aiMode.device, locale)}</code>
              </div>
            )}
          </>
        ) : (
          <SettingsStateNotice
            state={aiModeLoadState}
            copy={copy}
            onRetry={fetchAiMode}
            compact
          />
        )}
      </div>

      <details className="group rounded-lg border border-border-default bg-card/35">
        <summary className="cursor-pointer list-none rounded-lg px-5 py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          <span className="flex items-center justify-between gap-4">
            <span>
              <span className="block text-sm font-semibold text-foreground">
                {advancedCopy.advancedHeading}
              </span>
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {advancedCopy.advancedDescription}
              </span>
            </span>
            <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
          </span>
        </summary>
        <div className="space-y-4 border-t border-border-subtle p-4">
          {/* ─── Path denylist (folders the agent can't read) ─── */}
          <div
            data-testid="path-denylist-section"
            className="rounded-lg border border-border-default bg-card/50 p-5"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1">
                <h3 className="text-base font-semibold text-foreground">
                  {t.privacySettings.pathDenyTitle}
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t.privacySettings.pathDenyDesc}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  setNewPath("");
                  setShowAddPathDialog(true);
                }}
                disabled={denylistLoadState !== "ready"}
              >
                <PlusIcon className="mr-1 h-3 w-3" />{" "}
                {t.privacySettings.addPathButton}
              </Button>
            </div>

            {denylistLoadState === "ready" && denylist ? (
              <div className="mt-4 rounded-lg border border-border-subtle divide-y divide-border/40">
                {denylist.paths.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                    {t.privacySettings.pathDenyEmpty}
                  </div>
                ) : (
                  denylist.paths.map((p) => (
                    <div
                      key={p}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <code className="truncate font-mono text-xs text-foreground">
                        {p}
                      </code>
                      <button
                        type="button"
                        aria-label={`${copy.removePathTitle}: ${p}`}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setPathToRemove(p)}
                        disabled={denylistBusy}
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <SettingsStateNotice
                state={denylistLoadState}
                copy={copy}
                onRetry={fetchDenylist}
              />
            )}
          </div>

          {/* ─── Constitution profile ─── */}
          <div
            data-testid="outbound-safety-section"
            className="rounded-lg border border-border-default bg-card/50 p-5"
          >
            <h3 className="text-base font-semibold text-foreground">
              {copy.profileTitle}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {copy.profileDescription}{" "}
              <RoutedWebLink
                href="https://github.com/dengdenghua/echo-ai/blob/main/docs/constitution.md"
                className="underline underline-offset-2"
                openTargetSource="privacy-documentation"
              >
                {copy.profileDocLabel}
              </RoutedWebLink>
            </p>

            {profileLoadState === "ready" && profile ? (
              <>
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {profile.available.map((name) => {
                    const active = profile.profile === name;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setConstitutionProfile(name)}
                        disabled={profileBusy || active}
                        aria-pressed={active}
                        className={cn(
                          "flex flex-col gap-1 rounded-lg border p-3 text-left transition",
                          active
                            ? "border-primary bg-primary/5 ring-1 ring-primary/40"
                            : "border-border-default hover:border-primary/40",
                          profileBusy && "opacity-60 cursor-not-allowed",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium">
                            {copy.profiles[name].label}
                          </span>
                          {active && (
                            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                              {copy.active}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground leading-snug">
                          {copy.profiles[name].description}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-border-default p-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{copy.judgeTitle}</div>
                    <div className="text-xs text-muted-foreground leading-snug">
                      {copy.judgeDescription}
                      {judgeLoadState === "ready" &&
                        judge &&
                        !judge.available && (
                          <span className="mt-1 block text-warning">
                            {copy.judgeUnavailable}
                          </span>
                        )}
                    </div>
                    {judgeLoadState !== "ready" && (
                      <SettingsStateNotice
                        state={judgeLoadState}
                        copy={copy}
                        onRetry={fetchJudge}
                        compact
                      />
                    )}
                  </div>
                  <Switch
                    aria-label={copy.judgeSwitchLabel}
                    checked={!!judge?.enabled}
                    disabled={
                      judgeBusy ||
                      judgeLoadState !== "ready" ||
                      !judge?.available
                    }
                    onCheckedChange={(v) => setJudgeEnabled(v)}
                  />
                </div>
              </>
            ) : (
              <SettingsStateNotice
                state={profileLoadState}
                copy={copy}
                onRetry={fetchProfile}
              />
            )}
          </div>

          <ReachControl />

          {/* ─── Alternative unlock paths ─── */}
          <UnlockPathsDetails />
        </div>
      </details>

      <FactoryResetSection onOpen={() => setShowFactoryResetDialog(true)} />

      <AddDenylistPathDialog
        open={showAddPathDialog}
        setOpen={setShowAddPathDialog}
        busy={denylistBusy}
        newPath={newPath}
        setNewPath={setNewPath}
        onAdd={addDenylistPath}
      />

      <RemoveDenylistPathDialog
        pathToRemove={pathToRemove}
        setPathToRemove={setPathToRemove}
        busy={denylistBusy}
        onRemove={removeDenylistPath}
      />

      <FactoryResetDialog
        open={showFactoryResetDialog}
        setOpen={setShowFactoryResetDialog}
        pending={factoryResetPending}
        confirmText={factoryResetConfirmText}
        setConfirmText={setFactoryResetConfirmText}
        onConfirm={handleFactoryReset}
      />
    </section>
  );
}
