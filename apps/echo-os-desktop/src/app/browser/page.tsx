import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import { MenuIcon, SparklesIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { TabBar } from "@/components/browser/tab-bar";
import { AssistantSurface } from "@/components/browser/assistant-surface";
import { UrlBar } from "@/components/browser/url-bar";
import { ExtensionSidePanel } from "@/components/browser/extension-side-panel";
import {
  BROWSER_HOME_URL,
  BrowserStoreProvider,
  SEARCH_ENGINE_URLS,
  setAppMode,
  useBrowserStore,
} from "@/components/browser/browser-store";
import { useSelectionActions } from "@/components/browser/use-selection-actions";
import { BookmarksBar } from "@/components/browser/bookmarks-bar";
import {
  BROWSER_FIND_EVENT,
  BROWSER_READER_EVENT,
} from "@/components/browser/browser-events";
import { ExtensionsDialog } from "@/components/browser/extensions-dialog";
import { FindBar } from "@/components/browser/find-bar";
import { ReaderView } from "@/components/browser/reader-view";
import { useShellTabEvents } from "@/components/browser/use-shell-tab-events";
import type { WebviewTabHandle } from "@/components/browser/webview-tab";
import { WorkspaceSurfaceHeader } from "@/components/workspace/workspace-surface-header";
import {
  DesktopToolbarContent,
  useDesktopShell,
} from "@/components/workspace/desktop-shell-context";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { emitRelayContextToWorkbench } from "@/appliance/agent-workspace";
import {
  SystemAppLightsSpacer,
  useInSystemAppWindow,
} from "@/appliance/system-app-window";
import { useActiveAgentId } from "@/core/agents/active";
import { currentActorId } from "@/core/auth/api";
import {
  isLocalPreviewUrl,
  localPreviewPort,
} from "@/core/browser/local-services";
import { workspacePresetForAgent } from "@/core/workspace/workspace-presets";
import { BrowserSidePanel } from "./browser-side-panel";
import { BrowserStage } from "./browser-stage";
import {
  inElectron,
  isWindows,
  useBrowserOpenUrlRequests,
  useBrowserShortcuts,
  useBrowserVisitRecorder,
  useBrowserWindowsTitleBar,
} from "./use-browser-shell-effects";

const AssistantPanel = lazy(() =>
  import("@/components/browser/assistant-panel").then((module) => ({
    default: module.AssistantPanel,
  })),
);

// ECHO OS hosts the AI browser in a desktop window (SystemAppWindow): the
// window draws the traffic lights, owns dragging and stays mounted while it
// is minimised, so `active` gates the browser's global shortcuts.
function BrowserShell({ active = true }: { active?: boolean }) {
  const inWindow = useInSystemAppWindow();
  const framed = useDesktopShell();
  const navigate = useNavigate();
  const location = useLocation();
  const actor = currentActorId();
  const { t } = useI18n();
  const activeAgentId = useActiveAgentId() ?? "general";
  const personaThemeId = workspacePresetForAgent(activeAgentId).themeId;
  const {
    state,
    settings,
    updateSettings,
    bookmarks,
    activeTab,
    patchTab,
    openTab,
    closeTab,
    restoreClosedTab,
    activateTab,
    recordVisit,
    setCopilotOpen,
    setCopilotWidth,
    setSplit,
  } = useBrowserStore();
  const handlesRef = useRef<Map<string, WebviewTabHandle | null>>(new Map());
  const [activeHandle, setActiveHandle] = useState<WebviewTabHandle | null>(
    null,
  );
  const [sidePanelHovered, setSidePanelHovered] = useState(false);
  const [sidePanelPinned, setSidePanelPinned] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const sidePanelCloseTimerRef = useRef<number | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [extensionsOpen, setExtensionsOpen] = useState(false);
  const [splitDragging, setSplitDragging] = useState(false);

  const electron = inElectron();
  const activeTabId = activeTab?.id ?? null;
  const activeTabUrl = activeTab?.url ?? "";
  const activeTabPrivate = Boolean(activeTab?.private);
  const activeTabTitle = activeTab?.title ?? "";
  const activeTabFavicon = activeTab?.favicon;
  const activeTabLoading = activeTab?.isLoading ?? false;
  const localPreview = isLocalPreviewUrl(activeTabUrl);
  const previewPort = localPreviewPort(activeTabUrl);

  // The desktop app installs from a store page opened in a tab; the web
  // build cannot install, so the store opens outside.
  const openExtensionsStore = useCallback(
    (url: string) => {
      if (window.echo?.extensions?.installFromStore) {
        openTab(url);
        setExtensionsOpen(false);
        return;
      }
      const opened = window.open(url, "_blank", "noopener,noreferrer");
      if (!opened) openTab(url);
    },
    [openTab],
  );

  useBrowserOpenUrlRequests(actor, openTab);

  useEffect(() => {
    if (!activeTabId) {
      setActiveHandle(null);
      window.echo?.bridge.setActiveTab(null);
      return;
    }
    const h = handlesRef.current.get(activeTabId) ?? null;
    setActiveHandle(h);
    const wcId = h?.getWebContentsId() ?? null;
    if (wcId != null) window.echo?.bridge.setActiveTab(wcId);
  }, [activeTabId, activeTabUrl]);

  const activeDevice = activeTab?.device ?? "desktop";
  // Split view: both tabs are on screen while either one is focused.
  const split =
    state.split &&
    window.echo?.isElectron &&
    (state.activeId === state.split.leftId ||
      state.activeId === state.split.rightId) &&
    activeDevice === "desktop"
      ? state.split
      : null;
  const splitKey = split ? `${split.leftId}|${split.rightId}` : "";
  useEffect(() => {
    if (!splitKey || !window.echo?.on) return;
    const [leftId, rightId] = splitKey.split("|");
    return window.echo.on("browser:webview-pointer", (...args) => {
      const id = Number(args[0]);
      const tabId = document
        .querySelector(`webview[data-echo-adopted-web-contents-id="${id}"]`)
        ?.closest("[data-browser-pane]")
        ?.getAttribute("data-browser-pane");
      if (tabId && (tabId === leftId || tabId === rightId)) activateTab(tabId);
    });
  }, [activateTab, splitKey]);

  const renderDevice =
    activeTabUrl === BROWSER_HOME_URL &&
    activeDevice === "desktop" &&
    stageSize.width > 0 &&
    stageSize.width < 640
      ? "mobile"
      : activeDevice;

  const openPreviewExternally = useCallback(() => {
    if (!activeTabUrl) return;
    if (window.echo?.app?.openExternal) {
      void window.echo.app.openExternal(activeTabUrl);
      return;
    }
    window.open(activeTabUrl, "_blank", "noopener,noreferrer");
  }, [activeTabUrl]);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useBrowserVisitRecorder({
    activeTabUrl,
    activeTabLoading,
    activeTabPrivate,
    activeTabTitle,
    activeTabFavicon,
    recordVisit,
  });

  const getTabHandle = useCallback(
    (tabId: string) => handlesRef.current.get(tabId) ?? null,
    [],
  );

  useSelectionActions(setCopilotOpen);
  useBrowserShortcuts({
    active,
    activeTab,
    activeHandle,
    tabs: state.tabs,
    activeId: state.activeId,
    showBookmarksBar: settings.showBookmarksBar,
    openTab,
    closeTab,
    restoreClosedTab,
    activateTab,
    updateSettings,
  });

  const openExtensions = () => setExtensionsOpen(true);
  useShellTabEvents(handlesRef, {
    openTab,
    activateTab,
    closeTab,
    openManager: openExtensions,
  });
  useEffect(() => {
    const onFind = () => setFindOpen(true);
    const onReader = () => setReaderOpen(true);
    window.addEventListener(BROWSER_FIND_EVENT, onFind);
    window.addEventListener(BROWSER_READER_EVENT, onReader);
    return () => {
      window.removeEventListener(BROWSER_FIND_EVENT, onFind);
      window.removeEventListener(BROWSER_READER_EVENT, onReader);
    };
  }, []);
  useEffect(() => {
    setFindOpen(false);
    setReaderOpen(false);
  }, [activeTabId, activeTabUrl]);

  useBrowserWindowsTitleBar(inWindow || framed);

  const sidePanelOpen = sidePanelHovered || sidePanelPinned;
  const clearSidePanelCloseTimer = useCallback(() => {
    if (sidePanelCloseTimerRef.current === null) return;
    window.clearTimeout(sidePanelCloseTimerRef.current);
    sidePanelCloseTimerRef.current = null;
  }, []);
  const showSidePanel = useCallback(() => {
    clearSidePanelCloseTimer();
    setSidePanelHovered(true);
  }, [clearSidePanelCloseTimer]);
  const scheduleSidePanelClose = useCallback(() => {
    clearSidePanelCloseTimer();
    sidePanelCloseTimerRef.current = window.setTimeout(() => {
      setSidePanelHovered(false);
      sidePanelCloseTimerRef.current = null;
    }, 180);
  }, [clearSidePanelCloseTimer]);

  useEffect(() => clearSidePanelCloseTimer, [clearSidePanelCloseTimer]);

  return (
    <div
      data-persona-theme={personaThemeId}
      className={cn(
        "persona-shell browser-shell relative flex overflow-hidden bg-[linear-gradient(135deg,var(--muted)_0%,var(--background)_42%,var(--muted)_100%)] text-foreground",
        inWindow || framed ? "h-full min-h-0" : "h-screen",
      )}
    >
      <BrowserSidePanel
        open={sidePanelOpen}
        pinned={sidePanelPinned}
        onMouseEnter={showSidePanel}
        onMouseLeave={scheduleSidePanelClose}
      />
      <div className="relative z-[1] flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="relative z-[80] shrink-0">
          <DesktopToolbarContent>
            <div
              className={cn(
                "flex shrink-0 items-center gap-0.5 rounded-none border-x-0 border-t-0 px-1.5",
                framed
                  ? "h-[42px] min-w-0 flex-1"
                  : "h-9 border-b border-border-subtle",
              )}
              style={
                framed
                  ? { paddingLeft: 0, paddingRight: 6 }
                  : ({
                      paddingLeft: 10,
                      paddingRight:
                        !inWindow && isWindows() && electron ? 154 : 6,
                      WebkitAppRegion: inWindow ? "no-drag" : "drag",
                    } as React.CSSProperties)
              }
            >
              {!framed && (
                <div
                  className="flex h-8 shrink-0 items-center justify-start gap-2"
                  style={
                    {
                      WebkitAppRegion: "no-drag",
                    } as React.CSSProperties
                  }
                >
                  {inWindow ? (
                    <SystemAppLightsSpacer />
                  ) : (
                    <WorkspaceSurfaceHeader active="browser" />
                  )}
                </div>
              )}
              <div className="flex h-8 min-w-0 flex-1 items-center">
                <TabBar />
              </div>
              <button
                type="button"
                data-testid="browser-relay-workbench-btn"
                disabled={
                  !activeTabUrl ||
                  activeTabUrl === BROWSER_HOME_URL ||
                  activeTabUrl === "about:blank" ||
                  activeTabUrl.startsWith("echo:")
                }
                title="将当前网页标题与链接带入工作台输入框"
                onClick={() => {
                  if (!activeTabUrl) return;
                  const prompt = `请基于以下浏览器页面协助我处理：\n\n页面标题：${activeTabTitle || "当前网页"}\n页面链接：${activeTabUrl}`;
                  if (framed) {
                    void navigate(
                      preserveWorkbenchPresentation(
                        `/workspace/realtime/new?prompt=${encodeURIComponent(prompt)}`,
                        location.search,
                      ),
                    );
                    return;
                  }
                  emitRelayContextToWorkbench({
                    prompt,
                    source: "browser",
                  });
                }}
                className="mr-1 inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border-subtle bg-background/70 px-2 text-[11px] font-medium text-foreground/85 transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                style={
                  {
                    WebkitAppRegion: "no-drag",
                  } as React.CSSProperties
                }
              >
                <SparklesIcon className="size-3 text-core" aria-hidden />
                <span className="hidden sm:inline">带入工作台</span>
              </button>
              <button
                type="button"
                title={
                  sidePanelPinned
                    ? t.browser.sidePanel.unpin
                    : t.browser.sidePanel.expand
                }
                aria-label={
                  sidePanelPinned
                    ? t.browser.sidePanel.unpin
                    : t.browser.sidePanel.expand
                }
                onMouseEnter={showSidePanel}
                onMouseLeave={scheduleSidePanelClose}
                onClick={() => {
                  clearSidePanelCloseTimer();
                  setSidePanelPinned((value) => {
                    const nextPinned = !value;
                    setSidePanelHovered(nextPinned);
                    return nextPinned;
                  });
                }}
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground",
                  sidePanelOpen && "bg-foreground/5 text-foreground",
                )}
                style={
                  {
                    WebkitAppRegion: "no-drag",
                  } as React.CSSProperties
                }
              >
                <MenuIcon className="size-3.5" />
              </button>
            </div>
          </DesktopToolbarContent>

          {!activeTab?.taskPreview && (
            <UrlBar
              webviewHandle={activeHandle}
              onOpenExtensions={openExtensions}
            />
          )}
          {settings.showBookmarksBar && !activeTab?.taskPreview ? (
            <BookmarksBar
              bookmarks={bookmarks}
              onOpen={(url) => {
                if (!activeTab) {
                  openTab(url);
                } else if (activeHandle && activeTabUrl !== BROWSER_HOME_URL) {
                  activeHandle.loadURL(url);
                  patchTab(activeTab.id, { url });
                } else {
                  patchTab(activeTab.id, { url, isLoading: true });
                }
              }}
            />
          ) : null}
        </div>

        <div className="relative z-0 flex min-h-0 flex-1 flex-col overflow-hidden">
          {findOpen && activeTabUrl !== BROWSER_HOME_URL ? (
            <FindBar handle={activeHandle} onClose={() => setFindOpen(false)} />
          ) : null}
          {readerOpen && activeTabUrl !== BROWSER_HOME_URL ? (
            <ReaderView
              handle={activeHandle}
              onClose={() => setReaderOpen(false)}
            />
          ) : null}
          <ExtensionsDialog
            open={extensionsOpen}
            onOpenChange={setExtensionsOpen}
            onOpenStore={openExtensionsStore}
          />
          <div
            className="flex min-h-0 flex-1 overflow-hidden"
            style={{ position: "relative" }}
          >
            <BrowserStage
              stageRef={stageRef}
              stageSize={stageSize}
              tabs={state.tabs}
              activeId={state.activeId}
              activeTab={activeTab}
              activeDevice={activeDevice}
              renderDevice={renderDevice}
              localPreview={localPreview}
              previewPort={previewPort}
              activeTabLoading={activeTabLoading}
              activeHandle={activeHandle}
              handlesRef={handlesRef}
              setActiveHandle={setActiveHandle}
              patchTab={patchTab}
              closeTab={closeTab}
              activateTab={activateTab}
              split={split}
              setSplit={setSplit}
              splitDragging={splitDragging}
              setSplitDragging={setSplitDragging}
              openPreviewExternally={openPreviewExternally}
            />
            <ExtensionSidePanel />
            <AssistantSurface
              open={state.copilotOpen}
              onOpenChange={setCopilotOpen}
              dockWidth={state.copilotWidth}
              onDockWidthChange={setCopilotWidth}
            >
              <Suspense
                fallback={
                  <div
                    className="size-full min-w-72 animate-pulse bg-muted/25"
                    role="status"
                    aria-label="加载 AI 助手"
                  />
                }
              >
                <AssistantPanel
                  webviewHandle={activeHandle}
                  getTabHandle={getTabHandle}
                  framed
                />
              </Suspense>
            </AssistantSurface>
          </div>
        </div>
      </div>
    </div>
  );
}

export type BrowserSearchRequest = { query: string; revision: number };

function BrowserRouteQuery({
  request,
}: {
  request?: BrowserSearchRequest | null;
}) {
  const inWindow = useInSystemAppWindow();
  const consumed = useRef<number | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const { openTab, settings } = useBrowserStore();
  // In a desktop window the search comes from the desktop (Spotlight,
  // /browser?q= links); the route belongs to the desktop, not the browser.
  const query = inWindow
    ? (request?.query.trim() ?? "")
    : (searchParams.get("q")?.trim() ?? "");

  useEffect(() => {
    if (!query) return;
    if (inWindow && request) {
      if (consumed.current === request.revision) return;
      consumed.current = request.revision;
    }
    openTab(
      `${SEARCH_ENGINE_URLS[settings.searchEngine]}${encodeURIComponent(query)}`,
      { title: query },
    );
    if (inWindow) return;
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    setSearchParams(next, { replace: true });
  }, [
    inWindow,
    openTab,
    query,
    request,
    searchParams,
    setSearchParams,
    settings.searchEngine,
  ]);

  return null;
}

export default function BrowserPage({
  active = true,
  searchRequest,
}: {
  active?: boolean;
  searchRequest?: BrowserSearchRequest | null;
}) {
  const inWindow = useInSystemAppWindow();
  // The app mode is the standalone page's; a desktop window leaves it alone.
  useEffect(() => {
    if (!inWindow) setAppMode("browser");
  }, [inWindow]);
  return (
    <BrowserStoreProvider>
      <BrowserRouteQuery request={searchRequest} />
      <BrowserShell active={active} />
    </BrowserStoreProvider>
  );
}
