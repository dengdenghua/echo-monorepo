import {
  AppWindowIcon,
  ArchiveIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderIcon,
  FolderInputIcon,
  ImageIcon,
  Loader2Icon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ARCHIVE_FOLDER_MAP,
  DESKTOP_CATEGORIES,
  getDesktopItemCategory,
} from "./desktop-apps-registry";
import { OrganizerResult } from "./organizer-result";
import type { useDesktopOrganizerState } from "./use-desktop-organizer-state";

interface DesktopOrganizerDrawerProps {
  organizerState: ReturnType<typeof useDesktopOrganizerState>;
}

export function DesktopOrganizerDrawer({
  organizerState,
}: DesktopOrganizerDrawerProps) {
  const {
    desktopDrawerOpen,
    setDesktopDrawerOpen,
    drawerRef,
    closeButtonRef,
    loadingItems,
    itemsError,
    nativeDesktopItems,
    organizer,
    archiving,
    undoing,
    handleAutoArchive,
    handleUndo,
    refreshDesktopItems,
    desktopSearch,
    setDesktopSearch,
    desktopCategory,
    setDesktopCategory,
    dragOverCategory,
    setDragOverCategory,
    archiveDesktopFile,
    filteredDesktopItems,
    groupedDesktopItems,
    openDesktopFile,
    contextMenu,
    setContextMenu,
    handleContextMenuAction,
  } = organizerState;

  return (
    <>
      {window.echo?.desktop && (
        <div
          aria-hidden={!desktopDrawerOpen}
          className={cn(
            "absolute inset-0 z-[65] transition-all duration-300 ease-out",
            desktopDrawerOpen
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none opacity-0",
          )}
        >
          <div
            data-desktop-interactive
            className={cn(
              "absolute inset-0 bg-black/18 px-8 pb-28 pt-14 backdrop-blur-sm transition-opacity duration-300",
              desktopDrawerOpen ? "opacity-100" : "opacity-0",
            )}
            onClick={() => setDesktopDrawerOpen(false)}
          />
          <section
            ref={drawerRef}
            role="dialog"
            aria-modal={desktopDrawerOpen || undefined}
            aria-labelledby="desktop-drawer-title"
            className={cn(
              "absolute inset-x-8 bottom-28 top-14 mx-auto max-w-[760px] rounded-[28px] border border-border bg-card/90 p-5 text-card-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-2xl transition-all duration-300 ease-out",
              desktopDrawerOpen
                ? "translate-y-0 opacity-100"
                : "translate-y-4 opacity-0",
            )}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2
                  id="desktop-drawer-title"
                  className="text-base font-semibold"
                >
                  桌面助手
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {loadingItems
                    ? "正在读取桌面文件..."
                    : itemsError
                      ? itemsError
                      : `${nativeDesktopItems.length} 个桌面项目已收纳`}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {!itemsError && (
                  <button
                    type="button"
                    onClick={handleAutoArchive}
                    disabled={Boolean(organizer.busy) || loadingItems}
                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                    title="一键整理桌面文件"
                  >
                    <ArchiveIcon className="size-3" />
                    {archiving ? "整理中..." : "一键整理"}
                  </button>
                )}
                {!itemsError && (
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={Boolean(organizer.busy) || loadingItems}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground transition hover:bg-foreground/5 disabled:opacity-50"
                    title="撤销上一次整理"
                  >
                    <RotateCcwIcon className="size-3" />
                    {undoing ? "撤销中..." : "撤销"}
                  </button>
                )}
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={() => setDesktopDrawerOpen(false)}
                  className="grid size-8 place-items-center rounded-full bg-foreground/8 text-muted-foreground transition hover:bg-foreground/14 hover:text-foreground"
                  aria-label="关闭桌面文件"
                >
                  <XIcon className="size-4" />
                </button>
              </div>
            </div>

            {organizer.receipt && (
              <OrganizerResult receipt={organizer.receipt} />
            )}

            {itemsError && (
              <div className="mt-4 rounded-2xl border border-breach/30 bg-breach/10 px-4 py-3 text-xs text-breach">
                <div className="flex items-center gap-2">
                  <span className="font-medium">读取失败</span>
                  <button
                    type="button"
                    onClick={refreshDesktopItems}
                    className="ml-auto rounded-md border border-breach/30 px-2 py-0.5 text-xs font-medium text-breach transition hover:bg-breach/10"
                  >
                    重试
                  </button>
                </div>
                <p className="mt-1 opacity-80">{itemsError}</p>
              </div>
            )}

            {!itemsError && (
              <>
                <div className="mt-4 flex items-center gap-2 rounded-2xl border border-border bg-muted/60 px-3 py-2">
                  <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
                  <input
                    value={desktopSearch}
                    onChange={(event) => setDesktopSearch(event.target.value)}
                    placeholder="搜索桌面文件、应用、图片"
                    className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                  />
                  {desktopSearch && (
                    <button
                      type="button"
                      onClick={() => setDesktopSearch("")}
                      aria-label="清除搜索"
                      className="grid size-4 place-items-center rounded-full text-muted-foreground transition hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                    </button>
                  )}
                </div>

                <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                  {DESKTOP_CATEGORIES.map((category) => {
                    const count =
                      category.key === "all"
                        ? nativeDesktopItems.length
                        : nativeDesktopItems.filter(
                            (item) =>
                              getDesktopItemCategory(item) === category.key,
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
                          const srcPath =
                            e.dataTransfer.getData("text/plain");
                          if (!srcPath || !window.echo?.desktop?.moveItem)
                            return;
                          const folderName = ARCHIVE_FOLDER_MAP[category.key];
                          if (!folderName) return;
                          await archiveDesktopFile(srcPath, folderName);
                        }}
                        className={cn(
                          "shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition",
                          desktopCategory === category.key
                            ? "bg-primary text-primary-foreground"
                            : dragOverCategory === category.key
                              ? "bg-core/15 text-core ring-2 ring-core"
                              : "bg-foreground/5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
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
                          正在读取桌面文件...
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
                                DESKTOP_CATEGORIES.find(
                                  (item) => item.key === desktopCategory,
                                )?.label || "文件",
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
                                  className="group flex min-h-[92px] flex-col items-center justify-center gap-1.5 rounded-2xl p-2 text-center transition hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-core focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                                >
                                  {/* One graphite tile for every item: the
                                      glyph, not a colour, tells folders,
                                      apps, images and files apart. */}
                                  <span
                                    data-echo-theme="graphite"
                                    className="grid size-12 place-items-center rounded-[14px] bg-card text-foreground shadow-lg shadow-black/12 ring-1 ring-border transition-transform duration-150 group-hover:scale-105"
                                  >
                                    <Icon className="size-6" />
                                  </span>
                                  <span className="line-clamp-2 max-w-24 text-xs font-medium leading-tight text-foreground">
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
                    <div className="grid h-56 place-items-center rounded-3xl border border-dashed border-border bg-muted/40 text-center">
                      <div>
                        <SearchIcon className="mx-auto size-8 text-muted-foreground" />
                        <p className="mt-3 text-sm font-medium text-foreground">
                          {desktopSearch.trim()
                            ? "未找到匹配的文件"
                            : nativeDesktopItems.length === 0
                              ? "桌面暂无文件"
                              : "该分类下暂无文件"}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {desktopSearch.trim()
                            ? "尝试更换搜索关键词"
                            : "将文件放到桌面即可在此管理"}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {contextMenu && (
        <div
          data-desktop-interactive
          className="fixed z-50 w-40 rounded-lg border border-border bg-popover py-1 text-popover-foreground shadow-[var(--echo-shadow-raised)]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            type="button"
            onClick={() => handleContextMenuAction("open", contextMenu.item)}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-popover-foreground transition hover:bg-foreground/5"
          >
            <ExternalLinkIcon className="size-3.5" />
            打开
          </button>
          {contextMenu.item.kind === "file" && (
            <button
              type="button"
              onClick={() =>
                handleContextMenuAction("archive", contextMenu.item)
              }
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-popover-foreground transition hover:bg-foreground/5"
            >
              <FolderInputIcon className="size-3.5" />
              归档到分类
            </button>
          )}
        </div>
      )}
    </>
  );
}
