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

/** Persistent collapse/expand state for secondary workspace sidebars. */
export function useCollapsibleSidebar(
  storageKey: string,
  options?: { defaultOpen?: boolean; listenShortcut?: boolean },
) {
  const defaultOpen = options?.defaultOpen ?? true;
  const listenShortcut = options?.listenShortcut === true;
  const [open, setOpenState] = useState(() =>
    readStoredSidebarOpen(storageKey, defaultOpen),
  );

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      setOpenState(nextOpen);
      writeStoredSidebarOpen(storageKey, nextOpen);
    },
    [storageKey],
  );

  const toggle = useCallback(() => {
    setOpenState((previous) => {
      const next = !previous;
      writeStoredSidebarOpen(storageKey, next);
      return next;
    });
  }, [storageKey]);

  useEffect(() => {
    if (!listenShortcut) return;
    return eventBus.on("ui:toggle-sidebar", () => toggle());
  }, [listenShortcut, toggle]);

  return { open, setOpen, toggle };
}
