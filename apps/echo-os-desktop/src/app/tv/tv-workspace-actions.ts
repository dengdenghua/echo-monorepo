import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  createParentMathChallenge,
  pollPendingTVCommands,
  subscribeTVOSEvents,
  triggerTVScene,
  updateTVProfile,
  validateTVActionObject,
  type TVAction,
  type TVAutomationConfig,
  type TVCapturedFrame,
} from "@/core/tv/tv-os";
import { triggerCinemaScrape, type CinemaItem } from "@/core/tv/cinema";
import type { TVLibraryAsset } from "@/core/tv/library";
import { readTVPreferences, saveTVPreferences, type TVPreferences } from "@/core/tv/preferences";
import type { TVMedia, TVPlayerController } from "./player";
import type { StoreTab } from "./plugin-store";
import type { TVSettingsSection } from "./settings";
import type { CinemaFilter } from "./cinema-view";

export type GlobalParentGateState = {
  title: string;
  targetProfile: "owner" | "elder" | "kids" | null;
  question: string;
  expectedAnswer: string;
};

export type PhoneCastState = {
  deviceId: string;
  deviceName: string;
  mode: "pip" | "full";
};

export type CastPrivacyState = {
  active: boolean;
  appLabel?: string;
  packageName?: string;
};

export type CastNoticeState = {
  id: number;
  title: string;
  body?: string;
  sourceDevice?: string;
};

export type TVActionExecutorDeps = {
  actor: string;
  root: RefObject<HTMLDivElement | null>;
  goHomeRef: MutableRefObject<() => void>;
  playerControllerRef: MutableRefObject<TVPlayerController | null>;
  agentFrameRef: MutableRefObject<TVCapturedFrame | null>;
  assets: TVLibraryAsset[];
  catalogItems: CinemaItem[];
  continueWatching: CinemaItem[];
  closePlayer: () => void;
  closeAgent: () => void;
  openAgent: (prompt?: string, frame?: TVCapturedFrame | null) => void;
  openAsset: (asset: TVLibraryAsset, desktopOrigin?: boolean) => void;
  openCinemaItem: (item: CinemaItem) => void;
  openAppsMarket: (tab?: StoreTab) => void;
  openSettings: (
    category?: TVSettingsSection,
    direct?: boolean,
    focusTarget?: "scenes" | "picture" | null,
  ) => void;
  openDesktopMode: () => void;
  handleQuickPicturePreset: (presetId: "standard" | "cinema") => void;
  maybeAutoCinemaScene: () => void;
  setMedia: Dispatch<SetStateAction<TVMedia | null>>;
  setControls: Dispatch<SetStateAction<boolean>>;
  setSettingsFocusTarget: Dispatch<SetStateAction<"scenes" | "picture" | null>>;
  setPhotoGalleryOpen: Dispatch<SetStateAction<boolean>>;
  setSection: Dispatch<SetStateAction<"home" | "library" | "apps" | "search">>;
  setQuery: Dispatch<SetStateAction<string>>;
  setLibraryFilter: Dispatch<SetStateAction<CinemaFilter>>;
  setRevision: Dispatch<SetStateAction<number>>;
  setPreferences: Dispatch<SetStateAction<TVPreferences>>;
  setGlobalParentGate: Dispatch<SetStateAction<GlobalParentGateState | null>>;
  setGlobalParentAnswer: Dispatch<SetStateAction<string>>;
  setGlobalParentError: Dispatch<SetStateAction<string>>;
  setAgent: Dispatch<SetStateAction<boolean>>;
  setRemotePairOpen: Dispatch<SetStateAction<boolean>>;
  setScreensaverVisible: Dispatch<SetStateAction<boolean>>;
  setReturnToDesktop: Dispatch<SetStateAction<boolean>>;
  setPhoneCast: Dispatch<SetStateAction<PhoneCastState | null>>;
  setCastPrivacy: Dispatch<SetStateAction<CastPrivacyState | null>>;
  setCastNotice: Dispatch<SetStateAction<CastNoticeState | null>>;
  setAutomations: Dispatch<SetStateAction<TVAutomationConfig>>;
};

export function useTVActionExecutor(deps: TVActionExecutorDeps) {
  const {
    actor,
    root,
    goHomeRef,
    playerControllerRef,
    agentFrameRef,
    assets,
    catalogItems,
    continueWatching,
    closePlayer,
    closeAgent,
    openAgent,
    openAsset,
    openCinemaItem,
    openAppsMarket,
    openSettings,
    openDesktopMode,
    handleQuickPicturePreset,
    maybeAutoCinemaScene,
    setMedia,
    setControls,
    setSettingsFocusTarget,
    setPhotoGalleryOpen,
    setSection,
    setQuery,
    setLibraryFilter,
    setRevision,
    setPreferences,
    setGlobalParentGate,
    setGlobalParentAnswer,
    setGlobalParentError,
    setAgent,
    setRemotePairOpen,
    setScreensaverVisible,
    setReturnToDesktop,
    setPhoneCast,
    setCastPrivacy,
    setCastNotice,
    setAutomations,
  } = deps;

  const lastCommandSeqRef = useRef(0);

  const executeTVAction = useCallback(
    async (action: TVAction): Promise<string | null> => {
      const ctrl = playerControllerRef.current;
      switch (action.type) {
        case "player.pause":
          ctrl?.pause();
          return "已暂停播放";
        case "player.resume":
          ctrl?.resume();
          return "已继续播放";
        case "player.seek_by":
          ctrl?.seekBy(action.deltaSeconds);
          return action.deltaSeconds >= 0
            ? `已快进 ${action.deltaSeconds} 秒`
            : `已快退 ${Math.abs(action.deltaSeconds)} 秒`;
        case "player.next_episode":
          ctrl?.nextEpisode();
          return "已切换到下一集";
        case "player.mute":
          ctrl?.setMuted(action.muted);
          return action.muted ? "已静音" : "已取消静音";
        case "player.rate":
          ctrl?.setRate(action.rate);
          return `已切换至 ${action.rate}x 倍速`;
        case "player.cycle_subtitle":
          ctrl?.cycleSubtitle();
          return "已切换字幕";
        case "player.cycle_sub_size":
          ctrl?.cycleSubSize();
          return "已调整字幕字号";
        case "player.cycle_aspect":
          ctrl?.cycleAspect();
          return "已切换画面比例";
        case "player.cycle_audio":
          ctrl?.cycleAudioTrack();
          return "已切换音轨";
        case "player.sub_delay_delta":
          ctrl?.adjustSubtitleDelay(action.deltaSeconds);
          return action.deltaSeconds >= 0
            ? `字幕延后 ${action.deltaSeconds} 秒`
            : `字幕提前 ${Math.abs(action.deltaSeconds)} 秒`;
        case "player.skip_intro":
          ctrl?.skipIntro();
          return "已跳过片头";
        case "player.xray":
          if (!ctrl) return "当前没有正在播放的视频";
          void ctrl.captureXRay();
          return "已截取当前画面进行 X-Ray 解析";
        case "player.open_native_mpv":
          if (!ctrl) return "当前没有正在播放的视频";
          return (await ctrl.openNativeMpv())
            ? "已移交原生 MPV 硬件解码"
            : "当前环境未检测到原生 MPV";
        case "player.close":
          closePlayer();
          return "已退出播放器";
        case "cinema.play_title": {
          const target =
            (action.itemId
              ? catalogItems.find((it) => it.id === action.itemId)
              : undefined) ??
            catalogItems.find((it) =>
              it.title.toLowerCase().includes(action.query.toLowerCase()),
            );
          if (target) {
            closeAgent();
            setSection("library");
            openCinemaItem(target);
            return `正在播放《${target.title}》`;
          }
          closeAgent();
          setQuery(action.query);
          setLibraryFilter("all");
          setSection("search");
          return `正在片库中为你查找“${action.query}”`;
        }
        case "cinema.resume_latest": {
          const latest = continueWatching[0];
          if (latest) {
            closeAgent();
            openCinemaItem(latest);
            return `继续播放《${latest.title}》`;
          }
          const firstLocal = assets[0];
          if (firstLocal) {
            closeAgent();
            openAsset(firstLocal);
            return `开始播放 ${firstLocal.name}`;
          }
          closeAgent();
          setSection("library");
          return "暂未找到续播记录，已打开影视库";
        }
        case "cinema.search":
          closeAgent();
          setQuery(action.query);
          setLibraryFilter("all");
          setSection("search");
          return `已搜索“${action.query}”`;
        case "cinema.scrape_library":
          void triggerCinemaScrape({ force: false })
            .then(() => setRevision((value) => value + 1))
            .catch(() => {});
          return "已在后台触发片库海报刮削";
        case "navigate.section":
          setMedia(null);
          setControls(false);
          setSettingsFocusTarget(null);
          setPhotoGalleryOpen(false);
          closeAgent();
          if (action.section === "apps") {
            openAppsMarket("featured");
          } else {
            setSection(action.section);
          }
          return null;
        case "navigate.settings":
          openSettings(
            action.section ?? "general",
            Boolean(action.section),
          );
          return null;
        case "profile.switch": {
          const current = readTVPreferences();
          if ((current.profile ?? "owner") === "kids" && action.profileId !== "kids") {
            const challenge = createParentMathChallenge();
            setGlobalParentGate({
              title: "家长验证",
              targetProfile: action.profileId,
              ...challenge,
            });
            setGlobalParentAnswer("");
            setGlobalParentError("");
            return "退出儿童守护模式需要家长验证";
          }
          const next = {
            ...current,
            profile: action.profileId,
            ...(action.profileId === "elder"
              ? { largeText: true, voiceTtsEnabled: true }
              : {}),
          };
          saveTVPreferences(next);
          setPreferences(next);
          void updateTVProfile({ profile_id: action.profileId }).catch(() => {});
          return action.profileId === "elder"
            ? "已开启长辈关怀模式"
            : action.profileId === "kids"
              ? "已开启儿童守护模式"
              : "已恢复标准模式";
        }
        case "screensaver.enter":
          setControls(false);
          setAgent(false);
          setRemotePairOpen(false);
          setPhotoGalleryOpen(false);
          setScreensaverVisible(true);
          return null;
        case "remote.key": {
          if (action.key === "Home") {
            goHomeRef.current();
            return null;
          }
          const activeTarget =
            (document.activeElement as HTMLElement | null) ??
            root.current ??
            document.body;
          activeTarget.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: action.key,
              bubbles: true,
              cancelable: true,
            }),
          );
          return null;
        }
        case "remote.text":
          closeAgent();
          setControls(false);
          setRemotePairOpen(false);
          setScreensaverVisible(false);
          setQuery(action.text);
          setLibraryFilter("all");
          setSection("search");
          return `已搜索“${action.text}”`;
        case "remote.agent_prompt":
          setRemotePairOpen(false);
          setScreensaverVisible(false);
          openAgent(action.text, agentFrameRef.current);
          return "已将手机输入发送到 Echo 对话";
        case "scene.trigger": {
          const ambience =
            action.sceneId === "cinema"
              ? "cinema"
              : action.sceneId === "night"
                ? "night"
                : "normal";
          const current = readTVPreferences();
          const next = { ...current, ambience } as const;
          saveTVPreferences(next);
          setPreferences(next);
          void triggerTVScene(action.sceneId)
            .then((res) => {
              const targetBrightness = res?.scene?.display_brightness;
              if (
                typeof targetBrightness === "number" &&
                window.echo?.systemControls
              ) {
                void window.echo.systemControls
                  .setDisplayBrightness(targetBrightness)
                  .catch(() => {});
              }
            })
            .catch(() => {});
          return action.sceneId === "cinema"
            ? "已切换至观影灯光氛围"
            : action.sceneId === "night"
              ? "已切换至深夜护眼氛围"
              : "已恢复明亮会客氛围";
        }
        case "hardware.volume_delta": {
          const sys = window.echo?.systemControls;
          if (!sys) return "当前设备不支持系统音量控制";
          try {
            const state = await sys.getState();
            if (!state.audio.available || state.audio.volume === null) {
              return "当前音频设备不支持调节音量";
            }
            const target = Math.max(
              0,
              Math.min(100, state.audio.volume + action.delta),
            );
            const res = await sys.setAudioVolume(target);
            return res.ok ? `系统音量已调至 ${target}%` : res.error || "音量调整失败";
          } catch {
            return "音量调整失败";
          }
        }
        case "hardware.brightness_delta": {
          const sys = window.echo?.systemControls;
          if (!sys) return "当前设备不支持屏幕亮度控制";
          try {
            const state = await sys.getState();
            if (!state.display.available || state.display.brightness === null) {
              return "当前显示设备不支持调节亮度";
            }
            const target = Math.max(
              0,
              Math.min(100, state.display.brightness + action.delta),
            );
            const res = await sys.setDisplayBrightness(target);
            return res.ok ? `屏幕亮度已调至 ${target}%` : res.error || "亮度调整失败";
          } catch {
            return "亮度调整失败";
          }
        }
        case "hardware.cec": {
          const sendCec = window.echo?.systemControls?.sendCecAction;
          if (!sendCec) return "当前环境不支持 HDMI-CEC 控制";
          try {
            const res = await sendCec(action.action);
            return res.ok ? "已发送电视 HDMI-CEC 控制指令" : res.error || "CEC 指令执行失败";
          } catch {
            return "CEC 指令执行失败";
          }
        }
        case "picture.preset":
          handleQuickPicturePreset(action.presetId);
          return action.presetId === "cinema"
            ? "已切换影院画质预设"
            : "已恢复标准画质预设";
        case "navigate.desktop":
          openDesktopMode();
          return "正在返回工作桌面";
        case "cast.media_url": {
          closeAgent();
          setControls(false);
          setRemotePairOpen(false);
          setScreensaverVisible(false);
          maybeAutoCinemaScene();
          setReturnToDesktop(false);
          setMedia({
            id: `cast:${Date.now()}`,
            title: action.title || "跨端甩屏播放",
            url: action.url,
          });
          return `正在播放跨端甩屏《${action.title || "视频"}》`;
        }
        case "cast.phone_mirror": {
          setScreensaverVisible(false);
          if (action.mode === "close" || !action.deviceId) {
            setPhoneCast(null);
            setCastPrivacy(null);
            return "已关闭手机投屏";
          }
          setPhoneCast({
            deviceId: action.deviceId,
            deviceName: action.deviceName || "手机投屏",
            mode: action.mode === "full" ? "full" : "pip",
          });
          return `已开启 ${action.deviceName || "手机"} 客厅投屏`;
        }
        case "cast.privacy": {
          setCastPrivacy({
            active: Boolean(action.active),
            appLabel: action.appLabel,
            packageName: action.packageName,
          });
          return action.active ? "已自动开启投屏隐私保护" : "已恢复投屏画面显示";
        }
        case "cast.notice": {
          setCastNotice({
            id: Date.now(),
            title: action.title,
            body: action.body,
            sourceDevice: action.sourceDevice,
          });
          return `${action.title}${action.body ? `：${action.body}` : ""}`;
        }
      }
    },
    [
      assets,
      catalogItems,
      closeAgent,
      closePlayer,
      continueWatching,
      handleQuickPicturePreset,
      maybeAutoCinemaScene,
      openAgent,
      openAppsMarket,
      openAsset,
      openCinemaItem,
      openDesktopMode,
      openSettings,
      playerControllerRef,
      agentFrameRef,
      goHomeRef,
      root,
      setAgent,
      setCastNotice,
      setCastPrivacy,
      setControls,
      setGlobalParentAnswer,
      setGlobalParentError,
      setGlobalParentGate,
      setLibraryFilter,
      setMedia,
      setPhoneCast,
      setPhotoGalleryOpen,
      setPreferences,
      setQuery,
      setRemotePairOpen,
      setReturnToDesktop,
      setRevision,
      setScreensaverVisible,
      setSection,
      setSettingsFocusTarget,
    ],
  );

  const executeActionRef = useRef(executeTVAction);
  executeActionRef.current = executeTVAction;

  useEffect(() => {
    let alive = true;
    let sseConnected = false;
    const sseController = new AbortController();

    const applyIncomingCmd = (cmd: {
      seq?: number;
      type?: string;
      payload?: Record<string, unknown>;
    }) => {
      if (typeof cmd.seq === "number") {
        lastCommandSeqRef.current = Math.max(lastCommandSeqRef.current, cmd.seq);
      }
      const valid = validateTVActionObject({
        type: cmd.type,
        ...(cmd.payload ?? {}),
      });
      if (valid) {
        void executeActionRef.current(valid);
      }
    };

    if (typeof fetch === "function") {
      void subscribeTVOSEvents((eventName, data) => {
        if (!alive) return;
        sseConnected = true;
        if (eventName === "command" && data.command && typeof data.command === "object") {
          applyIncomingCmd(data.command as { seq?: number; type?: string; payload?: Record<string, unknown> });
        } else if (eventName === "automations.updated" && data.automations) {
          setAutomations(data.automations as TVAutomationConfig);
        }
      }, sseController.signal)
        .catch(() => {
          sseConnected = false;
        })
        .finally(() => {
          sseConnected = false;
        });
    }

    const timer = window.setInterval(() => {
      if (sseConnected) return;
      void pollPendingTVCommands(lastCommandSeqRef.current)
        .then((res) => {
          if (typeof res?.latest_seq === "number") {
            lastCommandSeqRef.current = Math.max(
              lastCommandSeqRef.current,
              res.latest_seq,
            );
          }
          for (const cmd of res?.commands ?? []) {
            applyIncomingCmd(cmd);
          }
        })
        .catch(() => {
          // Command polling fails silently when offline/unauthenticated.
        });
    }, 2500);
    return () => {
      alive = false;
      sseController.abort();
      window.clearInterval(timer);
    };
  }, [actor, setAutomations]);

  return executeTVAction;
}
