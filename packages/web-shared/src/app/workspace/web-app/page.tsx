import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CompassIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MessageSquarePlusIcon,
  PlugIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";

import {
  BROWSER_RELAY_STATUS_EVENT,
  toggleBrowserExtensionGuide,
} from "@/components/browser/browser-events";
import {
  BROWSER_OPEN_URL_REQUEST_EVENT,
  BROWSER_OPEN_URL_REQUEST_KEY,
  type BrowserOpenUrlRequest,
  type BrowserTab,
} from "@/components/browser/browser-store";
import {
  WebviewTab,
  type WebviewTabHandle,
} from "@/components/browser/webview-tab";
import { useI18n } from "@/core/i18n/hooks";
import { browserChromeCopy } from "@/core/i18n/locales/browser-chrome";
import { normalizeWebTabUrl } from "@/core/workspace/desktop-tabs";
import { BROWSER_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import { cn } from "@/lib/utils";

function safeWebUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export default function WorkspaceWebAppPage() {
  const { locale } = useI18n();
  const chromeCopy = browserChromeCopy(locale);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedUrl = safeWebUrl(searchParams.get("url"));
  const requestedTitle =
    searchParams.get("title")?.trim() || chromeCopy.webApp.defaultTitle;
  const handleRef = useRef<WebviewTabHandle | null>(null);

  const initialTab = useMemo<BrowserTab>(
    () => ({
      id: `workspace-web:${requestedUrl ?? "invalid"}`,
      url: requestedUrl ?? "about:blank",
      title: requestedTitle,
      isLoading: Boolean(requestedUrl),
      device: "desktop",
    }),
    [requestedTitle, requestedUrl],
  );
  const [tab, setTab] = useState(initialTab);
  const [addressDraft, setAddressDraft] = useState(initialTab.url);
  const [relayConnected, setRelayConnected] = useState(false);

  useEffect(() => {
    setTab(initialTab);
    setAddressDraft(initialTab.url);
  }, [initialTab]);

  useEffect(() => {
    setAddressDraft(tab.url);
  }, [tab.url]);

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

  if (!requestedUrl) {
    return (
      <div className="grid h-full min-h-[280px] place-items-center bg-background px-6 text-center">
        <div>
          <GlobeIcon className="mx-auto size-8 text-muted-foreground" />
          <div className="mt-3 text-sm font-semibold">
            {chromeCopy.webApp.invalidTitle}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {chromeCopy.webApp.invalidDesc}
          </div>
        </div>
      </div>
    );
  }

  const handleAddressSubmit = (event: FormEvent) => {
    event.preventDefault();
    const cleanUrl = normalizeWebTabUrl(addressDraft);
    if (!cleanUrl) {
      setAddressDraft(tab.url);
      return;
    }
    handleRef.current?.loadURL(cleanUrl);
    setTab((current) => ({ ...current, url: cleanUrl, isLoading: true }));
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("url", cleanUrl);
    setSearchParams(nextParams, { replace: true });
  };

  const openInAiBrowser = () => {
    const request: BrowserOpenUrlRequest = {
      url: tab.url,
      title: tab.title,
    };
    try {
      window.localStorage.setItem(
        BROWSER_OPEN_URL_REQUEST_KEY,
        JSON.stringify(request),
      );
    } catch {
      /* Storage restrictions fall back to event handoff. */
    }
    window.dispatchEvent(
      new CustomEvent<BrowserOpenUrlRequest>(BROWSER_OPEN_URL_REQUEST_EVENT, {
        detail: request,
      }),
    );
    void navigate(BROWSER_WORKSPACE_ROUTE);
  };

  const quoteInChat = () => {
    const prompt = chromeCopy.webApp.quotePrompt(tab.title, tab.url);
    void navigate(
      `/workspace/realtime/echo-assistant?agent=echo&prompt=${encodeURIComponent(prompt)}`,
    );
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background">
      <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border-subtle bg-background/96 px-3">
        <div className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <GlobeIcon className="size-4" />
        </div>
        <div className="hidden min-w-0 max-w-36 sm:block">
          <div className="truncate text-xs font-semibold">{tab.title}</div>
        </div>

        <button
          type="button"
          onClick={() => handleRef.current?.goBack()}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label={chromeCopy.webApp.back}
          title={chromeCopy.webApp.back}
        >
          <ArrowLeftIcon className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => handleRef.current?.goForward()}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label={chromeCopy.webApp.forward}
          title={chromeCopy.webApp.forward}
        >
          <ArrowRightIcon className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => handleRef.current?.reload()}
          className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label={chromeCopy.webApp.reload}
          title={chromeCopy.webApp.reload}
        >
          <RefreshCwIcon
            className={cn("size-4", tab.isLoading && "animate-spin")}
          />
        </button>

        <form
          onSubmit={handleAddressSubmit}
          className="flex min-w-0 flex-1 items-center"
        >
          <input
            type="text"
            data-testid="web-app-address-input"
            value={addressDraft}
            onChange={(event) => setAddressDraft(event.target.value)}
            placeholder={chromeCopy.webApp.addressPlaceholder}
            aria-label={chromeCopy.webApp.addressPlaceholder}
            spellCheck={false}
            autoComplete="off"
            className="h-8 w-full min-w-0 rounded-lg border border-transparent bg-muted/45 px-3 text-xs text-foreground outline-none transition-colors focus:border-primary/35 focus:bg-background"
          />
        </form>

        <button
          type="button"
          data-testid="web-app-open-in-browser"
          onClick={openInAiBrowser}
          className="hidden h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border-default bg-background px-2.5 text-xs font-medium text-foreground transition hover:bg-muted md:inline-flex"
          title={chromeCopy.webApp.openInAiBrowser}
        >
          <CompassIcon className="size-3.5 text-primary" />
          <span>{chromeCopy.webApp.openInAiBrowser}</span>
        </button>
        <button
          type="button"
          data-testid="web-app-quote-in-chat"
          onClick={quoteInChat}
          className="hidden h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border-default bg-background px-2.5 text-xs font-medium text-foreground transition hover:bg-muted sm:inline-flex"
          title={chromeCopy.webApp.quoteInChat}
        >
          <MessageSquarePlusIcon className="size-3.5 text-primary" />
          <span>{chromeCopy.webApp.quoteInChat}</span>
        </button>

        {!window.echo?.isElectron ? (
          <button
            type="button"
            data-testid="web-app-relay-trigger"
            onClick={toggleBrowserExtensionGuide}
            className={cn(
              "relative grid size-8 shrink-0 place-items-center rounded-lg transition hover:bg-muted hover:text-foreground",
              relayConnected ? "text-success" : "text-muted-foreground",
            )}
            aria-label={chromeCopy.backendPreview.relayStatusTitle}
            title={
              relayConnected
                ? chromeCopy.backendPreview.relayConnected
                : chromeCopy.backendPreview.relayDisconnected
            }
          >
            <PlugIcon className="size-4" />
            {relayConnected ? (
              <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-success" />
            ) : null}
          </button>
        ) : null}

        <a
          href={tab.url}
          target="_blank"
          rel="noreferrer"
          className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label={chromeCopy.webApp.openExternally}
          title={chromeCopy.webApp.openExternally}
        >
          <ExternalLinkIcon className="size-4" />
        </a>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <WebviewTab
          key={initialTab.id}
          ref={handleRef}
          tab={tab}
          active
          renderDevice="desktop"
          onPatch={(patch) => setTab((current) => ({ ...current, ...patch }))}
        />
      </div>
    </div>
  );
}
