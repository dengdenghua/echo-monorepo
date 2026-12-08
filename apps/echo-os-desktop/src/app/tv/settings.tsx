import { useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronRight, Settings, SlidersHorizontal } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  COMPANION_HIDDEN_KEY,
  COMPANION_PREFS_EVENT,
  type CompanionPrefsDetail,
  hasElectronCompanionBridge,
  isWebCompanionVisible,
  readElectronCompanionEnabled,
} from "@/components/companion/companion-preferences";
import { readCachedDefaultShellMode } from "@/core/appliance/profile";
import { I18nContext } from "@/core/i18n/context";
import {
  SHELL_MODE_CHANGED_EVENT,
  chooseShellMode,
  readEffectiveShellMode,
  type ShellMode,
} from "@/core/router/shell-mode";
import {
  normalizeTVPicture,
  readTVPreferences,
  saveTVPreferences,
  TV_PICTURE_PRESETS,
  type TVPictureSettings,
  type TVPreferences,
  type TVProfileId,
} from "@/core/tv/preferences";
import {
  createParentMathChallenge,
  fetchTVOSState,
  updateTVAutomations,
  updateTVProfile,
  type TVAutomationConfig,
} from "@/core/tv/tv-os";
import { TVLibrarySettings } from "./library-settings";
import { TVModelSettings } from "./model-settings";
import { TVPluginSettings } from "./plugin-settings";
import {
  AMBIENCE_OPTIONS,
  detectHostPlatformLabel,
  PROFILE_MODES,
  TV_SETTINGS_SECTIONS,
  type TVSettingsSection,
} from "./settings-constants";
import { TVDeviceSettings } from "./settings-device";
import { TVGeneralSettings, TVParentGateDialog } from "./settings-general";
import { useTVAction } from "./settings-shared";
import { TVSmartHomeSettings } from "./settings-smart-home";
import { useTVDialogFocus } from "./use-tv-focus";

export { detectHostPlatformLabel, type TVSettingsSection };

export function TVSettings({
  onClose,
  initialSection = "general",
  direct = false,
  focusTarget = null,
  onOpenPluginStore,
  onCatalogRefresh,
  onOpenRemotePair,
  onEnterScreensaver,
}: {
  onClose: () => void;
  initialSection?: TVSettingsSection;
  direct?: boolean;
  focusTarget?: "scenes" | "picture" | null;
  onOpenPluginStore?: () => void;
  onCatalogRefresh?: () => void;
  onOpenRemotePair?: () => void;
  onEnterScreensaver?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useTVDialogFocus(root);
  const i18n = useContext(I18nContext);
  const currentLocale = i18n?.locale ?? "zh-CN";
  const [section, setSection] = useState<TVSettingsSection>(initialSection),
    [preferences, setPreferences] = useState(readTVPreferences);
  const [overview, setOverview] = useState(
    initialSection === "general" && !direct,
  );
  const [localFocusTarget, setLocalFocusTarget] = useState<
    "scenes" | "picture" | null
  >(focusTarget);

  useEffect(() => {
    setLocalFocusTarget(focusTarget);
  }, [focusTarget]);

  const effectiveFocusTarget = localFocusTarget ?? focusTarget;

  useEffect(() => {
    if (overview) return;
    const targetId =
      section === "smart-home" && effectiveFocusTarget === "scenes"
        ? "#tv-smart-home-scenes"
        : section === "general" && effectiveFocusTarget === "picture"
          ? "#tv-picture-grading"
          : null;
    if (!targetId) return;
    const target = root.current?.querySelector<HTMLElement>(targetId);
    if (!target) return;
    target.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    target
      .querySelector<HTMLElement>(
        "[data-tv-initial]:not(:disabled), [data-tv-focus]:not(:disabled):not([aria-disabled='true'])",
      )
      ?.focus();
  }, [effectiveFocusTarget, overview, section]);

  const tvGeneralOSQuery = useQuery({
    queryKey: ["tv-os-state"],
    queryFn: ({ signal }) => fetchTVOSState(signal),
    retry: false,
  });
  const hasParentPin = Boolean(tvGeneralOSQuery.data?.has_parent_pin);
  const [automations, setAutomations] = useState<TVAutomationConfig>({
    night_guard_enabled: false,
    night_guard_hour: 23,
    kids_watch_limit_minutes: 40,
    pause_half_light_enabled: preferences.pauseHalfLight !== false,
    screensaver_minutes: preferences.screensaverMinutes ?? 5,
  });

  useEffect(() => {
    const serverAuto = tvGeneralOSQuery.data?.automations;
    if (serverAuto) {
      setAutomations(serverAuto);
    }
  }, [tvGeneralOSQuery.data?.automations]);

  const [pinDraft, setPinDraft] = useState("");
  const [parentGateTarget, setParentGateTarget] = useState<TVProfileId | null>(
    null,
  );
  const [mathChallenge, setMathChallenge] = useState(() =>
    createParentMathChallenge(),
  );
  const [parentAnswer, setParentAnswer] = useState("");
  const [parentError, setParentError] = useState("");

  const applyProfile = async (profileId: TVProfileId) => {
    const next: TVPreferences = {
      ...preferences,
      profile: profileId,
      ...(profileId === "elder"
        ? { largeText: true, voiceTtsEnabled: true }
        : {}),
    };
    saveTVPreferences(next);
    setPreferences(next);
    await updateTVProfile({
      profile_id: profileId,
      ...(profileId === "elder" ? { large_text: true, voice_tts: true } : {}),
    }).catch(() => {});
  };

  const saveAutomationPatch = async (patch: Partial<TVAutomationConfig>) => {
    const next = { ...automations, ...patch };
    setAutomations(next);
    if ("pause_half_light_enabled" in patch || "screensaver_minutes" in patch) {
      const nextPrefs = {
        ...preferences,
        ...(patch.pause_half_light_enabled !== undefined
          ? { pauseHalfLight: patch.pause_half_light_enabled }
          : {}),
        ...(patch.screensaver_minutes !== undefined
          ? { screensaverMinutes: patch.screensaver_minutes }
          : {}),
      };
      saveTVPreferences(nextPrefs);
      setPreferences(nextPrefs);
    }
    await updateTVAutomations(patch).catch(() => {});
  };

  const [shellMode, setShellMode] = useState<ShellMode>(() =>
    readEffectiveShellMode(readCachedDefaultShellMode()),
  );
  const isElectronCompanion = hasElectronCompanionBridge();
  const [companionVisible, setCompanionVisible] = useState<boolean>(() =>
    isElectronCompanion ? true : isWebCompanionVisible(),
  );

  useEffect(() => {
    const onShellMode = (event: Event) => {
      const next = (event as CustomEvent<{ mode?: ShellMode }>).detail?.mode;
      if (next === "desktop" || next === "tv") setShellMode(next);
    };
    window.addEventListener(SHELL_MODE_CHANGED_EVENT, onShellMode);
    if (!isElectronCompanion) {
      setCompanionVisible(isWebCompanionVisible());
      const onPrefs = (event: Event) => {
        const detail = (event as CustomEvent<CompanionPrefsDetail>).detail;
        if (detail?.action === "visibility") setCompanionVisible(detail.visible);
      };
      const onStorage = (event: StorageEvent) => {
        if (event.key === COMPANION_HIDDEN_KEY) {
          setCompanionVisible(event.newValue !== "1");
        }
      };
      window.addEventListener(COMPANION_PREFS_EVENT, onPrefs);
      window.addEventListener("storage", onStorage);
      return () => {
        window.removeEventListener(SHELL_MODE_CHANGED_EVENT, onShellMode);
        window.removeEventListener(COMPANION_PREFS_EVENT, onPrefs);
        window.removeEventListener("storage", onStorage);
      };
    }
    let active = true;
    void readElectronCompanionEnabled().then((enabled) => {
      if (active && typeof enabled === "boolean") setCompanionVisible(enabled);
    });
    return () => {
      active = false;
      window.removeEventListener(SHELL_MODE_CHANGED_EVENT, onShellMode);
    };
  }, [isElectronCompanion]);

  const selected = TV_SETTINGS_SECTIONS.find((s) => s.id === section)!;
  const SectionIcon = overview ? Settings : selected.icon;

  const openSection = (
    id: TVSettingsSection,
    target: "scenes" | "picture" | null = null,
  ) => {
    setLocalFocusTarget(target);
    setSection(id);
    setOverview(false);
    if (!target) {
      requestAnimationFrame(() => {
        const content =
          root.current?.querySelector<HTMLElement>(".tv-settings-content");
        const candidate =
          content?.querySelector<HTMLElement>(
            "[data-tv-initial], [data-tv-focus]:not(:disabled):not(.tv-picture-reset)",
          ) ??
          content?.querySelector<HTMLElement>("[data-tv-focus]:not(:disabled)");
        candidate?.focus();
      });
    }
  };

  const back = () => {
    if (overview || direct) onClose();
    else {
      setLocalFocusTarget(null);
      setOverview(true);
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLElement>(`[data-section="${section}"]`)
          ?.focus(),
      );
    }
  };

  const action = useTVAction();
  const currentPicture = normalizeTVPicture(preferences.picture);
  const activePresetIndex = TV_PICTURE_PRESETS.findIndex(
    (preset) => preset.id === currentPicture.preset,
  );
  const activePictureLabel =
    TV_PICTURE_PRESETS.find((preset) => preset.id === currentPicture.preset)
      ?.label ?? "自定义";
  const activeAmbience = preferences.ambience ?? "normal";
  const activeAmbienceLabel =
    AMBIENCE_OPTIONS.find((opt) => opt.id === activeAmbience)?.label ?? "标准";
  const activeProfileLabel =
    PROFILE_MODES.find((mode) => mode.id === (preferences.profile ?? "owner"))
      ?.label ?? "标准模式";
  const statusPillLabel = activeProfileLabel.includes(activePictureLabel)
    ? activeProfileLabel
    : `${activeProfileLabel} · ${activePictureLabel}`;

  const cycleAmbience = () => {
    const idx = AMBIENCE_OPTIONS.findIndex((opt) => opt.id === activeAmbience);
    const nextOpt = AMBIENCE_OPTIONS[(idx + 1) % AMBIENCE_OPTIONS.length]!;
    const next = { ...preferences, ambience: nextOpt.id };
    saveTVPreferences(next);
    setPreferences(next);
  };

  const toggleLargeText = () => {
    const next = { ...preferences, largeText: !preferences.largeText };
    saveTVPreferences(next);
    setPreferences(next);
  };

  const updatePicture = (nextPicture: TVPictureSettings) => {
    const normalized = normalizeTVPicture(nextPicture);
    const next = { ...preferences, picture: normalized };
    saveTVPreferences(next);
    setPreferences(next);
  };

  const patchPictureField = (
    field: "brightness" | "contrast" | "saturation" | "warmth",
    value: number,
  ) => {
    updatePicture({
      ...currentPicture,
      [field]: value,
      preset: "custom",
    });
  };

  return (
    <div
      className="tv-dialog-backdrop tv-settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={root}
        data-tv-dialog
        role="dialog"
        aria-modal="true"
        aria-label="娱乐模式设置"
        className="tv-settings"
        data-overview={overview}
      >
        <header className="tv-panel-header">
          <button data-tv-focus data-tv-back onClick={back}>
            {overview || direct ? "返回" : "返回设置"}
          </button>
          <span className="tv-settings-status-pill">{statusPillLabel}</span>
        </header>
        <div className="tv-settings-layout">
          <div className="tv-settings-intro">
            <span className="tv-settings-symbol">
              <SectionIcon />
            </span>
            <div className="tv-settings-intro-copy">
              <h2>{overview ? "设置" : selected.label}</h2>
              <p>{overview ? "Echo OS" : selected.description}</p>
            </div>
          </div>
          {overview && (
            <div className="tv-settings-overview">
              <div
                className="tv-quick-profiles"
                role="group"
                aria-label="成员模式快捷切换"
              >
                {PROFILE_MODES.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    data-tv-focus
                    aria-pressed={(preferences.profile ?? "owner") === mode.id}
                    onClick={() => {
                      const activeProfile = preferences.profile ?? "owner";
                      if (activeProfile === "kids" && mode.id !== "kids") {
                        setParentGateTarget(mode.id);
                        setMathChallenge(createParentMathChallenge());
                        setParentAnswer("");
                        setParentError("");
                        return;
                      }
                      void action.run(
                        () => applyProfile(mode.id),
                        `已切换至${mode.label}`,
                      );
                    }}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div
                className="tv-quick-picture"
                data-testid="tv-quick-picture"
              >
                <div className="tv-quick-picture-head">
                  <span>
                    <SlidersHorizontal size={15} aria-hidden="true" /> 画质模式
                  </span>
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-quick-link"
                    onClick={() => openSection("general", "picture")}
                  >
                    画质精调
                  </button>
                </div>
                <div
                  className="tv-picture-presets"
                  role="group"
                  aria-label="快捷画质预设"
                  data-active-index={activePresetIndex}
                  style={
                    { "--preset-index": activePresetIndex } as CSSProperties
                  }
                >
                  {TV_PICTURE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-tv-focus
                      data-tv-initial={
                        currentPicture.preset === preset.id ||
                        (currentPicture.preset === "custom" &&
                          preset.id === "standard")
                          ? true
                          : undefined
                      }
                      aria-pressed={currentPicture.preset === preset.id}
                      onClick={() => updatePicture(preset.settings)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div
                className="tv-quick-grid"
                data-testid="tv-quick-settings"
                role="group"
                aria-label="快捷设置"
              >
                <button
                  type="button"
                  data-tv-focus
                  className="tv-quick-tile"
                  aria-label="切换客厅氛围"
                  aria-pressed={activeAmbience !== "normal"}
                  onClick={cycleAmbience}
                >
                  <strong>客厅氛围</strong>
                  <small>{activeAmbienceLabel}</small>
                </button>
                <button
                  type="button"
                  data-tv-focus
                  className="tv-quick-tile"
                  aria-pressed={Boolean(preferences.largeText)}
                  onClick={toggleLargeText}
                >
                  <strong>大号文字</strong>
                  <small>{preferences.largeText ? "已开启" : "标准字号"}</small>
                </button>
                {onEnterScreensaver ? (
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-quick-tile"
                    onClick={() => {
                      onClose();
                      onEnterScreensaver();
                    }}
                  >
                    <strong>艺术屏保</strong>
                    <small>立即休眠画框</small>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-quick-tile"
                    aria-pressed={Boolean(preferences.reduceMotion)}
                    onClick={() => {
                      const next = {
                        ...preferences,
                        reduceMotion: !preferences.reduceMotion,
                      };
                      saveTVPreferences(next);
                      setPreferences(next);
                    }}
                  >
                    <strong>减少动效</strong>
                    <small>
                      {preferences.reduceMotion ? "已开启" : "流畅动效"}
                    </small>
                  </button>
                )}
                {onOpenRemotePair ? (
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-quick-tile"
                    onClick={() => {
                      onClose();
                      onOpenRemotePair();
                    }}
                  >
                    <strong>手机遥控</strong>
                    <small>扫码触控与语音</small>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-tv-focus
                    className="tv-quick-tile"
                    aria-pressed={shellMode === "tv"}
                    onClick={() => {
                      const next: ShellMode =
                        shellMode === "tv" ? "desktop" : "tv";
                      chooseShellMode(next);
                      setShellMode(next);
                    }}
                  >
                    <strong>默认启动</strong>
                    <small>{shellMode === "tv" ? "娱乐模式" : "工作模式"}</small>
                  </button>
                )}
              </div>
              <p className="tv-settings-group-label">全部设置</p>
              <nav aria-label="设置分类">
                {TV_SETTINGS_SECTIONS.map((s) => (
                  <button
                    data-tv-focus
                    data-section={s.id}
                    key={s.id}
                    onClick={() => openSection(s.id)}
                  >
                    <s.icon />
                    <span>{s.label}</span>
                    <ChevronRight />
                  </button>
                ))}
              </nav>
            </div>
          )}
          {!overview && (
            <div className="tv-settings-workspace">
              <nav className="tv-settings-sidebar" aria-label="设置导航">
                {TV_SETTINGS_SECTIONS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    data-tv-focus
                    data-section={s.id}
                    aria-current={section === s.id ? "page" : undefined}
                    onClick={() => openSection(s.id)}
                  >
                    <s.icon size={16} aria-hidden="true" />
                    <span>{s.label}</span>
                  </button>
                ))}
              </nav>
              <div className="tv-settings-content" key={section}>
                {section === "general" && (
                  <TVGeneralSettings
                    preferences={preferences}
                    setPreferences={setPreferences}
                    saveTVPreferences={saveTVPreferences}
                    currentPicture={currentPicture}
                    activePresetIndex={activePresetIndex}
                    updatePicture={updatePicture}
                    patchPictureField={patchPictureField}
                    effectiveFocusTarget={effectiveFocusTarget}
                    shellMode={shellMode}
                    setShellMode={setShellMode}
                    isElectronCompanion={isElectronCompanion}
                    companionVisible={companionVisible}
                    setCompanionVisible={setCompanionVisible}
                    hasParentPin={hasParentPin}
                    pinDraft={pinDraft}
                    setPinDraft={setPinDraft}
                    refetchGeneralOS={() => tvGeneralOSQuery.refetch()}
                    applyProfile={applyProfile}
                    onStartParentGate={(target) => {
                      setParentGateTarget(target);
                      setMathChallenge(createParentMathChallenge());
                      setParentAnswer("");
                      setParentError("");
                    }}
                    automations={automations}
                    saveAutomationPatch={saveAutomationPatch}
                    onClose={onClose}
                    onEnterScreensaver={onEnterScreensaver}
                    onOpenRemotePair={onOpenRemotePair}
                    i18n={i18n}
                    currentLocale={currentLocale}
                    action={action}
                  />
                )}
                {section === "smart-home" && (
                  <section>
                    <h3>智能家居</h3>
                    <TVSmartHomeSettings
                      preferences={preferences}
                      onSavePreferences={(next) => {
                        saveTVPreferences(next);
                        setPreferences(next);
                      }}
                      tvOSData={tvGeneralOSQuery.data}
                      refetchTvOS={() => tvGeneralOSQuery.refetch()}
                      action={action}
                    />
                    {action.feedback}
                  </section>
                )}
                {section === "models" && <TVModelSettings />}
                {section === "sources" && (
                  <TVLibrarySettings onCatalogRefresh={onCatalogRefresh} />
                )}
                {section === "plugins" && (
                  <TVPluginSettings onOpenStore={onOpenPluginStore} />
                )}
                {section === "device" && (
                  <TVDeviceSettings
                    preferences={preferences}
                    onSavePreferences={(next) => {
                      saveTVPreferences(next);
                      setPreferences(next);
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>
        <footer className="tv-settings-footer" aria-hidden="true">
          <span>
            <kbd>↑↓</kbd> 移动
          </span>
          <span>
            <kbd>←→</kbd> 调参
          </span>
          <span>
            <kbd>确认</kbd> 选择
          </span>
          <span>
            <kbd>返回</kbd> 上一层
          </span>
        </footer>
        {parentGateTarget && (
          <TVParentGateDialog
            parentGateTarget={parentGateTarget}
            hasParentPin={hasParentPin}
            mathChallenge={mathChallenge}
            parentAnswer={parentAnswer}
            setParentAnswer={setParentAnswer}
            parentError={parentError}
            setParentError={setParentError}
            busy={action.busy}
            onCancel={() => {
              setParentGateTarget(null);
              setParentError("");
            }}
            onVerified={(target, viaPin) => {
              setParentGateTarget(null);
              setParentError("");
              void action.run(
                () => applyProfile(target),
                viaPin
                  ? "家长 PIN 验证通过，模式已切换"
                  : "家长验证通过，模式已切换",
              );
            }}
          />
        )}
      </section>
    </div>
  );
}
