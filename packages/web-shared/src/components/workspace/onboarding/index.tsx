import { QueryClientContext } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  MessageSquareIcon,
  CodeIcon,
  UsersIcon,
  GlobeIcon,
  GitBranchIcon,
  ShoppingBagIcon,
  ClipboardListIcon,
  SearchIcon,
  PanelLeftIcon,
  TerminalIcon,
  AtSignIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CpuIcon,
  LayersIcon,
  PlusIcon,
  RocketIcon,
  Settings2Icon,
  SparklesIcon,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { ComposerImageInjectionDetail } from "@/components/workspace/chat-input-box/helpers";
import { useAddPulseTopic } from "@/core/assistant/control";
import { useEngines } from "@/core/engines/api";
import { emitOpenSettings } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { FIRST_TASK_COPY } from "@/core/i18n/locales/first-task";
import {
  onboardingGoldenCopy,
  OPEN_ONBOARDING_EVENT,
} from "@/core/i18n/locales/onboarding-golden";
import { useModels } from "@/core/models/hooks";
import { hasAnsweringModel } from "@/core/models/readiness";
import { useWorkspaceFocusView } from "@/core/settings/workspace-view-mode";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import { cn } from "@/lib/utils";
import { OnboardingStep } from "./onboarding-step";
import {
  OnboardingCompanionStrip,
  OnboardingStarterTasks,
} from "./onboarding-companion-panel";

const STORAGE_KEY = "echo:onboarding_completed";
const onboardingStorageKey = () => actorScopedStorageKey(STORAGE_KEY);
const TOTAL_STEPS = 4;

export { OPEN_ONBOARDING_EVENT };

function hasOnboardingQueryFlag(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("onboarding") === "1") {
      return true;
    }
    const hash = window.location.hash || "";
    const qIdx = hash.indexOf("?");
    if (qIdx >= 0) {
      return new URLSearchParams(hash.slice(qIdx + 1)).get("onboarding") === "1";
    }
  } catch {
    // Ignore malformed URLs.
  }
  return false;
}

export function OnboardingGuide({
  autoOpen = true,
}: {
  autoOpen?: boolean;
} = {}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    const syncFromUrl = () => {
      if (hasOnboardingQueryFlag()) {
        setStep(0);
        setOpen(true);
      }
    };
    const onOpenEvent = () => {
      setStep(0);
      setOpen(true);
    };
    if (hasOnboardingQueryFlag()) {
      setStep(0);
      setOpen(true);
    } else if (autoOpen && !readActorScopedStorageValue(STORAGE_KEY)) {
      setOpen(true);
    }
    window.addEventListener("hashchange", syncFromUrl);
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener(OPEN_ONBOARDING_EVENT, onOpenEvent);
    return () => {
      window.removeEventListener("hashchange", syncFromUrl);
      window.removeEventListener("popstate", syncFromUrl);
      window.removeEventListener(OPEN_ONBOARDING_EVENT, onOpenEvent);
    };
  }, [autoOpen]);

  const handleDismiss = useCallback(() => {
    localStorage.setItem(onboardingStorageKey(), "true");
    setOpen(false);
  }, []);

  const handleNext = useCallback(() => {
    if (step < TOTAL_STEPS - 1) {
      setStep((s) => s + 1);
    } else {
      handleDismiss();
    }
  }, [step, handleDismiss]);

  const handlePrev = useCallback(() => {
    setStep((s) => Math.max(0, s - 1));
  }, []);

  const handleOpenModelSettings = useCallback(() => {
    handleDismiss();
    emitOpenSettings("models");
  }, [handleDismiss]);

  const handleLaunchHeroTask = useCallback(
    (prompt: string) => {
      const detail: ComposerImageInjectionDetail = { text: prompt };
      window.dispatchEvent(
        new CustomEvent("echo:inject-composer-images", { detail }),
      );
      handleDismiss();
    },
    [handleDismiss],
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && handleDismiss()}>
      <DialogContent
        className="sm:max-w-lg md:max-w-xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{t.onboarding.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {t.onboarding.welcomeDesc}
        </DialogDescription>

        {/* Step content with transition */}
        <div className="min-h-[320px] flex items-center justify-center">
          <div
            key={step}
            className="w-full animate-in fade-in slide-in-from-right-4 duration-slow"
          >
            {step === 0 && (
              <WelcomeStep onOpenModelSettings={handleOpenModelSettings} />
            )}
            {step === 1 && <ChatModesStep />}
            {step === 2 && <KeyFeaturesStep onOpenCompanion={handleDismiss} />}
            {step === 3 && (
              <QuickTipsStep
                onLaunchTask={handleLaunchHeroTask}
                onOpenCompanion={handleDismiss}
              />
            )}
          </div>
        </div>

        {/* Navigation */}
        <div className="flex items-center justify-between pt-2 border-t">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleDismiss}
            className="text-muted-foreground"
          >
            {t.onboarding.skip}
          </Button>

          {/* Step dots */}
          <div className="flex items-center gap-1.5">
            {Array.from({ length: TOTAL_STEPS }).map((_, i) => (
              <button
                key={i}
                onClick={() => setStep(i)}
                className={cn(
                  "size-2 rounded-lg transition-all duration-base",
                  i === step
                    ? "bg-primary w-5"
                    : "bg-muted-foreground/30 hover:bg-muted-foreground/50",
                )}
                aria-label={t.onboarding.goToStep(i + 1)}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <Button variant="outline" size="sm" onClick={handlePrev}>
                <ChevronLeftIcon className="size-4" />
                {t.onboarding.previous}
              </Button>
            )}
            {step === TOTAL_STEPS - 1 && (
              <Button
                variant="outline"
                size="sm"
                data-testid="onboarding-open-model-settings"
                onClick={handleOpenModelSettings}
              >
                <Settings2Icon className="size-4" />
                {t.streaming.openModelSettings}
              </Button>
            )}
            <Button size="sm" onClick={handleNext}>
              {step < TOTAL_STEPS - 1 ? (
                <>
                  {t.onboarding.next}
                  <ChevronRightIcon className="size-4" />
                </>
              ) : (
                <>
                  {t.onboarding.getStarted}
                  <RocketIcon className="size-4" />
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function useOptionalDetectedEngines() {
  const qc = useContext(QueryClientContext);
  const query = useEngines(Boolean(qc));
  return useMemo(() => {
    const list = qc ? (query.data?.engines ?? []) : [];
    return list.filter(
      (engine) =>
        engine.supported &&
        (engine.state === "ready" || engine.state === "update_available"),
    );
  }, [qc, query.data?.engines]);
}

/* ---------- Step 1: Welcome ---------- */
function WelcomeStep({
  onOpenModelSettings,
}: {
  onOpenModelSettings: () => void;
}) {
  const { t, locale } = useI18n();
  const { models, isLoading } = useModels();
  const detectedEngines = useOptionalDetectedEngines();
  const { focusView, setFocusView } = useWorkspaceFocusView();
  const ready = hasAnsweringModel(models) || detectedEngines.length > 0;
  const copy = FIRST_TASK_COPY[locale];
  const golden = onboardingGoldenCopy(locale);

  return (
    <OnboardingStep
      title={t.onboarding.welcomeToEcho}
      description={t.onboarding.yourAIPlatform}
    >
      <div className="flex flex-col items-center gap-3.5">
        <div
          aria-hidden="true"
          className="rounded-2xl border border-primary/20 bg-primary/10 p-3.5 text-primary"
        >
          <SparklesIcon className="size-9" />
        </div>
        <p className="text-muted-foreground text-sm max-w-sm">
          {t.onboarding.welcomeDesc}
        </p>
        {!isLoading ? (
          <div
            data-testid="onboarding-model-readiness"
            className={cn(
              "inline-flex flex-wrap items-center justify-center gap-2 rounded-full border px-3 py-1.5 text-xs",
              ready
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-warning/30 bg-warning/10 text-foreground",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-2 rounded-full",
                ready ? "bg-emerald-500" : "bg-warning",
              )}
            />
            <span>{ready ? copy.ready : copy.setup}</span>
            {!ready ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid="onboarding-quick-model-setup"
                onClick={onOpenModelSettings}
                className="h-6 px-2 text-micro"
              >
                {copy.configure}
              </Button>
            ) : null}
          </div>
        ) : null}

        {detectedEngines.length > 0 ? (
          <div
            data-testid="onboarding-detected-engines"
            className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-border/60 bg-muted/30 px-3 py-1.5 text-xs"
          >
            <CpuIcon className="size-3.5 text-primary shrink-0" aria-hidden="true" />
            <span className="font-medium text-foreground/90">
              {golden.detectedEnginesTitle(detectedEngines.length)}
            </span>
            {detectedEngines.slice(0, 4).map((engine) => (
              <span
                key={engine.id}
                className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-micro font-medium text-emerald-700 dark:text-emerald-300"
              >
                {engine.name}
              </span>
            ))}
          </div>
        ) : null}

        <div
          data-testid="onboarding-workspace-mode"
          className="w-full space-y-1.5 pt-1 text-left"
        >
          <div className="text-center text-micro text-muted-foreground">
            {golden.workspaceModeLabel}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="onboarding-mode-personal"
              aria-pressed={focusView}
              onClick={() => setFocusView(true)}
              className={cn(
                "flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-colors",
                focusView
                  ? "border-primary bg-primary/8 text-foreground"
                  : "border-border/70 bg-card/50 text-muted-foreground hover:border-primary/40 hover:text-foreground",
              )}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <SparklesIcon className="size-3.5 text-primary" aria-hidden="true" />
                <span>{golden.personalModeTitle}</span>
              </div>
              <span className="text-micro leading-snug text-muted-foreground">
                {golden.personalModeDesc}
              </span>
            </button>

            <button
              type="button"
              data-testid="onboarding-mode-team"
              aria-pressed={!focusView}
              onClick={() => setFocusView(false)}
              className={cn(
                "flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-colors",
                !focusView
                  ? "border-primary bg-primary/8 text-foreground"
                  : "border-border/70 bg-card/50 text-muted-foreground hover:border-primary/40 hover:text-foreground",
              )}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <LayersIcon className="size-3.5 text-primary" aria-hidden="true" />
                <span>{golden.teamModeTitle}</span>
              </div>
              <span className="text-micro leading-snug text-muted-foreground">
                {golden.teamModeDesc}
              </span>
            </button>
          </div>
        </div>
      </div>
    </OnboardingStep>
  );
}

/* ---------- Step 2: Task Capabilities ---------- */
function ChatModesStep() {
  const { t } = useI18n();
  const modes = [
    {
      icon: MessageSquareIcon,
      title: t.onboarding.modeChat,
      desc: t.onboarding.modeChatDesc,
      color: "text-info bg-info/10",
    },
    {
      icon: CodeIcon,
      title: t.onboarding.modeCode,
      desc: t.onboarding.modeCodeDesc,
      color: "text-success bg-success/10",
    },
    {
      icon: UsersIcon,
      title: t.onboarding.modeTeam,
      desc: t.onboarding.modeTeamDesc,
      color: "text-chart-1 bg-chart-1/10",
    },
  ];

  return (
    <OnboardingStep
      title={t.onboarding.chatModes}
      description={t.onboarding.chatModesDesc}
    >
      <div className="grid grid-cols-3 gap-3">
        {modes.map((mode) => (
          <div
            key={mode.title}
            className="flex flex-col items-center gap-2 rounded-lg border p-4 hover:bg-accent/50 transition-colors"
          >
            <div className={cn("rounded-lg p-2.5", mode.color)}>
              <mode.icon className="size-5" />
            </div>
            <span className="font-medium text-sm">{mode.title}</span>
            <span className="text-muted-foreground text-xs text-center">
              {mode.desc}
            </span>
          </div>
        ))}
      </div>
    </OnboardingStep>
  );
}

/* ---------- Step 3: Key Features ---------- */
function KeyFeaturesStep({
  onOpenCompanion,
}: {
  onOpenCompanion?: () => void;
}) {
  const { t } = useI18n();
  const features = [
    {
      icon: GlobeIcon,
      title: t.onboarding.featureAgentWorld,
      desc: t.onboarding.featureAgentWorldDesc,
      color: "text-info bg-info/10",
    },
    {
      icon: GitBranchIcon,
      title: t.onboarding.featureWorkflows,
      desc: t.onboarding.featureWorkflowsDesc,
      color: "text-chart-7 bg-chart-7/10",
    },
    {
      icon: ShoppingBagIcon,
      title: t.onboarding.featureSkillsMarket,
      desc: t.onboarding.featureSkillsMarketDesc,
      color: "text-chart-3 bg-chart-3/10",
    },
    {
      icon: ClipboardListIcon,
      title: t.onboarding.featureTaskBoard,
      desc: t.onboarding.featureTaskBoardDesc,
      color: "text-success bg-success/10",
    },
  ];

  return (
    <OnboardingStep
      title={t.onboarding.keyFeatures}
      description={t.onboarding.keyFeaturesDesc}
    >
      <div className="grid grid-cols-2 gap-3">
        {features.map((feature) => (
          <div
            key={feature.title}
            className="flex items-start gap-3 rounded-lg border p-3 hover:bg-accent/50 transition-colors"
          >
            <div className={cn("rounded-lg p-2 shrink-0", feature.color)}>
              <feature.icon className="size-4" />
            </div>
            <div className="text-left">
              <div className="font-medium text-sm">{feature.title}</div>
              <div className="text-muted-foreground text-xs">
                {feature.desc}
              </div>
            </div>
          </div>
        ))}
      </div>
      <OnboardingCompanionStrip onOpenCompanion={onOpenCompanion} />
    </OnboardingStep>
  );
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad|ipod/i.test(
    navigator.platform || navigator.userAgent || "",
  );
}

/* ---------- Step 4: Quick Tips ---------- */
function QuickTipsStep({
  onLaunchTask,
  onOpenCompanion,
}: {
  onLaunchTask: (prompt: string) => void;
  onOpenCompanion?: () => void;
}) {
  const { t, locale } = useI18n();
  const copy = FIRST_TASK_COPY[locale];
  const golden = onboardingGoldenCopy(locale);
  const addTopic = useAddPulseTopic();
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(() => new Set());
  const modKey = isMacPlatform() ? "⌘" : "Ctrl";
  const shortcuts = [
    {
      icon: SearchIcon,
      keys: `${modKey} + K`,
      label: t.onboarding.tipSearch,
    },
    {
      icon: PanelLeftIcon,
      keys: `${modKey} + B`,
      label: t.onboarding.tipToggleSidebar,
    },
    {
      icon: TerminalIcon,
      keys: "/",
      label: t.onboarding.tipSlashCommands,
    },
    {
      icon: AtSignIcon,
      keys: "@",
      label: t.onboarding.tipMentionAgents,
    },
  ];
  const heroTasks = copy.tasks;

  const handleSubscribePreset = (preset: {
    id: string;
    label: string;
    query: string;
  }) => {
    if (subscribedIds.has(preset.id)) return;
    setSubscribedIds((prev) => new Set(prev).add(preset.id));
    addTopic.mutate(
      { label: preset.label, query: preset.query },
      {
        onError: () => {
          setSubscribedIds((prev) => {
            const next = new Set(prev);
            next.delete(preset.id);
            return next;
          });
        },
      },
    );
  };

  return (
    <OnboardingStep
      title={t.onboarding.quickTips}
      description={t.onboarding.quickTipsDesc}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2.5">
          {shortcuts.map((shortcut) => (
            <div
              key={shortcut.label}
              className="flex items-center gap-3 rounded-lg border p-2.5 hover:bg-accent/50 transition-colors"
            >
              <shortcut.icon className="size-4 text-muted-foreground shrink-0" />
              <div className="text-left">
                <kbd className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono font-medium">
                  {shortcut.keys}
                </kbd>
                <div className="text-muted-foreground text-xs mt-1">
                  {shortcut.label}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-1.5 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-left">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-xs font-medium text-foreground">
              {golden.pulseSectionTitle}
            </span>
            <span className="text-micro text-muted-foreground">
              {golden.pulseSectionHint}
            </span>
          </div>
          <div
            data-testid="onboarding-pulse-presets"
            className="flex flex-wrap gap-1.5"
          >
            {golden.pulsePresets.map((preset) => {
              const subscribed = subscribedIds.has(preset.id);
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`onboarding-pulse-preset-${preset.id}`}
                  aria-pressed={subscribed}
                  onClick={() => handleSubscribePreset(preset)}
                  className={cn(
                    "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors",
                    subscribed
                      ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                      : "border-border/70 bg-background text-foreground/85 hover:border-primary/40 hover:text-foreground",
                  )}
                >
                  {subscribed ? (
                    <CheckIcon className="size-3" aria-hidden="true" />
                  ) : (
                    <PlusIcon className="size-3" aria-hidden="true" />
                  )}
                  <span>{preset.label}</span>
                  {subscribed ? (
                    <span className="text-micro opacity-80">
                      · {golden.pulseSubscribed}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-border/70 bg-muted/25 p-2.5 text-left">
          <div className="text-xs font-medium text-foreground">
            {copy.tryTask}
          </div>
          <div
            data-testid="onboarding-hero-tasks"
            className="flex flex-wrap gap-1.5"
          >
            {heroTasks.map((task) => (
              <Button
                key={task.id}
                type="button"
                size="sm"
                variant="outline"
                data-testid={`onboarding-hero-task-${task.id}`}
                onClick={() => onLaunchTask(task.prompt)}
                className="h-7 rounded-full px-3 text-xs"
              >
                {task.label}
              </Button>
            ))}
          </div>
        </div>

        <OnboardingStarterTasks
          onLaunchTask={onLaunchTask}
          onOpenCompanion={onOpenCompanion}
        />
      </div>
    </OnboardingStep>
  );
}
