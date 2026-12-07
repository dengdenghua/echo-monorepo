/** Desktop category helpers, files drawer, context menu, and system monitor widget for ``DesktopShellPage``. */

import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  AppWindowIcon,
  ArchiveIcon,
  CpuIcon,
  ExternalLinkIcon,
  FileArchiveIcon,
  FileTextIcon,
  FolderIcon,
  FolderInputIcon,
  HardDriveIcon,
  ImageIcon,
  Loader2Icon,
  RotateCcwIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { EchoAppTile } from "@/components/ui/echo-app-tile";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import type { NativeDesktopItem } from "@/types/electron";

export type DesktopCategory = {
  key: "all" | "folder" | "app" | "image" | "document" | "package" | "other";
  label: string;
};

export const CATEGORY_ORDER: DesktopCategory["key"][] = [
  "all",
  "folder",
  "app",
  "image",
  "document",
  "package",
  "other",
];

export const DESKTOP_ORGANIZER_ENABLED_KEY = "echo:desktop-organizer-enabled";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "svg",
  "ico",
]);
const DOCUMENT_EXTENSIONS = new Set([
  "txt",
  "md",
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "csv",
]);
const PACKAGE_EXTENSIONS = new Set([
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "exe",
  "msi",
  "dmg",
  "pkg",
]);

export function getDesktopItemCategory(
  item: NativeDesktopItem,
): DesktopCategory["key"] {
  if (item.kind === "folder") return "folder";
  if (item.kind === "app") return "app";
  if (IMAGE_EXTENSIONS.has(item.extension)) return "image";
  if (DOCUMENT_EXTENSIONS.has(item.extension)) return "document";
  if (PACKAGE_EXTENSIONS.has(item.extension)) return "package";
  return "other";
}

export function DesktopFilesDrawer({
  drawerRef,
  closeButtonRef,
  desktopDrawerOpen,
  setDesktopDrawerOpen,
  loadingItems,
  itemsError,
  nativeDesktopItems,
  archiveResult,
  archiving,
  undoing,
  handleAutoArchive,
  handleUndo,
  refreshDesktopItems,
  desktopSearch,
  setDesktopSearch,
  desktopCategories,
  desktopCategory,
  setDesktopCategory,
  dragOverCategory,
  setDragOverCategory,
  filteredDesktopItems,
  groupedDesktopItems,
  openDesktopFile,
  setContextMenu,
}: {
  drawerRef: RefObject<HTMLDivElement | null>;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  desktopDrawerOpen: boolean;
  setDesktopDrawerOpen: Dispatch<SetStateAction<boolean>>;
  loadingItems: boolean;
  itemsError: string | null;
  nativeDesktopItems: NativeDesktopItem[];
  archiveResult: { moved: number; skipped: number } | null;
  archiving: boolean;
  undoing: boolean;
  handleAutoArchive: () => Promise<void>;
  handleUndo: () => Promise<void>;
  refreshDesktopItems: () => void;
  desktopSearch: string;
  setDesktopSearch: Dispatch<SetStateAction<string>>;
  desktopCategories: DesktopCategory[];
  desktopCategory: DesktopCategory["key"];
  setDesktopCategory: Dispatch<SetStateAction<DesktopCategory["key"]>>;
  dragOverCategory: string | null;
  setDragOverCategory: Dispatch<SetStateAction<string | null>>;
  filteredDesktopItems: NativeDesktopItem[];
  groupedDesktopItems: Array<{
    key: DesktopCategory["key"];
    title: string;
    items: NativeDesktopItem[];
  }>;
  openDesktopFile: (item: NativeDesktopItem) => void;
  setContextMenu: Dispatch<
    SetStateAction<{
      x: number;
      y: number;
      item: NativeDesktopItem;
    } | null>
  >;
}) {
  const { t } = useI18n();

  return (
    <div
      className={cn(
        "absolute inset-0 z-30 transition-all duration-slow ease-out",
        desktopDrawerOpen
          ? "pointer-events-auto opacity-100"
          : "pointer-events-none opacity-0",
      )}
    >
      <div
        data-desktop-interactive
        className={cn(
          "absolute inset-0 bg-black/18 px-8 pb-28 pt-14 backdrop-blur-sm transition-opacity duration-slow",
          desktopDrawerOpen ? "opacity-100" : "opacity-0",
        )}
        onClick={() => setDesktopDrawerOpen(false)}
      />
      <section
        ref={drawerRef}
        className={cn(
          "absolute inset-x-8 bottom-28 top-14 mx-auto max-w-[760px] rounded-4xl border border-white/34 bg-card/70 p-5 text-foreground shadow-2xl shadow-black/24  transition-all duration-slow ease-out",
          desktopDrawerOpen
            ? "translate-y-0 opacity-100"
            : "translate-y-4 opacity-0",
        )}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">
              {t.desktop.drawer.title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {loadingItems
                ? t.desktop.drawer.loading
                : itemsError
                  ? t.desktop.drawer.error(itemsError)
                  : window.echo?.desktop
                    ? t.desktop.drawer.count(nativeDesktopItems.length)
                    : t.desktop.drawer.electronMode}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {archiveResult && !itemsError && (
              <span className="rounded-full bg-success/10 px-2 py-0.5 text-micro font-medium text-success">
                {t.desktop.drawer.archiveBadge(archiveResult.moved)}
              </span>
            )}
            {window.echo?.desktop?.moveItemsBatch && !itemsError && (
              <button
                type="button"
                onClick={handleAutoArchive}
                disabled={archiving || loadingItems}
                className="inline-flex h-7 items-center gap-1 bg-info px-2.5 text-mini font-medium text-white transition hover:bg-info disabled:opacity-50"
                title={t.desktop.drawer.autoArchiveTooltip}
              >
                <ArchiveIcon className="size-3" />
                {archiving
                  ? t.desktop.drawer.archiving
                  : t.desktop.drawer.archive}
              </button>
            )}
            {window.echo?.desktop?.undoMoves && !itemsError && (
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoing || loadingItems}
                className="inline-flex h-7 items-center gap-1 border border-border bg-card px-2.5 text-mini font-medium text-muted-foreground transition hover:bg-muted/50 disabled:opacity-50"
                title={t.desktop.drawer.undoTooltip}
              >
                <RotateCcwIcon className="size-3" />
                {undoing ? t.desktop.drawer.undoing : t.desktop.drawer.undo}
              </button>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => setDesktopDrawerOpen(false)}
              className="grid size-8 place-items-center rounded-full bg-foreground/10 text-lg leading-none text-muted-foreground transition hover:bg-foreground/15"
              aria-label={t.desktop.drawer.closeAria}
            >
              ×
            </button>
          </div>
        </div>

        {itemsError && (
          <div className="mt-4 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
            <div className="flex items-center gap-2">
              <span className="font-medium">
                {t.desktop.drawer.readFailed}
              </span>
              <button
                type="button"
                onClick={refreshDesktopItems}
                className="ml-auto rounded-md bg-destructive/10 px-2 py-0.5 text-micro font-medium text-destructive transition hover:bg-destructive/15"
              >
                {t.desktop.drawer.retry}
              </button>
            </div>
            <p className="mt-1 opacity-80">{itemsError}</p>
          </div>
        )}

        {!itemsError && (
          <>
            <div className="mt-4 flex items-center gap-2 rounded-2xl border border-white/45 bg-background/60 px-3 py-2">
              <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
              <input
                value={desktopSearch}
                onChange={(event) => setDesktopSearch(event.target.value)}
                placeholder={t.desktop.drawer.searchPlaceholder}
                aria-label={t.desktop.drawer.searchPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
              {desktopSearch && (
                <button
                  type="button"
                  onClick={() => setDesktopSearch("")}
                  className="grid size-4 place-items-center rounded-full text-muted-foreground transition hover:text-muted-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              )}
            </div>

            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {desktopCategories.map((category) => {
                const count =
                  category.key === "all"
                    ? nativeDesktopItems.length
                    : nativeDesktopItems.filter(
                        (item) => getDesktopItemCategory(item) === category.key,
                      ).length;
                return (
                  <button
                    key={category.key}
                    type="button"
                    onClick={() => setDesktopCategory(category.key)}
                    onDragOver={(e) => {
                      if (category.key === "all") return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      setDragOverCategory(category.key);
                    }}
                    onDragLeave={() => setDragOverCategory(null)}
                    onDrop={async (e) => {
                      e.preventDefault();
                      setDragOverCategory(null);
                      const srcPath = e.dataTransfer.getData("text/plain");
                      if (!srcPath || !window.echo?.desktop?.moveItem) return;
                      const desktopPath = await window.echo.desktop
                        .listItems()
                        .then((r) => r.desktopPath || "");
                      const folderName = t.desktop.categories[category.key];
                      if (!folderName) return;
                      const destDir = desktopPath + "\\" + folderName;
                      const result = await window.echo.desktop.moveItem(
                        srcPath,
                        destDir,
                      );
                      if (result.ok) {
                        refreshDesktopItems();
                        toast.success(t.desktop.toasts.fileMoved);
                      } else {
                        toast.error(result.error || t.desktop.errors.move);
                      }
                    }}
                    className={cn(
                      "shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition",
                      desktopCategory === category.key
                        ? "bg-foreground text-background"
                        : dragOverCategory === category.key
                          ? "bg-info text-white ring-2 ring-info"
                          : "bg-muted/60 text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {category.label}
                    <span className="ml-1 opacity-65">{count}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 max-h-[calc(100%-132px)] overflow-auto pr-1">
              {loadingItems ? (
                <div className="grid h-56 place-items-center">
                  <div className="text-center">
                    <Loader2Icon className="mx-auto size-8 animate-spin text-muted-foreground" />
                    <p className="mt-3 text-sm font-medium text-muted-foreground">
                      {t.desktop.loadingItems}
                    </p>
                  </div>
                </div>
              ) : filteredDesktopItems.length > 0 ? (
                <div className="space-y-5">
                  {(desktopCategory === "all"
                    ? groupedDesktopItems
                    : [
                        {
                          key: desktopCategory,
                          title:
                            desktopCategories.find(
                              (item) => item.key === desktopCategory,
                            )?.label || t.desktop.fallbackGroupTitle,
                          items: filteredDesktopItems,
                        },
                      ]
                  ).map((group) => (
                    <div key={group.key}>
                      <div className="mb-2 text-xs font-semibold text-muted-foreground">
                        {group.title}
                      </div>
                      <div className="grid grid-cols-5 gap-3">
                        {group.items.map((item) => {
                          const category = getDesktopItemCategory(item);
                          const Icon =
                            category === "folder"
                              ? FolderIcon
                              : category === "app"
                                ? AppWindowIcon
                                : category === "image"
                                  ? ImageIcon
                                  : category === "package"
                                    ? FileArchiveIcon
                                    : FileTextIcon;
                          return (
                            <button
                              key={item.path}
                              type="button"
                              draggable={item.kind === "file"}
                              onDragStart={(e) => {
                                e.dataTransfer.setData(
                                  "text/plain",
                                  item.path,
                                );
                                e.dataTransfer.effectAllowed = "move";
                              }}
                              onClick={() => openDesktopFile(item)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                setContextMenu({
                                  x: e.clientX,
                                  y: e.clientY,
                                  item,
                                });
                              }}
                              title={item.path}
                              className="group flex min-h-[92px] flex-col items-center justify-center gap-1.5 rounded-2xl p-2 text-center transition hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info focus-visible:ring-offset-2"
                            >
                              <EchoAppTile
                                icon={Icon}
                                className="size-12 transition-transform duration-fast group-hover:scale-105"
                              />
                              <span className="line-clamp-2 max-w-24 text-mini font-medium leading-tight text-foreground">
                                {item.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid h-56 place-items-center rounded-3xl border border-dashed border-border-strong bg-muted/50 text-center">
                  <div>
                    <SearchIcon className="mx-auto size-8 text-muted-foreground" />
                    <p className="mt-3 text-sm font-medium text-muted-foreground">
                      {desktopSearch.trim()
                        ? t.desktop.empty.noSearchResults
                        : nativeDesktopItems.length === 0
                          ? t.desktop.empty.noDesktopFiles
                          : t.desktop.empty.noFilesInCategory}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {desktopSearch.trim()
                        ? t.desktop.empty.tryAnotherKeyword
                        : t.desktop.empty.dropFilesHere}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export function DesktopItemContextMenu({
  contextMenu,
  deletingItemId,
  onAction,
}: {
  contextMenu: { x: number; y: number; item: NativeDesktopItem };
  deletingItemId: string | null;
  onAction: (
    action: "open" | "archive" | "delete",
    item: NativeDesktopItem,
  ) => Promise<void>;
}) {
  const { t } = useI18n();

  return (
    <div
      data-desktop-interactive
      className="fixed z-50 w-40 rounded-lg border border-border bg-card py-1 shadow-xl"
      style={{ left: contextMenu.x, top: contextMenu.y }}
    >
      <button
        type="button"
        onClick={() => void onAction("open", contextMenu.item)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-foreground transition hover:bg-muted"
      >
        <ExternalLinkIcon className="size-3.5" />
        {t.desktop.contextMenu.open}
      </button>
      {contextMenu.item.kind === "file" && (
        <button
          type="button"
          onClick={() => void onAction("archive", contextMenu.item)}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-foreground transition hover:bg-muted"
        >
          <FolderInputIcon className="size-3.5" />
          {t.desktop.contextMenu.archiveToCategory}
        </button>
      )}
      <div className="my-1 h-px bg-muted" />
      <button
        type="button"
        disabled={deletingItemId === contextMenu.item.id}
        onClick={() => void onAction("delete", contextMenu.item)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-destructive transition hover:bg-destructive/5 disabled:cursor-wait disabled:opacity-60"
      >
        <Trash2Icon className="size-3.5" />
        {deletingItemId === contextMenu.item.id
          ? t.desktop.contextMenu.trashing
          : t.desktop.contextMenu.delete}
      </button>
    </div>
  );
}

export function DesktopSystemMonitorWidget({
  systemInfo,
  onClose,
}: {
  systemInfo: {
    cpu: { model: string; cores: number; usage: number };
    memory: { total: number; used: number; percent: number };
    uptime: number;
  };
  onClose: () => void;
}) {
  const { t } = useI18n();

  return (
    <div
      data-desktop-interactive
      className="absolute bottom-24 right-8 z-20 w-64 rounded-2xl border border-white/34 bg-card/80 p-4 text-foreground shadow-2xl shadow-black/24 "
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-muted-foreground">
          {t.desktop.systemWidget.title}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="grid size-5 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-muted-foreground"
        >
          <XIcon className="size-3" />
        </button>
      </div>
      <div className="mt-3 space-y-3">
        <div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1 text-muted-foreground">
              <CpuIcon className="size-3" /> {t.desktop.systemWidget.cpu}
            </span>
            <span className="font-medium">{systemInfo.cpu.usage}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full transition-all",
                systemInfo.cpu.usage > 80
                  ? "bg-destructive"
                  : systemInfo.cpu.usage > 50
                    ? "bg-warning"
                    : "bg-success",
              )}
              style={{ width: `${systemInfo.cpu.usage}%` }}
            />
          </div>
          <div className="mt-0.5 text-micro text-muted-foreground">
            {systemInfo.cpu.model.split(" ").slice(0, 3).join(" ")} ·{" "}
            {systemInfo.cpu.cores} {t.desktop.systemWidget.cores}
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1 text-muted-foreground">
              <HardDriveIcon className="size-3" />{" "}
              {t.desktop.systemWidget.memory}
            </span>
            <span className="font-medium">{systemInfo.memory.percent}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                "h-full rounded-full transition-all",
                systemInfo.memory.percent > 80
                  ? "bg-destructive"
                  : systemInfo.memory.percent > 50
                    ? "bg-warning"
                    : "bg-info",
              )}
              style={{ width: `${systemInfo.memory.percent}%` }}
            />
          </div>
          <div className="mt-0.5 text-micro text-muted-foreground">
            {systemInfo.memory.used} / {systemInfo.memory.total} GB
          </div>
        </div>
        <div className="text-micro text-muted-foreground">
          {t.desktop.systemWidget.uptime(
            Math.floor(systemInfo.uptime / 60),
            systemInfo.uptime % 60,
          )}
        </div>
      </div>
    </div>
  );
}
