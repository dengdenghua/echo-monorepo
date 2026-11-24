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
  Monitor,
  Search,
  Settings,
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
  type CinemaCatalog,
  type CinemaEpisode,
  type CinemaItem,
} from "@/core/tv/cinema";
import { continuityActor, useContinueItems } from "@/core/tv/continuity";
import {
  loadTVLibrary,
  tvAssetContentURL,
  type TVLibraryAsset,
} from "@/core/tv/library";
import { readWatchProgress } from "@/core/tv/playback";
import { TVComputer } from "./computer";
import { TVAgentPanel } from "./agent-panel";
import { TVPlayer, resolveNextPlayerMedia, type TVMedia } from "./player";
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
import { TVRecentPhotos, type RecentPhoto } from "./recent-photos";
import { readTVPreferences, DEFAULT_TV_WALLPAPER } from "@/core/tv/preferences";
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
  const [photoSelection, setPhotoSelection] = useState<RecentPhoto | null>(
    null,
  );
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
    Boolean(media || photoSelection) ||
    (computer && !computerMinimized) ||
    Boolean(pendingComponent);
  useTVCompanion(root, section === "home" && !homeCovered);
  const [settingsSection, setSettingsSection] =
    useState<TVSettingsSection>("general");
  const [directSettings, setDirectSettings] = useState(false);
  const [appsInitialTab, setAppsInitialTab] = useState<StoreTab>("featured");
  const [appsTabSeq, setAppsTabSeq] = useState(0);
  const [preferences, setPreferences] = useState(readTVPreferences);
  const [agentPrompt, setAgentPrompt] = useState("");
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
    if (localURL.current) {
      URL.revokeObjectURL(localURL.current);
      localURL.current = null;
    }
    if (returnToDesktop) navigate(-1);
  }, [returnToDesktop, navigate]);
  const openAsset = useCallback(
    (asset: TVLibraryAsset, desktopOrigin = false) => {
      setReturnToDesktop(desktopOrigin);
      setResumeMessage("");
      setMedia({
        id: asset.asset_id,
        title: asset.name,
        url: tvAssetContentURL(asset),
      });
    },
    [],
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
    if (pendingComponent) setPendingComponent(null);
    else if (agent) closeAgent();
    else if (controls) setControls(false);
    else if (media) closePlayer();
    else if (photoSelection) setPhotoSelection(null);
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
    pendingComponent,
    agent,
    controls,
    media,
    photoSelection,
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
      setPhotoSelection(null);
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
  const openCinemaItem = useCallback(
    (item: CinemaItem, episode?: CinemaEpisode | null) => {
      const next = buildCinemaPlayback(item, episode);
      if (!next) return;
      setReturnToDesktop(false);
      setResumeMessage("");
      setMedia(next);
    },
    [],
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
  ) => {
    closeAgent();
    setSettingsSection(category);
    setDirectSettings(direct);
    setControls(true);
  };
  const manageSources = () => openSettings("sources");
  const openAppsMarket = (tab: StoreTab = "featured") => {
    closeAgent();
    setControls(false);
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
  const openAgent = (prompt = "") => {
    selectThread(null);
    setAgentPrompt(prompt);
    setControls(false);
    setAgent(true);
  };
  const openDesktopMode = () => {
    if (!osProfile.isInstalled("desktop-env")) {
      setPendingComponentIntent("desktop");
      setPendingComponent("desktop-env");
      return;
    }
    navigate(chooseShellMode("desktop"));
  };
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
    else if (app === "knowledge") openAgent("请在我的知识库中查找：");
    else if (app === "settings") openSettings();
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
    else if (shortcut === "plugins") openAppsMarket("categories");
    else openSettings(shortcut === "wallpaper" ? "general" : shortcut, true);
  };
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
            open: () => setPhotoSelection(item),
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
        subtitle: "管理资料目录与索引",
        icon: "book",
        onOpen: () => appActionsRef.current.manageSources(),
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
      data-large-text={preferences.largeText}
      data-reduce-motion={preferences.reduceMotion}
      data-wallpaper={preferences.wallpaper ?? DEFAULT_TV_WALLPAPER}
      style={
        preferences.wallpaper === "shared"
          ? ({
              "--tv-wallpaper": `url("${readDesktopWallpaperUrl()}")`,
            } as CSSProperties)
          : undefined
      }
    >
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
            <button
              data-tv-focus
              className="tv-switch-mode"
              aria-label="办公模式"
              title="工作模式"
              onClick={openDesktopMode}
            >
              <Monitor />
              <span className="tv-mode-label">工作模式</span>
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
              catalog={cinemaCatalog}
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
      {photoSelection && (
        <TVRecentPhotos
          photo={photoSelection}
          photos={continued.filter(
            (item): item is RecentPhoto => item.kind === "photo",
          )}
          covered={agent || controls}
          actor={actor}
          onSelect={setPhotoSelection}
          onClose={() => setPhotoSelection(null)}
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
          covered={agent || controls}
        />
      )}
      {controls && (
        <TVSettings
          initialSection={settingsSection}
          direct={directSettings}
          onClose={() => setControls(false)}
          onOpenPluginStore={() => openAppsMarket("categories")}
          onCatalogRefresh={() => setRevision((value) => value + 1)}
        />
      )}
      {agent && (
        <TVAgentPanel
          initialPrompt={agentPrompt}
          onClose={closeAgent}
          onSettings={() => openSettings("models")}
          initialThread={requestedThread}
          onThreadChange={selectThread}
        />
      )}
    </div>
  );
}
