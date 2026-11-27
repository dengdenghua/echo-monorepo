/* Browser URL bar, search suggestions, zoom controls, and toolbar entry points. */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ClockIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  PlugIcon,
  RefreshCwIcon,
  SparklesIcon,
  StarIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { apiGet, apiPost } from "@/core/api/request";
import {
  queueComposerImageEntry,
  readLastComposerTarget,
} from "@/core/composer-image-inbox";
import { openAppearanceDialog } from "@/hooks/use-appearance";
import { useI18n } from "@/core/i18n/hooks";
import { browserChromeCopy } from "@/core/i18n/locales/browser-chrome";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import type { DevicePreset } from "../workspace/embedded-browser/browser-context";
import { BrowserActionsMenu } from "./browser-actions-menu";
import {
  AddressSuggestionsList,
  SiteInfoPopover,
} from "./browser-address-overlays";
import {
  BrowserDataCenterDialog,
  type BrowserDownload,
} from "./browser-data-center-dialog";
import {
  BROWSER_RELAY_STATUS_EVENT,
  BROWSER_ZOOM_EVENT,
  openBrowserFind,
  openBrowserReader,
  toggleBrowserExtensionGuide,
} from "./browser-events";
import {
  BROWSER_EDIT_HOME_EVENT,
  BROWSER_HOME_URL,
  useBrowserStore,
} from "./browser-store";
import {
  DOWNLOAD_HISTORY_KEY,
  DownloadDropdown,
  HistoryDropdown,
  loadDownloadHistory,
  parseDownloadPayload,
} from "./browser-toolbar-dropdowns";
import { ExtensionToolbar } from "./extension-toolbar";
import { PageTranslateButton } from "./page-translate-button";
import {
  PasswordNeverSites,
  PasswordOfferBubble,
  SavedPasswordButton,
} from "./password-prompt";
import { preferredSearchEngine, suggestEngineId } from "./search-engines";
import { StoreInstallButton } from "./store-install-button";
import type { WebviewTabHandle } from "./webview-tab";

function looksLikeUrl(input: string): boolean {
  if (/^https?:\/\//i.test(input)) return true;
  if (/^[a-zA-Z0-9-]+:\/\//.test(input)) return true;
  if (/\s/.test(input)) return false;
  return /\./.test(input);
}

function normalize(input: string, searchUrl: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (looksLikeUrl(trimmed)) {
    return /^[a-zA-Z]+:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  }
  return `${searchUrl}${encodeURIComponent(trimmed)}`;
}

function applyPageZoom(handle: WebviewTabHandle | null, percent: number): void {
  if (!handle) return;
  const factor = percent / 100;
  if (handle.setZoomFactor) {
    handle.setZoomFactor(factor);
    return;
  }
  const scale = factor.toFixed(2);
  void handle.executeJS(`
    (() => {
      const scale = ${JSON.stringify(scale)};
      document.documentElement.style.zoom = scale;
      if (document.body) document.body.style.zoom = "";
      return true;
    })();
  `);
}

interface Props {
  webviewHandle: WebviewTabHandle | null;
  onOpenExtensions?: () => void;
  assistantActiveSession?: boolean;
}

export function UrlBar({
  webviewHandle,
  onOpenExtensions,
  assistantActiveSession = false,
}: Props) {
  const { t, locale } = useI18n();
  const ub = t.browser.urlBar;
  const bp = t.browserPreviewPanel;
  const chromeCopy = browserChromeCopy(locale);

  const {
    activeTab,
    patchTab,
    toggleCopilot,
    state,
    history,
    bookmarks,
    addBookmark,
    removeBookmark,
    isBookmarked,
    clearHistory,
    settings,
    updateSettings,
    openTab,
  } = useBrowserStore();

  const [draft, setDraft] = useState(activeTab?.url ?? "");
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [siteInfoOpen, setSiteInfoOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [suggestionIndex, setSuggestionIndex] = useState(-1);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [downloads, setDownloads] =
    useState<BrowserDownload[]>(loadDownloadHistory);
  const [dataCenterOpen, setDataCenterOpen] = useState(false);
  const [clearingBrowsingData, setClearingBrowsingData] = useState(false);
  const [siteDataStatus, setSiteDataStatus] = useState<string | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [zoomByTab, setZoomByTab] = useState<Record<string, number>>({});
  const [searchSuggestions, setSearchSuggestions] = useState<string[]>([]);
  const [relayConnected, setRelayConnected] = useState(false);

  const historyBtnRef = useRef<HTMLButtonElement>(null);
  const downloadsBtnRef = useRef<HTMLButtonElement>(null);
  const actionsBtnRef = useRef<HTMLButtonElement>(null);
  const addressBarRef = useRef<HTMLDivElement>(null);
  const siteInfoBtnRef = useRef<HTMLButtonElement>(null);
  const siteInfoPanelRef = useRef<HTMLDivElement>(null);
  const { confirm, confirmDialog } = useConfirmDialog();

  const deviceLabelMap = useMemo<Record<DevicePreset, string>>(
    () => ({
      desktop: ub.deviceDesktop,
      tablet: ub.deviceTablet,
      mobile: ub.deviceMobile,
    }),
    [ub],
  );

  useEffect(() => {
    setDraft(activeTab?.url ?? "");
  }, [activeTab?.id, activeTab?.url]);

  useEffect(() => {
    if (!webviewHandle) {
      setCanBack(false);
      setCanForward(false);
      return;
    }
    setCanBack(webviewHandle.canGoBack());
    setCanForward(webviewHandle.canGoForward());
  }, [webviewHandle, activeTab?.isLoading, activeTab?.url]);

  useEffect(() => {
    const onRelay = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        event.detail &&
        typeof event.detail === "object" &&
        "connected" in event.detail
      ) {
        setRelayConnected(Boolean(event.detail.connected));
      }
    };
    window.addEventListener(BROWSER_RELAY_STATUS_EVENT, onRelay);
    return () =>
      window.removeEventListener(BROWSER_RELAY_STATUS_EVENT, onRelay);
  }, []);

  const navigateActive = useCallback(
    (url: string) => {
      if (!activeTab) return;
      if (webviewHandle && activeTab.url !== BROWSER_HOME_URL) {
        webviewHandle.loadURL(url);
        patchTab(activeTab.id, { url });
      } else {
        patchTab(activeTab.id, { url, isLoading: true });
      }
    },
    [activeTab, patchTab, webviewHandle],
  );

  const submit = useCallback(() => {
    const target = normalize(draft, preferredSearchEngine().url);
    if (!target) return;
    navigateActive(target);
    setSuggestionsOpen(false);
    setSuggestionIndex(-1);
  }, [draft, navigateActive]);

  useEffect(() => {
    const query = draft.trim();
    const looksLikeAddress =
      /^[a-z][\w+.-]*:\/\//i.test(query) ||
      (!/\s/.test(query) && /^[^/:]+\.[a-z]{2,}(?:[:/]|$)/i.test(query));
    if (!suggestionsOpen || !query || looksLikeAddress) {
      setSearchSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const engine = suggestEngineId(preferredSearchEngine());
      (
        apiGet("/api/browser/suggest", {
          signal: controller.signal,
          query: {
            engine,
            lang: navigator.language || "zh-CN",
            q: query,
          },
        }) as Promise<{ suggestions?: unknown }>
      )
        .then((data) =>
          setSearchSuggestions(
            Array.isArray(data.suggestions)
              ? data.suggestions.filter(
                  (s): s is string => typeof s === "string",
                )
              : [],
          ),
        )
        .catch(swallow);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [draft, suggestionsOpen]);

  const addressSuggestions = useMemo(() => {
    const query = draft.trim().toLowerCase();
    if (!query) return [];
    const seen = new Set<string>();
    const merged = [
      ...bookmarks.map((item) => ({
        ...item,
        source: "bookmark" as const,
      })),
      ...history.map((item) => ({ ...item, source: "history" as const })),
    ];
    const local = merged
      .filter((item) => {
        if (!item.url || seen.has(item.url)) return false;
        seen.add(item.url);
        const haystack = `${item.title || ""} ${item.url}`.toLowerCase();
        return haystack.includes(query);
      })
      .slice(0, 5);
    const engine = preferredSearchEngine();
    const searches = searchSuggestions
      .filter((text) => text.toLowerCase() !== query)
      .slice(0, 8 - local.length)
      .map((text) => ({
        url: engine.url + encodeURIComponent(text),
        title: text,
        favicon: undefined,
        source: "search" as const,
      }));
    return [...local, ...searches];
  }, [bookmarks, draft, history, searchSuggestions]);

  const onDeviceChange = useCallback(
    (device: DevicePreset) => {
      if (activeTab) patchTab(activeTab.id, { device });
    },
    [activeTab, patchTab],
  );

  const toggleBookmark = useCallback(() => {
    if (!activeTab) return;
    if (isBookmarked(activeTab.url)) {
      removeBookmark(activeTab.url);
    } else {
      addBookmark({
        url: activeTab.url,
        title: activeTab.title || activeTab.url,
        favicon: activeTab.favicon,
      });
    }
  }, [activeTab, addBookmark, removeBookmark, isBookmarked]);

  const goHome = useCallback(() => {
    if (!activeTab) return;
    patchTab(activeTab.id, {
      url: BROWSER_HOME_URL,
      title: t.browser.webviewTab.aiBrowserDesktop,
      isLoading: false,
    });
    setDraft(BROWSER_HOME_URL);
  }, [activeTab, patchTab, t.browser.webviewTab.aiBrowserDesktop]);

  const customizeHome = useCallback(() => {
    window.dispatchEvent(new Event(BROWSER_EDIT_HOME_EVENT));
  }, []);

  const attachScreenshotToNextComposer = useCallback(async () => {
    if (!webviewHandle) return;
    try {
      const shot = await webviewHandle.capturePage();
      if (!shot?.dataUrl) {
        toast.error(bp.attachScreenshotFailed);
        return;
      }
      const host = (() => {
        try {
          return activeTab?.url ? new URL(activeTab.url).hostname : "browser";
        } catch {
          return "browser";
        }
      })();
      queueComposerImageEntry({
        dataUrl: shot.dataUrl,
        filename: `browser-shot-${host}-${Date.now()}.png`,
        sourceLabel: bp.attachScreenshotSource,
      });
      const target = readLastComposerTarget();
      if (target) {
        window.location.hash = target;
      }
      toast.success(bp.attachScreenshotSuccess);
    } catch (error) {
      swallow(error);
      toast.error(bp.attachScreenshotFailed);
    }
  }, [activeTab?.url, bp, webviewHandle]);

  const goTo = useCallback(
    (url: string) => {
      if (activeTab) {
        navigateActive(url);
        setDraft(url);
      }
      setHistoryOpen(false);
      setSuggestionsOpen(false);
      setSuggestionIndex(-1);
    },
    [activeTab, navigateActive],
  );

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" && addressSuggestions.length > 0) {
        e.preventDefault();
        setSuggestionsOpen(true);
        setSuggestionIndex((i) =>
          Math.min(i + 1, addressSuggestions.length - 1),
        );
        return;
      }
      if (e.key === "ArrowUp" && addressSuggestions.length > 0) {
        e.preventDefault();
        setSuggestionsOpen(true);
        setSuggestionIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Enter") {
        if (
          suggestionsOpen &&
          suggestionIndex >= 0 &&
          addressSuggestions[suggestionIndex]
        ) {
          e.preventDefault();
          goTo(addressSuggestions[suggestionIndex].url);
          return;
        }
        submit();
      }
      if (e.key === "Escape") {
        setDraft(activeTab?.url ?? "");
        setSuggestionsOpen(false);
        setSuggestionIndex(-1);
      }
    },
    [
      activeTab?.url,
      addressSuggestions,
      goTo,
      submit,
      suggestionIndex,
      suggestionsOpen,
    ],
  );

  const clearCurrentSiteData = useCallback(async () => {
    if (!webviewHandle || !window.echo?.browser) return;
    const wcId = webviewHandle.getWebContentsId();
    if (wcId == null) return;
    const confirmed = await confirm({
      title: ub.clearData,
      description: ub.confirmClearSiteData,
      confirmLabel: ub.clearData,
    });
    if (!confirmed) return;
    setSiteDataStatus(ub.clearingSiteData);
    try {
      const result = await window.echo.browser.clearSiteData(wcId);
      if (!result.ok) {
        setSiteDataStatus(result.error || ub.clearFailed);
        return;
      }
      setSiteDataStatus(ub.siteCleared(result.origin || ub.currentSite));
      setSiteInfoOpen(false);
      webviewHandle.reload();
    } catch (error) {
      swallow(error);
      setSiteDataStatus(
        error instanceof Error ? error.message : ub.clearFailed,
      );
    }
  }, [confirm, ub, webviewHandle]);

  const clearAllBrowsingData = useCallback(async () => {
    const confirmed = await confirm({
      title: "清除浏览数据",
      description:
        "将清除 AI 浏览器中的 Cookie、缓存、网站存储、浏览历史和下载记录。所有网站会退出登录，但不会删除已下载的文件。",
      confirmLabel: "确认清除",
    });
    if (!confirmed) return;
    setClearingBrowsingData(true);
    try {
      if (window.echo?.browser?.clearBrowsingData) {
        const result = await window.echo.browser.clearBrowsingData();
        if (!result.ok) throw new Error(result.error || "清除失败");
      } else {
        await apiPost("/api/browser/data/clear");
      }
      clearHistory();
      setDownloads([]);
      setSiteDataStatus(null);
      setDataCenterOpen(false);
      toast.success("浏览数据已清除");
      webviewHandle?.reload();
    } catch (error) {
      swallow(error, "clear-browser-data");
      toast.error(error instanceof Error ? error.message : "清除浏览数据失败");
    } finally {
      setClearingBrowsingData(false);
    }
  }, [clearHistory, confirm, webviewHandle]);

  const siteOrigin = useMemo(() => {
    if (!activeTab?.url) return null;
    try {
      const parsed = new URL(activeTab.url);
      if (!["http:", "https:"].includes(parsed.protocol)) return null;
      return parsed.origin;
    } catch (e) {
      swallow(e);
      return null;
    }
  }, [activeTab?.url]);

  const openExternalCurrentSite = useCallback(() => {
    if (!activeTab?.url || !window.echo?.app) return;
    void window.echo.app.openExternal(activeTab.url);
    setSiteInfoOpen(false);
  }, [activeTab?.url]);

  const device = activeTab?.device ?? "desktop";
  const activeZoom = activeTab ? (zoomByTab[activeTab.id] ?? 100) : 100;
  const bookmarked = activeTab ? isBookmarked(activeTab.url) : false;
  const activeDownloadCount = downloads.filter(
    (d) => d.state === "progressing",
  ).length;
  const latestDownload = downloads[0] ?? null;
  const canManageSiteData =
    typeof window !== "undefined" &&
    !!window.echo?.browser &&
    !!activeTab?.url &&
    (activeTab.url.startsWith("http://") ||
      activeTab.url.startsWith("https://"));
  const canUsePageActions = Boolean(
    activeTab?.url &&
    !activeTab.url.startsWith("echo:") &&
    !activeTab.url.startsWith("about:"),
  );

  const applyZoom = useCallback(
    (nextZoom: number) => {
      const normalized = Math.max(50, Math.min(200, nextZoom));
      if (activeTab) {
        setZoomByTab((prev) => ({ ...prev, [activeTab.id]: normalized }));
      }
      if (!canUsePageActions) return;
      applyPageZoom(webviewHandle, normalized);
    },
    [activeTab, canUsePageActions, webviewHandle],
  );

  useEffect(() => {
    const onZoom = (event: Event) => {
      if (!canUsePageActions || !activeTab) return;
      if (!(event instanceof CustomEvent)) return;
      const action = event.detail;
      const current = zoomByTab[activeTab.id] ?? 100;
      const next =
        action === "reset"
          ? 100
          : action === "in"
            ? current + 10
            : action === "out"
              ? current - 10
              : null;
      if (next !== null) applyZoom(next);
    };
    window.addEventListener(BROWSER_ZOOM_EVENT, onZoom);
    return () => window.removeEventListener(BROWSER_ZOOM_EVENT, onZoom);
  }, [activeTab, applyZoom, canUsePageActions, zoomByTab]);

  const findInPage = useCallback(() => {
    if (!webviewHandle || !canUsePageActions) return;
    setActionsOpen(false);
    openBrowserFind();
  }, [canUsePageActions, webviewHandle]);

  useEffect(() => {
    if (!window.echo?.on) return;
    return window.echo.on("browser:download-event", (payload) => {
      const item = parseDownloadPayload(payload);
      if (!item) return;
      setDownloads((prev) => {
        const next = [
          item,
          ...prev.filter((download) => download.id !== item.id),
        ].sort((a, b) => b.createdAt - a.createdAt);
        return next.slice(0, 20);
      });
      setDownloadsOpen(true);
    });
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DOWNLOAD_HISTORY_KEY,
        JSON.stringify(downloads.slice(0, 50)),
      );
    } catch (error) {
      swallow(error, "download-history");
    }
  }, [downloads]);

  useEffect(() => {
    if (!siteInfoOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (siteInfoPanelRef.current?.contains(e.target)) return;
      if (siteInfoBtnRef.current?.contains(e.target)) return;
      setSiteInfoOpen(false);
    };
    window.addEventListener("mousedown", onDoc);
    return () => window.removeEventListener("mousedown", onDoc);
  }, [siteInfoOpen]);

  useEffect(() => {
    setSiteInfoOpen(false);
  }, [activeTab?.id, activeTab?.url]);

  useEffect(() => {
    if (!activeTab || !webviewHandle || !canUsePageActions) return;
    const zoom = zoomByTab[activeTab.id] ?? 100;
    applyPageZoom(webviewHandle, zoom);
  }, [
    activeTab?.id,
    activeTab?.url,
    activeTab,
    canUsePageActions,
    webviewHandle,
    zoomByTab,
  ]);

  useEffect(() => {
    if (!suggestionsOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!(e.target instanceof Node)) return;
      if (addressBarRef.current?.contains(e.target)) return;
      setSuggestionsOpen(false);
      setSuggestionIndex(-1);
    };
    window.addEventListener("mousedown", onDoc);
    return () => window.removeEventListener("mousedown", onDoc);
  }, [suggestionsOpen]);

  useEffect(() => {
    setSuggestionIndex(-1);
    if (draft.trim().length === 0) {
      setSuggestionsOpen(false);
    }
  }, [addressSuggestions.length, draft]);

  return (
    <div className="flex h-12 min-w-0 items-center gap-1 rounded-none border-x-0 border-border-subtle px-2 sm:px-3 browser-app-no-drag">
      <button
        onClick={() => webviewHandle?.goBack()}
        disabled={!canBack}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:pointer-events-none disabled:opacity-25"
        title={ub.back}
      >
        <ArrowLeftIcon className="size-4" />
      </button>
      <button
        onClick={() => webviewHandle?.goForward()}
        disabled={!canForward}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:pointer-events-none disabled:opacity-25"
        title={ub.forward}
      >
        <ArrowRightIcon className="size-4" />
      </button>
      {activeTab?.isLoading && webviewHandle?.stop ? (
        <button
          onClick={() => webviewHandle.stop?.()}
          className="hidden size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground sm:grid"
          title="停止加载"
          aria-label="停止加载"
        >
          <XIcon className="size-4" />
        </button>
      ) : (
        <button
          onClick={() => webviewHandle?.reload()}
          disabled={activeTab?.url === BROWSER_HOME_URL}
          className="hidden size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:pointer-events-none disabled:opacity-25 sm:grid"
          title={ub.refresh}
        >
          <RefreshCwIcon className="size-4" />
        </button>
      )}
      <div ref={addressBarRef} className="relative ml-1 min-w-0 flex-1">
        <PasswordOfferBubble />
        <div className="flex h-9 items-center gap-1 rounded-xl border border-border-subtle bg-card/80 px-3 backdrop-blur-sm transition-colors focus-within:border-primary/30 focus-within:ring-2 focus-within:ring-primary/12">
          <input
            type="text"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSuggestionsOpen(e.target.value.trim().length > 0);
            }}
            onKeyDown={onKey}
            onFocus={(e) => {
              e.currentTarget.select();
              if (addressSuggestions.length > 0) setSuggestionsOpen(true);
            }}
            placeholder={ub.searchOrUrl}
            spellCheck={false}
            autoComplete="off"
            data-browser-address=""
            className="min-w-0 flex-1 bg-transparent px-2 text-sm font-medium outline-none placeholder:text-muted-foreground"
          />
          {canManageSiteData && (
            <SiteInfoPopover
              open={siteInfoOpen}
              onToggle={() => setSiteInfoOpen((v) => !v)}
              siteInfoBtnRef={siteInfoBtnRef}
              siteInfoPanelRef={siteInfoPanelRef}
              siteOrigin={siteOrigin}
              activeUrl={activeTab?.url}
              siteDataStatus={siteDataStatus}
              onClearCurrentSite={clearCurrentSiteData}
              onOpenExternal={openExternalCurrentSite}
            />
          )}
          <StoreInstallButton url={activeTab?.url} />
          {window.echo?.isElectron && activeTab && !activeTab.private ? (
            <PageTranslateButton
              tabId={activeTab.id}
              url={activeTab.url}
              isLoading={Boolean(activeTab.isLoading)}
              webContentsId={webviewHandle?.getWebContentsId() ?? null}
            />
          ) : null}
          {window.echo?.isElectron && !activeTab?.private ? (
            <SavedPasswordButton
              origin={siteOrigin}
              webContentsId={webviewHandle?.getWebContentsId() ?? null}
            />
          ) : null}
          {activeTab &&
            activeTab.url &&
            !activeTab.url.startsWith("about:") &&
            !activeTab.url.startsWith("echo:") && (
              <button
                onClick={toggleBookmark}
                className={cn(
                  "grid size-7 place-items-center rounded-full transition-colors",
                  bookmarked
                    ? "text-core hover:bg-core/10"
                    : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
                )}
                title={bookmarked ? ub.removeBookmark : ub.addBookmark}
              >
                <StarIcon
                  className={cn("size-3.5", bookmarked && "fill-current")}
                />
              </button>
            )}
        </div>
        {suggestionsOpen && addressSuggestions.length > 0 && (
          <AddressSuggestionsList
            suggestions={addressSuggestions}
            suggestionIndex={suggestionIndex}
            searchEngineName={preferredSearchEngine().name}
            onHoverIndex={setSuggestionIndex}
            onPick={goTo}
            onSubmit={submit}
            draft={draft}
          />
        )}
      </div>

      {window.echo?.isElectron && !activeTab?.private ? (
        <ExtensionToolbar
          webContentsId={webviewHandle?.getWebContentsId() ?? null}
          onManage={onOpenExtensions}
        />
      ) : null}

      {!window.echo?.isElectron && canUsePageActions ? (
        <button
          type="button"
          data-testid="browser-relay-trigger"
          onClick={toggleBrowserExtensionGuide}
          title={
            relayConnected
              ? chromeCopy.backendPreview.relayConnected
              : chromeCopy.backendPreview.relayDisconnected
          }
          aria-label={chromeCopy.backendPreview.relayStatusTitle}
          className={cn(
            "relative ml-1 grid size-8 shrink-0 place-items-center rounded-lg transition-colors hover:bg-foreground/5 hover:text-foreground",
            relayConnected ? "text-success" : "text-muted-foreground",
          )}
        >
          <PlugIcon className="size-4" />
          {relayConnected ? (
            <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-success" />
          ) : null}
        </button>
      ) : null}

      <div className="relative">
        <button
          ref={downloadsBtnRef}
          onClick={() => setDownloadsOpen((v) => !v)}
          className={cn(
            "relative ml-1 grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground",
            activeDownloadCount > 0 && "text-primary",
          )}
          title={ub.downloads}
          aria-label={ub.downloads}
        >
          <DownloadIcon className="size-4" />
          {activeDownloadCount > 0 && (
            <span className="absolute right-0.5 top-0.5 size-2 rounded-full bg-primary" />
          )}
        </button>
        {downloadsOpen && (
          <DownloadDropdown
            downloads={downloads}
            latestDownload={latestDownload}
            onClose={() => setDownloadsOpen(false)}
            anchorRef={downloadsBtnRef}
          />
        )}
      </div>

      <div className="relative">
        <button
          ref={historyBtnRef}
          onClick={() => setHistoryOpen((v) => !v)}
          className="hidden size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground lg:grid"
          title={ub.historyAndBookmarks}
        >
          <ClockIcon className="size-4" />
        </button>
        {historyOpen && (
          <HistoryDropdown
            history={history}
            bookmarks={bookmarks}
            onPick={goTo}
            onRemoveBookmark={removeBookmark}
            onClearHistory={clearHistory}
            onClose={() => setHistoryOpen(false)}
            anchorRef={historyBtnRef}
            onImportBookmarks={
              window.echo?.browser?.importBookmarks
                ? async (browser) => {
                    const result =
                      await window.echo!.browser.importBookmarks(browser);
                    if (!result.ok) {
                      toast.error(
                        result.error === "not-found"
                          ? `没有找到 ${browser === "chrome" ? "Chrome" : "Edge"} 的书签`
                          : result.error || "导入失败",
                      );
                      return;
                    }
                    const fresh = result.entries.filter(
                      (entry) => !isBookmarked(entry.url),
                    );
                    for (const entry of fresh) {
                      addBookmark({ url: entry.url, title: entry.title });
                    }
                    toast.success(`已导入 ${fresh.length} 个书签`);
                  }
                : undefined
            }
          />
        )}
      </div>

      <button
        onClick={toggleCopilot}
        className={cn(
          "relative ml-1 flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          state.copilotOpen
            ? "text-primary"
            : "text-muted-foreground hover:text-foreground",
        )}
        title={ub.aiAssistant}
        aria-pressed={state.copilotOpen}
      >
        <SparklesIcon className="size-3.5" />
        <span>AI</span>
        {assistantActiveSession && !state.copilotOpen ? (
          <span
            data-testid="browser-ai-active-dot"
            aria-label={chromeCopy.aiSessionActive}
            className="absolute right-1 top-1 size-1.5 rounded-full bg-primary"
          />
        ) : null}
      </button>

      <div className="relative">
        <button
          ref={actionsBtnRef}
          onClick={() => setActionsOpen((v) => !v)}
          className="ml-1 grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground sm:size-9"
          title={ub.moreActions}
          aria-label={ub.moreActions}
        >
          <MoreHorizontalIcon className="size-4" />
        </button>
        {actionsOpen && (
          <BrowserActionsMenu
            activeZoom={activeZoom}
            anchorRef={actionsBtnRef}
            canManageSiteData={canManageSiteData}
            canUsePageActions={canUsePageActions}
            canAttachScreenshot={
              Boolean(webviewHandle) && activeTab?.url !== BROWSER_HOME_URL
            }
            canGoHome={Boolean(activeTab && activeTab.url !== BROWSER_HOME_URL)}
            canCustomizeHome={activeTab?.url === BROWSER_HOME_URL}
            device={device}
            deviceLabelMap={deviceLabelMap}
            onClearSiteData={clearCurrentSiteData}
            onClose={() => setActionsOpen(false)}
            onAttachScreenshot={() => void attachScreenshotToNextComposer()}
            onDeviceChange={onDeviceChange}
            onFindInPage={findInPage}
            canPrint={Boolean(webviewHandle?.print) && canUsePageActions}
            onPrint={() => {
              setActionsOpen(false);
              webviewHandle
                ?.print?.()
                .catch((error: unknown) =>
                  toast.error(
                    error instanceof Error ? error.message : "打印失败",
                  ),
                );
            }}
            canRead={canUsePageActions}
            onReader={() => {
              setActionsOpen(false);
              openBrowserReader();
            }}
            onNewPrivateTab={
              window.echo?.isElectron
                ? () => {
                    setActionsOpen(false);
                    openTab(BROWSER_HOME_URL, { private: true });
                  }
                : undefined
            }
            showBookmarksBar={settings.showBookmarksBar}
            onToggleBookmarksBar={() =>
              updateSettings({ showBookmarksBar: !settings.showBookmarksBar })
            }
            onGoHome={goHome}
            onCustomizeHome={customizeHome}
            onOpenAppearance={openAppearanceDialog}
            onOpenExtensions={onOpenExtensions}
            onOpenDataCenter={() => {
              setActionsOpen(false);
              setDataCenterOpen(true);
            }}
            onReload={() => webviewHandle?.reload()}
            onZoomChange={applyZoom}
            siteDataStatus={siteDataStatus}
          />
        )}
      </div>
      {confirmDialog}
      <BrowserDataCenterDialog
        open={dataCenterOpen}
        onOpenChange={setDataCenterOpen}
        historyCount={history.length}
        downloadCount={downloads.length}
        currentOrigin={siteOrigin}
        webContentsId={webviewHandle?.getWebContentsId() ?? null}
        canClearCurrentSite={canManageSiteData}
        clearing={clearingBrowsingData}
        onClearCurrentSite={() => void clearCurrentSiteData()}
        onClearHistory={() => {
          clearHistory();
          toast.success("浏览历史已清空");
        }}
        onClearDownloads={() => {
          setDownloads([]);
          toast.success("下载记录已清空，文件仍保留在磁盘中");
        }}
        onClearAll={() => void clearAllBrowsingData()}
        PasswordNeverSitesComponent={PasswordNeverSites}
      />
    </div>
  );
}
