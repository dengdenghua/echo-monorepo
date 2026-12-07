import { BrowserHome } from "@/components/browser/browser-home";
import { DEVICE_STAGE } from "@/core/browser/device-stage";
/* AI Browser route shell and docked tab/assistant layout. */

import { swallow } from "@/core/utils/log";
import { useI18n } from "@/core/i18n/hooks";
import { browserChromeCopy } from "@/core/i18n/locales/browser-chrome";
import { cn } from "@/lib/utils";
import {
  ArrowLeftRightIcon,
  ExternalLinkIcon,
  MenuIcon,
  MonitorIcon,
  RefreshCwIcon,
  ServerIcon,
  SmartphoneIcon,
  TabletIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { TabBar } from "@/components/browser/tab-bar";
import { AssistantSurface } from "@/components/browser/assistant-surface";
import { requestBrowserAssistantAsk } from "@/components/browser/assistant-ask";
import { BrowserSidePanel } from "@/components/browser/browser-side-panel";
import { UrlBar } from "@/components/browser/url-bar";
import { ExtensionSidePanel } from "@/components/browser/extension-side-panel";
import {
  BROWSER_HOME_URL,
  BROWSER_OPEN_URL_REQUEST_KEY,
  BROWSER_OPEN_URL_ACK_EVENT,
  BrowserStoreProvider,
  SEARCH_ENGINE_URLS,
  setAppMode,
  useBrowserStore,
  type BrowserOpenUrlRequest,
  type BrowserOpenUrlAck,
  BROWSER_OPEN_URL_REQUEST_EVENT,
} from "@/components/browser/browser-store";
import { useSelectionActions } from "@/components/browser/use-selection-actions";
import { BookmarksBar } from "@/components/browser/bookmarks-bar";
import {
  BROWSER_FIND_EVENT,
  BROWSER_READER_EVENT,
} from "@/components/browser/browser-events";
import { useBrowserShortcuts } from "@/components/browser/use-browser-shortcuts";
import { ExtensionsDialog } from "@/components/browser/extensions-dialog";
import { FindBar } from "@/components/browser/find-bar";
import { ReaderView } from "@/components/browser/reader-view";
import { useShellTabEvents } from "@/components/browser/use-shell-tab-events";
import type { WebviewTabHandle } from "@/components/browser/webview-tab";
import { WorkspaceSurfaceHeader } from "@/components/workspace/workspace-surface-header";
import { AppearanceQuickDialog } from "@/components/workspace/appearance/appearance-quick-dialog";
import {
  DesktopToolbarContent,
  useDesktopShell,
} from "@/components/workspace/desktop-shell-context";
import { BrowserPreviewPanel } from "@/components/workspace/browser-preview-panel";
import { useElectronTitleBar } from "@/components/electron-title-bar";
import { useActiveAgentId } from "@/core/agents/active";
import {
  isLocalPreviewUrl,
  localPreviewPort,
} from "@/core/browser/local-services";
import { workspacePresetForAgent } from "@/core/workspace/workspace-presets";

const AssistantPanel = lazy(() =>
  import("@/components/browser/assistant-panel").then((module) => ({
    default: module.AssistantPanel,
  })),
);
const WebviewTab = lazy(() =>
  import("@/components/browser/webview-tab").then((module) => ({
    default: module.WebviewTab,
  })),
);

const isBrowserDevice = (
  value: unknown,
): value is BrowserOpenUrlRequest["device"] =>
  value === "desktop" || value === "tablet" || value === "mobile";

function BrowserShell() {
  const framed = useDesktopShell();
  const navigate = useNavigate();
  const { t, locale } = useI18n();
  const chromeCopy = browserChromeCopy(locale);
  const activeAgentId = useActiveAgentId() ?? "general";
  const personaThemeId = workspacePresetForAgent(activeAgentId).themeId;
  const {
    state,
    settings,
    updateSettings,
    bookmarks,
    activeTab,
    mountedWebviewIds,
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
  const [sidePanelOpen, setSidePanelOpen] = useState(false);
  const [assistantActivated, setAssistantActivated] = useState(
    state.copilotOpen,
  );
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const { contentTopInset } = useElectronTitleBar();

  const activeTabId = activeTab?.id ?? null;
  const activeTabUrl = activeTab?.url ?? "";
  const activeTabPrivate = Boolean(activeTab?.private);
  const activeTabTitle = activeTab?.title ?? "";
  const activeTabFavicon = activeTab?.favicon;
  const activeTabLoading = activeTab?.isLoading ?? false;
  const localPreview = isLocalPreviewUrl(activeTabUrl);
  const previewPort = localPreviewPort(activeTabUrl);

  useEffect(() => {
    if (state.copilotOpen) {
      setSidePanelOpen(false);
    }
  }, [state.copilotOpen]);

  const acknowledgeOpenRequest = useCallback(
    (request: BrowserOpenUrlRequest, accepted: boolean) => {
      if (!request.requestId) return;
      window.dispatchEvent(
        new CustomEvent<BrowserOpenUrlAck>(BROWSER_OPEN_URL_ACK_EVENT, {
          detail: { requestId: request.requestId, accepted },
        }),
      );
    },
    [],
  );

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

  useEffect(() => {
    const openRequestedUrl = (event: Event) => {
      const request = (event as CustomEvent<BrowserOpenUrlRequest>).detail;
      if (!request?.url) return;
      try {
        localStorage.removeItem(BROWSER_OPEN_URL_REQUEST_KEY);
        openTab(request.url, {
          ...(request.taskPreview ? { taskPreview: request.taskPreview } : {}),
          ...(request.title ? { title: request.title } : {}),
          ...(request.device ? { device: request.device } : {}),
        });
        acknowledgeOpenRequest(request, true);
      } catch (error) {
        swallow(error, "browser-open-request");
        acknowledgeOpenRequest(request, false);
      }
    };
    window.addEventListener(BROWSER_OPEN_URL_REQUEST_EVENT, openRequestedUrl);
    return () =>
      window.removeEventListener(
        BROWSER_OPEN_URL_REQUEST_EVENT,
        openRequestedUrl,
      );
  }, [acknowledgeOpenRequest, openTab]);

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
  const split =
    state.split &&
    window.echo?.isElectron &&
    (state.activeId === state.split.leftId ||
      state.activeId === state.split.rightId) &&
    activeDevice === "desktop"
      ? state.split
      : null;
  const [splitDragging, setSplitDragging] = useState(false);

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

  const paneStyle = (tabId: string): React.CSSProperties => {
    if (split && (tabId === split.leftId || tabId === split.rightId)) {
      const left = tabId === split.leftId;
      const share = left ? split.ratio : 1 - split.ratio;
      return {
        position: "absolute",
        top: 0,
        bottom: 0,
        [left ? "left" : "right"]: 0,
        width: `calc(${share * 100}% - 3px)`,
      };
    }
    return tabId === state.activeId
      ? { position: "absolute", inset: 0 }
      : { position: "absolute", width: 0, height: 0, overflow: "hidden" };
  };

  const renderDevice =
    activeTabUrl === BROWSER_HOME_URL &&
    activeDevice === "desktop" &&
    stageSize.width > 0 &&
    stageSize.width < 640
      ? "mobile"
      : activeDevice;
  const activeStage = DEVICE_STAGE[activeDevice];
  const activeScale =
    activeDevice === "desktop"
      ? 1
      : Math.min(
          1,
          Math.max(0.2, (stageSize.width - 40) / activeStage.width),
          Math.max(0.2, (stageSize.height - 40) / activeStage.height),
        );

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

  useEffect(() => {
    if (!activeTabUrl || activeTabLoading) return;
    if (activeTabPrivate) return;
    if (activeTabUrl.startsWith("about:") || activeTabUrl.startsWith("echo:")) {
      return;
    }
    const t = setTimeout(() => {
      recordVisit({
        url: activeTabUrl,
        title: activeTabTitle || activeTabUrl,
        favicon: activeTabFavicon,
      });
    }, 800);
    return () => clearTimeout(t);
  }, [
    activeTabFavicon,
    activeTabLoading,
    activeTabPrivate,
    activeTabTitle,
    activeTabUrl,
    recordVisit,
  ]);

  const getTabHandle = useCallback(
    (tabId: string) => handlesRef.current.get(tabId) ?? null,
    [],
  );

  useSelectionActions(setCopilotOpen);

  useEffect(() => {
    try {
      const rawRequest = localStorage.getItem(BROWSER_OPEN_URL_REQUEST_KEY);
      if (!rawRequest) return;
      localStorage.removeItem(BROWSER_OPEN_URL_REQUEST_KEY);
      let request: BrowserOpenUrlRequest | null = null;
      try {
        const parsed = JSON.parse(rawRequest) as Partial<BrowserOpenUrlRequest>;
        if (typeof parsed.url === "string" && parsed.url.trim()) {
          request = {
            url: parsed.url,
            requestId:
              typeof parsed.requestId === "string"
                ? parsed.requestId
                : undefined,
            title: typeof parsed.title === "string" ? parsed.title : undefined,
            device: isBrowserDevice(parsed.device) ? parsed.device : undefined,
            source:
              typeof parsed.source === "string" ? parsed.source : undefined,
            sessionId:
              typeof parsed.sessionId === "string"
                ? parsed.sessionId
                : undefined,
            taskPreview:
              parsed.taskPreview &&
              typeof parsed.taskPreview.threadId === "string" &&
              typeof parsed.taskPreview.sessionId === "string"
                ? parsed.taskPreview
                : undefined,
          };
        }
      } catch {
        request = { url: rawRequest };
      }
      if (!request?.url) return;
      try {
        openTab(request.url, {
          ...(request.taskPreview ? { taskPreview: request.taskPreview } : {}),
          ...(request.title ? { title: request.title } : {}),
          ...(request.device ? { device: request.device } : {}),
        });
        acknowledgeOpenRequest(request, true);
      } catch (error) {
        swallow(error, "browser-open-request");
        acknowledgeOpenRequest(request, false);
      }
    } catch (e) {
      swallow(e);
    }
  }, [acknowledgeOpenRequest, openTab]);

  useBrowserShortcuts({
    tabs: state.tabs,
    activeId: state.activeId,
    activeTab,
    activeHandle,
    showBookmarksBar: settings.showBookmarksBar,
    openTab,
    closeTab,
    restoreClosedTab,
    activateTab,
    updateShowBookmarksBar: (showBookmarksBar) =>
      updateSettings({ showBookmarksBar }),
  });

  const [findOpen, setFindOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [extensionsOpen, setExtensionsOpen] = useState(false);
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

  const reloadTabById = useCallback((tabId: string) => {
    handlesRef.current.get(tabId)?.reload();
  }, []);

  return (
    <div
      data-persona-theme={personaThemeId}
      role="main"
      aria-label="AI 浏览器"
      className={cn(
        "persona-shell browser-shell relative flex overflow-hidden bg-background text-foreground",
        framed ? "h-full" : "h-screen",
      )}
      style={{ paddingTop: framed ? 0 : contentTopInset }}
    >
      <div className="relative z-[1] flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="relative z-[80] shrink-0">
          <DesktopToolbarContent>
            <div
              data-testid="browser-tab-strip"
              data-persona-theme={personaThemeId}
              className={cn(
                "persona-shell browser-app-drag flex min-w-0 flex-1 shrink-0 items-center gap-0.5 rounded-none border-x-0 border-t-0",
                framed ? "h-[42px]" : "h-9 border-b border-border-subtle",
              )}
              style={{
                paddingLeft: framed ? 0 : 10,
                paddingRight: 6,
              }}
            >
              {!framed && (
                <div className="browser-app-no-drag flex h-8 shrink-0 items-center justify-start gap-2">
                  <WorkspaceSurfaceHeader active="browser" />
                </div>
              )}
              <div className="flex h-8 min-w-0 flex-1 items-center">
                <TabBar onReloadTab={reloadTabById} />
              </div>
              <button
                type="button"
                data-testid="browser-side-panel-toggle"
                title={
                  sidePanelOpen
                    ? chromeCopy.sidePanelClose
                    : t.browser.sidePanel.expand
                }
                aria-label={
                  sidePanelOpen
                    ? chromeCopy.sidePanelClose
                    : t.browser.sidePanel.expand
                }
                aria-expanded={sidePanelOpen}
                onClick={() => {
                  setSidePanelOpen((prev) => {
                    const next = !prev;
                    if (next) setCopilotOpen(false);
                    return next;
                  });
                }}
                className={cn(
                  "browser-app-no-drag grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground",
                  sidePanelOpen && "bg-foreground/5 text-foreground",
                )}
              >
                <MenuIcon className="size-3.5" />
              </button>
            </div>
          </DesktopToolbarContent>

          {!activeTab?.taskPreview && (
            <UrlBar
              webviewHandle={activeHandle}
              onOpenExtensions={openExtensions}
              assistantActiveSession={assistantActivated}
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
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {localPreview && activeTab && !activeTab.taskPreview ? (
                <div
                  data-testid="local-preview-toolbar"
                  className="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-muted/35 px-3"
                >
                  <span className="grid size-6 place-items-center rounded-md bg-core/10 text-core">
                    <ServerIcon className="size-3.5" />
                  </span>
                  <span className="text-xs font-semibold">
                    {t.browserPreviewPanel.localPreviewMode}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <span className="size-1.5 rounded-full bg-core" />
                    {t.browserPreviewPanel.localPreviewRunning(previewPort)}
                  </span>
                  <span className="mx-1 h-4 w-px bg-border-subtle" />
                  <div className="flex rounded-lg bg-background/80 p-0.5 shadow-[var(--shadow-xs)]">
                    {(
                      [
                        ["desktop", MonitorIcon, t.livePreview.desktop],
                        ["tablet", TabletIcon, DEVICE_STAGE.tablet.label],
                        ["mobile", SmartphoneIcon, DEVICE_STAGE.mobile.label],
                      ] as const
                    ).map(([device, Icon, label]) => (
                      <button
                        key={device}
                        type="button"
                        onClick={() => patchTab(activeTab.id, { device })}
                        className={cn(
                          "flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:text-foreground",
                          activeDevice === device &&
                            "bg-foreground text-background shadow-sm hover:text-background",
                        )}
                        title={DEVICE_STAGE[device].description}
                      >
                        <Icon className="size-3.5" />
                        <span className="hidden xl:inline">{label}</span>
                      </button>
                    ))}
                  </div>
                  <span className="flex-1" />
                  <button
                    type="button"
                    onClick={() => activeHandle?.reload()}
                    className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                    title={t.browserPreviewPanel.localPreviewRefresh}
                    aria-label={t.browserPreviewPanel.localPreviewRefresh}
                  >
                    <RefreshCwIcon
                      className={cn(
                        "size-3.5",
                        activeTabLoading && "animate-spin",
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={openPreviewExternally}
                    className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                    title={t.browserPreviewPanel.localPreviewOpenExternal}
                    aria-label={t.browserPreviewPanel.localPreviewOpenExternal}
                  >
                    <ExternalLinkIcon className="size-3.5" />
                  </button>
                </div>
              ) : null}
              <div
                ref={stageRef}
                className={cn(
                  "relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background",
                  activeDevice !== "desktop" &&
                    "flex items-center justify-center bg-[radial-gradient(circle_at_top,var(--muted)_0%,var(--background)_58%)] p-5",
                )}
              >
                <div
                  className={cn(
                    "relative overflow-hidden bg-background",
                    activeDevice === "desktop"
                      ? "h-full w-full"
                      : "h-full max-h-full max-w-full rounded-4xl border-[6px] border-foreground/22 shadow-[0_22px_64px_rgba(15,23,42,0.18)]",
                  )}
                  style={
                    activeDevice === "desktop"
                      ? undefined
                      : {
                          width: activeStage.width,
                          height: activeStage.height,
                          flex: "0 0 auto",
                          transform: `scale(${activeScale})`,
                          transformOrigin: "center",
                        }
                  }
                >
                  <Suspense
                    fallback={
                      <div
                        className="size-full animate-pulse bg-muted/25"
                        role="status"
                        aria-label="加载网页内容"
                      />
                    }
                  >
                    {state.tabs.map((tab) =>
                      tab.taskPreview ? (
                        tab.id === state.activeId ? (
                          <BrowserPreviewPanel
                            key={tab.id}
                            renderStartPage={(onNavigate, services) => (
                              <BrowserHome
                                active
                                device={tab.device}
                                startContent={services}
                                onOpen={(url) =>
                                  url.startsWith("echo://")
                                    ? openTab(url)
                                    : onNavigate(url)
                                }
                              />
                            )}
                            searchEngineUrl={
                              SEARCH_ENGINE_URLS[settings.searchEngine]
                            }
                            onPageInfoChange={(page) =>
                              patchTab(tab.id, {
                                title:
                                  !page.url || page.url === "about:blank"
                                    ? "新标签页"
                                    : page.title || page.url,
                              })
                            }
                            threadId={tab.taskPreview.threadId}
                            workspacePath={tab.taskPreview.workspacePath}
                            sharedSessionId={tab.taskPreview.sessionId}
                            onReturnToTask={() => {
                              const task = tab.taskPreview!;
                              const route = task.returnRoute?.startsWith(
                                "/workspace/realtime/",
                              )
                                ? task.returnRoute
                                : `/workspace/realtime/${encodeURIComponent(task.threadId)}`;
                              try {
                                sessionStorage.setItem(
                                  `echo:browser-return:${route.split("?")[0]}`,
                                  task.sessionId,
                                );
                              } catch {
                                /* Return works without storage. */
                              }
                              navigate(route);
                            }}
                          />
                        ) : null
                      ) : mountedWebviewIds.has(tab.id) ? (
                        <div
                          key={tab.id}
                          data-browser-pane={tab.id}
                          style={paneStyle(tab.id)}
                          onFocusCapture={() => {
                            if (split && tab.id !== state.activeId)
                              activateTab(tab.id);
                          }}
                          onMouseDownCapture={() => {
                            if (split && tab.id !== state.activeId)
                              activateTab(tab.id);
                          }}
                        >
                          {split && tab.id === state.activeId ? (
                            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-primary" />
                          ) : null}
                          <WebviewTab
                            tab={tab}
                            active={tab.id === state.activeId}
                            onOpenAssistant={(prompt, confirmedByUser) => {
                              if (tab.id !== state.activeId) return;
                              setCopilotOpen(true);
                              requestBrowserAssistantAsk(prompt, confirmedByUser ? "send" : "draft");
                            }}
                            visible={
                              tab.id === state.activeId ||
                              (!!split &&
                                (tab.id === split.leftId ||
                                  tab.id === split.rightId))
                            }
                            renderDevice={
                              tab.id === state.activeId
                                ? renderDevice
                                : tab.device
                            }
                            onPatch={(patch) => patchTab(tab.id, patch)}
                            onClose={() => closeTab(tab.id)}
                            ref={(handle) => {
                              if (handle) {
                                handlesRef.current.set(tab.id, handle);
                                if (tab.id === state.activeId) {
                                  setActiveHandle((prev) => prev ?? handle);
                                }
                              } else {
                                handlesRef.current.delete(tab.id);
                              }
                            }}
                          />
                        </div>
                      ) : (
                        <div
                          key={tab.id}
                          data-browser-pane={tab.id}
                          data-webview-suspended="true"
                          aria-hidden="true"
                          style={paneStyle(tab.id)}
                        />
                      ),
                    )}
                  </Suspense>
                  {split ? (
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="调整分屏宽度"
                      aria-valuenow={Math.round(split.ratio * 100)}
                      className="group absolute inset-y-0 z-20 flex w-1.5 cursor-col-resize items-center justify-center bg-border-default hover:bg-primary/40"
                      style={{ left: `calc(${split.ratio * 100}% - 3px)` }}
                      onPointerDown={(event) => {
                        event.preventDefault();
                        setSplitDragging(true);
                      }}
                      onDoubleClick={() => setSplit({ ...split, ratio: 0.5 })}
                    >
                      <div className="absolute top-2 flex flex-col gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
                        <button
                          type="button"
                          title="左右交换"
                          aria-label="左右交换"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={() =>
                            setSplit({
                              leftId: split.rightId,
                              rightId: split.leftId,
                              ratio: 1 - split.ratio,
                            })
                          }
                          className="grid size-6 place-items-center rounded-full border border-border-subtle bg-popover text-muted-foreground shadow-sm hover:text-foreground"
                        >
                          <ArrowLeftRightIcon className="size-3" />
                        </button>
                        <button
                          type="button"
                          title="退出分屏"
                          aria-label="退出分屏"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={() => setSplit(null)}
                          className="grid size-6 place-items-center rounded-full border border-border-subtle bg-popover text-muted-foreground shadow-sm hover:text-foreground"
                        >
                          <XIcon className="size-3" />
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {split && splitDragging ? (
                    <div
                      className="absolute inset-0 z-30 cursor-col-resize"
                      onPointerMove={(event) => {
                        const box = event.currentTarget.getBoundingClientRect();
                        if (box.width <= 0) return;
                        setSplit({
                          ...split,
                          ratio: (event.clientX - box.left) / box.width,
                        });
                      }}
                      onPointerUp={() => setSplitDragging(false)}
                      onPointerLeave={() => setSplitDragging(false)}
                    />
                  ) : null}
                </div>
              </div>
            </div>
            <ExtensionSidePanel />
            <AssistantSurface
              open={state.copilotOpen}
              onOpenChange={setCopilotOpen}
              dockWidth={state.copilotWidth}
              onDockWidthChange={setCopilotWidth}
              hideRestoreButton
              onActivatedChange={setAssistantActivated}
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
            <BrowserSidePanel
              open={sidePanelOpen}
              onClose={() => setSidePanelOpen(false)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function BrowserRouteQuery() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { openTab, settings } = useBrowserStore();
  const query = searchParams.get("q")?.trim() ?? "";

  useEffect(() => {
    if (!query) return;
    openTab(
      `${SEARCH_ENGINE_URLS[settings.searchEngine]}${encodeURIComponent(query)}`,
      { title: query },
    );
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    setSearchParams(next, { replace: true });
  }, [openTab, query, searchParams, setSearchParams, settings.searchEngine]);

  return null;
}

export default function BrowserPage() {
  const framed = useDesktopShell();
  useEffect(() => {
    setAppMode("browser");
  }, []);
  if (framed)
    return (
      <>
        <BrowserRouteQuery />
        <BrowserShell />
      </>
    );
  return (
    <BrowserStoreProvider>
      <BrowserRouteQuery />
      <BrowserShell />
      <AppearanceQuickDialog />
    </BrowserStoreProvider>
  );
}
