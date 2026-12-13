import { useCallback, useEffect, useState } from "react";

import { eventBus } from "@/core/events";
import { swallow } from "@/core/utils/log";

function readStoredSidebarOpen(storageKey: string, defaultOpen: boolean): boolean {
  if (typeof window === "undefined") return defaultOpen;
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (saved === "true" || saved === "false") return saved === "true";
  } catch (error) {
    swallow(error, "storage");
  }
  return defaultOpen;
}

function writeStoredSidebarOpen(storageKey: string, open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, open ? "true" : "false");
  } catch (error) {
    swallow(error, "storage");
  }
}

function isViewportBelow(maxWidthPx?: number): boolean {
  if (!maxWidthPx || typeof window === "undefined") return false;
  return window.innerWidth < maxWidthPx;
}

/** Persistent collapse/expand state for secondary workspace sidebars. */
export function useCollapsibleSidebar(
  storageKey: string,
  options?: {
    defaultOpen?: boolean;
    listenShortcut?: boolean;
    collapseBelowPx?: number;
  },
) {
  const defaultOpen = options?.defaultOpen ?? true;
  const listenShortcut = options?.listenShortcut === true;
  const collapseBelowPx = options?.collapseBelowPx;
  const [isNarrow, setIsNarrow] = useState(() =>
    isViewportBelow(collapseBelowPx),
  );
  const [open, setOpenState] = useState(() =>
    isViewportBelow(collapseBelowPx)
      ? false
      : readStoredSidebarOpen(storageKey, defaultOpen),
  );

  useEffect(() => {
    if (!collapseBelowPx || typeof window === "undefined") return;
    const syncViewport = () => {
      const narrow = isViewportBelow(collapseBelowPx);
      setIsNarrow(narrow);
      setOpenState(
        narrow ? false : readStoredSidebarOpen(storageKey, defaultOpen),
      );
    };
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia(`(max-width: ${collapseBelowPx - 1}px)`)
        : null;
    media?.addEventListener?.("change", syncViewport);
    window.addEventListener("resize", syncViewport);
    return () => {
      media?.removeEventListener?.("change", syncViewport);
      window.removeEventListener("resize", syncViewport);
    };
  }, [collapseBelowPx, defaultOpen, storageKey]);

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      setOpenState(nextOpen);
      if (!isViewportBelow(collapseBelowPx)) {
        writeStoredSidebarOpen(storageKey, nextOpen);
      }
    },
    [collapseBelowPx, storageKey],
  );

  const toggle = useCallback(() => {
    setOpenState((previous) => {
      const next = !previous;
      if (!isViewportBelow(collapseBelowPx)) {
        writeStoredSidebarOpen(storageKey, next);
      }
      return next;
    });
  }, [collapseBelowPx, storageKey]);

  useEffect(() => {
    if (!listenShortcut) return;
    return eventBus.on("ui:toggle-sidebar", () => toggle());
  }, [listenShortcut, toggle]);

  return { open, setOpen, toggle, isNarrow };
}
