import {
  useEffect,
  useState,
  type ContextType,
  type CSSProperties,
} from "react";
import {
  ChevronDown,
  ChevronRight,
  Mic,
  Shield,
  SlidersHorizontal,
} from "lucide-react";
import {
  refreshElectronCompanion,
  resetWebCompanionPositions,
  setElectronCompanionEnabled,
  setWebCompanionVisible,
} from "@/components/companion/companion-preferences";
import type { I18nContext } from "@/core/i18n/context";
import { chooseShellMode, type ShellMode } from "@/core/router/shell-mode";
import {
  buildTVPictureFilter,
  DEFAULT_TV_PICTURE,
  isDefaultTVPicture,
  TV_PICTURE_PRESETS,
  type TVPictureSettings,
  type TVPreferences,
  type TVProfileId,
} from "@/core/tv/preferences";
import {
  setParentPin,
  type TVAutomationConfig,
} from "@/core/tv/tv-os";
import {
  AMBIENCE_OPTIONS,
  PICTURE_SLIDERS,
  PROFILE_MODES,
  TV_LANGUAGE_OPTIONS,
} from "./settings-constants";
import { type useTVAction } from "./settings-shared";
import {
  moveWallpaperFocus,
  TVParentGateDialog,
  TVWallpaperGallery,
} from "./settings-general-wallpaper";

export { TVParentGateDialog };

export function TVGeneralSettings({
  preferences,
  setPreferences,
  saveTVPreferences,
  currentPicture,
  activePresetIndex,
  updatePicture,
  patchPictureField,
  effectiveFocusTarget,
  shellMode,
  setShellMode,
  isElectronCompanion,
  companionVisible,
  setCompanionVisible,
  hasParentPin,
  pinDraft,
  setPinDraft,
  refetchGeneralOS,
  applyProfile,
  onStartParentGate,
  automations,
  saveAutomationPatch,
  i18n,
  currentLocale,
  action,
}: {
  preferences: TVPreferences;
  setPreferences: (next: TVPreferences) => void;
  saveTVPreferences: (next: TVPreferences) => void;
  currentPicture: TVPictureSettings;
  activePresetIndex: number;
  updatePicture: (nextPicture: TVPictureSettings) => void;
  patchPictureField: (
    field: "brightness" | "contrast" | "saturation" | "warmth",
    value: number,
  ) => void;
  effectiveFocusTarget: "scenes" | "picture" | null;
  shellMode: ShellMode;
  setShellMode: (next: ShellMode) => void;
  isElectronCompanion: boolean;
  companionVisible: boolean;
  setCompanionVisible: (next: boolean) => void;
  hasParentPin: boolean;
  pinDraft: string;
  setPinDraft: (next: string) => void;
  refetchGeneralOS: () => Promise<unknown>;
  applyProfile: (profileId: TVProfileId) => Promise<void>;
  onStartParentGate: (target: TVProfileId) => void;
  automations: TVAutomationConfig;
  saveAutomationPatch: (patch: Partial<TVAutomationConfig>) => Promise<void>;
  onClose: () => void;
  onEnterScreensaver?: () => void;
  onOpenRemotePair?: () => void;
  i18n: ContextType<typeof I18nContext>;
  currentLocale: string;
  action: ReturnType<typeof useTVAction>;
}) {
  const [activeTab, setActiveTab] = useState<
    "display" | "interaction" | "family"
  >("display");
  const [slidersOpen, setSlidersOpen] = useState(
    () =>
      effectiveFocusTarget === "picture" || currentPicture.preset === "custom",
  );
  const [pinEditorOpen, setPinEditorOpen] = useState(false);

  useEffect(() => {
    if (effectiveFocusTarget === "picture") {
      setActiveTab("display");
      setSlidersOpen(true);
    }
  }, [effectiveFocusTarget]);

  const tabIndex =
    activeTab === "display" ? 0 : activeTab === "interaction" ? 1 : 2;
  const activeProfileId = preferences.profile ?? "owner";
  const activeProfileMeta =
    PROFILE_MODES.find((m) => m.id === activeProfileId) ?? PROFILE_MODES[0]!;

  return (
    <section
      className="tv-general-section"
      onKeyDown={activeTab === "display" ? moveWallpaperFocus : undefined}
    >
      <h3>画面与操作</h3>
      <div
        className="tv-general-tabs"
        role="tablist"
        aria-label="画面与操作分类"
        style={{ "--tab-index": tabIndex } as CSSProperties}
      >
        {(
          [
            { id: "display", label: "显示与壁纸" },
            { id: "interaction", label: "交互与氛围" },
            { id: "family", label: "成员与守护" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-tv-focus
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "display" && (
        <div className="tv-general-panel">
          <TVWallpaperGallery
            preferences={preferences}
            setPreferences={setPreferences}
            saveTVPreferences={saveTVPreferences}
          />

          <div
            id="tv-picture-grading"
            data-testid="tv-picture-grading"
            data-filter={buildTVPictureFilter(currentPicture)}
            className="tv-picture-card"
          >
            <div className="tv-picture-head">
              <h4>
                <SlidersHorizontal size={15} aria-hidden="true" /> 画质与调色
              </h4>
              <div className="tv-picture-head-actions">
                <button
                  type="button"
                  data-tv-focus
                  className="tv-picture-reset"
                  aria-expanded={slidersOpen}
                  onClick={() => setSlidersOpen((open) => !open)}
                >
                  {slidersOpen ? "收起微调" : "自定义微调"}
                  {slidersOpen ? (
                    <ChevronDown size={13} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={13} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  data-tv-focus
                  className="tv-picture-reset"
                  disabled={isDefaultTVPicture(currentPicture)}
                  onClick={() => updatePicture(DEFAULT_TV_PICTURE)}
                >
                  重置画质
                </button>
              </div>
            </div>
            <div
              className="tv-picture-presets"
              role="group"
              aria-label="画质预设"
              data-active-index={activePresetIndex}
              style={{ "--preset-index": activePresetIndex } as CSSProperties}
            >
              {TV_PICTURE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-tv-focus
                  data-tv-initial={
                    (effectiveFocusTarget === "picture" || true) &&
                    preset.id ===
                      (currentPicture.preset === "custom"
                        ? "standard"
                        : currentPicture.preset)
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
            {slidersOpen && (
              <div className="tv-picture-sliders">
                {PICTURE_SLIDERS.map((slider) => {
                  const val = currentPicture[slider.key];
                  const pct =
                    slider.max > slider.min
                      ? Math.round(
                          ((val - slider.min) / (slider.max - slider.min)) *
                            100,
                        )
                      : 0;
                  return (
                    <div key={slider.key} className="tv-picture-slider-row">
                      <div className="tv-picture-slider-meta">
                        <span>{slider.label}</span>
                        <output>{slider.format(val)}</output>
                      </div>
                      <div className="tv-picture-slider-controls">
                        <button
                          type="button"
                          data-tv-focus
                          className="tv-picture-step"
                          aria-label={`减少${slider.label}`}
                          disabled={val <= slider.min}
                          onClick={() =>
                            patchPictureField(slider.key, val - slider.step)
                          }
                        >
                          -
                        </button>
                        <input
                          type="range"
                          data-tv-focus
                          aria-label={`调整${slider.label}`}
                          min={slider.min}
                          max={slider.max}
                          step={1}
                          value={val}
                          style={{ "--slider-pct": `${pct}%` } as CSSProperties}
                          onChange={(event) =>
                            patchPictureField(
                              slider.key,
                              Number(event.currentTarget.value),
                            )
                          }
                        />
                        <button
                          type="button"
                          data-tv-focus
                          className="tv-picture-step"
                          aria-label={`增加${slider.label}`}
                          disabled={val >= slider.max}
                          onClick={() =>
                            patchPictureField(slider.key, val + slider.step)
                          }
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="tv-settings-group">
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={preferences.largeText}
              onClick={() =>
                void action.run(async () => {
                  const next = {
                    ...preferences,
                    largeText: !preferences.largeText,
                  };
                  saveTVPreferences(next);
                  setPreferences(next);
                })
              }
            >
              <span className="tv-setting-label">
                大号文字<span className="tv-setting-colon">：</span>
              </span>
              <span
                className="tv-setting-value"
                data-on={preferences.largeText}
              >
                {preferences.largeText ? "开" : "关"}
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={preferences.reduceMotion}
              onClick={() =>
                void action.run(async () => {
                  const next = {
                    ...preferences,
                    reduceMotion: !preferences.reduceMotion,
                  };
                  saveTVPreferences(next);
                  setPreferences(next);
                })
              }
            >
              <span className="tv-setting-label">
                减少动效<span className="tv-setting-colon">：</span>
              </span>
              <span
                className="tv-setting-value"
                data-on={preferences.reduceMotion}
              >
                {preferences.reduceMotion ? "开" : "关"}
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={shellMode === "tv"}
              onClick={() =>
                void action.run(async () => {
                  const next: ShellMode = shellMode === "tv" ? "desktop" : "tv";
                  chooseShellMode(next);
                  setShellMode(next);
                }, "默认启动模式已更新")
              }
            >
              <span className="tv-setting-label">
                默认启动<span className="tv-setting-colon">：</span>
              </span>
              <span className="tv-setting-value">
                {shellMode === "tv" ? "娱乐模式" : "工作模式"}
              </span>
            </button>
          </div>
        </div>
      )}

      {activeTab === "interaction" && (
        <div className="tv-general-panel">
          <h4>客厅画面氛围</h4>
          <div
            className="tv-segmented-3"
            role="group"
            aria-label="客厅画面氛围"
          >
            {AMBIENCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-tv-focus
                aria-pressed={(preferences.ambience ?? "normal") === opt.id}
                onClick={() =>
                  void action.run(async () => {
                    const next = { ...preferences, ambience: opt.id };
                    saveTVPreferences(next);
                    setPreferences(next);
                  }, `已切换至${opt.label}氛围`)
                }
              >
                {opt.label}
              </button>
            ))}
          </div>

          <h4>
            <Mic size={15} aria-hidden="true" /> 语音与屏保
          </h4>
          <div className="tv-settings-group">
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={Boolean(preferences.voiceWakeEnabled)}
              onClick={() =>
                void action.run(async () => {
                  const next = {
                    ...preferences,
                    voiceWakeEnabled: !preferences.voiceWakeEnabled,
                  };
                  saveTVPreferences(next);
                  setPreferences(next);
                }, "免手唤醒设置已更新")
              }
            >
              <span className="tv-setting-label">
                免手唤醒（你好回芽 / Hey Echo）
                <span className="tv-setting-colon">：</span>
              </span>
              <span
                className="tv-setting-value"
                data-on={Boolean(preferences.voiceWakeEnabled)}
              >
                {preferences.voiceWakeEnabled ? "开" : "关"}
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={preferences.voiceTtsEnabled !== false}
              onClick={() =>
                void action.run(async () => {
                  const next = {
                    ...preferences,
                    voiceTtsEnabled: preferences.voiceTtsEnabled === false,
                  };
                  saveTVPreferences(next);
                  setPreferences(next);
                }, "语音播报设置已更新")
              }
            >
              <span className="tv-setting-label">
                语音播报反馈 (TTS)
                <span className="tv-setting-colon">：</span>
              </span>
              <span
                className="tv-setting-value"
                data-on={preferences.voiceTtsEnabled !== false}
              >
                {preferences.voiceTtsEnabled !== false ? "开" : "关"}
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              onClick={() => {
                const opts = [0, 3, 5, 10];
                const currentMin = preferences.screensaverMinutes ?? 5;
                const nextMin =
                  opts[(opts.indexOf(currentMin) + 1) % opts.length]!;
                void action.run(
                  () => saveAutomationPatch({ screensaver_minutes: nextMin }),
                  nextMin === 0
                    ? "已关闭自动屏保"
                    : `闲置 ${nextMin} 分钟后进入动态屏保`,
                );
              }}
            >
              <span className="tv-setting-label">
                闲置动态屏保<span className="tv-setting-colon">：</span>
              </span>
              <span className="tv-setting-value">
                {(preferences.screensaverMinutes ?? 5) === 0
                  ? "关"
                  : `${preferences.screensaverMinutes ?? 5} 分钟`}
              </span>
            </button>
          </div>

          <h4>桌面伙伴</h4>
          <div className="tv-settings-group">
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={companionVisible}
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  const next = !companionVisible;
                  if (isElectronCompanion) {
                    const updated = await setElectronCompanionEnabled(next);
                    setCompanionVisible(updated);
                  } else {
                    setWebCompanionVisible(next);
                    setCompanionVisible(next);
                  }
                }, "桌面小怪兽设置已更新")
              }
            >
              <span className="tv-setting-label">
                桌面小怪兽<span className="tv-setting-colon">：</span>
              </span>
              <span className="tv-setting-value" data-on={companionVisible}>
                {companionVisible ? "显示" : "隐藏"}
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  if (isElectronCompanion) {
                    await refreshElectronCompanion();
                  } else {
                    resetWebCompanionPositions();
                  }
                }, "已重置小怪兽位置")
              }
            >
              <span className="tv-setting-label">重置小怪兽位置</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {activeTab === "family" && (
        <div className="tv-general-panel">
          <h4>
            <Shield size={15} aria-hidden="true" /> 家庭成员身份
          </h4>
          <div
            className="tv-segmented-3"
            role="group"
            aria-label="家庭成员模式"
          >
            {PROFILE_MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                data-tv-focus
                aria-pressed={activeProfileId === mode.id}
                onClick={() => {
                  if (activeProfileId === "kids" && mode.id !== "kids") {
                    onStartParentGate(mode.id);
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
          <p className="tv-profile-caption">{activeProfileMeta.hint}</p>

          <div className="tv-settings-group">
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-expanded={pinEditorOpen}
              onClick={() => setPinEditorOpen((open) => !open)}
            >
              <span className="tv-setting-label">
                {hasParentPin ? "修改家长 PIN 码" : "设置 PIN 码"}
              </span>
              <span className="tv-setting-value" data-on={hasParentPin}>
                {hasParentPin ? "已开启" : "未设置"}
              </span>
            </button>
            {pinEditorOpen && (
              <div className="tv-pin-editor">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  data-tv-focus
                  aria-label="设置家长 PIN 码"
                  placeholder="输入 4-6 位数字 PIN 码"
                  value={pinDraft}
                  onChange={(e) =>
                    setPinDraft(e.target.value.replace(/\D/g, ""))
                  }
                />
                <div className="tv-pin-editor-actions">
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() =>
                      void action.run(async () => {
                        await setParentPin(pinDraft.trim());
                        setPinDraft("");
                        setPinEditorOpen(false);
                        await refetchGeneralOS();
                      }, "家长控制 PIN 码已设置")
                    }
                  >
                    保存 PIN 码
                  </button>
                  {hasParentPin && (
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() =>
                        void action.run(async () => {
                          await setParentPin(null);
                          setPinEditorOpen(false);
                          await refetchGeneralOS();
                        }, "已清除家长 PIN 码，恢复算术验证")
                      }
                    >
                      清除 PIN 码
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <h4>主动客厅守护</h4>
          <div className="tv-settings-group">
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={automations.pause_half_light_enabled}
              onClick={() =>
                void action.run(
                  () =>
                    saveAutomationPatch({
                      pause_half_light_enabled:
                        !automations.pause_half_light_enabled,
                    }),
                  "暂停半亮回灯设置已更新",
                )
              }
            >
              <span className="tv-setting-label">
                暂停播放自动柔光回灯
                <span className="tv-setting-colon">：</span>
              </span>
              <span
                className="tv-setting-value"
                data-on={automations.pause_half_light_enabled}
              >
                {automations.pause_half_light_enabled ? "开" : "关"}
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              aria-pressed={automations.night_guard_enabled}
              onClick={() =>
                void action.run(
                  () =>
                    saveAutomationPatch({
                      night_guard_enabled: !automations.night_guard_enabled,
                    }),
                  "夜间护眼自动守护设置已更新",
                )
              }
            >
              <span className="tv-setting-label">
                {`深夜 ${automations.night_guard_hour}:00 自动切入护眼`}
                <span className="tv-setting-colon">：</span>
              </span>
              <span
                className="tv-setting-value"
                data-on={automations.night_guard_enabled}
              >
                {automations.night_guard_enabled ? "开" : "关"}
              </span>
            </button>
            <button
              type="button"
              data-tv-focus
              className="tv-setting-row"
              onClick={() => {
                const opts = [0, 30, 40, 60];
                const idx = opts.indexOf(automations.kids_watch_limit_minutes);
                const nextLimit = opts[(idx + 1) % opts.length]!;
                void action.run(
                  () =>
                    saveAutomationPatch({
                      kids_watch_limit_minutes: nextLimit,
                    }),
                  nextLimit === 0
                    ? "已关闭儿童观影时长限制"
                    : `儿童连续观影 ${nextLimit} 分钟后将提醒锁屏`,
                );
              }}
            >
              <span className="tv-setting-label">
                儿童守护观影限时<span className="tv-setting-colon">：</span>
              </span>
              <span className="tv-setting-value">
                {automations.kids_watch_limit_minutes === 0
                  ? "不限时"
                  : `${automations.kids_watch_limit_minutes} 分钟`}
              </span>
            </button>
          </div>

          {i18n ? (
            <>
              <h4>界面语言</h4>
              <div className="tv-segmented-4" aria-label="界面语言">
                {TV_LANGUAGE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-tv-focus
                    disabled={action.busy}
                    aria-pressed={currentLocale === option.value}
                    onClick={() =>
                      void action.run(async () => {
                        await i18n.setLocale(option.value);
                      }, `语言已切换为 ${option.label}`)
                    }
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
      )}

      {action.feedback}
    </section>
  );
}
