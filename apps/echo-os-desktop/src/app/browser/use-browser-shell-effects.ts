import {
  BROWSER_HOME_URL,
  browserOpenUrlRequestStorageKey,
  BROWSER_OPEN_URL_ACK_EVENT,
  BROWSER_OPEN_URL_REQUEST_EVENT,
  type BrowserOpenUrlAck,
  type BrowserOpenUrlRequest,
  type BrowserSettings,
  type BrowserTab,
} from "@/components/browser/browser-store";
import { openBrowserFind } from "@/components/browser/browser-events";
import type { WebviewTabHandle } from "@/components/browser/webview-tab";
import { swallow } from "@/core/utils/log";
import { useCallback, useEffect } from "react";

export const isWindows = (): boolean =>
  typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");

export const inElectron = (): boolean =>
  typeof window !== "undefined" && !!window.echo?.isElectron;

const isBrowserDevice = (
  value: unknown,
): value is BrowserOpenUrlRequest["device"] =>
  value === "desktop" || value === "tablet" || value === "mobile";

export function useBrowserOpenUrlRequests(
  actor: string,
  openTab: (
    url?: string,
    opts?: {
      title?: string;
      private?: boolean;
      device?: BrowserTab["device"];
    },
  ) => void,
) {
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

  useEffect(() => {
    const openRequestedUrl = (event: Event) => {
      const request = (event as CustomEvent<BrowserOpenUrlRequest>).detail;
      if (!request?.url) return;
      try {
        localStorage.removeItem(browserOpenUrlRequestStorageKey(actor));
        openTab(request.url, {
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
  }, [acknowledgeOpenRequest, actor, openTab]);

  useEffect(() => {
    try {
      const rawRequest = localStorage.getItem(
        browserOpenUrlRequestStorageKey(actor),
      );
      if (!rawRequest) return;
      localStorage.removeItem(browserOpenUrlRequestStorageKey(actor));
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
          };
        }
      } catch {
        request = { url: rawRequest };
      }
      if (!request?.url) return;
      try {
        openTab(request.url, {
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
  }, [acknowledgeOpenRequest, actor, openTab]);
}

export function useBrowserVisitRecorder({
  activeTabUrl,
  activeTabLoading,
  activeTabPrivate,
  activeTabTitle,
  activeTabFavicon,
  recordVisit,
}: {
  activeTabUrl: string;
  activeTabLoading: boolean;
  activeTabPrivate: boolean;
  activeTabTitle: string;
  activeTabFavicon?: string;
  recordVisit: (entry: { url: string; title: string; favicon?: string }) => void;
}) {
  useEffect(() => {
    if (!activeTabUrl || activeTabLoading) return;
    // Private tabs leave no history.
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
}

export function useBrowserShortcuts({
  active,
  activeTab,
  activeHandle,
  tabs,
  activeId,
  showBookmarksBar,
  openTab,
  closeTab,
  restoreClosedTab,
  activateTab,
  updateSettings,
}: {
  active: boolean;
  activeTab: BrowserTab | null | undefined;
  activeHandle: WebviewTabHandle | null;
  tabs: BrowserTab[];
  activeId: string | null;
  showBookmarksBar: boolean;
  openTab: (
    url?: string,
    opts?: { private?: boolean },
  ) => void;
  closeTab: (id: string) => void;
  restoreClosedTab: () => void;
  activateTab: (id: string) => void;
  updateSettings: (patch: Partial<BrowserSettings>) => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A minimised or background desktop window keeps its tabs but not
      // the keyboard.
      if (!active) return;
      const isMac = navigator.userAgent.includes("Mac");
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();

      if (k === "f" && !e.shiftKey) {
        e.preventDefault();
        openBrowserFind();
        return;
      }
      if (k === "p" && !e.shiftKey) {
        e.preventDefault();
        void activeHandle?.print?.().catch(swallow);
        return;
      }
      if (k === "n" && e.shiftKey) {
        if (!window.echo?.isElectron) return;
        e.preventDefault();
        openTab(BROWSER_HOME_URL, { private: true });
        return;
      }
      if (k === "b" && e.shiftKey) {
        e.preventDefault();
        updateSettings({ showBookmarksBar: !showBookmarksBar });
        return;
      }

      if (k === "t" && !e.shiftKey) {
        e.preventDefault();
        openTab();
        return;
      }
      if (k === "t" && e.shiftKey) {
        e.preventDefault();
        restoreClosedTab();
        return;
      }
      if (k === "w" && !e.shiftKey) {
        e.preventDefault();
        if (activeTab) closeTab(activeTab.id);
        return;
      }
      if (k === "l") {
        e.preventDefault();
        // By attribute, not placeholder text: the placeholder is localized.
        const input = document.querySelector<HTMLInputElement>(
          "input[data-browser-address]",
        );
        input?.focus();
        input?.select();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const idx = tabs.findIndex((t) => t.id === activeId);
        const next = e.shiftKey
          ? (idx - 1 + tabs.length) % tabs.length
          : (idx + 1) % tabs.length;
        const tab = tabs[next];
        if (tab) activateTab(tab.id);
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        e.preventDefault();
        const n = parseInt(e.key, 10);
        const idx = n === 9 ? tabs.length - 1 : n - 1;
        const tab = tabs[idx];
        if (tab) activateTab(tab.id);
        return;
      }
    };
    window.addEventListener("keydown", onKey);

    const offIpc = window.echo?.on("browser:keyboard-shortcut", (...args) => {
      const p = args[0] as
        | {
            key: string;
            shift: boolean;
            alt: boolean;
            meta: boolean;
            control: boolean;
          }
        | undefined;
      if (!p) return;
      onKey(
        new KeyboardEvent("keydown", {
          key: p.key,
          shiftKey: p.shift,
          altKey: p.alt,
          metaKey: p.meta,
          ctrlKey: p.control,
        }),
      );
    });

    return () => {
      window.removeEventListener("keydown", onKey);
      offIpc?.();
    };
  }, [
    active,
    openTab,
    closeTab,
    restoreClosedTab,
    activateTab,
    activeTab,
    activeHandle,
    showBookmarksBar,
    tabs,
    activeId,
    updateSettings,
  ]);
}

export function useBrowserWindowsTitleBar(inWindow: boolean) {
  // A frameless Windows shell paints its own caption buttons over the tab
  // strip; match them to the theme. A desktop window has its own lights.
  useEffect(() => {
    if (inWindow || !isWindows() || !window.echo) return;
    const apply = () => {
      const root = document.documentElement;
      const bg = getComputedStyle(root).getPropertyValue("--background").trim();
      const fg = getComputedStyle(root).getPropertyValue("--foreground").trim();
      const toCss = (v: string) =>
        v.startsWith("#") || v.startsWith("rgb") ? v : `hsl(${v})`;
      void window
        .echo!.window.setTitleBarOverlay({
          color: toCss(bg) || "#f1f1f3",
          symbolColor: toCss(fg) || "#525252",
        })
        .catch((e) => {
          swallow(e);
        });
    };
    apply();
    const obs = new MutationObserver(apply);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => obs.disconnect();
  }, [inWindow]);
}
