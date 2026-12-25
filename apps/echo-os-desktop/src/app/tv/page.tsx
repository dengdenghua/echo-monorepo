import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/providers/AuthProvider";
import { chooseShellMode } from "@/core/router/shell-mode";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { useOSProfile, type OSComponentId } from "@/core/appliance/profile";
import { OS_APPEARANCE_CHANGE_EVENT } from "@/appliance/custom-wallpaper";
import { useAgentDesktopHealth } from "@/appliance/agent-health";
import {
  dismissCrossScreenHandoff,
  registerTVVisibleThread,
  type CrossScreenHandoff,
} from "@/core/ambient";
import {
  buildCinemaPlayback,
  type CinemaEpisode,
  type CinemaItem,
} from "@/core/tv/cinema";
import {
  buildTVPictureFilter,
  buildTVPictureTint,
  readTVPreferences,
  saveTVPreferences,
  TV_PICTURE_PRESETS,
} from "@/core/tv/preferences";
import {
  triggerTVScene,
  type TVAutomationConfig,
  type TVCapturedFrame,
  type TVVoiceStatus,
} from "@/core/tv/tv-os";
import { continuityActor, useContinueItems } from "@/core/tv/continuity";
import { tvAssetContentURL, type TVLibraryAsset } from "@/core/tv/library";
import type { TVMedia, TVPlayerController } from "./player";
import type { CinemaFilter } from "./cinema-view";
import type { StoreTab } from "./plugin-store";
import { bindRemoteInput } from "./remote-input";
import { useTVFocus } from "./use-tv-focus";
import { TVReportInbox } from "./report-inbox";
import {
  showTVCompanion,
  useTVCompanion,
  type TVCompanionScene,
} from "./use-tv-companion";
import type { TVHomeAction, TVShortcutAction } from "./home";
import type { TVSettingsSection } from "./settings";
import type { RecentPhoto } from "./recent-photos";
import { TVLiquidGlassFilter } from "./liquid-glass-filter";
import { TVWallpaperBackdrop } from "./tv-wallpaper-backdrop";
import { resolveTVWallpaper } from "./tv-wallpaper";
import { useTVAdaptiveGlass } from "./use-tv-adaptive-glass";
import { useTVGlassLight } from "./use-tv-glass-light";
import { useTVVoiceAssistant } from "./use-tv-voice";
import {
  useTVActionExecutor,
  type CastNoticeState,
  type CastPrivacyState,
  type GlobalParentGateState,
  type PhoneCastState,
} from "./tv-workspace-actions";
import {
  useTVHomeShelves,
  useTVMediaLoader,
  useTVOSEnvironmentEffects,
  useTVResumeVideoEffect,
  useTVVoiceHotkey,
  useTVWorkspaceCatalog,
  useTVWorkspaceListeners,
} from "./tv-workspace-hooks";
import {
  TVWorkspaceHeader,
  TVWorkspaceMain,
  TVWorkspaceOverlays,
  type TVSection,
} from "./tv-workspace-overlays";
import "./interaction.css";
import "./tv.css";
import "./atv.css";
import "./glass.css";
import "./home.css";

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
  const root = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const localURL = useRef<string | null>(null);

  const [section, setSection] = useState<TVSection>("home");
  const [agent, setAgent] = useState(Boolean(requestedThread));
  const [media, setMedia] = useState<TVMedia | null>(null);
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
    if (section === "home") {
      root.current
        ?.querySelector<HTMLButtonElement>('[data-action="search"]')
        ?.focus();
    }
  }, [section]);

  const [controls, setControls] = useState(false);
  const [remotePairOpen, setRemotePairOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [phoneCast, setPhoneCast] = useState<PhoneCastState | null>(null);
  const [castPrivacy, setCastPrivacy] = useState<CastPrivacyState | null>(null);
  const [castNotice, setCastNotice] = useState<CastNoticeState | null>(null);

  useEffect(() => {
    if (!castNotice) return;
    const timer = window.setTimeout(() => setCastNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [castNotice]);

  const [screensaverVisible, setScreensaverVisible] = useState(false);
  const [quickControlOpen, setQuickControlOpen] = useState(false);
  const [hasParentPin, setHasParentPin] = useState(false);
  const [voiceRuntime, setVoiceRuntime] = useState<TVVoiceStatus | null>(null);
  const [automations, setAutomations] = useState<TVAutomationConfig>({
    night_guard_enabled: false,
    night_guard_hour: 23,
    kids_watch_limit_minutes: 40,
    pause_half_light_enabled: true,
    screensaver_minutes: 5,
  });
  const [globalParentGate, setGlobalParentGate] = useState<GlobalParentGateState | null>(null);
  const [globalParentAnswer, setGlobalParentAnswer] = useState("");
  const [globalParentError, setGlobalParentError] = useState("");
  const [globalParentBusy, setGlobalParentBusy] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<"playing" | "paused" | "ended" | null>(null);
  const halfLightSavedAmbienceRef = useRef<"cinema" | "night" | "normal" | null>(null);
  const [photoSelection, setPhotoSelection] = useState<RecentPhoto | null>(null);
  const [photoGalleryOpen, setPhotoGalleryOpen] = useState(false);
  const [photoGalleryList, setPhotoGalleryList] = useState<RecentPhoto[] | null>(null);
  const [photoInitialSlideshow, setPhotoInitialSlideshow] = useState(false);
  const [resumeMessage, setResumeMessage] = useState("");
  const [returnToDesktop, setReturnToDesktop] = useState(false);
  const [computer, setComputer] = useState(false);
  const [computerMinimized, setComputerMinimized] = useState(false);
  const osProfile = useOSProfile();
  const [pendingComponent, setPendingComponent] = useState<OSComponentId | null>(null);
  const [pendingComponentIntent, setPendingComponentIntent] = useState<
    "desktop" | "computer" | "plugins"
  >("desktop");

  const otherOverlay =
    agent ||
    controls ||
    remotePairOpen ||
    screensaverVisible ||
    photoGalleryOpen ||
    Boolean(globalParentGate) ||
    Boolean(media || photoSelection) ||
    (computer && !computerMinimized) ||
    Boolean(pendingComponent);
  const homeCovered = otherOverlay || reportOpen;

  const [companionScene, setCompanionScene] = useState<TVCompanionScene>("quiet");

  const [settingsSection, setSettingsSection] = useState<TVSettingsSection>("general");
  const [directSettings, setDirectSettings] = useState(false);
  const [settingsFocusTarget, setSettingsFocusTarget] = useState<"scenes" | "picture" | null>(null);
  const [appsInitialTab, setAppsInitialTab] = useState<StoreTab>("featured");
  const [appsTabSeq, setAppsTabSeq] = useState(0);
  const [preferences, setPreferences] = useState(readTVPreferences);
  const allowReports =
    Boolean(actor) && section === "home" && preferences.profile !== "kids" &&
    !phoneCast && !castPrivacy?.active && !otherOverlay;
  const receiveReport = allowReports ? () => setReportOpen(true) : undefined;
  useEffect(() => {
    if (!allowReports) setReportOpen(false);
  }, [allowReports]);
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentFrame, setAgentFrame] = useState<TVCapturedFrame | null>(null);
  const agentFrameRef = useRef<TVCapturedFrame | null>(null);
  agentFrameRef.current = agentFrame;
  const playerControllerRef = useRef<TVPlayerController | null>(null);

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

  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [libraryFilter, setLibraryFilter] = useState<CinemaFilter>("all");
  const [clock, setClock] = useState(new Date());

  const { assets, loading, error, partial, remoteCatalog } = useTVMediaLoader(actor, revision);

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

  useTVWorkspaceListeners({
    localURL,
    selectThread,
    setAgentPrompt,
    setControls,
    setAgent,
    setPreferences,
    setClock,
  });

  const health = useAgentDesktopHealth(true);
  const continued = useContinueItems(actor);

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

  useTVResumeVideoEffect({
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
  });

  const back = useCallback(() => {
    if (globalParentGate) {
      setGlobalParentGate(null);
      setGlobalParentError("");
    } else if (screensaverVisible) setScreensaverVisible(false);
    else if (reportOpen) setReportOpen(false);
    else if (remotePairOpen) setRemotePairOpen(false);
    else if (pendingComponent) setPendingComponent(null);
    else if (agent) closeAgent();
    else if (controls) {
      setControls(false);
      setSettingsFocusTarget(null);
    } else if (media) closePlayer();
    else if (photoSelection) {
      setPhotoSelection(null);
      setPhotoInitialSlideshow(false);
      setPhotoGalleryList(null);
    } else if (photoGalleryOpen) setPhotoGalleryOpen(false);
    else if (computer && !computerMinimized) {
      setComputer(false);
      setComputerMinimized(false);
    } else if (returnToDesktop && resumeMessage) navigate(-1);
    else {
      setSection("home");
      root.current?.querySelector<HTMLElement>("[data-tv-home]")?.focus();
    }
  }, [
    globalParentGate,
    screensaverVisible,
    reportOpen,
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
      setReportOpen(false);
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
    if (root.current) {
      return bindRemoteInput(root.current, () => goHome.current());
    }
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

  const { effectiveCatalog, libraryFrames } = useTVWorkspaceCatalog({
    actor,
    assets,
    partial,
    continued,
    remoteCatalog,
    profile: preferences.profile,
    section,
    homeCovered,
    loading,
    error,
    query,
    libraryFilter,
  });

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

  const openSettings = useCallback(
    (
      category: TVSettingsSection = "general",
      direct = false,
      focusTarget: "scenes" | "picture" | null = null,
    ) => {
      closeAgent();
      setSettingsSection(category);
      setDirectSettings(direct);
      setSettingsFocusTarget(focusTarget);
      setControls(true);
    },
    [closeAgent],
  );
  const manageSources = useCallback(() => openSettings("sources"), [openSettings]);

  const openAppsMarket = useCallback(
    (tab: StoreTab = "featured") => {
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
    },
    [closeAgent],
  );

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
      if (next.ambience === "cinema") {
        void triggerTVScene("cinema").catch(() => {});
      }
    },
    [],
  );

  const handleCyclePicturePreset = useCallback(() => {
    const order = ["standard", "cinema", "warm"] as const;
    const current = readTVPreferences();
    const curIdx = order.indexOf(
      (current.picture?.preset ?? "standard") as (typeof order)[number],
    );
    const nextId = order[(curIdx + 1) % order.length]!;
    const preset = TV_PICTURE_PRESETS.find((item) => item.id === nextId);
    if (!preset) return;
    const next = {
      ...current,
      picture: preset.settings,
      ambience:
        nextId === "cinema"
          ? ("cinema" as const)
          : nextId === "warm"
            ? ("night" as const)
            : ("normal" as const),
    };
    saveTVPreferences(next);
    setPreferences(next);
    if (next.ambience === "cinema" || next.ambience === "night") {
      void triggerTVScene(next.ambience).catch(() => {});
    }
  }, []);

  const executeTVAction = useTVActionExecutor({
    actor,
    root,
    goHomeRef: goHome,
    playerControllerRef,
    agentFrameRef,
    assets,
    catalogItems: effectiveCatalog.items,
    continueWatching: effectiveCatalog.continue_watching,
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
  });

  const { handlePlaybackStateChange } = useTVOSEnvironmentEffects({
    actor,
    clock,
    preferences,
    setPreferences,
    automations,
    setAutomations,
    setHasParentPin,
    setVoiceRuntime,
    media,
    // An unattended report should still time out into the screen saver.
    homeCovered: otherOverlay,
    screensaverVisible,
    setScreensaverVisible,
    playbackStatus,
    setPlaybackStatus,
    halfLightSavedAmbienceRef,
    playerControllerRef,
    setGlobalParentGate,
    setGlobalParentAnswer,
    setGlobalParentError,
  });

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

  // The Web and native companions share this temporary TV visibility policy.
  // Never toggle the owner's desktop preference when moving between tiles.
  useTVCompanion(
    root,
    section === "home" &&
      !homeCovered &&
      !phoneCast &&
      !castPrivacy?.active &&
      showTVCompanion(
        companionScene,
        voiceAssistant.mode,
        preferences.ambience === "cinema" || preferences.picture?.preset === "cinema",
      ),
  );

  useTVVoiceHotkey({
    agent,
    controls,
    onTogglePushToTalk: voiceAssistant.togglePushToTalk,
  });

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
    else if (shortcut === "scenes") openSettings("smart-home", true, "scenes");
    else if (shortcut === "screensaver") setScreensaverVisible(true);
    else if (shortcut === "sources") openSettings("sources", true);
  };

  const { screensaverSlides, recent, movie, movies, builtinApps } = useTVHomeShelves({
    continued,
    assets,
    catalogItems: effectiveCatalog.items,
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
  });

  const [desktopAppearanceRev, setDesktopAppearanceRev] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const bump = () => setDesktopAppearanceRev((n) => n + 1);
    window.addEventListener(OS_APPEARANCE_CHANGE_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(OS_APPEARANCE_CHANGE_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);

  void desktopAppearanceRev;
  const { id: activeWallpaperId, url: activeWallpaperUrl } = resolveTVWallpaper(preferences);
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
          "--tv-wallpaper": `url("${activeWallpaperUrl}")`,
          "--tv-picture-filter": buildTVPictureFilter(preferences.picture),
          "--tv-picture-tint": buildTVPictureTint(preferences.picture),
        } as CSSProperties
      }
    >
      <TVWallpaperBackdrop
        url={activeWallpaperUrl}
        reduceMotion={Boolean(preferences.reduceMotion)}
      />
      <TVLiquidGlassFilter />
      <div className="tv-picture-tint-veil" aria-hidden="true" />
      <div className="tv-ambience-veil" aria-hidden="true" />
      <div className="tv-main" inert={homeCovered || undefined}>
        <TVWorkspaceHeader
          section={section}
          clock={clock}
          profile={preferences.profile}
          picturePreset={preferences.picture?.preset}
          voiceWakeEnabled={preferences.voiceWakeEnabled}
          voiceMode={voiceAssistant.mode}
          onNavigate={(nextSection) => {
            setSection(nextSection);
            setLibraryFilter("all");
            setQuery("");
            setResumeMessage("");
            setReturnToDesktop(false);
          }}
          onOpenAppsMarket={openAppsMarket}
          onOpenSettings={openSettings}
          onOpenRemotePair={() => setRemotePairOpen(true)}
          onReceiveReport={receiveReport}
          onToggleVoice={voiceAssistant.togglePushToTalk}
          onCyclePicturePreset={handleCyclePicturePreset}
          onOpenQuickControl={() => setQuickControlOpen(true)}
          onOpenDesktopMode={openDesktopMode}
        />
        <TVWorkspaceMain
          section={section}
          homeGeneration={homeGeneration}
          homeWallpaper={activeWallpaperUrl}
          onCompanionScene={setCompanionScene}
          returnTile={returnTile.current}
          actor={actor}
          preferences={preferences}
          clock={clock}
          healthUnavailable={health.state === "unavailable"}
          recent={recent}
          movies={movies}
          movie={movie}
          homeCovered={homeCovered}
          effectiveCatalog={effectiveCatalog}
          loading={loading}
          error={error}
          partial={partial}
          resumeMessage={resumeMessage}
          returnToDesktop={returnToDesktop}
          query={query}
          libraryFilter={libraryFilter}
          libraryFrames={libraryFrames}
          builtinApps={builtinApps}
          appsInitialTab={appsInitialTab}
          appsTabSeq={appsTabSeq}
          fileInput={fileInput}
          localURL={localURL}
          onOpenHomeApp={openHomeApp}
          onOpenShortcut={openShortcut}
          onAcceptHandoff={acceptDesktopHandoff}
          onReceiveReport={receiveReport}
          onAskEchoVoice={voiceAssistant.togglePushToTalk}
          onQuickPicturePreset={handleQuickPicturePreset}
          onReturnToDesktop={() => navigate(-1)}
          onQueryChange={setQuery}
          onFilterChange={setLibraryFilter}
          onPlayCinemaItem={openCinemaItem}
          onManageSources={manageSources}
          onRefreshCatalog={() => setRevision((value) => value + 1)}
          onAskEchoAgent={(prompt) => openAgent(prompt)}
          onOpenDesktopPlugins={openDesktopPlugins}
          onOpenSmartHome={() => openSettings("smart-home", true)}
          onOpenLocalMedia={(nextMedia) => {
            maybeAutoCinemaScene();
            setReturnToDesktop(false);
            setMedia(nextMedia);
          }}
        />
      </div>
      {reportOpen && allowReports && (
        <TVReportInbox onClose={() => setReportOpen(false)} />
      )}
      <TVWorkspaceOverlays
        actor={actor}
        osProfile={osProfile}
        pendingComponent={pendingComponent}
        pendingComponentIntent={pendingComponentIntent}
        setPendingComponent={setPendingComponent}
        computer={computer}
        setComputer={setComputer}
        setComputerMinimized={setComputerMinimized}
        photoGalleryOpen={photoGalleryOpen}
        setPhotoGalleryOpen={setPhotoGalleryOpen}
        photoSelection={photoSelection}
        setPhotoSelection={setPhotoSelection}
        photoGalleryList={photoGalleryList}
        setPhotoGalleryList={setPhotoGalleryList}
        photoInitialSlideshow={photoInitialSlideshow}
        setPhotoInitialSlideshow={setPhotoInitialSlideshow}
        continued={continued}
        media={media}
        setMedia={setMedia}
        controls={controls}
        setControls={setControls}
        settingsSection={settingsSection}
        directSettings={directSettings}
        settingsFocusTarget={settingsFocusTarget}
        setSettingsFocusTarget={setSettingsFocusTarget}
        agent={agent}
        setAgent={setAgent}
        agentPrompt={agentPrompt}
        agentFrame={agentFrame}
        setAgentFrame={setAgentFrame}
        requestedThread={requestedThread}
        selectThread={selectThread}
        remotePairOpen={remotePairOpen}
        setRemotePairOpen={setRemotePairOpen}
        quickControlOpen={quickControlOpen}
        setQuickControlOpen={setQuickControlOpen}
        screensaverVisible={screensaverVisible}
        setScreensaverVisible={setScreensaverVisible}
        screensaverSlides={screensaverSlides}
        preferences={preferences}
        setPreferences={setPreferences}
        globalParentGate={globalParentGate}
        setGlobalParentGate={setGlobalParentGate}
        globalParentAnswer={globalParentAnswer}
        setGlobalParentAnswer={setGlobalParentAnswer}
        globalParentError={globalParentError}
        setGlobalParentError={setGlobalParentError}
        globalParentBusy={globalParentBusy}
        setGlobalParentBusy={setGlobalParentBusy}
        hasParentPin={hasParentPin}
        phoneCast={phoneCast}
        setPhoneCast={setPhoneCast}
        castPrivacy={castPrivacy}
        setCastPrivacy={setCastPrivacy}
        castNotice={castNotice}
        catalogItems={effectiveCatalog.items}
        voiceAssistant={voiceAssistant}
        playerControllerRef={playerControllerRef}
        closePlayer={closePlayer}
        closeAgent={closeAgent}
        openAgent={openAgent}
        openSettings={openSettings}
        openAppsMarket={openAppsMarket}
        openDesktopMode={openDesktopMode}
        onHandoffToDesktop={({ prompt, threadId }) => {
          closeAgent();
          if (!osProfile.isInstalled("desktop-env")) {
            setPendingComponentIntent("desktop");
            setPendingComponent("desktop-env");
            return;
          }
          navigate(
            taskWorkspaceRoute({
              prompt: prompt || undefined,
              threadId: threadId || undefined,
            }),
          );
        }}
        manageSources={manageSources}
        executeTVAction={executeTVAction}
        handlePlaybackStateChange={handlePlaybackStateChange}
        onNavigatePath={navigate}
        onRefreshCatalog={() => setRevision((value) => value + 1)}
      />
    </div>
  );
}
