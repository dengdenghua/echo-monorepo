import { resolveBrowserInput } from "./task-browser-start";
import { SEARCH_ENGINES } from "./search-engines";
import {
  useEffect,
  useState,
  useCallback,
  useRef,
  useMemo,
  type ReactNode,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  PanelLeftIcon,
  Loader2Icon,
  RefreshCwIcon,
  ServerIcon,
  Folder,
  Plus,
} from "lucide-react";

import { swallow } from "@/core/utils/log";
import { BrowserStartPage, topSitesFromHistory } from "./browser-start-page";
import { StaticEchoCosmos } from "./StaticEchoCosmos";
import { requestBrowserAssistantAsk } from "./assistant-ask";
import { resolveWallpaperOption } from "@/core/appearance/wallpapers";
import { useAppearance } from "@/hooks/use-appearance";
import { cn } from "@/lib/utils";
import { useI18n } from "@/core/i18n/hooks";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { usePromptDialog } from "@/components/ui/prompt-dialog";
import {
  detectLocalServices,
  type DetectedLocalService,
} from "@/core/browser/local-services";
import {
  WORKBENCH_BUILTIN_APPS,
  setWorkspaceWebShortcut,
  useWorkspaceWebShortcuts,
} from "@/core/workbench/apps";
import { WORKBENCH_APP_ICONS } from "@/components/workspace/module-icons";
import { useActiveAgentId } from "@/core/agents/active";
import { useEnabledModuleIds } from "@/core/modules/enabled-modules";
import { useWorkbenchAvailabilitySync } from "@/core/workbench/availability";

import {
  BROWSER_EDIT_HOME_EVENT,
  useBrowserStore,
  type BrowserTab,
} from "./browser-store";
import {
  DEFAULT_DOCK_APP_URLS,
  DESKTOP_APP_GROUPS,
  DESKTOP_APP_ORDER_KEY,
  DOCK_APP_URLS_KEY,
  STATIC_DESKTOP_APPS,
  loadDesktopAppOrder,
  loadDockAppUrls,
  moveDesktopApp,
  type BrowserDesktopApp,
  type DesktopAppGroupId,
  type DesktopPanelId,
} from "./browser-home/catalog";
import { ContextMenu } from "./browser-home/context-menu";
import { DesktopControlPanel } from "./browser-home/desktop-control-panel";
import {
  DesktopDateAndAppGroups,
  DesktopSearchBox,
  DesktopSideRail,
  RecentVisitsSection,
  renderCompactHistoryItem,
  type CompactLinkItem,
} from "./browser-home/desktop-panels";
import {
  DesktopDockBar,
  DesktopWidgetsAndLinksGrid,
  EditWidgetDialog,
} from "./browser-home/desktop-widgets-grid";
import { useDesktopBoard } from "./browser-home/use-desktop-board";

const WORKSPACE_DESKTOP_APPS: BrowserDesktopApp[] = WORKBENCH_BUILTIN_APPS.map(
  (app) => ({
    name: app.name,
    url: app.launchUrl,
    icon: WORKBENCH_APP_ICONS[app.icon],
    description: app.description,
    category: "workspace",
    workspaceRoute: app.workspaceRoute,
    moduleId: app.moduleId,
  }),
);

const AI_DESKTOP_APPS: BrowserDesktopApp[] = [
  ...WORKSPACE_DESKTOP_APPS,
  ...STATIC_DESKTOP_APPS,
];

export function BrowserHome({
  active,
  device,
  onOpen,
  startContent,
}: {
  startContent?: ReactNode;
  active: boolean;
  device: BrowserTab["device"];
  onOpen: (url: string) => void;
}) {
  useWorkbenchAvailabilitySync();
  const activeAgentId = useActiveAgentId() ?? "general";
  const enabledModuleIds = useEnabledModuleIds(activeAgentId);
  const enabledModuleIdSet = useMemo(
    () => new Set(enabledModuleIds),
    [enabledModuleIds],
  );
  const { t } = useI18n();
  const wt = t.browser.webviewTab;
  const bt = t.browserHome;
  const bp = t.browserPreviewPanel;
  const { history, setCopilotOpen } = useBrowserStore();
  const topSites = useMemo(() => topSitesFromHistory(history), [history]);
  // The start page's main action: hand the question to the browser AI.
  const askAssistant = useCallback(
    (text: string) => {
      setCopilotOpen(true);
      requestBrowserAssistantAsk(text);
    },
    [setCopilotOpen],
  );
  const workspaceWebShortcuts = useWorkspaceWebShortcuts();
  const [desktopVisible, setDesktopVisible] = useState(false);
  const [localServices, setLocalServices] = useState<DetectedLocalService[]>(
    [],
  );
  const [scanningLocalServices, setScanningLocalServices] = useState(false);

  const scanLocalServices = useCallback(() => {
    const ownPort = Number(window.location.port);
    const excludePorts =
      Number.isFinite(ownPort) && ownPort > 0 ? [ownPort] : [];
    setScanningLocalServices(true);
    void detectLocalServices({ excludePorts })
      .then(setLocalServices)
      .catch(() => setLocalServices([]))
      .finally(() => setScanningLocalServices(false));
  }, []);

  useEffect(() => {
    if (!active || !desktopVisible) return;
    scanLocalServices();
  }, [active, desktopVisible, scanLocalServices]);

  const appNameMap = useMemo<Record<string, string>>(
    () => ({
      Doubao: bt.appNameDoubao,
      "Tongyi Qianwen": bt.appNameTongyiQianwen,
      "Wenxin Yiyan": bt.appNameWenxinYiyan,
      "Tencent Yuanbao": bt.appNameTencentYuanbao,
      Zhihu: bt.appNameZhihu,
    }),
    [bt],
  );

  const appDescMap = useMemo<Record<string, string>>(
    () => ({
      "Comprehensive search, multi-turn analysis": bt.appDescGemini,
      "Library, citations, document research": bt.appDescNotebookLM,
      "Chinese research, Chinese rewriting": bt.appDescDoubao,
      "Reasoning, coding, Chinese Q&A": bt.appDescDeepSeek,
      "Tongyi models, multimodal chat": bt.appDescTongyiQianwen,
      "Baidu agents, Chinese creation": bt.appDescWenxinYiyan,
      "Chinese search, material summary": bt.appDescTencentYuanbao,
      "Web search, source leads": bt.appDescPerplexity,
      "General chat, coding assistance": bt.appDescChatGPT,
      "Long-text analysis, writing organization": bt.appDescClaude,
      "Long context, Chinese materials": bt.appDescKimi,
      "AI gateway, image/video generation": bt.appDescAgnesAi,
      "Videos, channels, live streams": bt.appDescYouTube,
      "Videos, anime, knowledge zone": bt.appDescBilibili,
      "Code repos, project collaboration": bt.appDescGitHub,
      "Programming Q&A, troubleshooting": bt.appDescStackOverflow,
      "Web docs, API reference": bt.appDescMdn,
      "Q&A, columns, Chinese materials": bt.appDescZhihu,
      "Encyclopedia, background materials": bt.appDescWikipedia,
    }),
    [bt],
  );

  const sideNavLabelMap = useMemo<Record<string, string>>(
    () => ({
      home: wt.navHome,
      theme: wt.navTheme,
      widgets: wt.navWidgets,
      wallpaper: wt.navWallpaper,
      games: wt.navGames,
    }),
    [wt],
  );

  const [query, setQuery] = useState("");
  const [selectedEngine, setSelectedEngine] = useState(() => {
    try {
      const saved = localStorage.getItem("echo.browser.search-engine.v1");
      return Math.max(
        0,
        SEARCH_ENGINES.findIndex((engine) => engine.name === saved),
      );
    } catch {
      return 0;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(
        "echo.browser.search-engine.v1",
        SEARCH_ENGINES[selectedEngine]!.name,
      );
    } catch {
      // Keep the selected engine for this session when storage is unavailable.
    }
  }, [selectedEngine]);
  const [enginePickerOpen, setEnginePickerOpen] = useState(false);
  const [openAppGroupId, setOpenAppGroupId] =
    useState<DesktopAppGroupId | null>(null);
  const [activePanel, setActivePanel] = useState<DesktopPanelId>("home");
  const [editMode, setEditMode] = useState(false);
  useEffect(() => {
    const enterEditMode = () => {
      setDesktopVisible(true);
      setEditMode(true);
    };
    window.addEventListener(BROWSER_EDIT_HOME_EVENT, enterEditMode);
    return () =>
      window.removeEventListener(BROWSER_EDIT_HOME_EVENT, enterEditMode);
  }, []);
  const [appOrder, setAppOrder] = useState<string[]>(() =>
    loadDesktopAppOrder(AI_DESKTOP_APPS),
  );
  const [dockAppUrls, setDockAppUrls] = useState<string[]>(() =>
    loadDockAppUrls(AI_DESKTOP_APPS),
  );
  const { setPalette, wallpaperId, setWallpaperId, customWallpaper } =
    useAppearance();
  const [draggingUrl, setDraggingUrl] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirmDialog();
  const { prompt, promptDialog } = usePromptDialog();
  const board = useDesktopBoard({ prompt, confirm });
  const {
    widgets,
    contextMenu,
    setContextMenu,
    dragState,
    setDragState,
    editWidgetState,
    setEditWidgetState,
    folderOpenStates,
    standaloneLinks,
    folderLinks,
    handleContext,
    handleBackgroundContext,
    handleEdit,
    handleSaveWidget,
    handleDelete,
    handleResize,
    handleAddWidget,
    handleAddIcon,
    handleCreateFolder,
    handleWidgetDragStart,
    handleWidgetDragOver,
    handleWidgetDrop,
    handleIconDragStart,
    handleIconDragOver,
    handleIconDrop,
    handleDropOnFolder,
    toggleFolder,
    handleDragEnd,
  } = board;

  const visibleDesktopApps = useMemo(
    () =>
      AI_DESKTOP_APPS.filter(
        (app) => !app.moduleId || enabledModuleIdSet.has(app.moduleId),
      ),
    [enabledModuleIdSet],
  );
  const appByUrl = useMemo(
    () => new Map(visibleDesktopApps.map((app) => [app.url, app])),
    [visibleDesktopApps],
  );
  const dockApps = useMemo(
    () =>
      dockAppUrls
        .map((url) => appByUrl.get(url))
        .filter((app): app is BrowserDesktopApp => Boolean(app)),
    [appByUrl, dockAppUrls],
  );
  const getAppName = useCallback(
    (name: string) => appNameMap[name] ?? name,
    [appNameMap],
  );
  const getAppDesc = useCallback(
    (desc: string) => appDescMap[desc] ?? desc,
    [appDescMap],
  );
  const openDesktopApp = useCallback(
    (url: string) => {
      onOpen(url);
    },
    [onOpen],
  );
  const workspaceShortcutUrls = useMemo(
    () => workspaceWebShortcuts.map((shortcut) => shortcut.url),
    [workspaceWebShortcuts],
  );
  const toggleWorkspaceShortcut = useCallback(
    (url: string) => {
      const app = appByUrl.get(url);
      if (!app || app.workspaceRoute) return;
      setWorkspaceWebShortcut(
        {
          name: getAppName(app.name),
          url: app.url,
          logoUrl: app.logoUrl,
        },
        !workspaceShortcutUrls.includes(url),
      );
    },
    [appByUrl, getAppName, workspaceShortcutUrls],
  );
  const recentPanelItems = useMemo(() => {
    return history
      .filter(
        (item) =>
          item.url &&
          !item.url.startsWith("about:") &&
          !item.url.startsWith("echo:"),
      )
      .map((item) => ({
        url: item.url,
        title: item.title || item.url,
        favicon: item.favicon,
        meta: bt.metaRecent,
      }))
      .slice(0, 4);
  }, [bt.metaRecent, history]);
  const renderCompactLink = useCallback(
    (item: CompactLinkItem) => {
      let fallbackIcon = "";
      try {
        fallbackIcon = `https://www.google.com/s2/favicons?domain=${
          new URL(item.url).hostname
        }&sz=64`;
      } catch (e) {
        swallow(e);
      }
      return renderCompactHistoryItem(item, onOpen, fallbackIcon);
    },
    [onOpen],
  );
  const desktopAppGroups = useMemo(() => {
    const titles: Record<
      DesktopAppGroupId,
      { title: string; subtitle: string }
    > = {
      workspace: { title: "ECHO AI 工作台", subtitle: "原生能力，一键直达" },
      ai: { title: bt.groupAiTools, subtitle: bt.groupAiToolsSubtitle },
      video: { title: bt.groupVideo, subtitle: bt.groupVideoSubtitle },
      dev: { title: bt.groupDev, subtitle: bt.groupDevSubtitle },
      knowledge: {
        title: bt.groupKnowledge,
        subtitle: bt.groupKnowledgeSubtitle,
      },
    };
    return DESKTOP_APP_GROUPS.map((group) => ({
      ...titles[group.id],
      id: group.id,
      apps: group.appUrls
        .map((url) => appByUrl.get(url))
        .filter((app): app is BrowserDesktopApp => Boolean(app)),
    }));
  }, [appByUrl, bt]);
  const compactDesktop = device !== "desktop";
  const tabletDesktop = device === "tablet";
  const mobileDesktop = device === "mobile";
  const visibleDockApps = mobileDesktop ? dockApps.slice(0, 5) : dockApps;
  const today = new Date();
  const day = today.getDate().toString().padStart(2, "0");
  const month = wt.monthFormat(today.getFullYear(), today.getMonth() + 1);
  const week = wt.weekdays[today.getDay()];
  const searchInputRef = useRef<HTMLInputElement>(null);
  const enginePickerRef = useRef<HTMLDivElement>(null);
  const searchEngineNameMap = useMemo<Record<string, string>>(
    () => ({
      Baidu: bt.searchEngineBaidu,
    }),
    [bt],
  );
  const searchEngineIconMap = useMemo<Record<string, string>>(
    () => ({
      Bai: bt.searchEngineBaiduIcon,
    }),
    [bt],
  );
  const engines = useMemo(
    () =>
      SEARCH_ENGINES.map((engine) => ({
        ...engine,
        id: engine.name.toLowerCase(),
        name: searchEngineNameMap[engine.name] ?? engine.name,
        icon: searchEngineIconMap[engine.icon] ?? engine.icon,
      })),
    [searchEngineNameMap, searchEngineIconMap],
  );
  const selectedSearchEngine = engines[selectedEngine] ?? engines[0]!;
  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(DESKTOP_APP_ORDER_KEY, JSON.stringify(appOrder));
  }, [appOrder]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(DOCK_APP_URLS_KEY, JSON.stringify(dockAppUrls));
  }, [dockAppUrls]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.querySelector(
          '[data-slot="dialog-content"][data-state="open"]',
        )
      )
        return;
      const typing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          /INPUT|TEXTAREA|SELECT/.test(e.target.tagName));
      if (typing && e.key !== "Escape") return;
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === "/" && document.activeElement !== searchInputRef.current) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (contextMenu.visible)
          setContextMenu((prev) => ({ ...prev, visible: false }));
        else if (enginePickerOpen) setEnginePickerOpen(false);
        else if (activePanel !== "home") setActivePanel("home");
        else if (openAppGroupId) setOpenAppGroupId(null);
        else setEditMode(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    contextMenu.visible,
    enginePickerOpen,
    activePanel,
    openAppGroupId,
    setContextMenu,
  ]);

  useEffect(() => {
    if (!enginePickerOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        enginePickerRef.current &&
        event.target instanceof Node &&
        !enginePickerRef.current.contains(event.target)
      ) {
        setEnginePickerOpen(false);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    return () => window.removeEventListener("pointerdown", handlePointerDown);
  }, [enginePickerOpen]);

  const submitSearch = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const engine = selectedSearchEngine;
    if (!engine) return;
    const target = resolveBrowserInput(trimmed, engine.url);
    setEnginePickerOpen(false);
    onOpen(target);
  };

  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") submitSearch();
  };

  const startAppDrag = (event: DragEvent<HTMLElement>, url: string) => {
    if (!editMode) return;
    setDraggingUrl(url);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", url);
  };

  const dropDockApp = (event: DragEvent<HTMLElement>, targetUrl: string) => {
    if (!editMode) return;
    event.preventDefault();
    const sourceUrl = draggingUrl || event.dataTransfer.getData("text/plain");
    if (!sourceUrl) return;
    setDockAppUrls((prev) => moveDesktopApp(prev, sourceUrl, targetUrl));
    setDraggingUrl(null);
  };

  const addAppToDock = useCallback((url: string) => {
    setDockAppUrls((prev) =>
      prev.includes(url) ? prev : [...prev, url].slice(0, 12),
    );
  }, []);

  const removeAppFromDock = useCallback((url: string) => {
    setDockAppUrls((prev) => prev.filter((item) => item !== url));
  }, []);

  const resetDesktopLayout = async () => {
    if (
      !(await confirm({
        title: wt.resetLayoutConfirmTitle,
        description: wt.resetLayoutConfirmDescription,
        confirmLabel: wt.resetLayout,
        destructive: false,
      }))
    )
      return;
    setAppOrder(AI_DESKTOP_APPS.map((app) => app.url));
    setDockAppUrls(DEFAULT_DOCK_APP_URLS);
    setPalette("echo");
    setWallpaperId("echo-cosmos");
    setDraggingUrl(null);
  };

  const focusSearchFromPanel = useCallback(() => {
    setActivePanel("home");
    setEnginePickerOpen(false);
    searchInputRef.current?.focus();
  }, []);

  const activeWallpaper = resolveWallpaperOption(wallpaperId, customWallpaper);
  const desktopEchoTheme =
    activeWallpaper.tone === "dark"
      ? "graphite"
      : activeWallpaper.tone === "light"
        ? "snow"
        : undefined;

  if (!desktopVisible) {
    return (
      <BrowserStartPage
        active={active}
        children={startContent}
        query={query}
        onQueryChange={setQuery}
        onSearch={submitSearch}
        searchInputRef={searchInputRef}
        engines={engines}
        selectedEngine={selectedEngine}
        onEngineChange={setSelectedEngine}
        apps={visibleDesktopApps.map((app) => ({
          ...app,
          name: getAppName(app.name),
          description: getAppDesc(app.description),
        }))}
        onOpen={openDesktopApp}
        onManageDesktop={() => setDesktopVisible(true)}
        onAsk={askAssistant}
        topSites={topSites}
      />
    );
  }

  return (
    <div
      data-echo-theme={desktopEchoTheme}
      style={
        active
          ? {
              display: "flex",
              width: "100%",
              height: "100%",
            }
          : {
              display: "flex",
              position: "absolute",
              width: 0,
              height: 0,
              visibility: "hidden",
              pointerEvents: "none",
            }
      }
      className="relative isolate min-h-0 flex-col overflow-hidden bg-background text-foreground"
      onContextMenu={handleBackgroundContext}
    >
      {activeWallpaper.kind === "cosmos" ? (
        <StaticEchoCosmos />
      ) : activeWallpaper.kind === "theme" ? (
        <div
          className="browser-start-wallpaper browser-backdrop-palette"
          aria-hidden="true"
        />
      ) : activeWallpaper.url ? (
        <>
          <img
            className="browser-start-wallpaper"
            src={activeWallpaper.url}
            alt=""
            decoding="async"
            draggable={false}
          />
          <div
            className="browser-start-wallpaper-scrim"
            data-tone={activeWallpaper.tone}
            aria-hidden="true"
          />
        </>
      ) : (
        <StaticEchoCosmos />
      )}
      <button
        type="button"
        className="absolute left-16 top-2 z-40 rounded-lg border bg-background px-3 py-1.5 text-sm text-foreground shadow-sm hover:bg-muted"
        onClick={() => {
          setDesktopVisible(false);
          setEditMode(false);
          setActivePanel("home");
        }}
      >
        返回主页
      </button>
      <DesktopSideRail
        compactDesktop={compactDesktop}
        mobileDesktop={mobileDesktop}
        activePanel={activePanel}
        editMode={editMode}
        sideNavLabelMap={sideNavLabelMap}
        onFocusSearch={focusSearchFromPanel}
        onOpenApp={openDesktopApp}
        onSelectPanel={setActivePanel}
      />

      <div
        className={cn(
          "flex h-full min-h-0 flex-col pl-16 pr-10 pt-16",
          compactDesktop && "pl-14 pr-5 pt-16 pb-28",
          tabletDesktop && "pl-16 pr-8",
          mobileDesktop && "pl-12 pr-4 pt-16 pb-24",
        )}
      >
        <DesktopSearchBox
          enginePickerRef={enginePickerRef}
          searchInputRef={searchInputRef}
          compactDesktop={compactDesktop}
          tabletDesktop={tabletDesktop}
          mobileDesktop={mobileDesktop}
          enginePickerOpen={enginePickerOpen}
          setEnginePickerOpen={setEnginePickerOpen}
          selectedEngine={selectedEngine}
          setSelectedEngine={setSelectedEngine}
          selectedSearchEngine={selectedSearchEngine}
          engines={engines}
          query={query}
          setQuery={setQuery}
          onSearchKey={onSearchKey}
        />

        <div
          className={cn(
            "absolute right-10 top-7 flex items-center gap-1",
            compactDesktop && "right-5 top-6",
            tabletDesktop && "right-8",
            mobileDesktop && "right-4 top-5",
          )}
        >
          {editMode && (
            <>
              <button
                type="button"
                onClick={resetDesktopLayout}
                className="rounded-lg px-2 py-1 text-mini font-medium text-muted-foreground transition hover:bg-white/10 hover:text-foreground liquid-glass-subtle"
              >
                {wt.resetLayout}
              </button>
              <button
                type="button"
                onClick={handleCreateFolder}
                className="rounded-lg px-2 py-1 text-mini font-medium text-muted-foreground transition hover:bg-white/10 hover:text-foreground liquid-glass-subtle"
              >
                <Folder className="w-3 h-3 inline mr-0.5" />
                {wt.newFolder}
              </button>
              <button
                type="button"
                onClick={handleAddIcon}
                className="rounded-lg px-2 py-1 text-mini font-medium text-muted-foreground transition hover:bg-white/10 hover:text-foreground liquid-glass-subtle"
              >
                <Plus className="w-3 h-3 inline mr-0.5" />
                {wt.addIconBtn}
              </button>
              <button
                type="button"
                onClick={() => setActivePanel("widgets")}
                className="rounded-lg px-2 py-1 text-mini font-medium text-muted-foreground transition hover:bg-white/10 hover:text-foreground liquid-glass-subtle"
              >
                <PanelLeftIcon className="w-3 h-3 inline mr-0.5" />
                {wt.addWidgetBtn}
              </button>
            </>
          )}
          {editMode && (
            <button
              type="button"
              onClick={() => setEditMode(false)}
              className="rounded-lg bg-primary/90 px-2 py-1 text-mini font-medium text-primary-foreground transition hover:bg-primary"
            >
              {wt.finishEditing}
            </button>
          )}
        </div>

        {editMode && (
          <div
            className={cn(
              "absolute left-16 top-7 rounded-xl px-2 py-1 text-mini font-medium text-foreground/80 liquid-glass-subtle",
              compactDesktop && "left-14 top-[88px]",
              tabletDesktop && "left-16",
              mobileDesktop && "left-12 right-4 text-center",
            )}
          >
            {wt.dragHint}
          </div>
        )}

        <div
          className={cn(
            "grid min-h-0 flex-1 grid-cols-[320px_minmax(380px,1fr)] gap-8 py-10",
            compactDesktop &&
              "grid-cols-1 gap-5 overflow-y-auto pb-8 pt-5 pr-1",
            tabletDesktop &&
              "grid-cols-[260px_minmax(320px,1fr)] gap-5 pb-28 pr-2",
            mobileDesktop && "gap-4 pb-6 pt-4",
          )}
        >
          <DesktopDateAndAppGroups
            compactDesktop={compactDesktop}
            tabletDesktop={tabletDesktop}
            mobileDesktop={mobileDesktop}
            day={day}
            week={week}
            month={month}
            desktopAppGroups={desktopAppGroups}
            openAppGroupId={openAppGroupId}
            setOpenAppGroupId={setOpenAppGroupId}
            getAppName={getAppName}
            getAppDesc={getAppDesc}
            onOpenApp={openDesktopApp}
          />

          <div className={cn("flex flex-col gap-7", compactDesktop && "gap-5")}>
            <section
              className={cn(
                "w-[340px] max-w-[calc(100vw-1rem)] self-end rounded-2xl p-3.5 text-foreground liquid-glass",
                compactDesktop && "w-full self-stretch",
                mobileDesktop && "p-3",
              )}
            >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <ServerIcon className="size-[15px]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-foreground">
                      {bp.localServices}
                    </div>
                    <div className="text-mini text-muted-foreground">
                      localhost
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={scanLocalServices}
                  disabled={scanningLocalServices}
                  className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:opacity-50"
                  title={bp.scanLocalServices}
                  aria-label={bp.scanLocalServices}
                >
                  {scanningLocalServices ? (
                    <Loader2Icon className="size-[15px] animate-spin" />
                  ) : (
                    <RefreshCwIcon className="size-[15px]" />
                  )}
                </button>
              </div>
              {localServices.length > 0 ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {localServices.slice(0, 6).map((service) => (
                    <button
                      key={service.port}
                      type="button"
                      onClick={() => onOpen(service.url)}
                      className="group flex min-w-0 items-center gap-2 rounded-lg border border-border-subtle/60 px-2 py-2 text-left transition-colors hover:border-primary/25 hover:bg-primary/5"
                      title={`${service.name} · ${service.url}`}
                    >
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          service.type === "frontend"
                            ? "bg-primary"
                            : service.type === "backend"
                              ? "bg-success"
                              : "bg-muted-foreground",
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-foreground">
                          {service.name}
                        </span>
                        <span className="block truncate text-micro text-muted-foreground">
                          localhost:{service.port}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-border-subtle/60 px-3 py-4 text-center text-mini text-muted-foreground">
                  {scanningLocalServices
                    ? bp.scanLocalServices
                    : bp.noLocalServices}
                </div>
              )}
            </section>

            <RecentVisitsSection
              compactDesktop={compactDesktop}
              mobileDesktop={mobileDesktop}
              recentPanelItems={recentPanelItems}
              renderCompactLink={renderCompactLink}
            />

            <DesktopWidgetsAndLinksGrid
              widgets={widgets}
              standaloneLinks={standaloneLinks}
              folderLinks={folderLinks}
              folderOpenStates={folderOpenStates}
              dragState={dragState}
              setDragState={setDragState}
              editMode={editMode}
              compactDesktop={compactDesktop}
              mobileDesktop={mobileDesktop}
              day={day}
              month={month}
              onOpen={onOpen}
              onContext={handleContext}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onToggleFolder={toggleFolder}
              onWidgetDragStart={handleWidgetDragStart}
              onWidgetDragOver={handleWidgetDragOver}
              onWidgetDrop={handleWidgetDrop}
              onIconDragStart={handleIconDragStart}
              onIconDragOver={handleIconDragOver}
              onIconDrop={handleIconDrop}
              onDropOnFolder={handleDropOnFolder}
              onDragEnd={handleDragEnd}
            />
          </div>
        </div>

        <DesktopDockBar
          visibleDockApps={visibleDockApps}
          compactDesktop={compactDesktop}
          tabletDesktop={tabletDesktop}
          mobileDesktop={mobileDesktop}
          editMode={editMode}
          draggingUrl={draggingUrl}
          getAppName={getAppName}
          getAppDesc={getAppDesc}
          onOpenApp={openDesktopApp}
          onStartDrag={startAppDrag}
          onDropApp={dropDockApp}
          onClearDragging={() => setDraggingUrl(null)}
          onRemoveFromDock={removeAppFromDock}
          onOpenAddPanel={() => setActivePanel("add")}
        />
      </div>

      <ContextMenu
        state={contextMenu}
        onClose={() => setContextMenu((prev) => ({ ...prev, visible: false }))}
        onEdit={handleEdit}
        onDelete={handleDelete}
        onResize={handleResize}
        onEditHome={() => setEditMode(true)}
        onAddWidget={() => setActivePanel("widgets")}
        onAddIcon={handleAddIcon}
        onOpenSettings={() => setActivePanel("settings")}
        currentSize={
          contextMenu.targetType === "widget"
            ? widgets.find((widget) => widget.id === contextMenu.targetId)?.size
            : undefined
        }
      />

      {confirmDialog}
      {promptDialog}

      <EditWidgetDialog
        editWidgetState={editWidgetState}
        setEditWidgetState={setEditWidgetState}
        onSave={handleSaveWidget}
      />

      {activePanel !== "home" && (
        <DesktopControlPanel
          apps={visibleDesktopApps}
          panel={activePanel}
          onClose={() => setActivePanel("home")}
          onOpen={openDesktopApp}
          dockAppUrls={dockAppUrls}
          onAddToDock={addAppToDock}
          workspaceShortcutUrls={workspaceShortcutUrls}
          onToggleWorkspaceShortcut={toggleWorkspaceShortcut}
          widgets={widgets}
          onAddWidget={handleAddWidget}
          onFocusSearch={focusSearchFromPanel}
          onResetLayout={resetDesktopLayout}
          onToggleEditMode={() => {
            setEditMode((value) => !value);
            setActivePanel("home");
          }}
        />
      )}
    </div>
  );
}
