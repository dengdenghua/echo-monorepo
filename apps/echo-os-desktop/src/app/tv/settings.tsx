import { useContext, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronRight,
  Cpu,
  Home,
  Mic,
  Monitor,
  Puzzle,
  Settings,
  Shield,
  Sparkles,
  Tv,
  Volume2,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  readDesktopWallpaperLabel,
  readDesktopWallpaperUrl,
} from "@/appliance/use-desktop-appearance";
import {
  COMPANION_HIDDEN_KEY,
  COMPANION_PREFS_EVENT,
  type CompanionPrefsDetail,
  hasElectronCompanionBridge,
  isWebCompanionVisible,
  readElectronCompanionEnabled,
  refreshElectronCompanion,
  resetWebCompanionPositions,
  setElectronCompanionEnabled,
  setWebCompanionVisible,
} from "@/components/companion/companion-preferences";
import { readCachedDefaultShellMode } from "@/core/appliance/profile";
import { I18nContext } from "@/core/i18n/context";
import type { Locale } from "@/core/i18n/locale";
import {
  SHELL_MODE_CHANGED_EVENT,
  chooseShellMode,
  readEffectiveShellMode,
  type ShellMode,
} from "@/core/router/shell-mode";
import { useTVDialogFocus } from "./use-tv-focus";
import { TVModelSettings } from "./model-settings";
import { TVLibrarySettings } from "./library-settings";
import { TVPluginSettings } from "./plugin-settings";
import {
  readTVPreferences,
  saveTVPreferences,
  TV_WALLPAPERS,
  DEFAULT_TV_WALLPAPER,
  type TVAmbienceMode,
  type TVPreferences,
  type TVProfileId,
} from "@/core/tv/preferences";
import {
  fetchTVOSState,
  triggerTVScene,
  updateTVProfile,
  updateTVScene,
  type TVSceneConfig,
} from "@/core/tv/tv-os";
import { useTVAction, TVConfirm } from "./settings-shared";

const DEFAULT_TV_SCENES: TVSceneConfig[] = [
  {
    id: "cinema",
    name: "观影模式",
    description: "影院暗场氛围并可联动客厅灯光与窗帘 Webhook",
    ambience: "cinema",
    display_brightness: 45,
    auto_on_play: false,
    webhook_url: "",
    webhook_method: "POST",
    has_webhook_token: false,
    webhook_body: { scene: "cinema", mode: "movie" },
  },
  {
    id: "bright",
    name: "明亮会客",
    description: "恢复客厅日常亮度与标准画面色彩",
    ambience: "normal",
    display_brightness: 85,
    auto_on_play: false,
    webhook_url: "",
    webhook_method: "POST",
    has_webhook_token: false,
    webhook_body: { scene: "bright", mode: "living_room" },
  },
  {
    id: "night",
    name: "深夜护眼",
    description: "低蓝光暖色调屏幕氛围，保护夜间观影视力",
    ambience: "night",
    display_brightness: 25,
    auto_on_play: false,
    webhook_url: "",
    webhook_method: "POST",
    has_webhook_token: false,
    webhook_body: { scene: "night", mode: "sleep" },
  },
];

const PROFILE_MODES: Array<{
  id: TVProfileId;
  label: string;
  hint: string;
}> = [
  { id: "owner", label: "标准模式", hint: "完整片库与桌面联动" },
  { id: "elder", label: "长辈关怀", hint: "大字号、高亮焦点与语音播报" },
  { id: "kids", label: "儿童守护", hint: "过滤成人内容与家长锁定" },
];

const AMBIENCE_OPTIONS: Array<{ id: TVAmbienceMode; label: string }> = [
  { id: "normal", label: "标准" },
  { id: "cinema", label: "影院暗调" },
  { id: "night", label: "深夜护眼" },
];

const TV_LANGUAGE_OPTIONS: Array<{ value: Locale; label: string }> = [
  { value: "zh-CN", label: "简体中文" },
  { value: "en-US", label: "English" },
  { value: "ja-JP", label: "日本語" },
  { value: "ko-KR", label: "한국어" },
];

export function detectHostPlatformLabel(infoPlatform?: string): string {
  const raw =
    infoPlatform?.trim() ||
    (typeof window !== "undefined" ? window.echo?.platform : undefined);
  if (raw === "win32" || /^windows$/i.test(raw || "")) return "Windows";
  if (raw === "darwin" || /^(mac|darwin|macos)$/i.test(raw || "")) return "macOS";
  if (raw === "linux" || /^linux$/i.test(raw || "")) return "Linux";
  if (raw) return raw;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "浏览器";
}

export type TVSettingsSection =
  | "general"
  | "models"
  | "sources"
  | "plugins"
  | "device";
const sections = [
  {
    id: "general",
    label: "画面与操作",
    icon: Monitor,
    description: "让每一眼，都更合你意。",
  },
  {
    id: "models",
    label: "模型与账号",
    icon: Sparkles,
    description: "连接你喜欢的智能。",
  },
  {
    id: "sources",
    label: "资料来源",
    icon: BookOpen,
    description: "让你的资料，成为答案。",
  },
  {
    id: "plugins",
    label: "插件",
    icon: Puzzle,
    description: "扩展大屏的更多可能。",
  },
  {
    id: "device",
    label: "声音与设备",
    icon: Volume2,
    description: "声音、显示，一切恰到好处。",
  },
] as const;

function TVDeviceSettings({
  preferences,
  onSavePreferences,
}: {
  preferences: TVPreferences;
  onSavePreferences: (next: TVPreferences) => void;
}) {
  const action = useTVAction();
  const [confirm, setConfirm] = useState<{
    text: string;
    run: () => Promise<unknown>;
  } | null>(null);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [webhookUrlDraft, setWebhookUrlDraft] = useState("");
  const [webhookTokenDraft, setWebhookTokenDraft] = useState("");

  const controls = useQuery({
    queryKey: ["tv-native-controls"],
    queryFn: async () => {
      if (!window.echo?.systemControls)
        throw new Error("当前环境不支持设备控制");
      return window.echo.systemControls.getState();
    },
    retry: false,
  });
  const info = useQuery({
    queryKey: ["tv-native-info"],
    queryFn: async () => {
      if (!window.echo?.desktop) throw new Error("当前环境不支持设备信息");
      return window.echo.desktop.getSystemInfo();
    },
    retry: false,
  });
  const version = useQuery({
    queryKey: ["tv-native-version"],
    queryFn: async () => window.echo?.app.getVersion() ?? "网页版",
    retry: false,
  });
  const audioSinksQuery = useQuery({
    queryKey: ["tv-audio-sinks"],
    queryFn: async () => {
      const fn = window.echo?.systemControls?.listAudioSinks;
      if (!fn) return { ok: false, sinks: [] };
      return fn();
    },
    retry: false,
  });
  const nativePlayerCaps = useQuery({
    queryKey: ["tv-native-player-caps"],
    queryFn: async () => {
      const fn = window.echo?.nativePlayer?.getCapabilities;
      if (!fn) return { available: false, binaryPath: null, backend: null };
      return fn();
    },
    retry: false,
  });
  const tvOSQuery = useQuery({
    queryKey: ["tv-os-state"],
    queryFn: ({ signal }) => fetchTVOSState(signal),
    retry: false,
  });

  const resolvedScenes =
    Array.isArray(tvOSQuery.data?.scenes) && tvOSQuery.data.scenes.length > 0
      ? tvOSQuery.data.scenes
      : DEFAULT_TV_SCENES;
  const mpvReady = Boolean(
    nativePlayerCaps.data?.available || tvOSQuery.data?.runtime?.mpv_available,
  );
  const ffmpegReady = Boolean(tvOSQuery.data?.runtime?.ffmpeg_available);
  const cecReady = Boolean(
    controls.data?.cec?.available || tvOSQuery.data?.runtime?.cec_available,
  );

  const apply = async (
    work: () => Promise<{ ok: boolean; error?: string }>,
  ) => {
    const r = await work();
    if (!r.ok) throw new Error(r.error || "设备操作失败");
    await controls.refetch();
  };
  const sinks = audioSinksQuery.data?.sinks ?? [];
  return (
    <section>
      <h3>声音与设备</h3>
      <p>
        Echo OS {version.data} · {detectHostPlatformLabel(info.data?.platform)}
      </p>
      {info.data?.ok && (
        <p>
          {info.data.cpu?.cores} 核 · 内存{" "}
          {Math.round(info.data.memory?.percent ?? 0)}% · 运行{" "}
          {Math.floor((info.data.uptime ?? 0) / 60)} 分钟
        </p>
      )}
      {controls.isError && (
        <p role="alert" className="tv-alert-row">
          <span>设备控制暂不可用</span>
          <button data-tv-focus onClick={() => void controls.refetch()}>
            重试
          </button>
        </p>
      )}
      <div className="tv-settings-row">
        <span>
          系统音量
          <small>
            {controls.data?.audio.available
              ? `${controls.data.audio.volume ?? 0}%`
              : "此设备没有可控制的音量"}
          </small>
        </span>
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.audio.available}
          onClick={() =>
            void action.run(
              () =>
                apply(() =>
                  window.echo!.systemControls!.setAudioVolume(
                    Math.max(0, (controls.data!.audio.volume ?? 0) - 10),
                  ),
                ),
              "音量已调整",
            )
          }
        >
          音量减小
        </button>
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.audio.available}
          onClick={() =>
            void action.run(
              () =>
                apply(() =>
                  window.echo!.systemControls!.setAudioVolume(
                    Math.min(100, (controls.data!.audio.volume ?? 0) + 10),
                  ),
                ),
              "音量已调整",
            )
          }
        >
          音量增大
        </button>
      </div>
      <div className="tv-settings-row">
        <span>
          显示亮度
          <small>
            {controls.data?.display.available
              ? `${controls.data.display.brightness}%`
              : "此显示设备不支持亮度调节"}
          </small>
        </span>
        {[-10, 10].map((delta) => (
          <button
            key={delta}
            data-tv-focus
            disabled={action.busy || !controls.data?.display.available}
            onClick={() =>
              void action.run(
                () =>
                  apply(() =>
                    window.echo!.systemControls!.setDisplayBrightness(
                      Math.max(
                        0,
                        Math.min(
                          100,
                          (controls.data!.display.brightness ?? 50) + delta,
                        ),
                      ),
                    ),
                  ),
                "亮度已调整",
              )
            }
          >
            {delta < 0 ? "降低亮度" : "提高亮度"}
          </button>
        ))}
      </div>
      <div className="tv-actions">
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.wifi.available}
          onClick={() =>
            setConfirm({
              text: `将${controls.data!.wifi.enabled ? "关闭" : "开启"} Wi-Fi。关闭会中断正在使用该网络的连接。`,
              run: () =>
                apply(() =>
                  window.echo!.systemControls!.setWifiEnabled(
                    !controls.data!.wifi.enabled,
                  ),
                ),
            })
          }
        >
          Wi-Fi {controls.data?.wifi.enabled ? "开" : "关"}
        </button>
        <button
          data-tv-focus
          disabled={action.busy || !controls.data?.bluetooth.available}
          onClick={() =>
            setConfirm({
              text: `将${controls.data!.bluetooth.enabled ? "关闭" : "开启"}蓝牙。关闭后蓝牙遥控器和音频设备会断开。`,
              run: () =>
                apply(() =>
                  window.echo!.systemControls!.setBluetoothEnabled(
                    !controls.data!.bluetooth.enabled,
                  ),
                ),
            })
          }
        >
          蓝牙 {controls.data?.bluetooth.enabled ? "开" : "关"}
        </button>
        <button
          data-tv-focus
          onClick={() =>
            void Promise.all([
              controls.refetch(),
              info.refetch(),
              audioSinksQuery.refetch(),
              nativePlayerCaps.refetch(),
              tvOSQuery.refetch(),
            ])
          }
        >
          刷新设备状态
        </button>
      </div>

      <div className="tv-device-subsection">
        <h4>
          <Cpu size={16} aria-hidden="true" /> 原生影院解码内核
        </h4>
        <div className="tv-runtime-badges" aria-label="解码内核支持状态">
          <span className="tv-plugin-status" data-ready={mpvReady ? "true" : "false"}>
            {`MPV 硬件解码：${mpvReady ? "已就绪" : "未安装"}`}
          </span>
          <span className="tv-plugin-status" data-ready={ffmpegReady ? "true" : "false"}>
            {`FFmpeg 转码：${ffmpegReady ? "已就绪" : "未检测到"}`}
          </span>
          <span className="tv-plugin-status" data-ready={cecReady ? "true" : "false"}>
            {`HDMI-CEC：${cecReady ? "已就绪" : "未连接适配器"}`}
          </span>
        </div>
        <div className="tv-settings-list">
          <button
            type="button"
            data-tv-focus
            aria-pressed={Boolean(preferences.preferNativePlayer)}
            onClick={() =>
              void action.run(async () => {
                const next = {
                  ...preferences,
                  preferNativePlayer: !preferences.preferNativePlayer,
                };
                onSavePreferences(next);
              }, "解码偏好已更新")
            }
          >
            优先使用原生 MPV 硬件解码：{preferences.preferNativePlayer ? "开" : "关"}
          </button>
        </div>
      </div>

      <div className="tv-device-subsection">
        <h4>
          <Volume2 size={16} aria-hidden="true" /> 音频输出设备 (PipeWire)
        </h4>
        {sinks.length > 0 ? (
          <div className="tv-actions" aria-label="音频输出设备">
            {sinks.map((sink) => (
              <button
                key={sink.id}
                type="button"
                data-tv-focus
                aria-pressed={sink.isDefault}
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    const fn = window.echo?.systemControls?.setDefaultAudioSink;
                    if (!fn) throw new Error("不支持切换音频设备");
                    const res = await fn(sink.id);
                    if (!res.ok) throw new Error(res.error || "音频设备切换失败");
                    await audioSinksQuery.refetch();
                  }, `音频输出已切换至 ${sink.name}`)
                }
              >
                {sink.isDefault ? `${sink.name}（默认）` : sink.name}
              </button>
            ))}
          </div>
        ) : (
          <p className="tv-muted">当前环境使用系统默认音频输出通道。</p>
        )}
      </div>

      <div className="tv-device-subsection">
        <h4>
          <Tv size={16} aria-hidden="true" /> HDMI-CEC 电视硬件联动
        </h4>
        <div className="tv-actions" aria-label="HDMI-CEC 控制">
          {(
            [
              ["power_on", "电视开机"],
              ["standby", "电视待机"],
              ["active_source", "切至本机信号"],
            ] as const
          ).map(([cecAction, label]) => (
            <button
              key={cecAction}
              type="button"
              data-tv-focus
              disabled={action.busy || !controls.data?.cec?.available}
              onClick={() =>
                void action.run(async () => {
                  const fn = window.echo?.systemControls?.sendCecAction;
                  if (!fn) throw new Error("CEC 不可用");
                  const res = await fn(cecAction);
                  if (!res.ok) throw new Error(res.error || "CEC 执行失败");
                }, `已发送 ${label}`)
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="tv-device-subsection">
        <h4>
          <Home size={16} aria-hidden="true" /> 智能家居观影场景
        </h4>
        <div className="tv-settings-list">
          <button
            type="button"
            data-tv-focus
            aria-pressed={Boolean(preferences.autoCinemaSceneOnPlay)}
            onClick={() =>
              void action.run(async () => {
                onSavePreferences({
                  ...preferences,
                  autoCinemaSceneOnPlay: !preferences.autoCinemaSceneOnPlay,
                });
              }, "开播自动场景设置已更新")
            }
          >
            开播自动进入观影场景：{preferences.autoCinemaSceneOnPlay ? "开" : "关"}
          </button>
        </div>
        <div className="tv-scene-grid">
          {resolvedScenes.map((scene) => {
            const isEditing = editingSceneId === scene.id;
            return (
              <div
                key={scene.id}
                className="tv-scene-card"
                data-active={preferences.ambience === scene.ambience}
              >
                <div className="tv-scene-head">
                  <div>
                    <strong>{scene.name}</strong>
                    <small>{scene.description}</small>
                  </div>
                  <div className="tv-actions">
                    <button
                      type="button"
                      data-tv-focus
                      className="tv-primary"
                      aria-label={`执行${scene.name}`}
                      onClick={() =>
                        void action.run(async () => {
                          onSavePreferences({
                            ...preferences,
                            ambience: scene.ambience,
                          });
                          const res = await triggerTVScene(scene.id).catch(
                            () => null,
                          );
                          if (
                            typeof scene.display_brightness === "number" &&
                            window.echo?.systemControls
                          ) {
                            void window.echo.systemControls
                              .setDisplayBrightness(scene.display_brightness)
                              .catch(() => {});
                          }
                          if (res?.webhook?.configured && !res.webhook.ok) {
                            throw new Error(
                              res.webhook.error || "场景 Webhook 调用失败",
                            );
                          }
                        }, `已切换至${scene.name}`)
                      }
                    >
                      立即执行
                    </button>
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() => {
                        if (isEditing) {
                          setEditingSceneId(null);
                        } else {
                          setEditingSceneId(scene.id);
                          setWebhookUrlDraft(scene.webhook_url || "");
                          setWebhookTokenDraft("");
                        }
                      }}
                    >
                      {isEditing ? "收起配置" : "配置 Webhook"}
                    </button>
                  </div>
                </div>
                {isEditing && (
                  <div className="tv-scene-editor">
                    <label>
                      <span>{`${scene.name} Webhook 地址`}</span>
                      <input
                        type="url"
                        data-tv-focus
                        aria-label={`${scene.name} Webhook 地址`}
                        placeholder="例如 http://homeassistant.local:8123/api/webhook/cinema"
                        value={webhookUrlDraft}
                        onChange={(e) => setWebhookUrlDraft(e.target.value)}
                      />
                    </label>
                    <label>
                      <span>
                        {`${scene.name} Bearer Token${scene.has_webhook_token ? "（已保存）" : ""}`}
                      </span>
                      <input
                        type="password"
                        data-tv-focus
                        aria-label={`${scene.name} Bearer Token`}
                        placeholder="留空则保持不变"
                        value={webhookTokenDraft}
                        onChange={(e) => setWebhookTokenDraft(e.target.value)}
                      />
                    </label>
                    <div className="tv-actions">
                      <button
                        type="button"
                        data-tv-focus
                        className="tv-primary"
                        onClick={() =>
                          void action.run(async () => {
                            await updateTVScene(scene.id, {
                              webhook_url: webhookUrlDraft,
                              ...(webhookTokenDraft.trim()
                                ? { webhook_token: webhookTokenDraft.trim() }
                                : {}),
                            });
                            setEditingSceneId(null);
                            await tvOSQuery.refetch();
                          }, `${scene.name} Webhook 已保存`)
                        }
                      >
                        保存场景配置
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {action.feedback}
      {confirm && (
        <TVConfirm
          title="确认设备变更"
          busy={action.busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void action.run(async () => {
              await confirm.run();
              setConfirm(null);
            }, "设备设置已更新")
          }
        >
          {confirm.text}
        </TVConfirm>
      )}
    </section>
  );
}

export function TVSettings({
  onClose,
  initialSection = "general",
  direct = false,
  onOpenPluginStore,
  onCatalogRefresh,
}: {
  onClose: () => void;
  initialSection?: TVSettingsSection;
  direct?: boolean;
  onOpenPluginStore?: () => void;
  onCatalogRefresh?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useTVDialogFocus(root);
  const i18n = useContext(I18nContext);
  const currentLocale = i18n?.locale ?? "zh-CN";
  const [section, setSection] = useState<TVSettingsSection>(initialSection),
    [preferences, setPreferences] = useState(readTVPreferences);
  const [parentGateTarget, setParentGateTarget] = useState<TVProfileId | null>(
    null,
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
  const [shellMode, setShellMode] = useState<ShellMode>(() =>
    readEffectiveShellMode(readCachedDefaultShellMode()),
  );
  const isElectronCompanion = hasElectronCompanionBridge();
  const [companionVisible, setCompanionVisible] = useState<boolean>(() =>
    isElectronCompanion ? true : isWebCompanionVisible(),
  );
  const [overview, setOverview] = useState(
    initialSection === "general" && !direct,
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
  const selected = sections.find((s) => s.id === section)!;
  const SectionIcon = overview ? Settings : selected.icon;
  const openSection = (id: TVSettingsSection) => {
    setSection(id);
    setOverview(false);
    requestAnimationFrame(() =>
      root.current
        ?.querySelector<HTMLElement>(".tv-settings-content [data-tv-focus]")
        ?.focus(),
    );
  };
  const back = () => {
    if (overview || direct) onClose();
    else {
      setOverview(true);
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLElement>(`[data-section="${section}"]`)
          ?.focus(),
      );
    }
  };
  const action = useTVAction();
  return (
    <div className="tv-dialog-backdrop">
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
            {overview || direct ? "返回娱乐模式" : "返回设置"}
          </button>
        </header>
        <div className="tv-settings-layout">
          <div className="tv-settings-intro">
            <span className="tv-settings-symbol">
              <SectionIcon />
            </span>
            <h2>{overview ? "设置" : selected.label}</h2>
            <p>{overview ? "Echo OS" : selected.description}</p>
          </div>
          <nav aria-label="设置分类" hidden={!overview}>
            {sections.map((s) => (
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
          <div className="tv-settings-content" key={section} hidden={overview}>
            {section === "general" && (
              <section>
                <h3>画面与操作</h3>
                <h4>壁纸</h4>
                <div className="tv-wallpaper-picker" aria-label="选择壁纸">
                  {TV_WALLPAPERS.map((wallpaper) => (
                    <button
                      key={wallpaper.id}
                      data-tv-focus
                      aria-pressed={
                        (preferences.wallpaper ?? DEFAULT_TV_WALLPAPER) ===
                        wallpaper.id
                      }
                      onClick={() =>
                        void action.run(async () => {
                          const next = {
                            ...preferences,
                            wallpaper: wallpaper.id,
                          };
                          saveTVPreferences(next);
                          setPreferences(next);
                        })
                      }
                    >
                      <img
                        src={wallpaper.image ?? readDesktopWallpaperUrl()}
                        alt=""
                      />
                      <span>
                        {wallpaper.id === "shared" ? (
                          <>
                            跟随办公模式
                            <small className="tv-wallpaper-sub">
                              （{readDesktopWallpaperLabel()}）
                            </small>
                          </>
                        ) : (
                          wallpaper.label
                        )}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="tv-muted">
                  方向键移动，确认键打开，返回键返回上一层。输入框按确认键可打开屏幕键盘。
                </p>
                <div className="tv-settings-list">
                  <button
                    data-tv-focus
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
                    大号文字：{preferences.largeText ? "开" : "关"}
                  </button>
                  <button
                    data-tv-focus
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
                    减少动效：{preferences.reduceMotion ? "开" : "关"}
                  </button>
                  <button
                    data-tv-focus
                    aria-pressed={shellMode === "tv"}
                    onClick={() =>
                      void action.run(async () => {
                        const next: ShellMode =
                          shellMode === "tv" ? "desktop" : "tv";
                        chooseShellMode(next);
                        setShellMode(next);
                      }, "默认启动模式已更新")
                    }
                  >
                    默认启动：{shellMode === "tv" ? "娱乐模式" : "工作模式"}
                  </button>
                  <button
                    data-tv-focus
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
                    桌面小怪兽：{companionVisible ? "显示" : "隐藏"}
                  </button>
                  <button
                    data-tv-focus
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
                    重置小怪兽位置
                  </button>
                </div>

                <h4>
                  <Shield size={16} aria-hidden="true" /> 家庭成员身份
                </h4>
                <div className="tv-profile-grid" role="group" aria-label="家庭成员模式">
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
                      <strong>{mode.label}</strong>
                      <small>{mode.hint}</small>
                    </button>
                  ))}
                </div>

                <h4>
                  <Mic size={16} aria-hidden="true" /> 客厅语音交互与氛围
                </h4>
                <div className="tv-settings-list">
                  <button
                    type="button"
                    data-tv-focus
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
                    免手唤醒（你好回芽 / Hey Echo）：
                    {preferences.voiceWakeEnabled ? "开" : "关"}
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={preferences.voiceTtsEnabled !== false}
                    onClick={() =>
                      void action.run(async () => {
                        const next = {
                          ...preferences,
                          voiceTtsEnabled:
                            preferences.voiceTtsEnabled === false,
                        };
                        saveTVPreferences(next);
                        setPreferences(next);
                      }, "语音播报设置已更新")
                    }
                  >
                    语音播报反馈 (TTS)：
                    {preferences.voiceTtsEnabled !== false ? "开" : "关"}
                  </button>
                </div>
                <div className="tv-actions" aria-label="客厅画面氛围">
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
                {i18n ? (
                  <>
                    <h4>界面语言</h4>
                    <div className="tv-actions" aria-label="界面语言">
                      {TV_LANGUAGE_OPTIONS.map((option) => (
                        <button
                          key={option.value}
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
                {action.feedback}
                <p className="tv-muted">
                  屏幕键盘支持英文、数字、符号及离线逐字拼音；也可直接使用系统中文输入法。
                </p>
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
        {parentGateTarget && (
          <TVConfirm
            title="家长验证"
            busy={action.busy}
            onCancel={() => {
              setParentGateTarget(null);
              setParentError("");
            }}
            onConfirm={() => {
              if (parentAnswer.trim() !== "15") {
                setParentError("验证答案错误，请重新计算");
                return;
              }
              const target = parentGateTarget;
              setParentGateTarget(null);
              setParentError("");
              void action.run(
                () => applyProfile(target),
                "家长验证通过，模式已切换",
              );
            }}
          >
            <p>请计算结果以退出儿童守护模式：7 + 8 = ？</p>
            <input
              type="text"
              inputMode="numeric"
              data-tv-focus
              aria-label="家长验证码"
              className="tv-parent-gate-input"
              value={parentAnswer}
              onChange={(e) => {
                setParentAnswer(e.target.value);
                setParentError("");
              }}
            />
            {parentError && (
              <p role="alert" className="tv-error">
                {parentError}
              </p>
            )}
          </TVConfirm>
        )}
      </section>
    </div>
  );
}
