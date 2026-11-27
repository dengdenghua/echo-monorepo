import { useContext, useEffect, useRef, useState, type CSSProperties } from "react";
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
  SlidersHorizontal,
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
  buildTVPictureFilter,
  DEFAULT_TV_PICTURE,
  DEFAULT_TV_WALLPAPER,
  isDefaultTVPicture,
  normalizeTVPicture,
  readTVPreferences,
  saveTVPreferences,
  TV_PICTURE_PRESETS,
  TV_WALLPAPERS,
  type TVAmbienceMode,
  type TVPictureSettings,
  type TVPreferences,
  type TVProfileId,
} from "@/core/tv/preferences";
import {
  createParentMathChallenge,
  discoverHomeAssistant,
  fetchTVOSState,
  listHomeAssistantEntities,
  saveHomeAssistantConfig,
  setParentPin,
  triggerTVScene,
  updateTVAutomations,
  updateTVProfile,
  updateTVScene,
  verifyParentPin,
  type HAEntity,
  type HADiscoveredHub,
  type HASceneAction,
  type TVAutomationConfig,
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

function defaultHaActionForScene(
  entity: HAEntity,
  sceneId: string,
): HASceneAction {
  if (entity.domain === "cover") {
    return {
      domain: "cover",
      service: sceneId === "bright" ? "open_cover" : "close_cover",
      entity_id: entity.entity_id,
    };
  }
  if (entity.domain === "light" || entity.domain === "switch" || entity.domain === "fan") {
    return {
      domain: entity.domain,
      service: sceneId === "bright" ? "turn_on" : "turn_off",
      entity_id: entity.entity_id,
    };
  }
  return {
    domain: entity.domain,
    service: "turn_on",
    entity_id: entity.entity_id,
  };
}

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
  const [sceneHaActionsDraft, setSceneHaActionsDraft] = useState<HASceneAction[]>([]);
  const [haUrlDraft, setHaUrlDraft] = useState("");
  const [haTokenDraft, setHaTokenDraft] = useState("");
  const [discoveredHubs, setDiscoveredHubs] = useState<HADiscoveredHub[]>([]);
  const [haEntities, setHaEntities] = useState<HAEntity[]>([]);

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

  useEffect(() => {
    const serverHaUrl = tvOSQuery.data?.smart_home?.ha_url;
    if (serverHaUrl && !haUrlDraft) {
      setHaUrlDraft(serverHaUrl);
    }
  }, [tvOSQuery.data?.smart_home?.ha_url, haUrlDraft]);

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
  const voiceRuntime = tvOSQuery.data?.runtime?.voice;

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
          <span
            className="tv-plugin-status"
            data-ready={voiceRuntime?.backend_asr_available ? "true" : "false"}
          >
            {`语音识别：${voiceRuntime?.backend_asr_available ? voiceRuntime.asr_backend : "浏览器在线识别"}`}
          </span>
          <span
            className="tv-plugin-status"
            data-ready={voiceRuntime?.backend_tts_available ? "true" : "false"}
          >
            {`语音播报：${voiceRuntime?.backend_tts_available ? voiceRuntime.tts_backend : "系统离线合成"}`}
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
          <Home size={16} aria-hidden="true" /> Home Assistant 一键发现与实体联动
        </h4>
        <div className="tv-ha-setup-card" data-testid="tv-ha-setup">
          <div className="tv-actions">
            <button
              type="button"
              data-tv-focus
              onClick={() =>
                void action.run(async () => {
                  const res = await discoverHomeAssistant(
                    haUrlDraft.trim() ? [haUrlDraft.trim()] : [],
                  );
                  const found = res.discovered ?? [];
                  setDiscoveredHubs(found);
                  if (found.length > 0 && !haUrlDraft) {
                    setHaUrlDraft(found[0]!.url);
                  }
                }, "已完成局域网 Home Assistant 探测")
              }
            >
              一键探测局域网 HA
            </button>
            <button
              type="button"
              data-tv-focus
              onClick={() =>
                void action.run(async () => {
                  await saveHomeAssistantConfig({
                    ha_url: haUrlDraft.trim(),
                    ...(haTokenDraft.trim() ? { ha_token: haTokenDraft.trim() } : {}),
                  });
                  setHaTokenDraft("");
                  await tvOSQuery.refetch();
                  const list = await listHomeAssistantEntities({
                    ...(haUrlDraft.trim() ? { ha_url: haUrlDraft.trim() } : {}),
                    ...(haTokenDraft.trim() ? { ha_token: haTokenDraft.trim() } : {}),
                  });
                  setHaEntities(list.entities ?? []);
                }, "已保存配置并同步 Home Assistant 实体")
              }
            >
              保存并拉取实体
            </button>
          </div>
          {discoveredHubs.length > 0 && (
            <div className="tv-actions" aria-label="发现的 Home Assistant 实例">
              {discoveredHubs.map((hub) => (
                <button
                  key={hub.url}
                  type="button"
                  data-tv-focus
                  onClick={() => setHaUrlDraft(hub.url)}
                >
                  {`${hub.url}（${hub.requires_token ? "需 Token" : "已连通"}）`}
                </button>
              ))}
            </div>
          )}
          <div className="tv-ha-inputs">
            <label>
              <span>Home Assistant 地址</span>
              <input
                type="url"
                data-tv-focus
                aria-label="Home Assistant 地址"
                placeholder="例如 http://homeassistant.local:8123"
                value={haUrlDraft}
                onChange={(e) => setHaUrlDraft(e.target.value)}
              />
            </label>
            <label>
              <span>
                {`Long-Lived Access Token${tvOSQuery.data?.smart_home?.has_ha_token ? "（已保存）" : ""}`}
              </span>
              <input
                type="password"
                data-tv-focus
                aria-label="Home Assistant Token"
                placeholder="留空则保留现有 Token"
                value={haTokenDraft}
                onChange={(e) => setHaTokenDraft(e.target.value)}
              />
            </label>
          </div>
          {haEntities.length > 0 && (
            <p className="tv-muted">{`已同步 ${haEntities.length} 个可用灯具/窗帘/场景实体，可在下方各观影场景中点选绑定。`}</p>
          )}
        </div>
      </div>

      <div
        id="tv-smart-home-scenes"
        data-testid="tv-smart-home-scenes"
        className="tv-device-subsection"
      >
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
                          if (res?.home_assistant?.configured && !res.home_assistant.ok) {
                            throw new Error(
                              res.home_assistant.errors?.[0] || "Home Assistant 实体调用失败",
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
                          setSceneHaActionsDraft(scene.ha_actions ?? []);
                        }
                      }}
                    >
                      {isEditing ? "收起配置" : "配置联动"}
                    </button>
                  </div>
                </div>
                {(scene.ha_actions?.length ?? 0) > 0 && !isEditing && (
                  <p className="tv-muted">{`已绑定 ${scene.ha_actions!.length} 个 Home Assistant 实体`}</p>
                )}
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
                    {haEntities.length > 0 && (
                      <div className="tv-ha-entity-picker">
                        <span>{`点选绑定到「${scene.name}」的 HA 实体：`}</span>
                        <div className="tv-actions">
                          {haEntities.slice(0, 24).map((entity) => {
                            const bound = sceneHaActionsDraft.some(
                              (item) => item.entity_id === entity.entity_id,
                            );
                            return (
                              <button
                                key={entity.entity_id}
                                type="button"
                                data-tv-focus
                                aria-pressed={bound}
                                onClick={() =>
                                  setSceneHaActionsDraft((prev) =>
                                    prev.some((a) => a.entity_id === entity.entity_id)
                                      ? prev.filter((a) => a.entity_id !== entity.entity_id)
                                      : [...prev, defaultHaActionForScene(entity, scene.id)],
                                  )
                                }
                              >
                                {`${entity.name} (${entity.state})`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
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
                              ha_actions: sceneHaActionsDraft,
                            });
                            setEditingSceneId(null);
                            await tvOSQuery.refetch();
                          }, `${scene.name}联动配置已保存`)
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

const PICTURE_SLIDERS: ReadonlyArray<{
  key: "brightness" | "contrast" | "saturation" | "warmth";
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}> = [
  {
    key: "brightness",
    label: "亮度",
    min: 70,
    max: 130,
    step: 5,
    format: (v) => `${v}%`,
  },
  {
    key: "contrast",
    label: "对比度",
    min: 70,
    max: 130,
    step: 5,
    format: (v) => `${v}%`,
  },
  {
    key: "saturation",
    label: "饱和度",
    min: 50,
    max: 150,
    step: 5,
    format: (v) => `${v}%`,
  },
  {
    key: "warmth",
    label: "色温",
    min: -30,
    max: 30,
    step: 5,
    format: (v) => (v > 0 ? `+${v} 暖` : v < 0 ? `${v} 冷` : "中性"),
  },
];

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
      section === "device" && effectiveFocusTarget === "scenes"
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
  const selected = sections.find((s) => s.id === section)!;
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
                  style={{ "--preset-index": activePresetIndex } as CSSProperties}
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
                    <small>{preferences.reduceMotion ? "已开启" : "流畅动效"}</small>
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
            </div>
          )}
          <div className="tv-settings-content" key={section} hidden={overview}>
            {section === "general" && (
              <section>
                <h3>画面与操作</h3>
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
                          (effectiveFocusTarget === "picture" ||
                            section === "general") &&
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
                              style={
                                {
                                  "--slider-pct": `${pct}%`,
                                } as CSSProperties
                              }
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
                </div>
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
                      <strong>{mode.label}</strong>
                      <small>{mode.hint}</small>
                    </button>
                  ))}
                </div>
                <div className="tv-parent-pin-row">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    data-tv-focus
                    aria-label="设置家长 PIN 码"
                    placeholder={hasParentPin ? "修改 4-6 位家长 PIN 码" : "可选：设置 4-6 位家长 PIN 码"}
                    value={pinDraft}
                    onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, ""))}
                  />
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() =>
                      void action.run(async () => {
                        await setParentPin(pinDraft.trim());
                        setPinDraft("");
                        await tvGeneralOSQuery.refetch();
                      }, "家长控制 PIN 码已设置")
                    }
                  >
                    设置 PIN 码
                  </button>
                  {hasParentPin && (
                    <button
                      type="button"
                      data-tv-focus
                      onClick={() =>
                        void action.run(async () => {
                          await setParentPin(null);
                          await tvGeneralOSQuery.refetch();
                        }, "已清除家长 PIN 码，恢复算术验证")
                      }
                    >
                      清除 PIN 码
                    </button>
                  )}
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
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => {
                      const opts = [0, 3, 5, 10];
                      const currentMin = preferences.screensaverMinutes ?? 5;
                      const nextMin = opts[(opts.indexOf(currentMin) + 1) % opts.length]!;
                      void action.run(
                        () => saveAutomationPatch({ screensaver_minutes: nextMin }),
                        nextMin === 0 ? "已关闭自动屏保" : `闲置 ${nextMin} 分钟后进入动态屏保`,
                      );
                    }}
                  >
                    闲置动态屏保：
                    {(preferences.screensaverMinutes ?? 5) === 0
                      ? "关"
                      : `${preferences.screensaverMinutes ?? 5} 分钟`}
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
                  {onEnterScreensaver && (
                    <button
                      type="button"
                      data-tv-focus
                      data-testid="tv-settings-screensaver"
                      onClick={() => {
                        onClose();
                        onEnterScreensaver();
                      }}
                    >
                      立即进入屏保
                    </button>
                  )}
                  {onOpenRemotePair && (
                    <button
                      type="button"
                      data-tv-focus
                      data-testid="tv-settings-remote-pair"
                      onClick={() => {
                        onClose();
                        onOpenRemotePair();
                      }}
                    >
                      手机扫码遥控
                    </button>
                  )}
                </div>

                <h4>主动客厅守护</h4>
                <div className="tv-settings-list">
                  <button
                    type="button"
                    data-tv-focus
                    aria-pressed={automations.pause_half_light_enabled}
                    onClick={() =>
                      void action.run(
                        () =>
                          saveAutomationPatch({
                            pause_half_light_enabled: !automations.pause_half_light_enabled,
                          }),
                        "暂停半亮回灯设置已更新",
                      )
                    }
                  >
                    暂停播放自动柔光回灯：
                    {automations.pause_half_light_enabled ? "开" : "关"}
                  </button>
                  <button
                    type="button"
                    data-tv-focus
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
                    {`深夜 ${automations.night_guard_hour}:00 自动切入护眼：` +
                      (automations.night_guard_enabled ? "开" : "关")}
                  </button>
                  <button
                    type="button"
                    data-tv-focus
                    onClick={() => {
                      const opts = [0, 30, 40, 60];
                      const idx = opts.indexOf(automations.kids_watch_limit_minutes);
                      const nextLimit = opts[(idx + 1) % opts.length]!;
                      void action.run(
                        () => saveAutomationPatch({ kids_watch_limit_minutes: nextLimit }),
                        nextLimit === 0 ? "已关闭儿童观影时长限制" : `儿童连续观影 ${nextLimit} 分钟后将提醒锁屏`,
                      );
                    }}
                  >
                    儿童守护观影限时：
                    {automations.kids_watch_limit_minutes === 0
                      ? "不限时"
                      : `${automations.kids_watch_limit_minutes} 分钟`}
                  </button>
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
          <TVConfirm
            title="家长验证"
            busy={action.busy}
            onCancel={() => {
              setParentGateTarget(null);
              setParentError("");
            }}
            onConfirm={() => {
              const raw = parentAnswer.trim();
              const target = parentGateTarget;
              if (hasParentPin) {
                void verifyParentPin(raw)
                  .then((res) => {
                    if (!res.verified) {
                      setParentError("家长 PIN 码不正确，请重试");
                      return;
                    }
                    setParentGateTarget(null);
                    setParentError("");
                    void action.run(
                      () => applyProfile(target),
                      "家长 PIN 验证通过，模式已切换",
                    );
                  })
                  .catch(() => {
                    setParentError("验证服务暂不可用");
                  });
                return;
              }
              if (raw !== mathChallenge.expectedAnswer) {
                setParentError("验证答案错误，请重新计算");
                return;
              }
              setParentGateTarget(null);
              setParentError("");
              void action.run(
                () => applyProfile(target),
                "家长验证通过，模式已切换",
              );
            }}
          >
            <p>
              {hasParentPin
                ? "请输入家长 PIN 码以退出儿童守护模式："
                : `请计算结果以退出儿童守护模式：${mathChallenge.question}`}
            </p>
            <input
              type={hasParentPin ? "password" : "text"}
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
