import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  BatteryFullIcon,
  BellIcon,
  BotIcon,
  CpuIcon,
  FolderIcon,
  SearchIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  StoreIcon,
  WifiIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useVisibilityPolling } from "@/hooks/use-visibility-polling";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { EchoAppTile } from "@/components/ui/echo-app-tile";
import { cn } from "@/lib/utils";
import { useDebounce } from "@/hooks";
import { useI18n } from "@/core/i18n/hooks";
import { BROWSER_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import {
  useDesktopApps,
  desktopWindowURL,
  shouldOpenDesktopWindow,
  type DesktopApp,
} from "@/core/apps/desktop-apps";
import type { NativeDesktopItem } from "@/types/electron";

import {
  CATEGORY_ORDER,
  DESKTOP_ORGANIZER_ENABLED_KEY,
  DesktopFilesDrawer,
  DesktopItemContextMenu,
  DesktopSystemMonitorWidget,
  getDesktopItemCategory,
  type DesktopCategory,
} from "@/app/desktop/desktop-page-sections";

export default function DesktopShellPage() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirmDialog();
  const [query, setQuery] = useState("");
  const [nativeDesktopItems, setNativeDesktopItems] = useState<
    NativeDesktopItem[]
  >([]);
  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(false);
  const [desktopCategory, setDesktopCategory] =
    useState<DesktopCategory["key"]>("all");
  const [desktopSearch, setDesktopSearch] = useState("");
  const [organizerEnabled, setOrganizerEnabled] = useState(() =>
    typeof window !== "undefined"
      ? localStorage.getItem(DESKTOP_ORGANIZER_ENABLED_KEY) === "true"
      : false,
  );
  const [archiving, setArchiving] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [archiveResult, setArchiveResult] = useState<{
    moved: number;
    skipped: number;
  } | null>(null);
  const [showWidget, setShowWidget] = useState(false);
  const [systemInfo, setSystemInfo] = useState<{
    cpu: { model: string; cores: number; usage: number };
    memory: { total: number; used: number; percent: number };
    uptime: number;
  } | null>(null);
  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: NativeDesktopItem;
  } | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mousePassthroughRef = useRef(false);
  const today = useMemo(() => new Date(), []);
  const weekday = t.desktop.weekdays[today.getDay()] ?? "";

  const debouncedSearch = useDebounce(desktopSearch, 200);

  const desktopCategories = useMemo<DesktopCategory[]>(
    () =>
      CATEGORY_ORDER.map((key) => ({
        key,
        label: t.desktop.categories[key],
      })),
    [t.desktop.categories],
  );

  const desktopApps = useDesktopApps(t);
  const dockApps = useMemo(
    () => desktopApps.filter((app) => app.placement === "primary"),
    [desktopApps],
  );
  const localApps = useMemo(
    () => desktopApps.filter((app) => app.placement === "library"),
    [desktopApps],
  );
  const desktopLaunchers = useMemo(
    () => desktopApps.filter((app) => app.placement !== "system"),
    [desktopApps],
  );

  const openApp = (app: DesktopApp) => {
    // Packaged Electron routes are opened by the shell's existing auxiliary
    // window handler. Browser/dev builds retain normal in-window navigation.
    if (shouldOpenDesktopWindow()) {
      const windowName = `echo-app-${app.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
      window.open(desktopWindowURL(app.route), windowName);
      return;
    }
    void navigate(app.route);
  };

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
    if (!organizerEnabled) return;
    document.documentElement.classList.add("desktop-overlay");
    return () => {
      document.documentElement.classList.remove("desktop-overlay");
      void window.echo?.window?.setMousePassthrough?.(false);
    };
  }, [organizerEnabled]);

  useEffect(() => {
    if (!organizerEnabled) return;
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
          setItemsError(result.error || t.desktop.errors.listItems);
          setNativeDesktopItems([]);
          return;
        }
        setNativeDesktopItems(result.items);
      })
      .catch((e) => {
        if (!alive) return;
        setLoadingItems(false);
        setItemsError(
          e instanceof Error ? e.message : t.desktop.errors.listItems,
        );
        setNativeDesktopItems([]);
      });
    return () => {
      alive = false;
    };
  }, [organizerEnabled, t.desktop.errors.listItems]);

  useVisibilityPolling(
    async ({ isActive }) => {
      if (!window.echo?.desktop?.getSystemInfo) return;
      try {
        const result = await window.echo.desktop.getSystemInfo();
        if (isActive() && result.ok) {
          setSystemInfo({
            cpu: result.cpu!,
            memory: result.memory!,
            uptime: result.uptime!,
          });
        }
      } catch {}
    },
    { intervalMs: 3000, enabled: showWidget },
  );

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
    const onClick = () => setContextMenu(null);
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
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
    () =>
      desktopCategories
        .filter((category) => category.key !== "all")
        .map((category) => ({
          key: category.key,
          title: category.label,
          items: filteredDesktopItems.filter(
            (item) => getDesktopItemCategory(item) === category.key,
          ),
        }))
        .filter((group) => group.items.length > 0),
    [filteredDesktopItems, desktopCategories],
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
          setItemsError(result.error || t.desktop.errors.refresh);
        }
      })
      .catch((e) => {
        setLoadingItems(false);
        setItemsError(
          e instanceof Error ? e.message : t.desktop.errors.refresh,
        );
      });
  };

  const handleAutoArchive = async () => {
    if (!window.echo?.desktop?.moveItemsBatch) return;
    setArchiving(true);
    setArchiveResult(null);
    try {
      const fileItems = nativeDesktopItems.filter(
        (item) =>
          item.kind === "file" && getDesktopItemCategory(item) !== "app",
      );
      if (fileItems.length === 0) {
        toast.info(t.desktop.toasts.noFilesToArchive);
        setArchiveResult({ moved: 0, skipped: 0 });
        return;
      }
      const batch = fileItems.map((item) => ({
        srcPath: item.path,
        category: getDesktopItemCategory(item),
      }));
      const result = await window.echo.desktop.moveItemsBatch(batch);
      if (result.ok) {
        setArchiveResult({ moved: result.moved, skipped: result.skipped });
        refreshDesktopItems();
        toast.success(t.desktop.toasts.archived(result.moved));
      } else {
        toast.error(result.error || t.desktop.errors.archive);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t.desktop.errors.archive);
      setArchiveResult({ moved: 0, skipped: 0 });
    } finally {
      setArchiving(false);
    }
  };

  const handleUndo = async () => {
    if (!window.echo?.desktop?.undoMoves) return;
    setUndoing(true);
    try {
      const result = await window.echo.desktop.undoMoves();
      if (result.ok && result.undone > 0) {
        refreshDesktopItems();
        setArchiveResult(null);
        toast.success(t.desktop.toasts.undone(result.undone));
      } else if (result.ok && result.undone === 0) {
        toast.info(t.desktop.toasts.noUndoOperations);
      } else {
        toast.error(result.error || t.desktop.errors.undo);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t.desktop.errors.undo);
    } finally {
      setUndoing(false);
    }
  };

  const handleContextMenuAction = async (
    action: "open" | "archive" | "delete",
    item: NativeDesktopItem,
  ) => {
    setContextMenu(null);
    if (action === "open") {
      openDesktopFile(item);
    } else if (action === "archive") {
      if (!window.echo?.desktop?.moveItem) return;
      const category = getDesktopItemCategory(item);
      if (category === "app" || category === "folder") {
        toast.info(t.desktop.errors.archiveOnlyFiles);
        return;
      }
      try {
        const listResult = await window.echo.desktop.listItems();
        const desktopPath = listResult.ok ? listResult.desktopPath || "" : "";
        const folderName = t.desktop.categories[category];
        if (!folderName || !desktopPath) return;
        const destDir = desktopPath + "\\" + folderName;
        const result = await window.echo.desktop.moveItem(item.path, destDir);
        if (result.ok) {
          refreshDesktopItems();
          toast.success(t.desktop.toasts.fileArchived(item.name, folderName));
        } else {
          toast.error(result.error || t.desktop.errors.archive);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t.desktop.errors.archive);
      }
    } else if (action === "delete") {
      if (!window.echo?.desktop?.trashItem) return;
      const confirmed = await confirm({
        title: t.common.delete,
        description: t.desktop.contextMenu.confirmTrash(item.name),
      });
      if (!confirmed) return;
      setDeletingItemId(item.id);
      try {
        const result = await window.echo.desktop.trashItem(item.path);
        if (result.ok) {
          await refreshDesktopItems();
          toast.success(t.desktop.toasts.trashed(item.name));
        } else {
          toast.error(result.error || t.desktop.errors.trash);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t.desktop.errors.trash);
      } finally {
        setDeletingItemId(null);
      }
    }
  };

  const submit = () => {
    const value = query.trim().toLowerCase();
    if (!value) return;
    const app = desktopApps.find((item) => {
      const haystack = `${item.name} ${item.subtitle}`.toLowerCase();
      return (
        haystack.includes(value) || value.includes(item.name.toLowerCase())
      );
    });
    if (app) {
      openApp(app);
      return;
    }
    void navigate(
      `${BROWSER_WORKSPACE_ROUTE}?q=${encodeURIComponent(query.trim())}`,
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") submit();
  };

  const enableOrganizer = () => {
    localStorage.setItem(DESKTOP_ORGANIZER_ENABLED_KEY, "true");
    setOrganizerEnabled(true);
  };

  if (!organizerEnabled) {
    return (
      <main className="flex h-screen items-center justify-center bg-background p-6 text-foreground">
        <section className="w-full max-w-xl rounded-3xl border border-border bg-card p-6 shadow-[var(--shadow-xs)]">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <FolderIcon className="size-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold">
                {t.desktop.disabledTitle}
              </h1>
              <p className="text-sm text-muted-foreground">
                {t.desktop.disabledDescription}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={enableOrganizer}
              className="inline-flex h-10 items-center justify-center bg-primary px-4 text-sm font-medium text-primary-foreground shadow-[var(--shadow-xs)] transition hover:bg-primary/90"
            >
              {t.desktop.enableButton}
            </button>
            <button
              type="button"
              onClick={() => navigate("/workspace/desktop-organizer")}
              className="inline-flex h-10 items-center justify-center border border-border bg-background px-4 text-sm font-medium transition hover:bg-muted"
            >
              {t.desktop.pluginSettingsButton}
            </button>
            <button
              type="button"
              onClick={() => navigate("/workspace/realtime/new")}
              className="inline-flex h-10 items-center justify-center border border-border bg-background px-4 text-sm font-medium transition hover:bg-muted"
            >
              {t.desktop.backToWorkspaceButton}
            </button>
          </div>
          <div className="mt-6 border-t border-border pt-5">
            <p className="mb-3 text-xs font-medium text-muted-foreground">
              桌面应用
            </p>
            <div className="grid grid-cols-4 gap-3 sm:grid-cols-6">
              {desktopLaunchers.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => openApp(app)}
                  title={`${app.name} · ${app.subtitle}`}
                  className="group flex min-w-0 flex-col items-center gap-1.5 rounded-xl p-2 text-center transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <EchoAppTile
                    icon={app.icon}
                    className="size-10 rounded-xl transition group-hover:-translate-y-0.5"
                    iconClassName="size-5"
                  />
                  <span className="line-clamp-2 max-w-20 text-xs font-medium leading-tight text-foreground">
                    {app.name}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="relative h-screen overflow-hidden bg-transparent text-white">
      <section className="relative z-10 flex h-full min-h-0 flex-col">
        <header className="hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate("/workspace/realtime/new")}
              className="flex shrink-0 items-center gap-2 px-1 py-0.5 transition hover:bg-foreground/10"
              title={t.desktop.header.workspaceTooltip}
            >
              <span className="grid size-6 place-items-center rounded-md bg-card/60 text-foreground shadow-[var(--shadow-xs)] ring-1 ring-white/35">
                <BotIcon className="size-4" />
              </span>
              <span className="font-semibold">{t.desktop.header.brand}</span>
            </button>
            <button
              type="button"
              onClick={() => setDesktopDrawerOpen(true)}
              className="hidden items-center gap-1.5 rounded-md px-1.5 py-0.5 text-foreground transition hover:bg-foreground/10 sm:flex"
              title={t.desktop.header.desktopAssistant}
            >
              <FolderIcon className="size-3.5" />
              <span>
                {t.desktop.header.desktopCount(nativeDesktopItems.length)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/workspace/agents")}
              className="hidden items-center gap-1.5 rounded-md px-1.5 py-0.5 text-foreground transition hover:bg-foreground/10 md:flex"
              title={t.desktop.header.market}
            >
              <StoreIcon className="size-3.5" />
              <span>{t.desktop.header.market}</span>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-2 text-foreground">
            <button
              type="button"
              onClick={() => navigate("/workspace/observability")}
              className="hidden items-center gap-1.5 rounded-md px-1.5 py-0.5 transition hover:bg-foreground/10 md:flex"
              title={t.desktop.header.aiReady}
            >
              <SparklesIcon className="size-3.5 text-info" />
              <span>{t.desktop.header.aiReady}</span>
            </button>
            <span className="hidden items-center gap-1.5 rounded-md px-1.5 py-0.5 sm:flex">
              <WifiIcon className="size-3.5" />
              <span>{t.desktop.header.wifi}</span>
            </span>
            <span className="hidden items-center gap-1.5 rounded-md px-1.5 py-0.5 sm:flex">
              <BatteryFullIcon className="size-3.5" />
              <span>100%</span>
            </span>
            <button
              type="button"
              onClick={() => navigate("/workspace")}
              className="grid size-7 place-items-center rounded-md transition hover:bg-foreground/10"
              title={t.desktop.header.notifications}
            >
              <BellIcon className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => navigate("/workspace")}
              className="grid size-7 place-items-center rounded-md transition hover:bg-foreground/10"
              title={t.desktop.header.quickSettings}
            >
              <SlidersHorizontalIcon className="size-4" />
            </button>
            <span className="min-w-[108px] text-right">
              {t.desktop.header.date(
                today.getMonth() + 1,
                today.getDate(),
                weekday,
              )}
            </span>
          </div>
        </header>

        <div className="relative min-h-0 flex-1 px-8 pb-28 pt-7">
          <div className="pointer-events-none absolute right-8 top-8 rounded-4xl bg-black/20 px-5 py-4 text-right shadow-2xl shadow-black/14 ">
            <div className="text-xs font-semibold text-white/78">
              {t.desktop.widget.today}
            </div>
            <div className="mt-1 text-4xl font-semibold leading-none">
              {today.getDate()}
            </div>
            <div className="mt-1 text-xs text-white/72">
              {t.desktop.widget.date(
                today.getFullYear(),
                today.getMonth() + 1,
                today.getDate(),
                weekday,
              )}
            </div>
          </div>

          <div className="mx-auto flex h-full max-w-[760px] flex-col items-center justify-center pb-12">
            <div className="mb-8 grid w-full grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7">
              {desktopLaunchers.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => openApp(app)}
                  title={`${app.name} · ${app.subtitle}`}
                  className="group flex min-w-0 flex-col items-center gap-2 rounded-2xl px-1.5 py-2 text-center transition hover:bg-white/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  <EchoAppTile
                    icon={app.icon}
                    className="size-12 rounded-2xl transition duration-fast group-hover:-translate-y-1"
                    iconClassName="size-6"
                  />
                  <span className="line-clamp-2 max-w-24 text-xs font-medium leading-tight text-white/90">
                    {app.name}
                  </span>
                </button>
              ))}
            </div>
            <div
              data-desktop-interactive
              className="flex h-12 w-full max-w-[620px] items-center gap-3 rounded-2xl border border-white/36 bg-card/70 px-4 text-foreground shadow-2xl shadow-black/12 "
            >
              <SearchIcon className="size-5 shrink-0 text-info" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={t.desktop.searchPlaceholder}
                aria-label={t.desktop.searchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                onClick={submit}
                className="rounded-full bg-foreground px-3 py-1.5 text-mini font-semibold text-background transition hover:bg-muted-foreground"
              >
                {t.desktop.open}
              </button>
            </div>
          </div>
        </div>

        <DesktopFilesDrawer
          drawerRef={drawerRef}
          closeButtonRef={closeButtonRef}
          desktopDrawerOpen={desktopDrawerOpen}
          setDesktopDrawerOpen={setDesktopDrawerOpen}
          loadingItems={loadingItems}
          itemsError={itemsError}
          nativeDesktopItems={nativeDesktopItems}
          archiveResult={archiveResult}
          archiving={archiving}
          undoing={undoing}
          handleAutoArchive={handleAutoArchive}
          handleUndo={handleUndo}
          refreshDesktopItems={refreshDesktopItems}
          desktopSearch={desktopSearch}
          setDesktopSearch={setDesktopSearch}
          desktopCategories={desktopCategories}
          desktopCategory={desktopCategory}
          setDesktopCategory={setDesktopCategory}
          dragOverCategory={dragOverCategory}
          setDragOverCategory={setDragOverCategory}
          filteredDesktopItems={filteredDesktopItems}
          groupedDesktopItems={groupedDesktopItems}
          openDesktopFile={openDesktopFile}
          setContextMenu={setContextMenu}
        />

        {contextMenu && (
          <DesktopItemContextMenu
            contextMenu={contextMenu}
            deletingItemId={deletingItemId}
            onAction={handleContextMenuAction}
          />
        )}

        <nav
          data-desktop-interactive
          className="absolute bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-end gap-2.5 rounded-4xl border border-white/38 bg-card/50 px-3.5 py-2.5 shadow-2xl shadow-black/22 "
        >
          {dockApps.map((app) => (
            <button
              key={app.id}
              type="button"
              onClick={() => openApp(app)}
              title={app.name}
              className="group rounded-2xl transition hover:-translate-y-2 focus-visible:outline-none"
            >
              <EchoAppTile
                icon={app.icon}
                className="size-[54px] rounded-2xl"
                iconClassName="size-6"
              />
            </button>
          ))}
          <span className="mx-1 h-10 w-px bg-foreground/15" />
          {localApps.map((app) => (
            <button
              key={app.id}
              type="button"
              onClick={() => openApp(app)}
              title={`${app.name} · ${app.subtitle}`}
              className="group rounded-2xl transition hover:-translate-y-2 focus-visible:outline-none"
            >
              <EchoAppTile
                icon={app.icon}
                className="size-[54px] rounded-2xl"
                iconClassName="size-6"
              />
            </button>
          ))}
          <span className="mx-1 h-10 w-px bg-foreground/15" />
          <button
            type="button"
            onClick={() => setDesktopDrawerOpen(true)}
            title={t.desktop.dock.desktopFiles}
            className="grid size-[54px] place-items-center rounded-2xl bg-card/80 text-chart-7 shadow-[var(--shadow-md)] shadow-black/12 transition hover:-translate-y-2 hover:scale-110"
          >
            <FolderIcon className="size-6" />
          </button>
          <button
            type="button"
            onClick={() => setShowWidget(!showWidget)}
            title={t.desktop.dock.systemMonitor}
            className={cn(
              "grid size-[54px] place-items-center rounded-2xl shadow-[var(--shadow-md)] shadow-black/12 transition hover:-translate-y-2 hover:scale-110",
              showWidget
                ? "bg-info text-white ring-2 ring-info"
                : "bg-card/80 text-foreground",
            )}
          >
            <CpuIcon className="size-6" />
          </button>
          <button
            type="button"
            onClick={() => navigate("/workspace")}
            title={t.desktop.dock.settings}
            className="grid size-[54px] place-items-center rounded-2xl bg-card/80 text-foreground shadow-[var(--shadow-md)] shadow-black/12 transition hover:-translate-y-2 hover:scale-110"
          >
            <SettingsIcon className="size-6" />
          </button>
        </nav>
        {showWidget && systemInfo && (
          <DesktopSystemMonitorWidget
            systemInfo={systemInfo}
            onClose={() => setShowWidget(false)}
          />
        )}
      </section>
      {confirmDialog}
    </main>
  );
}
