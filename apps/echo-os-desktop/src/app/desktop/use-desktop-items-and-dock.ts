import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  toast,
} from "sonner";
import {
  useDesktopOrganizer,
} from "./organizer-result";
import {
  useDebounce,
} from "@/hooks";
import type {
  NativeDesktopItem,
  NativeWindow,
} from "@/types/electron";
import {
  playSystemSound,
} from "@/appliance/desktop-audio-feedback";
import {
  type DesktopCategory,
  ARCHIVE_FOLDER_MAP,
  IS_NATIVE_DESKTOP,
  getDesktopItemCategory,
  groupDesktopItems,
} from "@/app/desktop/desktop-catalog";
import type { DesktopCoreState } from "@/app/desktop/use-desktop-core";
import type { DesktopWindowsState } from "@/app/desktop/use-desktop-windows";
import type { DesktopAppsAndApprovalsState } from "@/app/desktop/use-desktop-apps-and-approvals";

export function useDesktopItemsAndDock(
  core: DesktopCoreState,
  wins: DesktopWindowsState,
  apps: DesktopAppsAndApprovalsState,
) {
  const {
    applianceAuthed,
    authLoading,
    closeTransient,
    cycleWallpaperAppearance,
    desktopDrawerOpen,
    desktopMode,
    launchpadOpen,
    lockScreen,
    missionControlOpen,
    setDesktopDrawerOpen,
    setMissionControlOpen,
    setOverlay,
    spotlightOpen,
    trashEntries,
  } = core;
  const {
    fileManagerOpen,
    fileOpenTrash,
    minimized,
    openSpotlight,
    setFileManagerOpen,
    setFileOpenTrash,
    windows,
  } = wins;
  const [desktopMenu, setDesktopMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const [nativeWindowMenu, setNativeWindowMenu] = useState<{
    x: number;
    y: number;
    appName: string;
    window: NativeWindow;
  } | null>(null);

  const [nativeDesktopItems, setNativeDesktopItems] = useState<
    NativeDesktopItem[]
  >([]);

  const [desktopCategory, setDesktopCategory] =
    useState<DesktopCategory["key"]>("all");

  const [desktopSearch, setDesktopSearch] = useState("");

  const organizerEnabled = true;

  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);

  const [loadingItems, setLoadingItems] = useState(false);

  const [itemsError, setItemsError] = useState<string | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: NativeDesktopItem;
  } | null>(null);

  const drawerRef = useRef<HTMLDivElement>(null);

  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const mousePassthroughRef = useRef(false);

  const debouncedSearch = useDebounce(desktopSearch, 200);

  const [trashMenu, setTrashMenu] = useState<{ x: number; y: number } | null>(
    null,
  );

  const [dockHover, setDockHover] = useState(false);

  const dockHideTimerRef = useRef<number | null>(null);

  const dockContainerRef = useRef<HTMLDivElement>(null);

  const revealDock = useCallback(() => {
    if (dockHideTimerRef.current !== null) {
      window.clearTimeout(dockHideTimerRef.current);
      dockHideTimerRef.current = null;
    }
    setDockHover(true);
  }, []);

  const scheduleHideDock = useCallback(() => {
    if (dockHideTimerRef.current !== null) {
      window.clearTimeout(dockHideTimerRef.current);
    }
    dockHideTimerRef.current = window.setTimeout(() => {
      dockHideTimerRef.current = null;
      setDockHover(false);
    }, 280);
  }, []);

  useEffect(() => {
    return () => {
      if (dockHideTimerRef.current !== null) {
        window.clearTimeout(dockHideTimerRef.current);
      }
    };
  }, []);

  const dockRevealed =
    dockHover ||
    launchpadOpen ||
    trashMenu !== null ||
    nativeWindowMenu !== null;

  useLayoutEffect(() => {
    const nav =
      dockContainerRef.current?.querySelector<HTMLElement>(".mac-dock");
    if (!nav) return;
    if (dockRevealed) {
      nav.dataset.dockRevealed = "true";
    } else {
      delete nav.dataset.dockRevealed;
    }
  }, [applianceAuthed, authLoading, dockRevealed]);

  useEffect(() => {
    if (!fileOpenTrash || !fileManagerOpen) return;
    const timer = window.setTimeout(() => setFileOpenTrash(false), 0);
    return () => window.clearTimeout(timer);
  }, [fileManagerOpen, fileOpenTrash]);

  const handleOpenTrash = useCallback(() => {
    setFileOpenTrash(true);
    setFileManagerOpen(true);
    playSystemSound("pop");
  }, [setFileManagerOpen]);

  const handleEmptyTrash = useCallback(() => {
    if (trashEntries.length === 0) {
      toast.info("废纸篓已是空的");
      return;
    }
    setFileOpenTrash(true);
    setFileManagerOpen(true);
  }, [setFileManagerOpen, trashEntries.length]);

  const handleDesktopWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest("[data-desktop-interactive]"))
        return;
      if (e.ctrlKey) {
        if (e.deltaY < -12 && !missionControlOpen) {
          setMissionControlOpen(true);
          playSystemSound("whoosh");
        } else if (e.deltaY > 12 && missionControlOpen) {
          setMissionControlOpen(false);
          playSystemSound("whoosh");
        }
      }
    },
    [missionControlOpen],
  );

  useEffect(() => {
    const onSystemShortcut = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        document.querySelector(
          '[role="dialog"][data-state="open"], [aria-modal="true"]',
        )
      )
        return;
      if ((event.metaKey || event.ctrlKey) && event.code === "Space") {
        event.preventDefault();
        if (spotlightOpen) setOverlay("spotlight", false);
        else openSpotlight();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.code === "KeyK"
      ) {
        event.preventDefault();
        if (spotlightOpen) {
          setOverlay("spotlight", false);
          return;
        }
        const hasCoveringWindow =
          desktopMode === "workspace" &&
          windows.some((win) => !minimized.has(win.id));
        const intentInput = document.querySelector<HTMLElement>(
          '[data-testid="desktop-intent-input"]',
        );
        if (
          !hasCoveringWindow &&
          intentInput &&
          document.activeElement !== intentInput
        ) {
          intentInput.focus();
          return;
        }
        openSpotlight();
        return;
      }
      if (
        event.ctrlKey &&
        (event.metaKey || event.altKey) &&
        event.code === "KeyQ"
      ) {
        event.preventDefault();
        void lockScreen();
        return;
      }
      if (event.key === "F3" || (event.ctrlKey && event.key === "ArrowUp")) {
        event.preventDefault();
        setMissionControlOpen((prev) => !prev);
        return;
      }
      if (event.key !== "Escape") return;
      setMissionControlOpen(false);
      closeTransient();
    };
    window.addEventListener("keydown", onSystemShortcut);
    return () => window.removeEventListener("keydown", onSystemShortcut);
  }, [
    spotlightOpen,
    desktopMode,
    windows,
    minimized,
    lockScreen,
    openSpotlight,
    setOverlay,
    closeTransient,
  ]);

  useEffect(() => {
    if (!organizerEnabled) return;
    const off = window.echo?.on?.("desktop:organize-now", () => {
      setDesktopCategory("all");
      setDesktopSearch("");
      setDesktopDrawerOpen(true);
    });
    return () => off?.();
  }, [organizerEnabled]);

  useEffect(() => {
    // 寄生模式专属:透明叠加真实桌面。原生 OS 桌面不透明,跳过。
    if (IS_NATIVE_DESKTOP || !organizerEnabled) return;
    document.documentElement.classList.add("desktop-overlay");
    return () => {
      document.documentElement.classList.remove("desktop-overlay");
      void window.echo?.window?.setMousePassthrough?.(false);
    };
  }, [organizerEnabled]);

  useEffect(() => {
    // 寄生模式专属:空白处鼠标穿透到真实桌面。原生 OS 桌面不需要。
    if (IS_NATIVE_DESKTOP || !organizerEnabled) return;
    if (!window.echo?.window?.setMousePassthrough) return;

    const setPassthrough = (enabled: boolean) => {
      if (mousePassthroughRef.current === enabled) return;
      mousePassthroughRef.current = enabled;
      void window.echo?.window?.setMousePassthrough?.(enabled).catch(() => {
        mousePassthroughRef.current = !enabled;
      });
    };

    if (desktopDrawerOpen) {
      setPassthrough(false);
      return;
    }

    const onPointerMove = (event: PointerEvent) => {
      const target = event.target;
      const overInteractive =
        target instanceof Element &&
        !!target.closest("[data-desktop-interactive]");
      setPassthrough(!overInteractive);
    };

    const onPointerLeave = () => setPassthrough(true);

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerleave", onPointerLeave, true);
    setPassthrough(true);

    return () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerleave", onPointerLeave, true);
      setPassthrough(false);
    };
  }, [desktopDrawerOpen, organizerEnabled]);

  useEffect(() => {
    if (!organizerEnabled) return;
    let alive = true;
    if (!window.echo?.desktop) return;
    setLoadingItems(true);
    setItemsError(null);
    window.echo.desktop
      .listItems()
      .then((result) => {
        if (!alive) return;
        setLoadingItems(false);
        if (!result.ok) {
          setItemsError(result.error || "读取桌面文件失败");
          setNativeDesktopItems([]);
          return;
        }
        setNativeDesktopItems(result.items);
      })
      .catch((e) => {
        if (!alive) return;
        setLoadingItems(false);
        setItemsError(e instanceof Error ? e.message : "读取桌面文件失败");
        setNativeDesktopItems([]);
      });
    return () => {
      alive = false;
    };
  }, [organizerEnabled]);

  useEffect(() => {
    if (!desktopDrawerOpen) return;
    const timer = setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 100);
    return () => clearTimeout(timer);
  }, [desktopDrawerOpen]);

  useEffect(() => {
    if (!desktopDrawerOpen) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setDesktopDrawerOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [desktopDrawerOpen]);

  useEffect(() => {
    const closeMenus = () => {
      setContextMenu(null);
      setDesktopMenu(null);
      setNativeWindowMenu(null);
      setTrashMenu(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeMenus();
    };
    document.addEventListener("click", closeMenus);
    // Capture phase: a new right-click closes the open menu before the
    // target's own onContextMenu opens its menu, so two never stack.
    document.addEventListener("contextmenu", closeMenus, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", closeMenus);
      document.removeEventListener("contextmenu", closeMenus, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const cycleWallpaper = () => {
    cycleWallpaperAppearance();
    setDesktopMenu(null);
  };

  const filteredDesktopItems = useMemo(() => {
    const search = debouncedSearch.trim().toLowerCase();
    return nativeDesktopItems.filter((item) => {
      const matchesCategory =
        desktopCategory === "all" ||
        getDesktopItemCategory(item) === desktopCategory;
      if (!matchesCategory) return false;
      if (!search) return true;
      return `${item.name} ${item.subtitle} ${item.extension}`
        .toLowerCase()
        .includes(search);
    });
  }, [desktopCategory, debouncedSearch, nativeDesktopItems]);

  const groupedDesktopItems = useMemo(
    () => groupDesktopItems(filteredDesktopItems),
    [filteredDesktopItems],
  );

  const openDesktopFile = (item: NativeDesktopItem) => {
    void window.echo?.desktop?.openItem(item.path);
  };

  const refreshDesktopItems = () => {
    if (!window.echo?.desktop) return;
    setLoadingItems(true);
    setItemsError(null);
    window.echo.desktop
      .listItems()
      .then((result) => {
        setLoadingItems(false);
        if (result.ok) {
          setNativeDesktopItems(result.items);
        } else {
          setItemsError(result.error || "刷新失败");
        }
      })
      .catch((e) => {
        setLoadingItems(false);
        setItemsError(e instanceof Error ? e.message : "刷新失败");
      });
  };

  const organizer = useDesktopOrganizer(refreshDesktopItems);

  const archiving = organizer.busy === "move";

  const undoing = organizer.busy === "undo";

  const archiveDesktopFile = (srcPath: string, folderName: string) =>
    organizer.run(
      "move",
      async () => {
        const desktop = window.echo?.desktop;
        if (!desktop?.moveItem)
          return { ok: false, failed: 1, error: "桌面整理服务不可用" };
        const listing = await desktop.listItems();
        if (!listing.ok || !listing.desktopPath) {
          return {
            ok: false,
            failed: 1,
            error: "无法读取桌面位置，未执行移动",
          };
        }
        const separator = listing.desktopPath.includes("\\") ? "\\" : "/";
        const destDir =
          listing.desktopPath.replace(/[\\/]$/, "") + separator + folderName;
        return desktop.moveItem(srcPath, destDir);
      },
      true,
    );

  const handleAutoArchive = async () => {
    if (!window.echo?.desktop?.moveItemsBatch) return;
    const fileItems = nativeDesktopItems.filter(
      (item) => item.kind === "file" && getDesktopItemCategory(item) !== "app",
    );
    if (fileItems.length === 0) {
      toast.info("桌面上没有可整理的文件");
      return;
    }
    const batch = fileItems.map((item) => ({
      srcPath: item.path,
      category: getDesktopItemCategory(item),
    }));
    const desktop = window.echo.desktop;
    await organizer.run("move", () => desktop.moveItemsBatch(batch));
  };

  const handleUndo = async () => {
    if (!window.echo?.desktop?.undoMoves) return;
    const desktop = window.echo.desktop;
    await organizer.run("undo", (operationId) =>
      desktop.undoMoves(operationId),
    );
  };

  const handleContextMenuAction = async (
    action: "open" | "archive",
    item: NativeDesktopItem,
  ) => {
    setContextMenu(null);
    if (action === "open") {
      openDesktopFile(item);
    } else if (action === "archive") {
      if (!window.echo?.desktop?.moveItem) return;
      const category = getDesktopItemCategory(item);
      if (category === "app" || category === "folder") {
        toast.info("仅支持归档文件");
        return;
      }
      const folderName = ARCHIVE_FOLDER_MAP[category];
      if (folderName) await archiveDesktopFile(item.path, folderName);
    }
  };

  return {
    archiveDesktopFile,
    archiving,
    closeButtonRef,
    contextMenu,
    cycleWallpaper,
    desktopCategory,
    desktopMenu,
    desktopSearch,
    dockContainerRef,
    dockRevealed,
    dragOverCategory,
    drawerRef,
    filteredDesktopItems,
    groupedDesktopItems,
    handleAutoArchive,
    handleContextMenuAction,
    handleDesktopWheel,
    handleEmptyTrash,
    handleOpenTrash,
    handleUndo,
    itemsError,
    loadingItems,
    nativeDesktopItems,
    nativeWindowMenu,
    openDesktopFile,
    organizer,
    refreshDesktopItems,
    revealDock,
    scheduleHideDock,
    setContextMenu,
    setDesktopCategory,
    setDesktopMenu,
    setDesktopSearch,
    setDragOverCategory,
    setNativeWindowMenu,
    setTrashMenu,
    trashMenu,
    undoing,
  };
}

export type DesktopItemsAndDockState = ReturnType<typeof useDesktopItemsAndDock>;
