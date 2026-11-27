import { useEffect } from "react";

import { swallow } from "@/core/utils/log";

import { dispatchBrowserZoom, openBrowserFind } from "./browser-events";
import { BROWSER_HOME_URL, type BrowserTab } from "./browser-store";
import type { WebviewTabHandle } from "./webview-tab";

interface ShortcutIpcPayload {
  key: string;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  control: boolean;
}

function isShortcutIpcPayload(value: unknown): value is ShortcutIpcPayload {
  if (!value || typeof value !== "object") return false;
  return (
    "key" in value &&
    typeof value.key === "string" &&
    "shift" in value &&
    typeof value.shift === "boolean" &&
    "alt" in value &&
    typeof value.alt === "boolean" &&
    "meta" in value &&
    typeof value.meta === "boolean" &&
    "control" in value &&
    typeof value.control === "boolean"
  );
}

/** Attaches window and Electron IPC browser keyboard shortcuts. */
export function useBrowserShortcuts({
  tabs,
  activeId,
  activeTab,
  activeHandle,
  showBookmarksBar,
  openTab,
  closeTab,
  restoreClosedTab,
  activateTab,
  updateShowBookmarksBar,
}: {
  tabs: readonly BrowserTab[];
  activeId: string | null;
  activeTab: BrowserTab | null;
  activeHandle: WebviewTabHandle | null;
  showBookmarksBar: boolean;
  openTab: (url?: string, patch?: Partial<BrowserTab>) => void;
  closeTab: (id: string) => void;
  restoreClosedTab: () => void;
  activateTab: (id: string) => void;
  updateShowBookmarksBar: (next: boolean) => void;
}): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const inEditable =
        e.target instanceof HTMLElement &&
        (e.target.tagName === "INPUT" ||
          e.target.tagName === "TEXTAREA" ||
          e.target.isContentEditable);

      if (e.key === "F5") {
        e.preventDefault();
        activeHandle?.reload();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !inEditable) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          activeHandle?.goBack();
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          activeHandle?.goForward();
          return;
        }
      }

      const isMac = navigator.userAgent.includes("Mac");
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod) return;
      const k = e.key.toLowerCase();

      if (k === "r" && !e.shiftKey) {
        e.preventDefault();
        activeHandle?.reload();
        return;
      }
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        dispatchBrowserZoom("in");
        return;
      }
      if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        dispatchBrowserZoom("out");
        return;
      }
      if (e.key === "0" && !e.shiftKey) {
        e.preventDefault();
        dispatchBrowserZoom("reset");
        return;
      }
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
        updateShowBookmarksBar(!showBookmarksBar);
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
      }
    };
    window.addEventListener("keydown", onKey);

    const offIpc = window.echo?.on("browser:keyboard-shortcut", (raw) => {
      if (!isShortcutIpcPayload(raw)) return;
      onKey(
        new KeyboardEvent("keydown", {
          key: raw.key,
          shiftKey: raw.shift,
          altKey: raw.alt,
          metaKey: raw.meta,
          ctrlKey: raw.control,
        }),
      );
    });

    return () => {
      window.removeEventListener("keydown", onKey);
      offIpc?.();
    };
  }, [
    openTab,
    closeTab,
    restoreClosedTab,
    activateTab,
    activeTab,
    activeHandle,
    showBookmarksBar,
    tabs,
    activeId,
    updateShowBookmarksBar,
  ]);
}
