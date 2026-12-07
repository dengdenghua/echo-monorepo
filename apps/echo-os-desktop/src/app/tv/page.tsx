import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Film,
  Grid2X2,
  Home,
  Mic,
  Monitor,
  Search,
  Settings,
  Shield,
  Smartphone,
} from "lucide-react";
import { useAuth } from "@/providers/AuthProvider";
import { listNASFiles } from "@/core/storage/api";
import { chooseShellMode } from "@/core/router/shell-mode";
import { useOSProfile, type OSComponentId } from "@/core/appliance/profile";
import { TVComponentInstallDialog } from "./component-install-dialog";
import { photoOriginalUrl, photoThumbnailUrl } from "@/appliance/photos";
import { readDesktopWallpaperUrl } from "@/appliance/use-desktop-appearance";
import { useAgentDesktopHealth } from "@/appliance/agent-health";
import {
  dismissCrossScreenHandoff,
  registerTVVisibleThread,
  type CrossScreenHandoff,
} from "@/core/ambient";
import {
  buildCinemaPlayback,
  buildUnifiedCinemaCatalog,
  fetchCinemaCatalog,
  triggerCinemaScrape,
  type CinemaCatalog,
  type CinemaEpisode,
  type CinemaItem,
} from "@/core/tv/cinema";
import {
  buildTVPictureFilter,
  buildTVPictureTint,
  normalizeTVPicture,
  readTVPreferences,
  saveTVPreferences,
  DEFAULT_TV_WALLPAPER,
  TV_PICTURE_PRESETS,
  TV_WALLPAPERS,
} from "@/core/tv/preferences";
import {
  createParentMathChallenge,
  fetchTVOSState,
  isKidsAllowedItem,
  pollPendingTVCommands,
  subscribeTVOSEvents,
  triggerTVScene,
  updateTVProfile,
  validateTVActionObject,
  verifyParentPin,
  type TVAction,
  type TVAutomationConfig,
  type TVCapturedFrame,
  type TVVoiceStatus,
} from "@/core/tv/tv-os";
import { continuityActor, useContinueItems } from "@/core/tv/continuity";
import {
  loadTVLibrary,
  tvAssetContentURL,
  type TVLibraryAsset,
} from "@/core/tv/library";
import { readWatchProgress } from "@/core/tv/playback";
import { TVComputer } from "./computer";
import { TVAgentPanel } from "./agent-panel";
import {
  TVPlayer,
  resolveNextPlayerMedia,
  type TVMedia,
  type TVPlayerController,
} from "./player";
import { TVCinemaView, type CinemaFilter } from "./cinema-view";
import {
  TVPluginStore,
  type StoreTab,
  type TVBuiltinAppItem,
} from "./plugin-store";
import { bindRemoteInput } from "./remote-input";
import { useTVFocus } from "./use-tv-focus";
import { useTVCompanion } from "./use-tv-companion";
import { useTVVideoStills } from "./video-still";
import {
  TVHome,
  type TVHomeAction,
  type TVShelfItem,
  type TVShortcutAction,
} from "./home";
import { TVSettings, type TVSettingsSection } from "./settings";
import { TVPhotoGallery } from "./photo-gallery";
import { TVRecentPhotos, type RecentPhoto } from "./recent-photos";
import { TVRemotePairModal } from "./remote-pair-modal";
import { TVPhoneCastOverlay } from "./phone-cast-overlay";
import { TVScreensaver, type TVScreensaverSlide } from "./screensaver";
import { TVConfirm } from "./settings-shared";
import { TVVoiceHud } from "./tv-voice-hud";
import { TVLiquidGlassFilter } from "./liquid-glass-filter";
import { useTVAdaptiveGlass } from "./use-tv-adaptive-glass";
import { useTVGlassLight } from "./use-tv-glass-light";
import { useTVVoiceAssistant } from "./use-tv-voice";
import "./interaction.css";
import "./tv.css";
import "./atv.css";
import "./glass.css";
import "./home.css";

type TVSection = "home" | "library" | "apps" | "search";
const navigation = [
  { id: "home", title: "首页", icon: Home },
  { id: "library", title: "影视库", icon: Film },
  { id: "apps", title: "应用", icon: Grid2X2 },
  { id: "search", title: "搜索", icon: Search },
] as const;

export default function TVPage() {
  const { user } = useAuth();
  const actor = continuityActor(user);
  return <TVWorkspace key={actor} actor={actor} />;
}

function TVWorkspace({ actor }: { actor: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const fromDesktop = location.state?.resumeFrom === "desktop";
  const [params, setParams] = useSearchParams();
  const requestedThread = params.get("conversation");
  const requestedVideo = params.get("resumeVideo");
  const root = useRef<HTMLDivElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    localURL = useRef<string | null>(null);
  const [section, setSection] = useState<TVSection>("home"),
    [agent, setAgent] = useState(Boolean(requestedThread)),
    [media, setMedia] = useState<TVMedia | null>(null);
  const returnTile = useRef("");
  const resetHomeView = useRef(false);
  const [homeGeneration, setHomeGeneration] = useState(0);
  const searchFromHome = useRef(false);
  useLayoutEffect(() => {
    if (!searchFromHome.current) return;
    if (section === "search") {
      root.current
        ?.querySelector<HTMLInputElement>(".tv-library .tv-field input")
        ?.focus();
      return;
    }
    searchFromHome.current = false;
    if (section === "home")
      root.current
        ?.querySelector<HTMLButtonElement>('[data-action="search"]')
        ?.focus();
  }, [section]);
  const [controls, setControls] = useState(false);
  const [remotePairOpen, setRemotePairOpen] = useState(false);
  const [phoneCast, setPhoneCast] = useState<{
    deviceId: string;
    deviceName: string;
    mode: "pip" | "full";
  } | null>(null);
  const [castPrivacy, setCastPrivacy] = useState<{
    active: boolean;
    appLabel?: string;
    packageName?: string;
  } | null>(null);
  const [castNotice, setCastNotice] = useState<{
    id: number;
    title: string;
    body?: string;
    sourceDevice?: string;
  } | null>(null);
  useEffect(() => {
    if (!castNotice) return;
    const timer = window.setTimeout(() => setCastNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [castNotice]);
  const [screensaverVisible, setScreensaverVisible] = useState(false);
  const [hasParentPin, setHasParentPin] = useState(false);
  const [voiceRuntime, setVoiceRuntime] = useState<TVVoiceStatus | null>(null);
  const [automations, setAutomations] = useState<TVAutomationConfig>({
    night_guard_enabled: false,
    night_guard_hour: 23,
    kids_watch_limit_minutes: 40,
    pause_half_light_enabled: true,
    screensaver_minutes: 5,
  });
  const [globalParentGate, setGlobalParentGate] = useState<{
    title: string;
    targetProfile: "owner" | "elder" | "kids" | null;
    question: string;
    expectedAnswer: string;
  } | null>(null);
  const [globalParentAnswer, setGlobalParentAnswer] = useState("");
  const [globalParentError, setGlobalParentError] = useState("");
  const [globalParentBusy, setGlobalParentBusy] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<"playing" | "paused" | "ended" | null>(null);
  const halfLightSavedAmbienceRef = useRef<"cinema" | "night" | "normal" | null>(null);
  const kidsWatchedSecondsRef = useRef(0);
  const nightGuardLastDateRef = useRef("");
  const [photoSelection, setPhotoSelection] = useState<RecentPhoto | null>(
    null,
  );
  const [photoGalleryOpen, setPhotoGalleryOpen] = useState(false);
  const [photoGalleryList, setPhotoGalleryList] = useState<RecentPhoto[] | null>(
    null,
  );
  const [photoInitialSlideshow, setPhotoInitialSlideshow] = useState(false);
  const [resumeMessage, setResumeMessage] = useState("");
  const [returnToDesktop, setReturnToDesktop] = useState(false);
  const [computer, setComputer] = useState(false);
  const [computerMinimized, setComputerMinimized] = useState(false);
  const osProfile = useOSProfile();
  const [pendingComponent, setPendingComponent] =
    useState<OSComponentId | null>(null);
  const [pendingComponentIntent, setPendingComponentIntent] = useState<
    "desktop" | "computer" | "plugins"
  >("desktop");
  const homeCovered =
    agent ||
    controls ||
    remotePairOpen ||
    screensaverVisible ||
    photoGalleryOpen ||
    Boolean(globalParentGate) ||
    Boolean(media || photoSelection) ||
    (computer && !computerMinimized) ||
    Boolean(pendingComponent);
  useTVCompanion(root, section === "home" && !homeCovered);
  const [settingsSection, setSettingsSection] =
    useState<TVSettingsSection>("general");
  const [directSettings, setDirectSettings] = useState(false);
  const [settingsFocusTarget, setSettingsFocusTarget] = useState<
    "scenes" | "picture" | null
  >(null);
  const [appsInitialTab, setAppsInitialTab] = useState<StoreTab>("featured");
  const [appsTabSeq, setAppsTabSeq] = useState(0);
  const [preferences, setPreferences] = useState(readTVPreferences);
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentFrame, setAgentFrame] = useState<TVCapturedFrame | null>(null);
  const agentFrameRef = useRef<TVCapturedFrame | null>(null);
  agentFrameRef.current = agentFrame;
  const playerControllerRef = useRef<TVPlayerController | null>(null);
  const lastCommandSeqRef = useRef(0);
  const maybeAutoCinemaScene = useCallback(() => {
    const current = readTVPreferences();
    if (!current.autoCinemaSceneOnPlay) return;
    if (current.ambience !== "cinema") {
      const next = { ...current, ambience: "cinema" as const };
      saveTVPreferences(next);
      setPreferences(next);
    }
    void triggerTVScene("cinema").catch(() => {});
  }, []);
  const [assets, setAssets] = useState<TVLibraryAsset[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string | null>(null),
    [revision, setRevision] = useState(0),
    [query, setQuery] = useState(""),
    [libraryFilter, setLibraryFilter] = useState<CinemaFilter>("all");
  const [remoteCatalog, setRemoteCatalog] = useState<CinemaCatalog | null>(null);
  const [clock, setClock] = useState(new Date());
  const [partial, setPartial] = useState(false);
  const selectThread = useCallback(
    (id: string | null) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (id) next.set("conversation", id);
          else next.delete("conversation");
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const closeAgent = useCallback(() => {
    setAgent(false);
    setAgentFrame(null);
    selectThread(null);
  }, [selectThread]);
  const acceptDesktopHandoff = useCallback(
    (handoff: CrossScreenHandoff) => {
      dismissCrossScreenHandoff(handoff.id, actor);
      const targetThread = handoff.threadId?.trim() || null;
      if (targetThread) {
        registerTVVisibleThread(targetThread, actor);
        selectThread(targetThread);
        setAgentPrompt("");
      } else {
        selectThread(null);
        setAgentPrompt(
          handoff.prompt?.trim() || handoff.summary?.trim() || handoff.title,
        );
      }
      setControls(false);
      setAgent(true);
    },
    [actor, selectThread],
  );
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
  }, [selectThread]);
  const health = useAgentDesktopHealth(true);
  const continued = useContinueItems(actor);
  useEffect(() => {
    const update = () => setPreferences(readTVPreferences());
    window.addEventListener("echo-tv-preferences", update);
    return () => window.removeEventListener("echo-tv-preferences", update);
  }, []);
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
  }, [actor]);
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
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 30_000);
    return () => {
      clearInterval(timer);
      if (localURL.current) URL.revokeObjectURL(localURL.current);
    };
  }, []);
  const closePlayer = useCallback(() => {
    setMedia(null);
    setPlaybackStatus(null);
    if (halfLightSavedAmbienceRef.current) {
      halfLightSavedAmbienceRef.current = null;
      const current = readTVPreferences();
      if (current.ambience !== "normal") {
        const next = { ...current, ambience: "normal" as const };
        saveTVPreferences(next);
        setPreferences(next);
        void triggerTVScene("bright").catch(() => {});
      }
    }
    if (localURL.current) {
      URL.revokeObjectURL(localURL.current);
      localURL.current = null;
    }
    if (returnToDesktop) navigate(-1);
  }, [returnToDesktop, navigate]);
  const openAsset = useCallback(
    (asset: TVLibraryAsset, desktopOrigin = false) => {
      maybeAutoCinemaScene();
      setReturnToDesktop(desktopOrigin);
      setResumeMessage("");
      setMedia({
        id: asset.asset_id,
        title: asset.name,
        url: tvAssetContentURL(asset),
      });
    },
    [maybeAutoCinemaScene],
  );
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
  ]);
  const back = useCallback(() => {
    if (globalParentGate) {
      setGlobalParentGate(null);
      setGlobalParentError("");
    }
    else if (screensaverVisible) setScreensaverVisible(false);
    else if (remotePairOpen) setRemotePairOpen(false);
    else if (pendingComponent) setPendingComponent(null);
    else if (agent) closeAgent();
    else if (controls) {
      setControls(false);
      setSettingsFocusTarget(null);
    }
    else if (media) closePlayer();
    else if (photoSelection) {
      setPhotoSelection(null);
      setPhotoInitialSlideshow(false);
      setPhotoGalleryList(null);
    }
    else if (photoGalleryOpen) setPhotoGalleryOpen(false);
    else if (computer && !computerMinimized) {
      setComputer(false);
      setComputerMinimized(false);
    }
    else if (returnToDesktop && resumeMessage) navigate(-1);
    else {
      setSection("home");
      root.current?.querySelector<HTMLElement>("[data-tv-home]")?.focus();
    }
  }, [
    globalParentGate,
    screensaverVisible,
    remotePairOpen,
    pendingComponent,
    agent,
    controls,
    media,
    photoSelection,
    photoGalleryOpen,
    computer,
    computerMinimized,
    closePlayer,
    closeAgent,
    returnToDesktop,
    resumeMessage,
    navigate,
  ]);
  useTVFocus(root, back);
  const goHome = useRef(() => {});
  useLayoutEffect(() => {
    goHome.current = () => {
      if (media && localURL.current) {
        URL.revokeObjectURL(localURL.current);
        localURL.current = null;
      }
      setReturnToDesktop(false);
      setResumeMessage("");
      setMedia(null);
      setPendingComponent(null);
      setComputer(false);
      setComputerMinimized(false);
      setControls(false);
      setSettingsFocusTarget(null);
      setPhotoSelection(null);
      setPhotoGalleryOpen(false);
      setPhotoInitialSlideshow(false);
      setPhotoGalleryList(null);
      setAgent(false);
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete("conversation");
          next.delete("resumeVideo");
          return next;
        },
        { replace: true },
      );
      setSection("home");
      returnTile.current = "";
      searchFromHome.current = false;
      resetHomeView.current = true;
      setHomeGeneration((n) => n + 1);
    };
  });
  useEffect(() => {
    if (root.current)
      return bindRemoteInput(root.current, () => goHome.current());
  }, []);
  useLayoutEffect(() => {
    if (section !== "home" || homeCovered) return;
    const tiles = Array.from(
      root.current?.querySelectorAll<HTMLButtonElement>("[data-home-id]") ?? [],
    );
    const tile = tiles.find(
      (el) =>
        el.dataset.homeId === returnTile.current &&
        !el.closest("[hidden],[inert]"),
    );
    if (tile) {
      tile.focus();
      returnTile.current = "";
    } else if (resetHomeView.current) {
      resetHomeView.current = false;
      root.current
        ?.querySelector<HTMLElement>("[data-tv-home]")
        ?.focus({ preventScroll: true });
      root.current?.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [section, homeCovered, homeGeneration]);
  const progressById = useMemo(() => {
    const map = new Map<string, { position: number; duration: number }>();
    for (const item of continued) {
      if (item.kind === "video") {
        map.set(item.id, {
          position: item.position,
          duration: item.duration,
        });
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
    if ((preferences.profile ?? "owner") !== "kids") return cinemaCatalog;
    return {
      ...cinemaCatalog,
      items: cinemaCatalog.items.filter(isKidsAllowedItem),
      continue_watching: cinemaCatalog.continue_watching.filter(isKidsAllowedItem),
      channels: [],
    };
  }, [cinemaCatalog, preferences.profile]);
  const openCinemaItem = useCallback(
    (item: CinemaItem, episode?: CinemaEpisode | null) => {
      const next = buildCinemaPlayback(item, episode);
      if (!next) return;
      maybeAutoCinemaScene();
      setReturnToDesktop(false);
      setResumeMessage("");
      setMedia(next);
    },
    [maybeAutoCinemaScene],
  );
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
  const openSettings = (
    category: TVSettingsSection = "general",
    direct = false,
    focusTarget: "scenes" | "picture" | null = null,
  ) => {
    closeAgent();
    setSettingsSection(category);
    setDirectSettings(direct);
    setSettingsFocusTarget(focusTarget);
    setControls(true);
  };
  const manageSources = () => openSettings("sources");
  const openAppsMarket = (tab: StoreTab = "featured") => {
    closeAgent();
    setControls(false);
    setSettingsFocusTarget(null);
    setPhotoGalleryOpen(false);
    setLibraryFilter("all");
    setQuery("");
    setResumeMessage("");
    setReturnToDesktop(false);
    setAppsInitialTab(tab);
    setAppsTabSeq((n) => n + 1);
    setSection("apps");
  };
  const openDesktopPlugins = () => {
    if (!osProfile.isInstalled("desktop-env")) {
      setPendingComponentIntent("plugins");
      setPendingComponent("desktop-env");
      return;
    }
    navigate("/workspace/agents?tab=applications&view=all");
  };
  const openAgent = useCallback(
    (prompt = "", frame: TVCapturedFrame | null = null) => {
      selectThread(null);
      setAgentPrompt(prompt);
      setAgentFrame(frame);
      setControls(false);
      setAgent(true);
    },
    [selectThread],
  );

  const openDesktopMode = useCallback(() => {
    if (!osProfile.isInstalled("desktop-env")) {
      setPendingComponentIntent("desktop");
      setPendingComponent("desktop-env");
      return;
    }
    navigate(chooseShellMode("desktop"));
  }, [navigate, osProfile]);

  const handleQuickPicturePreset = useCallback(
    (presetId: "standard" | "cinema") => {
      const preset = TV_PICTURE_PRESETS.find((item) => item.id === presetId);
      if (!preset) return;
      const current = readTVPreferences();
      const next = {
        ...current,
        picture: preset.settings,
        ambience:
          presetId === "cinema" ? ("cinema" as const) : ("normal" as const),
      };
      saveTVPreferences(next);
      setPreferences(next);
      void triggerTVScene(presetId === "cinema" ? "cinema" : "normal").catch(
        () => {},
      );
    },
    [],
  );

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
              ? effectiveCatalog.items.find((it) => it.id === action.itemId)
              : undefined) ??
            effectiveCatalog.items.find((it) =>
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
          const latest = effectiveCatalog.continue_watching[0];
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
            goHome.current();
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
      closeAgent,
      closePlayer,
      effectiveCatalog.continue_watching,
      effectiveCatalog.items,
      handleQuickPicturePreset,
      openAppsMarket,
      openAgent,
      openAsset,
      openCinemaItem,
      openDesktopMode,
      openSettings,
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
  }, [actor]);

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
  }, [idleMinutes, media, homeCovered, screensaverVisible]);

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
  }, [clock, automations.night_guard_enabled, automations.night_guard_hour]);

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
  }, [preferences.profile, media, playbackStatus, automations.kids_watch_limit_minutes]);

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
    [preferences.pauseHalfLight, automations.pause_half_light_enabled],
  );

  const voiceAssistant = useTVVoiceAssistant({
    wakeEnabled: Boolean(preferences.voiceWakeEnabled),
    ttsEnabled: preferences.voiceTtsEnabled !== false,
    preferBackendTts: Boolean(voiceRuntime?.backend_tts_available),
    backendAsrAvailable: Boolean(voiceRuntime?.backend_asr_available),
    isPlaying: Boolean(media),
    pausedByOverlay: agent || controls || remotePairOpen || Boolean(globalParentGate),
    catalogItems: effectiveCatalog.items,
    onDuckAudio: (ducked) => playerControllerRef.current?.setDucking(ducked),
    onExecuteAction: executeTVAction,
    onFallbackAgent: (utterance) => openAgent(utterance),
  });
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
      voiceAssistant.togglePushToTalk();
    };
    window.addEventListener("keydown", onVoiceHotkey);
    return () => window.removeEventListener("keydown", onVoiceHotkey);
  }, [agent, controls, voiceAssistant]);
  const openComputerSession = () => {
    if (
      !osProfile.isInstalled("computer-session") &&
      !osProfile.isInstalled("desktop-env")
    ) {
      setPendingComponentIntent("computer");
      setPendingComponent("desktop-env");
      return;
    }
    setComputerMinimized(false);
    setComputer(true);
  };
  const openHomeApp = (app: TVHomeAction) => {
    if (app === "echo") openAgent();
    else if (app === "computer") openComputerSession();
    else if (app === "photos") {
      closeAgent();
      setControls(false);
      setPhotoGalleryOpen(true);
    } else if (app === "settings") openSettings();
    else if (app === "apps") openAppsMarket("featured");
    else {
      setSection(app);
      setLibraryFilter("all");
      setResumeMessage("");
      setQuery("");
    }
  };
  const openShortcut = (shortcut: TVShortcutAction) => {
    if (shortcut === "search") {
      searchFromHome.current = true;
      setLibraryFilter("all");
      setQuery("");
      setResumeMessage("");
      setReturnToDesktop(false);
      setSection("search");
    } else if (shortcut === "file") fileInput.current?.click();
    else if (shortcut === "remote") setRemotePairOpen(true);
    else if (shortcut === "scenes") openSettings("device", true, "scenes");
    else if (shortcut === "screensaver") setScreensaverVisible(true);
    else if (shortcut === "sources") openSettings("sources", true);
  };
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
    for (const item of effectiveCatalog.items) {
      const url = item.backdrop_url || item.poster_url;
      if (url) {
        out.push({ id: `cinema-${item.id}`, url, title: item.title });
      }
      if (out.length >= 12) break;
    }
    return out;
  }, [continued, effectiveCatalog.items]);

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
    [continued, assets, openAsset, setParams],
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
    [],
  );
  const activeWallpaperId = preferences.wallpaper ?? DEFAULT_TV_WALLPAPER;
  const activeWallpaperUrl =
    activeWallpaperId === "shared"
      ? readDesktopWallpaperUrl()
      : (TV_WALLPAPERS.find((w) => w.id === activeWallpaperId)?.image ?? null);
  const adaptiveGlass = useTVAdaptiveGlass({
    wallpaper: activeWallpaperId,
    wallpaperUrl: activeWallpaperUrl,
    ambience: preferences.ambience ?? "normal",
    pictureBrightness: preferences.picture?.brightness ?? 100,
    isPlaying: Boolean(media),
    shellRef: root,
  });
  useTVGlassLight(root, Boolean(preferences.reduceMotion));
  return (
    <div
      ref={root}
      onClickCapture={(e) => {
        const tile = (e.target as Element).closest<HTMLElement>(
          "[data-home-id]",
        );
        if (tile) returnTile.current = tile.dataset.homeId ?? "";
      }}
      className="echo-tv"
      data-testid="tv-shell"
      data-large-text={Boolean(
        preferences.largeText || preferences.profile === "elder",
      )}
      data-reduce-motion={preferences.reduceMotion}
      data-wallpaper={activeWallpaperId}
      data-glass-luminance={adaptiveGlass.tone}
      data-profile={preferences.profile ?? "owner"}
      data-ambience={preferences.ambience ?? "normal"}
      style={
        {
          ...adaptiveGlass.vars,
          ...(preferences.wallpaper === "shared"
            ? {
                "--tv-wallpaper": `url("${activeWallpaperUrl ?? ""}")`,
              }
            : {}),
          "--tv-picture-filter": buildTVPictureFilter(preferences.picture),
          "--tv-picture-tint": buildTVPictureTint(preferences.picture),
        } as CSSProperties
      }
    >
      <TVLiquidGlassFilter />
      <div className="tv-picture-tint-veil" aria-hidden="true" />
      <div className="tv-ambience-veil" aria-hidden="true" />
      <div className="tv-main" inert={homeCovered || undefined}>
        <header className="tv-header">
          <span className="tv-brand">
            Echo<span>娱乐模式</span>
          </span>
          {section !== "home" && (
            <nav aria-label="娱乐模式导航">
              {navigation.map(({ id, title, icon: Icon }) => (
                <button
                  key={id}
                  data-tv-focus
                  data-tv-initial={section === "library" && id === "library" ? true : undefined}
                  data-tv-home={id === "home" || undefined}
                  aria-current={section === id ? "page" : undefined}
                  onClick={() => {
                    if (id === "apps") {
                      openAppsMarket("featured");
                      return;
                    }
                    setSection(id);
                    setLibraryFilter("all");
                    setQuery("");
                    setResumeMessage("");
                    setReturnToDesktop(false);
                  }}
                >
                  <Icon />
                  {title}
                </button>
              ))}
            </nav>
          )}
          <div className="tv-header-end">
            <time>
              {clock.toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </time>
            {preferences.profile && preferences.profile !== "owner" && (
              <button
                type="button"
                data-tv-focus
                className="tv-header-profile-pill"
                aria-label="切换家庭成员模式"
                onClick={() => openSettings("general", true)}
              >
                <Shield />
                <span>
                  {preferences.profile === "elder" ? "长辈关怀" : "儿童守护"}
                </span>
              </button>
            )}
            <button
              type="button"
              data-tv-focus
              data-testid="tv-header-remote"
              className="tv-header-voice-btn tv-header-remote-btn"
              aria-label="手机遥控"
              title="手机扫码伴侣遥控"
              onClick={() => setRemotePairOpen(true)}
            >
              <Smartphone />
            </button>
            <button
              type="button"
              data-tv-focus
              data-testid="tv-header-voice"
              className="tv-header-voice-btn"
              aria-label="语音控制"
              aria-pressed={
                voiceAssistant.mode === "listening" ||
                voiceAssistant.mode === "awake"
              }
              data-wake={preferences.voiceWakeEnabled ? "true" : "false"}
              title={
                preferences.voiceWakeEnabled
                  ? "免手唤醒已开启（你好回芽）· 点击快速语音指令 (V)"
                  : "点击发起语音指令 (快捷键 V)"
              }
              onClick={voiceAssistant.togglePushToTalk}
            >
              <Mic />
            </button>
            <button
              data-tv-focus
              className="tv-switch-mode"
              aria-label="办公模式"
              title="切到工作模式"
              onClick={openDesktopMode}
            >
              <Monitor />
              <span className="tv-mode-label">切到工作模式</span>
            </button>
            <button
              data-tv-focus
              aria-label="控制中心"
              onClick={() => openSettings()}
            >
              <Settings />
            </button>
          </div>
        </header>
        <main className="tv-content">
          {section === "home" && (
            <TVHome
              key={homeGeneration}
              returnTile={returnTile.current}
              actor={actor}
              reduceMotion={preferences.reduceMotion}
              onOpen={openHomeApp}
              onShortcut={openShortcut}
              onAcceptHandoff={acceptDesktopHandoff}
              onAskEcho={voiceAssistant.togglePushToTalk}
              activePicturePreset={
                normalizeTVPicture(preferences.picture).preset
              }
              onQuickPicturePreset={handleQuickPicturePreset}
              currentHour={clock.getHours()}
              unavailable={health.state === "unavailable"}
              recent={recent}
              movies={movies}
              movie={movie}
              covered={homeCovered}
            />
          )}
          {(section === "library" || section === "search") && (
            <TVCinemaView
              section={section}
              catalog={effectiveCatalog}
              loading={loading}
              error={error}
              partial={partial}
              resumeMessage={resumeMessage}
              returnToDesktop={returnToDesktop}
              onReturnToDesktop={() => navigate(-1)}
              query={query}
              onQueryChange={setQuery}
              filter={libraryFilter}
              onFilterChange={setLibraryFilter}
              onPlay={openCinemaItem}
              onOpenSettings={manageSources}
              onRefresh={() => setRevision((value) => value + 1)}
              onOpenFile={() => fileInput.current?.click()}
              onAskEcho={(prompt) => openAgent(prompt)}
              onCatalogRefresh={() => setRevision((value) => value + 1)}
              frames={libraryFrames}
              kidsMode={preferences.profile === "kids"}
            />
          )}
          {section === "apps" && (
            <TVPluginStore
              builtinApps={builtinApps}
              initialTab={appsInitialTab}
              initialTabSeq={appsTabSeq}
              onOpenWorkbenchHub={openDesktopPlugins}
            />
          )}
        </main>
        <input
          ref={fileInput}
          hidden
          type="file"
          accept="video/*,.mkv"
          aria-label="选择视频文件"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (localURL.current) URL.revokeObjectURL(localURL.current);
            localURL.current = URL.createObjectURL(file);
            maybeAutoCinemaScene();
            setReturnToDesktop(false);
            setMedia({
              id: `file:${file.name}:${file.size}:${file.lastModified}`,
              title: file.name,
              url: localURL.current,
            });
            event.target.value = "";
          }}
        />
        <footer className="tv-footer">
          <span>↑ ↓ ← → 移动</span>
          <span>Enter 确认</span>
          <span>
            <ArrowLeft /> Esc 返回
          </span>
        </footer>
      </div>
      {pendingComponent && osProfile.findComponent(pendingComponent) && (
        <TVComponentInstallDialog
          component={osProfile.findComponent(pendingComponent)!}
          onClose={() => setPendingComponent(null)}
          onInstall={async () => {
            const target = pendingComponent;
            const intent = pendingComponentIntent;
            await osProfile.install(target);
            setPendingComponent(null);
            if (target === "desktop-env") {
              if (intent === "computer") {
                setComputerMinimized(false);
                setComputer(true);
              } else if (intent === "plugins") {
                navigate("/workspace/agents?tab=applications&view=all");
              } else {
                navigate(chooseShellMode("desktop"));
              }
            } else if (target === "computer-session") {
              setComputerMinimized(false);
              setComputer(true);
            }
          }}
        />
      )}
      {computer && (
        <TVComputer
          covered={agent || controls || Boolean(media || photoSelection)}
          onClose={() => {
            setComputer(false);
            setComputerMinimized(false);
          }}
          onMinimizedChange={setComputerMinimized}
          onOpenDesktop={openDesktopMode}
          onThread={(id) => {
            selectThread(id);
            setAgent(true);
          }}
        />
      )}
      {photoGalleryOpen && (
        <TVPhotoGallery
          recentPhotos={continued.filter(
            (item): item is RecentPhoto => item.kind === "photo",
          )}
          covered={
            agent ||
            controls ||
            remotePairOpen ||
            screensaverVisible ||
            Boolean(globalParentGate) ||
            Boolean(photoSelection)
          }
          onOpenPhoto={(photo, all, slideshow) => {
            setPhotoGalleryList(all);
            setPhotoInitialSlideshow(Boolean(slideshow));
            setPhotoSelection(photo);
          }}
          onManageSources={() => {
            setPhotoGalleryOpen(false);
            manageSources();
          }}
          onAskEcho={(prompt) => {
            setPhotoGalleryOpen(false);
            openAgent(prompt);
          }}
          onClose={() => setPhotoGalleryOpen(false)}
        />
      )}
      {photoSelection && (
        <TVRecentPhotos
          photo={photoSelection}
          photos={
            photoGalleryList ??
            continued.filter(
              (item): item is RecentPhoto => item.kind === "photo",
            )
          }
          initialSlideshow={photoInitialSlideshow}
          covered={
            agent || controls || remotePairOpen || Boolean(globalParentGate)
          }
          actor={actor}
          onSelect={setPhotoSelection}
          onClose={() => {
            setPhotoSelection(null);
            setPhotoInitialSlideshow(false);
            setPhotoGalleryList(null);
          }}
        />
      )}
      {media && (
        <TVPlayer
          media={media}
          actor={actor}
          onClose={closePlayer}
          onSelectMedia={(next) =>
            setMedia((prev) => resolveNextPlayerMedia(prev, next))
          }
          onAgent={(prompt) => openAgent(prompt ?? "")}
          onXRayCapture={(frame) => openAgent(media.agentPrompt ?? "", frame)}
          onTriggerCinemaScene={() => {
            void executeTVAction({ type: "scene.trigger", sceneId: "cinema" });
          }}
          onOpenPictureSettings={() =>
            openSettings("general", true, "picture")
          }
          onPlaybackStateChange={handlePlaybackStateChange}
          onRegisterController={(ctrl) => {
            playerControllerRef.current = ctrl;
          }}
          ambience={preferences.ambience ?? "normal"}
          preferNativePlayer={Boolean(preferences.preferNativePlayer)}
          covered={agent || controls || remotePairOpen || Boolean(globalParentGate)}
        />
      )}
      {controls && (
        <TVSettings
          initialSection={settingsSection}
          direct={directSettings}
          focusTarget={settingsFocusTarget}
          onClose={() => {
            setControls(false);
            setSettingsFocusTarget(null);
          }}
          onOpenPluginStore={() => openAppsMarket("categories")}
          onCatalogRefresh={() => setRevision((value) => value + 1)}
          onOpenRemotePair={() => setRemotePairOpen(true)}
          onEnterScreensaver={() => setScreensaverVisible(true)}
        />
      )}
      {agent && (
        <TVAgentPanel
          initialPrompt={agentPrompt}
          initialFrame={agentFrame}
          onClearFrame={() => setAgentFrame(null)}
          onClose={closeAgent}
          onSettings={() => openSettings("models")}
          onOpenRemotePair={() => setRemotePairOpen(true)}
          initialThread={requestedThread}
          onThreadChange={selectThread}
          onExecuteTVAction={executeTVAction}
          voiceTtsEnabled={preferences.voiceTtsEnabled !== false}
          catalogItems={effectiveCatalog.items}
          isPlaying={Boolean(media)}
        />
      )}
      {remotePairOpen && (
        <TVRemotePairModal onClose={() => setRemotePairOpen(false)} />
      )}
      {screensaverVisible && (
        <TVScreensaver
          slides={screensaverSlides}
          reduceMotion={preferences.reduceMotion}
          profile={preferences.profile ?? "owner"}
          activeSceneLabel={
            preferences.ambience === "cinema"
              ? "观影模式"
              : preferences.ambience === "night"
                ? "深夜护眼"
                : "明亮会客"
          }
          onWake={() => setScreensaverVisible(false)}
        />
      )}
      {globalParentGate && (
        <div className="tv-dialog-backdrop">
          <TVConfirm
            title={globalParentGate.title}
            busy={globalParentBusy}
            onCancel={() => {
              setGlobalParentGate(null);
              setGlobalParentError("");
            }}
            onConfirm={() => {
              const raw = globalParentAnswer.trim();
              const finishUnlock = () => {
                const targetProfile = globalParentGate.targetProfile;
                setGlobalParentGate(null);
                setGlobalParentError("");
                if (targetProfile) {
                  const cur = readTVPreferences();
                  const next = {
                    ...cur,
                    profile: targetProfile,
                    ...(targetProfile === "elder"
                      ? { largeText: true, voiceTtsEnabled: true }
                      : {}),
                  };
                  saveTVPreferences(next);
                  setPreferences(next);
                  void updateTVProfile({ profile_id: targetProfile }).catch(() => {});
                } else {
                  playerControllerRef.current?.resume();
                }
              };
              if (hasParentPin) {
                setGlobalParentBusy(true);
                void verifyParentPin(raw)
                  .then((res) => {
                    if (!res.verified) {
                      setGlobalParentError("家长 PIN 码不正确，请重试");
                      return;
                    }
                    finishUnlock();
                  })
                  .catch(() => setGlobalParentError("验证服务暂不可用"))
                  .finally(() => setGlobalParentBusy(false));
                return;
              }
              if (raw !== globalParentGate.expectedAnswer) {
                setGlobalParentError("验证答案错误，请重新计算");
                return;
              }
              finishUnlock();
            }}
          >
            <p>
              {hasParentPin
                ? "请输入家长 PIN 码以确认："
                : `请计算以确认：${globalParentGate.question}`}
            </p>
            <input
              type={hasParentPin ? "password" : "text"}
              inputMode="numeric"
              data-tv-focus
              aria-label="全局家长验证码"
              className="tv-parent-gate-input"
              value={globalParentAnswer}
              onChange={(e) => {
                setGlobalParentAnswer(e.target.value);
                setGlobalParentError("");
              }}
            />
            {globalParentError && (
              <p role="alert" className="tv-error">
                {globalParentError}
              </p>
            )}
          </TVConfirm>
        </div>
      )}
      {phoneCast && (
        <TVPhoneCastOverlay
          deviceId={phoneCast.deviceId}
          deviceName={phoneCast.deviceName}
          mode={phoneCast.mode}
          remotePrivacyActive={castPrivacy?.active ?? false}
          remotePrivacyApp={castPrivacy?.appLabel || castPrivacy?.packageName || ""}
          onToggleMode={() =>
            setPhoneCast((cur) =>
              cur
                ? { ...cur, mode: cur.mode === "full" ? "pip" : "full" }
                : null,
            )
          }
          onClose={() => {
            setPhoneCast(null);
            setCastPrivacy(null);
          }}
        />
      )}
      {castNotice && (
        <aside
          role="status"
          data-testid="tv-cast-notice"
          className="fixed right-6 top-6 z-50 max-w-sm rounded-2xl border border-white/20 bg-slate-950/88 px-4 py-3 text-white shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between gap-3">
            <strong className="text-sm font-semibold">{castNotice.title}</strong>
            {castNotice.sourceDevice && (
              <span className="rounded-full bg-white/12 px-2 py-0.5 text-[11px] text-white/80">
                {castNotice.sourceDevice}
              </span>
            )}
          </div>
          {castNotice.body && (
            <p className="mt-1 text-xs leading-5 text-white/80">
              {castNotice.body}
            </p>
          )}
        </aside>
      )}
      <TVVoiceHud voice={voiceAssistant} />
    </div>
  );
}
