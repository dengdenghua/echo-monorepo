import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useDebounce } from "@/hooks";
import { listTrash, type TrashEntry } from "@/appliance/files";
import type { NativeDesktopItem, NativeWindow } from "@/types/electron";
import {
  ARCHIVE_FOLDER_MAP,
  getDesktopItemCategory,
  groupDesktopItems,
  IS_NATIVE_DESKTOP,
  type DesktopCategory,
} from "./desktop-apps-registry";
import { useDesktopOrganizer } from "./organizer-result";

export function useDesktopOrganizerState() {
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
  const [trashEntries, setTrashEntries] = useState<TrashEntry[]>([]);
  const [trashMenu, setTrashMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [nativeDesktopItems, setNativeDesktopItems] = useState<
    NativeDesktopItem[]
  >([]);
  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(false);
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

  const refreshTrashEntries = useCallback(() => {
    listTrash()
      .then((res) => setTrashEntries(res?.entries || []))
      .catch(() => setTrashEntries([]));
  }, []);

  useEffect(() => {
    refreshTrashEntries();
    const timer = window.setInterval(refreshTrashEntries, 20_000);
    return () => window.clearInterval(timer);
  }, [refreshTrashEntries]);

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

  const openDesktopFile = useCallback((item: NativeDesktopItem) => {
    void window.echo?.desktop?.openItem(item.path);
  }, []);

  const refreshDesktopItems = useCallback(() => {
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
  }, []);

  const organizer = useDesktopOrganizer(refreshDesktopItems);
  const archiving = organizer.busy === "move";
  const undoing = organizer.busy === "undo";

  const archiveDesktopFile = useCallback(
    (srcPath: string, folderName: string) =>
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
      ),
    [organizer],
  );

  const handleAutoArchive = useCallback(async () => {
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
  }, [nativeDesktopItems, organizer]);

  const handleUndo = useCallback(async () => {
    if (!window.echo?.desktop?.undoMoves) return;
    const desktop = window.echo.desktop;
    await organizer.run("undo", (operationId) =>
      desktop.undoMoves(operationId),
    );
  }, [organizer]);

  const handleContextMenuAction = useCallback(
    async (action: "open" | "archive", item: NativeDesktopItem) => {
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
    },
    [archiveDesktopFile, openDesktopFile],
  );

  return {
    desktopMenu,
    setDesktopMenu,
    nativeWindowMenu,
    setNativeWindowMenu,
    trashEntries,
    trashMenu,
    setTrashMenu,
    nativeDesktopItems,
    desktopDrawerOpen,
    setDesktopDrawerOpen,
    desktopCategory,
    setDesktopCategory,
    desktopSearch,
    setDesktopSearch,
    dragOverCategory,
    setDragOverCategory,
    loadingItems,
    itemsError,
    contextMenu,
    setContextMenu,
    drawerRef,
    closeButtonRef,
    filteredDesktopItems,
    groupedDesktopItems,
    openDesktopFile,
    refreshDesktopItems,
    organizer,
    archiving,
    undoing,
    archiveDesktopFile,
    handleAutoArchive,
    handleUndo,
    handleContextMenuAction,
  };
}
