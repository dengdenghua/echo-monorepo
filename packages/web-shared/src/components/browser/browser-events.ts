/** Window events that open page tools owned by the browser page. */
export const BROWSER_FIND_EVENT = "echo:browser-find";
export const BROWSER_READER_EVENT = "echo:browser-reader";
export const BROWSER_ZOOM_EVENT = "echo:browser-zoom";
export const BROWSER_EXTENSION_GUIDE_EVENT = "echo:browser-extension-guide";
export const BROWSER_RELAY_STATUS_EVENT = "echo:browser-relay-status";

export type BrowserZoomAction = "in" | "out" | "reset";

export function openBrowserFind(): void {
  window.dispatchEvent(new Event(BROWSER_FIND_EVENT));
}

export function openBrowserReader(): void {
  window.dispatchEvent(new Event(BROWSER_READER_EVENT));
}

export function dispatchBrowserZoom(action: BrowserZoomAction): void {
  window.dispatchEvent(
    new CustomEvent<BrowserZoomAction>(BROWSER_ZOOM_EVENT, { detail: action }),
  );
}

export function toggleBrowserExtensionGuide(): void {
  window.dispatchEvent(new Event(BROWSER_EXTENSION_GUIDE_EVENT));
}

export function dispatchBrowserRelayConnected(connected: boolean): void {
  window.dispatchEvent(
    new CustomEvent<{ connected: boolean }>(BROWSER_RELAY_STATUS_EVENT, {
      detail: { connected },
    }),
  );
}
