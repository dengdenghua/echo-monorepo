import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import type { SetURLSearchParams } from "react-router-dom";
import { photoOriginalUrl, photoThumbnailUrl } from "@/appliance/photos";
import { listNASFiles } from "@/core/storage/api";
import { fetchCinemaCatalog, buildUnifiedCinemaCatalog, type CinemaCatalog, type CinemaItem } from "@/core/tv/cinema";
import type { ContinueItem } from "@/core/tv/continuity";
import { loadTVLibrary, tvAssetContentURL, type TVLibraryAsset } from "@/core/tv/library";
import { readWatchProgress } from "@/core/tv/playback";
import { readTVPreferences, saveTVPreferences, type TVPreferences } from "@/core/tv/preferences";
import {
  createParentMathChallenge,
  fetchTVOSState,
  isKidsAllowedItem,
  triggerTVScene,
  type TVAutomationConfig,
  type TVVoiceStatus,
} from "@/core/tv/tv-os";
import type { CinemaFilter } from "./cinema-view";
import { useTVVideoStills } from "./video-still";
import type { TVShelfItem } from "./home";
import type { TVMedia, TVPlayerController } from "./player";
import type { TVBuiltinAppItem } from "./plugin-store";
import type { RecentPhoto } from "./recent-photos";
import type { TVScreensaverSlide } from "./screensaver";
import type { TVSettingsSection } from "./settings";
import type { GlobalParentGateState } from "./tv-workspace-actions";

export function useTVMediaLoader(actor: string, revision: number) {
  const [assets, setAssets] = useState<TVLibraryAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [partial, setPartial] = useState(false);
  const [remoteCatalog, setRemoteCatalog] = useState<CinemaCatalog | null>(null);
  const loadedLibraryActorRef = useRef("");

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const initialForActor = loadedLibraryActorRef.current !== actor;
    if (initialForActor) {
      setLoading(true);
    }
    setError(null);
    Promise.allSettled([
      loadTVLibrary(controller.signal),
      fetchCinemaCatalog(controller.signal),
    ])
      .then(([libResult, cinemaResult]) => {
        if (!active) return;
        const cat =
          cinemaResult.status === "fulfilled" ? cinemaResult.value : null;
        setRemoteCatalog(cat);
        if (libResult.status === "fulfilled") {
          setAssets(libResult.value.items);
          setPartial(libResult.value.partial);
          setError(null);
        } else {
          setAssets([]);
          if (!cat || (cat.items.length === 0 && (cat.channels?.length ?? 0) === 0)) {
            setError(
              "媒体库暂时不可用。可重试，或到来源管理中启用知识库并添加目录。",
            );
          } else {
            setError(null);
          }
        }
      })
      .finally(() => {
        if (active) {
          loadedLibraryActorRef.current = actor;
          setLoading(false);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [revision, actor]);

  return { assets, loading, error, partial, remoteCatalog };
}

export function useTVResumeVideoEffect({
  actor,
  fromDesktop,
  requestedVideo,
  loading,
  assets,
  partial,
  error,
  openAsset,
  setParams,
  setReturnToDesktop,
  setSection,
  setResumeMessage,
}: {
  actor: string;
  fromDesktop: boolean;
  requestedVideo: string | null;
  loading: boolean;
  assets: TVLibraryAsset[];
  partial: boolean;
  error: string | null;
  openAsset: (asset: TVLibraryAsset, desktopOrigin?: boolean) => void;
  setParams: SetURLSearchParams;
  setReturnToDesktop: Dispatch<SetStateAction<boolean>>;
  setSection: Dispatch<SetStateAction<"home" | "library" | "apps" | "search">>;
  setResumeMessage: Dispatch<SetStateAction<string>>;
}) {
  useEffect(() => {
    if (!actor || !requestedVideo || loading) return;
    let active = true;
    const resolveRequest = async () => {
      let asset = assets.find((row) => row.asset_id === requestedVideo);
      let unavailable = Boolean(error);
      if (!asset && partial && !unavailable) {
        try {
          // A desktop handoff may reference a movie beyond the first 100 TV entries.
          const indexed = await listNASFiles("video", 500);
          asset = indexed.find((row) => row.asset_id === requestedVideo);
        } catch {
          unavailable = true;
        }
      }
      if (!active) return;
      if (asset) openAsset(asset, fromDesktop);
      else {
        setReturnToDesktop(fromDesktop);
        setSection("library");
        setResumeMessage(
          unavailable
            ? "暂时无法恢复播放，请刷新影视库。"
            : partial
              ? "当前媒体列表还没有这部视频，可在来源管理中选择更具体的目录。"
              : "这部视频已移出当前媒体库。",
        );
      }
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete("resumeVideo");
          return next;
        },
        { replace: true },
      );
    };
    void resolveRequest();
    return () => {
      active = false;
    };
  }, [
    actor,
    fromDesktop,
    requestedVideo,
    loading,
    assets,
    partial,
    error,
    openAsset,
    setParams,
    setReturnToDesktop,
    setSection,
    setResumeMessage,
  ]);
}

export function useTVOSEnvironmentEffects({
  actor,
  clock,
  preferences,
  setPreferences,
  automations,
  setAutomations,
  setHasParentPin,
  setVoiceRuntime,
  media,
  homeCovered,
  screensaverVisible,
  setScreensaverVisible,
  playbackStatus,
  setPlaybackStatus,
  halfLightSavedAmbienceRef,
  playerControllerRef,
  setGlobalParentGate,
  setGlobalParentAnswer,
  setGlobalParentError,
}: {
  actor: string;
  clock: Date;
  preferences: TVPreferences;
  setPreferences: Dispatch<SetStateAction<TVPreferences>>;
  automations: TVAutomationConfig;
  setAutomations: Dispatch<SetStateAction<TVAutomationConfig>>;
  setHasParentPin: Dispatch<SetStateAction<boolean>>;
  setVoiceRuntime: Dispatch<SetStateAction<TVVoiceStatus | null>>;
  media: TVMedia | null;
  homeCovered: boolean;
  screensaverVisible: boolean;
  setScreensaverVisible: Dispatch<SetStateAction<boolean>>;
  playbackStatus: "playing" | "paused" | "ended" | null;
  setPlaybackStatus: Dispatch<SetStateAction<"playing" | "paused" | "ended" | null>>;
  halfLightSavedAmbienceRef: MutableRefObject<"cinema" | "night" | "normal" | null>;
  playerControllerRef: MutableRefObject<TVPlayerController | null>;
  setGlobalParentGate: Dispatch<SetStateAction<GlobalParentGateState | null>>;
  setGlobalParentAnswer: Dispatch<SetStateAction<string>>;
  setGlobalParentError: Dispatch<SetStateAction<string>>;
}) {
  const kidsWatchedSecondsRef = useRef(0);
  const nightGuardLastDateRef = useRef("");

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    void fetchTVOSState(controller.signal)
      .then((st) => {
        if (!alive || !st || st.schema !== "echo.tv_os.v1") return;
        setHasParentPin(Boolean(st.has_parent_pin));
        if (st.automations) setAutomations(st.automations);
        if (st.runtime?.voice) setVoiceRuntime(st.runtime.voice);
        const current = readTVPreferences();
        const serverAmbience =
          st.active_scene === "cinema"
            ? "cinema"
            : st.active_scene === "night"
              ? "night"
              : "normal";
        const serverScreensaver =
          typeof st.automations?.screensaver_minutes === "number"
            ? st.automations.screensaver_minutes
            : current.screensaverMinutes;
        const serverHalfLight =
          typeof st.automations?.pause_half_light_enabled === "boolean"
            ? st.automations.pause_half_light_enabled
            : current.pauseHalfLight;
        if (
          st.active_profile !== current.profile ||
          serverAmbience !== current.ambience ||
          serverScreensaver !== current.screensaverMinutes ||
          serverHalfLight !== current.pauseHalfLight
        ) {
          const next = {
            ...current,
            profile: st.active_profile,
            ambience: serverAmbience as "normal" | "cinema" | "night",
            screensaverMinutes: serverScreensaver,
            pauseHalfLight: serverHalfLight,
          };
          saveTVPreferences(next);
          setPreferences(next);
        }
      })
      .catch(() => {
        // Offline or unauthenticated initial load keeps localStorage preferences.
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [actor, setAutomations, setHasParentPin, setPreferences, setVoiceRuntime]);

  // Idle ambient screensaver timer (paused while video plays or modals cover TV).
  const idleMinutes = preferences.screensaverMinutes ?? automations.screensaver_minutes ?? 5;
  useEffect(() => {
    if (idleMinutes <= 0 || media || homeCovered || screensaverVisible) return;
    let idleTimer = window.setTimeout(() => setScreensaverVisible(true), idleMinutes * 60_000);
    const resetIdle = () => {
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => setScreensaverVisible(true), idleMinutes * 60_000);
    };
    window.addEventListener("keydown", resetIdle, true);
    window.addEventListener("pointerdown", resetIdle, true);
    window.addEventListener("wheel", resetIdle, { passive: true });
    return () => {
      window.clearTimeout(idleTimer);
      window.removeEventListener("keydown", resetIdle, true);
      window.removeEventListener("pointerdown", resetIdle, true);
      window.removeEventListener("wheel", resetIdle);
    };
  }, [idleMinutes, media, homeCovered, screensaverVisible, setScreensaverVisible]);

  // Proactive Night Guard: switch ambience to eye-care night mode once per evening.
  useEffect(() => {
    if (!automations.night_guard_enabled) return;
    const hour = clock.getHours();
    if (hour < automations.night_guard_hour) return;
    const todayKey = `${clock.getFullYear()}-${clock.getMonth()}-${clock.getDate()}`;
    if (nightGuardLastDateRef.current === todayKey) return;
    nightGuardLastDateRef.current = todayKey;
    const current = readTVPreferences();
    if ((current.ambience ?? "normal") === "normal") {
      const next = { ...current, ambience: "night" as const };
      saveTVPreferences(next);
      setPreferences(next);
      void triggerTVScene("night").catch(() => {});
    }
  }, [clock, automations.night_guard_enabled, automations.night_guard_hour, setPreferences]);

  // Kids watch duration guard: pause + open parent gate at configured minute cap.
  useEffect(() => {
    if (
      (preferences.profile ?? "owner") !== "kids" ||
      !media ||
      playbackStatus !== "playing" ||
      automations.kids_watch_limit_minutes <= 0
    ) {
      return;
    }
    const tick = window.setInterval(() => {
      kidsWatchedSecondsRef.current += 10;
      if (kidsWatchedSecondsRef.current >= automations.kids_watch_limit_minutes * 60) {
        kidsWatchedSecondsRef.current = 0;
        playerControllerRef.current?.pause();
        const ch = createParentMathChallenge();
        setGlobalParentGate({
          title: "儿童观影休息提醒",
          targetProfile: null,
          ...ch,
        });
        setGlobalParentAnswer("");
        setGlobalParentError("");
      }
    }, 10_000);
    return () => window.clearInterval(tick);
  }, [
    preferences.profile,
    media,
    playbackStatus,
    automations.kids_watch_limit_minutes,
    playerControllerRef,
    setGlobalParentGate,
    setGlobalParentAnswer,
    setGlobalParentError,
  ]);

  // Pause half-light: soften cinema dim ambience when pausing, restore when resuming.
  const handlePlaybackStateChange = useCallback(
    (status: "playing" | "paused" | "ended") => {
      setPlaybackStatus(status);
      const halfLightEnabled =
        preferences.pauseHalfLight !== false && automations.pause_half_light_enabled;
      if (!halfLightEnabled) return;
      const current = readTVPreferences();
      if (status === "paused" && current.ambience === "cinema") {
        halfLightSavedAmbienceRef.current = "cinema";
        const next = { ...current, ambience: "normal" as const };
        saveTVPreferences(next);
        setPreferences(next);
        if (window.echo?.systemControls) {
          void window.echo.systemControls.setDisplayBrightness(65).catch(() => {});
        }
      } else if (status === "playing" && halfLightSavedAmbienceRef.current === "cinema") {
        halfLightSavedAmbienceRef.current = null;
        const next = { ...current, ambience: "cinema" as const };
        saveTVPreferences(next);
        setPreferences(next);
        if (window.echo?.systemControls) {
          void window.echo.systemControls.setDisplayBrightness(45).catch(() => {});
        }
      }
    },
    [
      preferences.pauseHalfLight,
      automations.pause_half_light_enabled,
      halfLightSavedAmbienceRef,
      setPlaybackStatus,
      setPreferences,
    ],
  );

  return { handlePlaybackStateChange };
}

export function useTVHomeShelves({
  continued,
  assets,
  catalogItems,
  fileInput,
  openAsset,
  openAgent,
  manageSources,
  openComputerSession,
  openSettings,
  setParams,
  setPhotoGalleryList,
  setPhotoInitialSlideshow,
  setPhotoSelection,
  setSection,
}: {
  continued: ContinueItem[];
  assets: TVLibraryAsset[];
  catalogItems: CinemaItem[];
  fileInput: RefObject<HTMLInputElement | null>;
  openAsset: (asset: TVLibraryAsset, desktopOrigin?: boolean) => void;
  openAgent: (prompt?: string) => void;
  manageSources: () => void;
  openComputerSession: () => void;
  openSettings: (category?: TVSettingsSection) => void;
  setParams: SetURLSearchParams;
  setPhotoGalleryList: Dispatch<SetStateAction<RecentPhoto[] | null>>;
  setPhotoInitialSlideshow: Dispatch<SetStateAction<boolean>>;
  setPhotoSelection: Dispatch<SetStateAction<RecentPhoto | null>>;
  setSection: Dispatch<SetStateAction<"home" | "library" | "apps" | "search">>;
}) {
  const screensaverSlides = useMemo<TVScreensaverSlide[]>(() => {
    const out: TVScreensaverSlide[] = [];
    for (const item of continued) {
      if (item.kind === "photo") {
        out.push({
          id: item.path,
          url: photoOriginalUrl(item.path),
          title: item.title,
        });
      }
    }
    for (const item of catalogItems) {
      const url = item.backdrop_url || item.poster_url;
      if (url) {
        out.push({ id: `cinema-${item.id}`, url, title: item.title });
      }
      if (out.length >= 12) break;
    }
    return out;
  }, [continued, catalogItems]);

  const history = useMemo<TVShelfItem[]>(
    () =>
      continued.map((item) => {
        if (item.kind === "photo") {
          return {
            key: `photo:${item.path}`,
            kind: "photo",
            name: item.title,
            photoURL: photoThumbnailUrl(item.path, 512),
            originalPhotoURL: /\.(?:jpe?g|png|webp|avif|bmp)$/i.test(item.path)
              ? photoOriginalUrl(item.path)
              : undefined,
            open: () => {
              setPhotoGalleryList(null);
              setPhotoInitialSlideshow(false);
              setPhotoSelection(item);
            },
          };
        }
        const asset = assets.find((row) => row.asset_id === item.id);
        return {
          key: `video:${item.id}`,
          kind: "video",
          name: asset?.name ?? item.title,
          position: item.position,
          duration: item.duration,
          videoURL: asset ? tvAssetContentURL(asset) : undefined,
          open: () => {
            if (asset) openAsset(asset);
            else
              setParams(
                (current) => {
                  const next = new URLSearchParams(current);
                  next.set("resumeVideo", item.id);
                  return next;
                },
                { replace: true },
              );
          },
        };
      }),
    [continued, assets, openAsset, setParams, setPhotoGalleryList, setPhotoInitialSlideshow, setPhotoSelection],
  );
  const recent = useMemo(() => history.slice(0, 6), [history]);

  const movie = useMemo<TVShelfItem | undefined>(() => {
    const latest = history.find(
      (item) => item.kind === "video" && item.videoURL,
    );
    if (latest) return latest;
    const first = assets[0];
    if (first)
      return {
        key: `video:${first.asset_id}`,
        kind: "video",
        name: first.name,
        videoURL: tvAssetContentURL(first),
        open: () => openAsset(first),
      };
    return undefined;
  }, [history, assets, openAsset]);

  const movies = useMemo<TVShelfItem[]>(
    () =>
      assets.slice(0, 8).map((asset) => ({
        key: "video:" + asset.asset_id,
        kind: "video",
        name: asset.name,
        videoURL: tvAssetContentURL(asset),
        open: () => openAsset(asset),
      })),
    [assets, openAsset],
  );

  const appActionsRef = useRef({
    openAgent,
    manageSources,
    openComputerSession,
    openSettings,
  });
  appActionsRef.current = {
    openAgent,
    manageSources,
    openComputerSession,
    openSettings,
  };

  const builtinApps = useMemo<TVBuiltinAppItem[]>(
    () => [
      {
        id: "echo-agent",
        title: "Echo Agent",
        subtitle: "在大屏发起任务",
        icon: "echo-brand",
        toneClass: "tv-app-agent",
        onOpen: () => appActionsRef.current.openAgent(),
      },
      {
        id: "tv-library",
        title: "影视库",
        subtitle: "浏览与播放自己的视频",
        icon: "play",
        toneClass: "tv-app-media",
        onOpen: () => setSection("library"),
      },
      {
        id: "tv-knowledge",
        title: "知识库",
        subtitle: "向 Echo 检索我的资料",
        icon: "book",
        onOpen: () => appActionsRef.current.openAgent("请在我的知识库中查找："),
      },
      {
        id: "tv-computer",
        title: "Echo 的电脑",
        subtitle: "预览 Echo 工作模式桌面状态",
        icon: "monitor",
        onOpen: () => appActionsRef.current.openComputerSession(),
      },
      {
        id: "tv-local-file",
        title: "本地播放",
        subtitle: "直接打开本机视频文件",
        icon: "play-file",
        onOpen: () => fileInput.current?.click(),
      },
      {
        id: "tv-device",
        title: "设备设置",
        subtitle: "声音、显示与连接",
        icon: "gear",
        onOpen: () => appActionsRef.current.openSettings("device"),
      },
    ],
    [fileInput, setSection],
  );

  return { screensaverSlides, recent, movie, movies, builtinApps };
}

export function useTVWorkspaceCatalog({
  actor,
  assets,
  partial,
  continued,
  remoteCatalog,
  profile,
  section,
  homeCovered,
  loading,
  error,
  query,
  libraryFilter,
}: {
  actor: string;
  assets: TVLibraryAsset[];
  partial: boolean;
  continued: ContinueItem[];
  remoteCatalog: CinemaCatalog | null;
  profile?: "owner" | "elder" | "kids";
  section: "home" | "library" | "apps" | "search";
  homeCovered: boolean;
  loading: boolean;
  error: string | null;
  query: string;
  libraryFilter: CinemaFilter;
}) {
  const progressById = useMemo(() => {
    const map = new Map<string, { position: number; duration: number }>();
    for (const item of continued) {
      if (item.kind === "video") {
        map.set(item.id, { position: item.position, duration: item.duration });
      }
    }
    return map;
  }, [continued]);

  const cinemaCatalog = useMemo(
    () =>
      buildUnifiedCinemaCatalog(
        { items: assets, partial },
        actor ? readWatchProgress(actor) : [],
        remoteCatalog,
      ),
    [assets, partial, actor, continued, remoteCatalog],
  );

  const effectiveCatalog = useMemo(() => {
    if ((profile ?? "owner") !== "kids") return cinemaCatalog;
    return {
      ...cinemaCatalog,
      items: cinemaCatalog.items.filter(isKidsAllowedItem),
      continue_watching: cinemaCatalog.continue_watching.filter(isKidsAllowedItem),
      channels: [],
    };
  }, [cinemaCatalog, profile]);

  const libraryStillSources = useMemo(() => {
    if (
      (section !== "library" && section !== "search") ||
      homeCovered ||
      loading ||
      error
    ) {
      return [];
    }
    const trimmed = query.trim().toLocaleLowerCase();
    const out: { url: string; position: number }[] = [];
    for (const asset of assets) {
      if (trimmed && !asset.name.toLocaleLowerCase().includes(trimmed)) {
        continue;
      }
      if (
        section === "library" &&
        libraryFilter === "continue" &&
        !progressById.has(asset.asset_id)
      ) {
        continue;
      }
      out.push({
        url: tvAssetContentURL(asset),
        position: progressById.get(asset.asset_id)?.position ?? 0,
      });
      if (out.length >= 12) break;
    }
    return out;
  }, [section, homeCovered, loading, error, assets, query, libraryFilter, progressById]);

  const libraryFrames = useTVVideoStills(libraryStillSources);

  return { effectiveCatalog, libraryFrames };
}

export function useTVVoiceHotkey({
  agent,
  controls,
  onTogglePushToTalk,
}: {
  agent: boolean;
  controls: boolean;
  onTogglePushToTalk: () => void;
}) {
  useEffect(() => {
    const onVoiceHotkey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== "v" && event.key !== "V") return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (agent || controls) return;
      event.preventDefault();
      onTogglePushToTalk();
    };
    window.addEventListener("keydown", onVoiceHotkey);
    return () => window.removeEventListener("keydown", onVoiceHotkey);
  }, [agent, controls, onTogglePushToTalk]);
}

export function useTVWorkspaceListeners({
  localURL,
  selectThread,
  setAgentPrompt,
  setControls,
  setAgent,
  setPreferences,
  setClock,
}: {
  localURL: MutableRefObject<string | null>;
  selectThread: (id: string | null) => void;
  setAgentPrompt: Dispatch<SetStateAction<string>>;
  setControls: Dispatch<SetStateAction<boolean>>;
  setAgent: Dispatch<SetStateAction<boolean>>;
  setPreferences: Dispatch<SetStateAction<TVPreferences>>;
  setClock: Dispatch<SetStateAction<Date>>;
}) {
  useEffect(() => {
    const open = (event: Event) => {
      const id = (event as CustomEvent<{ threadId?: string }>).detail?.threadId;
      selectThread(id && /^[a-zA-Z0-9_-]{1,160}$/.test(id) ? id : null);
      setAgentPrompt("");
      setControls(false);
      setAgent(true);
    };
    window.addEventListener("echo:companion-chat", open);
    return () => window.removeEventListener("echo:companion-chat", open);
  }, [selectThread, setAgentPrompt, setControls, setAgent]);

  useEffect(() => {
    const update = () => setPreferences(readTVPreferences());
    window.addEventListener("echo-tv-preferences", update);
    return () => window.removeEventListener("echo-tv-preferences", update);
  }, [setPreferences]);

  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 30_000);
    return () => {
      clearInterval(timer);
      if (localURL.current) URL.revokeObjectURL(localURL.current);
    };
  }, [localURL, setClock]);
}
