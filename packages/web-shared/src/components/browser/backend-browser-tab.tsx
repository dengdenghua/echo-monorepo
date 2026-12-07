import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ForwardedRef,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import {
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  Loader2Icon,
  PlugIcon,
  RefreshCwIcon,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiGet, apiPost, EchoAPIError } from "@/core/api/request";
import { copyTextToClipboard } from "@/core/clipboard";
import { getBackendBaseURL } from "@/core/config";
import { useI18n } from "@/core/i18n/hooks";
import { browserChromeCopy } from "@/core/i18n/locales/browser-chrome";
import { swallow } from "@/core/utils/log";
import { cn } from "@/lib/utils";

import {
  BROWSER_EXTENSION_GUIDE_EVENT,
  dispatchBrowserRelayConnected,
} from "./browser-events";
import type { BrowserTab } from "./browser-store";
import {
  getRelayStatusRetryDelay,
  RELAY_STATUS_REFRESH_MS,
} from "./relay-polling";

/** Result of a find-in-page step: how many matches, which one is active. */
export interface FindInPageResult {
  matches: number;
  active: number;
}

export interface WebviewTabHandle {
  reload: () => void;
  goBack: () => void;
  goForward: () => void;
  loadURL: (url: string) => void;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  executeJS: (code: string) => Promise<unknown>;
  setZoomFactor?: (factor: number) => void;
  getWebContentsId: () => number | null;
  /** Stop loading (desktop app). */
  stop?: () => void;
  /** Find text; forward=false goes back. Resolves with the match count. */
  findInPage?: (
    text: string,
    options: { forward: boolean; findNext: boolean },
  ) => Promise<FindInPageResult | null>;
  stopFindInPage?: () => void;
  /** System print dialog (desktop app). */
  print?: () => Promise<void>;
  extractText: () => Promise<{
    url: string;
    title: string;
    text: string;
    truncated?: boolean;
    textLength?: number;
    pageAgent?: unknown;
  }>;
  capturePage: () => Promise<{
    dataUrl: string;
    width: number;
    height: number;
  }>;
  runAction: (
    action: string,
    params?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  setControlIndicator?: (
    mode: "idle" | "action" | "paused",
    detail?: Record<string, unknown>,
  ) => void;
}

interface BrowserRelayStatus {
  connected: boolean;
  extension_version?: string;
  active_tab?: {
    id?: number | string;
    url?: string;
    title?: string;
  } | null;
  manifest_exists?: boolean;
  pending_commands?: number;
}

export interface BackendScreenshotPayload {
  base64?: string;
  mime_type?: string;
  fallback?: boolean;
  width?: number;
  height?: number;
}

function sniffImageMime(base64: string): string {
  if (base64.startsWith("PHN2Zy") || base64.startsWith("PD94bW")) {
    return "image/svg+xml";
  }
  if (base64.startsWith("/9j/")) return "image/jpeg";
  if (base64.startsWith("UklGR")) return "image/webp";
  if (base64.startsWith("R0lGOD")) return "image/gif";
  return "image/png";
}

/** Builds a valid `data:` URL honoring `mime_type` or base64 payload signatures. */
export function screenshotDataUrl(payload: BackendScreenshotPayload): string {
  const raw = typeof payload.base64 === "string" ? payload.base64.trim() : "";
  if (!raw) return "";
  if (raw.startsWith("data:")) return raw;
  const mime =
    typeof payload.mime_type === "string" && payload.mime_type.trim()
      ? payload.mime_type.trim()
      : sniffImageMime(raw);
  return `data:${mime};base64,${raw}`;
}

/** True when the screenshot payload represents the compatibility SVG placeholder. */
export function isFallbackScreenshot(
  payload: BackendScreenshotPayload,
): boolean {
  if (payload.fallback === true) return true;
  if (
    typeof payload.mime_type === "string" &&
    payload.mime_type.toLowerCase().includes("svg")
  ) {
    return true;
  }
  const raw = typeof payload.base64 === "string" ? payload.base64.trim() : "";
  return (
    raw.startsWith("data:image/svg+xml") ||
    raw.startsWith("PHN2Zy") ||
    raw.startsWith("PD94bW")
  );
}

const PASSTHROUGH_KEYS = new Set([
  "Enter",
  "Backspace",
  "Delete",
  "Tab",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

function canOpenExternalHttp(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

export function BackendBrowserTab({
  tab,
  active,
  onPatch,
  imperativeRef,
}: {
  tab: BrowserTab;
  active: boolean;
  onPatch: (patch: Partial<BrowserTab>) => void;
  imperativeRef: ForwardedRef<WebviewTabHandle>;
}) {
  const sessionId = `browser-page:${tab.id}`;
  const { t, locale } = useI18n();
  const wt = t.browser.webviewTab;
  const chromeCopy = browserChromeCopy(locale);

  const [screenshot, setScreenshot] = useState("");
  const [isFallback, setIsFallback] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extensionHint, setExtensionHint] = useState("");
  const [extensionPath, setExtensionPath] = useState("");
  const [extensionGuideOpen, setExtensionGuideOpen] = useState(false);
  const [relayStatus, setRelayStatus] = useState<BrowserRelayStatus | null>(
    null,
  );

  const bookmarkletHref = `javascript:(()=>{const s=document.createElement("script");s.src=${JSON.stringify(
    `${getBackendBaseURL()}/api/browser/relay/bookmarklet.js?app=`,
  )}+encodeURIComponent(location.origin)+"&t="+Date.now();document.documentElement.appendChild(s);})()`;

  const relayRequest = useRef<Promise<BrowserRelayStatus> | null>(null);
  const readRelayStatus = () =>
    (relayRequest.current ??= (
      apiGet("/api/browser/relay/status") as Promise<BrowserRelayStatus>
    ).finally(() => {
      relayRequest.current = null;
    }));

  const refreshRelayStatus = () =>
    readRelayStatus().then((status) => {
      setRelayStatus(status);
      if (active) {
        dispatchBrowserRelayConnected(Boolean(status.connected));
      }
      return status;
    });

  useEffect(() => {
    if (!active) return;
    dispatchBrowserRelayConnected(Boolean(relayStatus?.connected));
    const onToggleGuide = () => setExtensionGuideOpen((prev) => !prev);
    window.addEventListener(BROWSER_EXTENSION_GUIDE_EVENT, onToggleGuide);
    return () => {
      window.removeEventListener(BROWSER_EXTENSION_GUIDE_EVENT, onToggleGuide);
    };
  }, [active, relayStatus?.connected]);

  const openExtensionFolder = async () => {
    try {
      const data = (await apiPost("/api/browser/open-extension-folder")) as {
        opened: boolean;
        path: string;
      };
      setExtensionPath(data.path);
      setExtensionHint(wt.pluginDirectoryOpened(data.path));
      setExtensionGuideOpen(true);
    } catch (e) {
      swallow(e);
      setExtensionHint(e instanceof Error ? e.message : String(e));
    }
  };

  const copyExtensionPath = async () => {
    if (!extensionPath) {
      await openExtensionFolder();
      return;
    }
    try {
      await copyTextToClipboard(extensionPath);
      setExtensionHint(wt.pluginPathCopied);
    } catch (e) {
      swallow(e);
      setExtensionHint(extensionPath);
    }
  };

  const copyBookmarklet = async () => {
    try {
      await copyTextToClipboard(bookmarkletHref);
      setExtensionHint(wt.bookmarkletCopied);
    } catch (e) {
      swallow(e);
      setExtensionHint(bookmarkletHref);
    }
  };

  const relayCommand = async (
    action: string,
    params: Record<string, unknown> = {},
  ) =>
    apiPost("/api/browser/relay/command", {
      body: { action, timeout_seconds: 12, ...params },
    }) as Promise<Record<string, unknown>>;

  const preferRelay = async () => {
    const status = relayStatus?.connected
      ? relayStatus
      : await refreshRelayStatus();
    return Boolean(status.connected);
  };

  const refreshScreenshot = async () => {
    if (await preferRelay()) {
      const shot = await relayCommand("screenshot");
      if (typeof shot.dataUrl === "string" && shot.dataUrl) {
        const payload = { base64: shot.dataUrl };
        setIsFallback(isFallbackScreenshot(payload));
        setScreenshot(screenshotDataUrl(payload));
        return;
      }
    }
    const shot = (await apiGet("/api/browser/screenshot/base64", {
      query: { session_id: sessionId },
    })) as BackendScreenshotPayload;
    setIsFallback(isFallbackScreenshot(shot));
    setScreenshot(screenshotDataUrl(shot));
  };

  const launch = async () => {
    await apiPost("/api/browser/launch", {
      body: { session_id: sessionId, headless: false },
    });
  };

  const navigate = async (url: string) => {
    setLoading(true);
    setError(null);
    onPatch({ isLoading: true });
    try {
      if (await preferRelay()) {
        const info = await relayCommand("navigate", { url });
        const nextUrl = typeof info.url === "string" ? info.url : url;
        const nextTitle = typeof info.title === "string" ? info.title : nextUrl;
        onPatch({ url: nextUrl, title: nextTitle, isLoading: false });
        await refreshScreenshot();
        return;
      }
      await launch();
      const info = (await apiPost("/api/browser/navigate", {
        body: { session_id: sessionId, url },
      })) as { url: string; title: string };
      onPatch({ url: info.url, title: info.title, isLoading: false });
      await refreshScreenshot();
    } catch (e) {
      swallow(e);
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      onPatch({ isLoading: false });
    } finally {
      setLoading(false);
    }
  };

  const runAction = async (
    action: string,
    params: Record<string, unknown> = {},
  ) => {
    if (await preferRelay()) {
      const data = await relayCommand(action, params);
      const nextUrl = typeof data.url === "string" ? data.url : undefined;
      const nextTitle = typeof data.title === "string" ? data.title : undefined;
      if (nextUrl || nextTitle) {
        onPatch({
          ...(nextUrl ? { url: nextUrl } : {}),
          ...(nextTitle ? { title: nextTitle } : {}),
        });
      }
      await refreshScreenshot().catch((e) => {
        swallow(e);
      });
      return data;
    }
    await launch();
    const data = (await apiPost("/api/browser/action", {
      body: { session_id: sessionId, action, ...params },
    })) as Record<string, unknown>;
    const nextUrl = typeof data.url === "string" ? data.url : undefined;
    const nextTitle = typeof data.title === "string" ? data.title : undefined;
    if (nextUrl || nextTitle) {
      onPatch({
        ...(nextUrl ? { url: nextUrl } : {}),
        ...(nextTitle ? { title: nextTitle } : {}),
      });
    }
    await refreshScreenshot().catch((e) => {
      swallow(e);
    });
    return data;
  };

  const sinkRef = useRef<HTMLTextAreaElement | null>(null);
  const typedRef = useRef("");
  const typeTimerRef = useRef<number | null>(null);
  const interactive =
    Boolean(screenshot) && !isFallback && !relayStatus?.connected;

  const forwardAction = async (
    action: string,
    params: Record<string, unknown>,
  ) => {
    try {
      await runAction(action, params);
      window.setTimeout(() => {
        void runAction("page_info").catch(swallow);
      }, 1500);
    } catch (e) {
      swallow(e);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const pagePoint = (event: MouseEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    const rect = image.getBoundingClientRect();
    if (!rect.width || !image.naturalWidth) return null;
    const scale = image.naturalWidth / rect.width;
    return {
      x: Math.round((event.clientX - rect.left) * scale),
      y: Math.round((event.clientY - rect.top) * scale),
    };
  };

  const flushTyped = () => {
    if (typeTimerRef.current) window.clearTimeout(typeTimerRef.current);
    typeTimerRef.current = null;
    const text = typedRef.current;
    typedRef.current = "";
    if (text) void forwardAction("keyboard_type", { text });
  };

  const queueTyped = (text: string) => {
    if (!text) return;
    typedRef.current += text;
    if (typeTimerRef.current) window.clearTimeout(typeTimerRef.current);
    typeTimerRef.current = window.setTimeout(flushTyped, 300);
  };

  const takeSinkText = (field: HTMLTextAreaElement) => {
    const text = field.value;
    field.value = "";
    queueTyped(text);
  };

  const onSinkKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (!PASSTHROUGH_KEYS.has(event.key)) return;
    event.preventDefault();
    flushTyped();
    void forwardAction("press", { key: event.key });
  };

  useImperativeHandle(
    imperativeRef,
    () => ({
      reload: () => void runAction("reload"),
      goBack: () => void runAction("back"),
      goForward: () => void runAction("forward"),
      loadURL: (url) => void navigate(url),
      canGoBack: () => true,
      canGoForward: () => true,
      executeJS: async () => undefined,
      setZoomFactor: () => undefined,
      getWebContentsId: () => null,
      extractText: async () => {
        if (await preferRelay()) {
          const data = await relayCommand("extract");
          return {
            url: typeof data.url === "string" ? data.url : "",
            title: typeof data.title === "string" ? data.title : "",
            text: typeof data.text === "string" ? data.text : "",
            truncated: Boolean(data.truncated),
            textLength:
              typeof data.textLength === "number" ? data.textLength : undefined,
            pageAgent: data.pageAgent,
          };
        }
        await launch();
        return apiGet("/api/browser/extract-text", {
          query: { session_id: sessionId },
        }) as Promise<{
          url: string;
          title: string;
          text: string;
          truncated?: boolean;
          textLength?: number;
        }>;
      },
      findInPage: async (text, { forward }) => {
        if (relayStatus?.connected) return null;
        const data = await runAction("find_in_page", {
          text,
          backwards: !forward,
        });
        const matches = typeof data.matches === "number" ? data.matches : 0;
        return { matches, active: matches > 0 ? -1 : 0 };
      },
      capturePage: async () => {
        if (await preferRelay()) {
          const shot = await relayCommand("screenshot");
          const dataUrl =
            typeof shot.dataUrl === "string"
              ? screenshotDataUrl({ base64: shot.dataUrl })
              : "";
          if (dataUrl) {
            setIsFallback(false);
            setScreenshot(dataUrl);
            return { dataUrl, width: 0, height: 0 };
          }
        }
        await launch();
        const shot = (await apiGet("/api/browser/screenshot/base64", {
          query: { session_id: sessionId },
        })) as BackendScreenshotPayload;
        const dataUrl = screenshotDataUrl(shot);
        setIsFallback(isFallbackScreenshot(shot));
        setScreenshot(dataUrl);
        return {
          dataUrl,
          width: typeof shot.width === "number" ? shot.width : 0,
          height: typeof shot.height === "number" ? shot.height : 0,
        };
      },
      runAction,
      setControlIndicator: () => undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- imperative handle exposes local async helpers that depend on session/tab state; stabilizing them all would require extensive restructuring
    [sessionId, tab.url, relayStatus?.connected],
  );

  useEffect(() => {
    if (!active) return;
    void navigate(tab.url);
    // The tab URL is the source of truth; URL-bar navigation updates it.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- navigate is a local async helper tied to this tab instance; active/tab.id are the intended triggers
  }, [active, tab.id]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: number | undefined;
    let consecutiveFailures = 0;

    const schedule = (delay: number) => {
      if (cancelled) return;
      timer = window.setTimeout(() => void tick(), delay);
    };

    const tick = async () => {
      try {
        const status = await readRelayStatus();
        if (!cancelled) {
          consecutiveFailures = 0;
          setRelayStatus(status);
          dispatchBrowserRelayConnected(Boolean(status.connected));
          schedule(RELAY_STATUS_REFRESH_MS);
        }
      } catch (e) {
        swallow(e);
        if (!cancelled) {
          consecutiveFailures += 1;
          setRelayStatus(null);
          dispatchBrowserRelayConnected(false);
          const status = e instanceof EchoAPIError ? e.status : null;
          schedule(getRelayStatusRetryDelay(status, consecutiveFailures));
        }
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [active]);

  return (
    <div
      style={
        active
          ? { display: "flex", width: "100%", height: "100%" }
          : {
              display: "flex",
              position: "absolute",
              width: 0,
              height: 0,
              visibility: "hidden",
              pointerEvents: "none",
            }
      }
      className="relative flex-col overflow-auto bg-muted/20 focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary/30"
    >
      {interactive ? (
        <textarea
          ref={sinkRef}
          aria-label={wt.pageInteractiveHint}
          className="pointer-events-none absolute left-0 top-0 size-px resize-none opacity-0"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onKeyDown={onSinkKeyDown}
          onInput={(event) => {
            if (
              "isComposing" in event.nativeEvent &&
              event.nativeEvent.isComposing
            ) {
              return;
            }
            takeSinkText(event.currentTarget);
          }}
          onCompositionEnd={(event) => takeSinkText(event.currentTarget)}
        />
      ) : null}

      <Dialog open={extensionGuideOpen} onOpenChange={setExtensionGuideOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <PlugIcon className="size-4 text-primary" />
              {wt.extPluginTitle}
            </DialogTitle>
            <DialogDescription className="text-xs leading-5">
              {wt.extPluginDesc}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border bg-primary/5 p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-foreground">
                    {wt.dragToBookmarks}
                  </div>
                  <div className="mt-1 text-mini leading-4 text-muted-foreground">
                    {wt.dragToBookmarksDesc}
                  </div>
                </div>
                <a
                  href={bookmarkletHref}
                  draggable
                  onClick={(event) => event.preventDefault()}
                  className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground shadow-[var(--shadow-xs)] hover:bg-primary/90"
                  title={wt.dragToBookmarksTitle}
                >
                  ECHO AI
                </a>
              </div>
            </div>
            <div className="grid gap-2">
              <div className="rounded-xl bg-muted/55 px-3 py-2">
                {wt.step1Temporary}
              </div>
              <div className="rounded-xl bg-muted/55 px-3 py-2">
                {wt.step2LongTerm}
              </div>
              <div className="rounded-xl bg-muted/55 px-3 py-2">
                {wt.step3LoadExtension}
              </div>
            </div>
            {extensionPath ? (
              <div className="rounded-xl border bg-muted/25 px-3 py-2">
                <div className="text-mini text-muted-foreground">
                  {wt.pluginDirectory}
                </div>
                <div className="mt-1 break-all font-mono text-mini text-foreground">
                  {extensionPath}
                </div>
              </div>
            ) : null}
            {extensionHint ? (
              <div className="rounded-lg border bg-muted/30 px-3 py-2 text-mini text-muted-foreground">
                {extensionHint}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={copyBookmarklet}
                className="flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <CopyIcon className="size-3.5" />
                {wt.copyBookmarklet}
              </button>
              <button
                type="button"
                onClick={copyExtensionPath}
                className="h-8 rounded-full border px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {wt.copyPath}
              </button>
              <button
                type="button"
                onClick={openExtensionFolder}
                className="h-8 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                {wt.openPluginDirectory}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {isFallback ? (
        <div
          data-testid="backend-browser-fallback-card"
          className="flex h-full flex-col items-center justify-center p-6"
        >
          <div className="w-full max-w-md rounded-2xl border border-border-default bg-background/95 p-6 text-center shadow-[var(--shadow-sm)]">
            <div className="mx-auto grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
              <GlobeIcon className="size-5" />
            </div>
            <div className="mt-3 truncate text-sm font-semibold text-foreground">
              {tab.title || tab.url}
            </div>
            <div className="mt-1 truncate text-xs text-muted-foreground">
              {tab.url}
            </div>
            <div className="mt-3 text-xs font-medium text-foreground">
              {chromeCopy.backendPreview.fallbackTitle}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {chromeCopy.backendPreview.fallbackDesc}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void navigate(tab.url)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
              >
                <RefreshCwIcon className="size-3.5" />
                {chromeCopy.backendPreview.retryConnect}
              </button>
              {canOpenExternalHttp(tab.url) ? (
                <a
                  href={tab.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-background px-3 text-xs font-medium text-foreground hover:bg-muted"
                >
                  <ExternalLinkIcon className="size-3.5" />
                  {chromeCopy.backendPreview.openExternalBrowser}
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => setExtensionGuideOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-background px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <PlugIcon className="size-3.5" />
                {chromeCopy.backendPreview.connectExtension}
              </button>
            </div>
          </div>
        </div>
      ) : screenshot ? (
        <img
          src={screenshot}
          alt={tab.title || tab.url}
          className={cn(
            "w-full object-contain",
            interactive && "cursor-pointer",
          )}
          draggable={false}
          onMouseDown={() => {
            if (interactive) sinkRef.current?.focus({ preventScroll: true });
          }}
          onClick={(event) => {
            if (!interactive) return void refreshScreenshot();
            const point = pagePoint(event);
            if (point) void forwardAction("click_page_at", point);
          }}
          onDoubleClick={(event) => {
            if (!interactive) return;
            const point = pagePoint(event);
            if (point) void forwardAction("double_click_page_at", point);
          }}
        />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
          {loading ? (
            <Loader2Icon
              className="mb-1 size-5 animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          ) : null}
          <div className="text-sm font-medium">{wt.connectingPlugin}</div>
          <div className="max-w-sm text-xs leading-relaxed text-muted-foreground">
            {wt.connectingPluginDesc}
          </div>
        </div>
      )}

      {loading && screenshot ? (
        <div
          role="progressbar"
          aria-label={wt.connectingPlugin}
          className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-primary/70"
        />
      ) : null}
      {error ? (
        <div className="absolute left-3 right-3 top-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : null}
    </div>
  );
}
