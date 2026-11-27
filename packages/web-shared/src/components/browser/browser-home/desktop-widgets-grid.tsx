/** Desktop widgets, quick-links grid, dock bar, and widget editor dialog extracted from ``browser-home.tsx``. */

import {
  Edit3,
  EllipsisIcon,
  Folder,
  FolderOpen,
  Plus,
  X,
} from "lucide-react";
import type { Dispatch, DragEvent, MouseEvent as ReactMouseEvent, SetStateAction } from "react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import { SystemWidgetBody, WeatherWidgetBody } from "../desktop-widgets";
import {
  faviconForUrl,
  type BrowserDesktopApp,
  type ContextMenuState,
  type DragState,
  type EditWidgetState,
  type QuickLink,
  type UserFolder,
  type Widget,
} from "./catalog";
import { DesktopAppLogo } from "./logos";

export function DesktopWidgetsAndLinksGrid({
  widgets,
  standaloneLinks,
  folderLinks,
  folderOpenStates,
  dragState,
  setDragState,
  editMode,
  compactDesktop,
  mobileDesktop,
  day,
  month,
  onOpen,
  onContext,
  onEdit,
  onDelete,
  onToggleFolder,
  onWidgetDragStart,
  onWidgetDragOver,
  onWidgetDrop,
  onIconDragStart,
  onIconDragOver,
  onIconDrop,
  onDropOnFolder,
  onDragEnd,
}: {
  widgets: Widget[];
  standaloneLinks: QuickLink[];
  folderLinks: Array<{ folder: UserFolder; links: QuickLink[] }>;
  folderOpenStates: Record<string, boolean>;
  dragState: DragState;
  setDragState: Dispatch<SetStateAction<DragState>>;
  editMode: boolean;
  compactDesktop: boolean;
  mobileDesktop: boolean;
  day: string;
  month: string;
  onOpen: (url: string) => void;
  onContext: (
    e: ReactMouseEvent,
    id: string | null,
    type: ContextMenuState["targetType"],
  ) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleFolder: (folderId: string) => void;
  onWidgetDragStart: (id: string) => void;
  onWidgetDragOver: (e: DragEvent<HTMLElement>, id: string) => void;
  onWidgetDrop: (targetId: string) => void;
  onIconDragStart: (id: string) => void;
  onIconDragOver: (e: DragEvent<HTMLElement>, id: string) => void;
  onIconDrop: (targetId: string) => void;
  onDropOnFolder: (folderId: string) => void;
  onDragEnd: () => void;
}) {
  const { t } = useI18n();
  const wt = t.browser.webviewTab;
  const bt = t.browserHome;

  return (
    <>
      {widgets.length > 0 && (
        <div className="grid grid-cols-2 gap-3">
          {widgets.map((widget) => {
            const isDragging = dragState.draggedId === widget.id;
            const isDropTarget = dragState.dropTargetId === widget.id;
            return (
              <div
                key={widget.id}
                className={cn(
                  "group/widget rounded-2xl p-4 transition-all liquid-glass-subtle",
                  widget.size === "large" && "col-span-2",
                  widget.size === "small" && "p-3",
                  isDragging && "opacity-40 scale-95",
                  isDropTarget && "ring-2 ring-primary",
                )}
                draggable
                onDragStart={() => onWidgetDragStart(widget.id)}
                onDragOver={(e) => onWidgetDragOver(e, widget.id)}
                onDrop={() => onWidgetDrop(widget.id)}
                onDragEnd={onDragEnd}
                onContextMenu={(e) => onContext(e, widget.id, "widget")}
              >
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-[15px] font-semibold text-foreground">
                    {widget.title}
                  </span>
                  <div className="flex items-center gap-1">
                    {editMode && (
                      <button
                        type="button"
                        onClick={() => onEdit(widget.id)}
                        className="grid size-7 place-items-center rounded-lg text-muted-foreground transition hover:bg-foreground/5 hover:text-muted-foreground"
                        title={wt.ctxEditWidget}
                        aria-label={wt.ctxEditWidget}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(event) => onContext(event, widget.id, "widget")}
                      className="grid size-7 place-items-center rounded-lg text-muted-foreground opacity-60 transition hover:bg-foreground/5 hover:text-foreground focus-visible:opacity-100 group-hover/widget:opacity-100"
                      title={`${wt.ctxEditWidget} / ${wt.ctxDelete}`}
                      aria-label={`${wt.ctxEditWidget} / ${wt.ctxDelete}`}
                    >
                      <EllipsisIcon className="size-4" />
                    </button>
                  </div>
                </div>
                <div className="text-sm text-muted-foreground">
                  {widget.type === "notes" && (
                    <div className="space-y-1.5">
                      <div className="rounded-lg border border-border-subtle/60 p-2">
                        <p className="text-mini text-muted-foreground/80">
                          {bt.todoPlaceholder}
                        </p>
                      </div>
                    </div>
                  )}
                  {widget.type === "weather" && <WeatherWidgetBody />}
                  {widget.type === "system" && <SystemWidgetBody />}
                  {widget.type === "ai-tools" && (
                    <div className="grid grid-cols-3 gap-1.5">
                      {["ChatGPT", "Claude", "Gemini"].map((name) => (
                        <div
                          key={name}
                          className="rounded-lg border border-border-subtle/60 p-1.5 text-center text-mini text-muted-foreground/80"
                        >
                          {name}
                        </div>
                      ))}
                    </div>
                  )}
                  {widget.type === "calendar" && (
                    <div className="text-center">
                      <div className="text-2xl font-semibold text-foreground">
                        {day}
                      </div>
                      <div className="text-[12px] text-muted-foreground">
                        {month}
                      </div>
                    </div>
                  )}
                  {widget.type === "bookmarks" && (
                    <div className="space-y-1">
                      {["GitHub", "StackOverflow", "MDN"].map((name) => (
                        <div
                          key={name}
                          className="rounded-lg border border-border-subtle/60 p-1 text-mini text-muted-foreground/80"
                        >
                          {name}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div>
        <div
          className={cn(
            "grid grid-cols-4 gap-5",
            compactDesktop && "grid-cols-3 gap-4",
            mobileDesktop && "grid-cols-2 gap-3",
          )}
        >
          {standaloneLinks.map((link) => {
            const isDragging = dragState.draggedId === link.id;
            const isDropTarget = dragState.dropTargetId === link.id;
            return (
              <div
                key={link.id}
                className={cn(
                  "group relative",
                  isDragging && "opacity-40 scale-95",
                )}
              >
                <button
                  draggable
                  onClick={() => onOpen(link.url)}
                  className={cn(
                    "w-full flex flex-col items-center gap-1.5 p-2 rounded-xl transition-all",
                    editMode
                      ? "hover:bg-card/70 cursor-move"
                      : "hover:bg-card/70",
                    isDropTarget && "ring-2 ring-primary",
                  )}
                  onDragStart={() => onIconDragStart(link.id)}
                  onDragOver={(e) => onIconDragOver(e, link.id)}
                  onDrop={() => onIconDrop(link.id)}
                  onDragEnd={onDragEnd}
                  onContextMenu={(e) => onContext(e, link.id, "icon")}
                >
                  <div className="relative w-12 h-12 rounded-xl liquid-glass-icon flex items-center justify-center text-muted-foreground overflow-hidden">
                    <span className="text-lg font-bold">{link.name[0]}</span>
                    {faviconForUrl(link.url) && (
                      <img
                        src={faviconForUrl(link.url)}
                        alt=""
                        className="absolute inset-0 m-auto size-[60%] object-contain"
                        onError={(event) => {
                          event.currentTarget.style.display = "none";
                        }}
                      />
                    )}
                  </div>
                  <span className="text-mini text-muted-foreground/80 truncate w-full text-center">
                    {link.name}
                  </span>
                </button>
                {editMode && (
                  <button
                    onClick={() => onDelete(link.id)}
                    className="absolute -top-1 -right-1 size-[18px] bg-destructive rounded-full flex items-center justify-center shadow-[var(--shadow-md)]"
                  >
                    <X className="size-2.5 text-white" />
                  </button>
                )}
              </div>
            );
          })}

          {folderLinks.map(({ folder, links }) => {
            const isOpen = folderOpenStates[folder.id];
            const isDropTarget = dragState.dropTargetId === folder.id;
            return (
              <div key={folder.id} className="group relative">
                <button
                  className={cn(
                    "w-full flex flex-col items-center gap-1.5 p-2 rounded-2xl transition-all hover:bg-white/5",
                    isDropTarget && "ring-2 ring-primary",
                  )}
                  onContextMenu={(e) => onContext(e, folder.id, "folder")}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragState((prev) => ({
                      ...prev,
                      dropTargetId: folder.id,
                      dropPosition: null,
                    }));
                  }}
                  onDrop={() => onDropOnFolder(folder.id)}
                  onDragLeave={() => {
                    setDragState((prev) =>
                      prev.dropTargetId === folder.id
                        ? { ...prev, dropTargetId: null }
                        : prev,
                    );
                  }}
                  onClick={() => onToggleFolder(folder.id)}
                >
                  <div className="w-12 h-12 rounded-xl liquid-glass-icon flex items-center justify-center relative">
                    {isOpen ? (
                      <FolderOpen className="w-5 h-5 text-foreground" />
                    ) : (
                      <Folder className="w-5 h-5 text-muted-foreground" />
                    )}
                    <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-primary rounded-full flex items-center justify-center text-micro text-primary-foreground font-bold">
                      {links.length}
                    </span>
                  </div>
                  <span className="text-mini text-muted-foreground/80 truncate w-full text-center">
                    {folder.name}
                  </span>
                </button>
                {isOpen && (
                  <div className="absolute z-10 mt-1.5 p-2.5 text-foreground rounded-2xl liquid-glass min-w-[190px]">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[13px] font-medium text-foreground">
                        {folder.name}
                      </span>
                      <button
                        type="button"
                        aria-label={t.browser.closeFolderAria(folder.name)}
                        onClick={() => onToggleFolder(folder.id)}
                      >
                        <X className="w-3.5 h-3.5 text-muted-foreground hover:text-muted-foreground" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {links.map((link) => (
                        <button
                          key={link.id}
                          onClick={() => onOpen(link.url)}
                          className="flex flex-col items-center gap-1 p-1.5 rounded-lg hover:bg-white/10 transition-colors"
                        >
                          <span className="relative grid size-6 place-items-center">
                            <span className="text-base font-bold text-muted-foreground">
                              {link.name[0]}
                            </span>
                            {faviconForUrl(link.url) && (
                              <img
                                src={faviconForUrl(link.url)}
                                alt=""
                                className="absolute inset-0 m-auto size-[18px] object-contain"
                                onError={(event) => {
                                  event.currentTarget.style.display = "none";
                                }}
                              />
                            )}
                          </span>
                          <span className="text-micro text-muted-foreground/80 truncate w-full text-center">
                            {link.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

export function DesktopDockBar({
  visibleDockApps,
  compactDesktop,
  tabletDesktop,
  mobileDesktop,
  editMode,
  draggingUrl,
  getAppName,
  getAppDesc,
  onOpenApp,
  onStartDrag,
  onDropApp,
  onClearDragging,
  onRemoveFromDock,
  onOpenAddPanel,
}: {
  visibleDockApps: BrowserDesktopApp[];
  compactDesktop: boolean;
  tabletDesktop: boolean;
  mobileDesktop: boolean;
  editMode: boolean;
  draggingUrl: string | null;
  getAppName: (name: string) => string;
  getAppDesc: (desc: string) => string;
  onOpenApp: (url: string) => void;
  onStartDrag: (event: DragEvent<HTMLElement>, url: string) => void;
  onDropApp: (event: DragEvent<HTMLElement>, targetUrl: string) => void;
  onClearDragging: () => void;
  onRemoveFromDock: (url: string) => void;
  onOpenAddPanel: () => void;
}) {
  const { t } = useI18n();
  const bt = t.browserHome;

  return (
    <div
      className={cn(
        "mx-auto mb-6 flex h-16 max-w-[760px] items-center gap-3 overflow-hidden rounded-2xl px-3 py-1.5 liquid-glass-dock",
        compactDesktop &&
          "absolute bottom-5 left-14 right-5 z-10 mx-0 mb-0 h-14 justify-start gap-2.5 overflow-x-auto rounded-2xl px-3 py-2",
        tabletDesktop &&
          "left-16 right-8 justify-center gap-3 rounded-2xl px-4",
        mobileDesktop && "bottom-4 left-12 right-4 gap-2 h-12 px-2.5",
      )}
    >
      {visibleDockApps.map((app) => (
        <div key={app.url} className="group/dock relative shrink-0">
          <button
            key={app.url}
            type="button"
            draggable={editMode}
            onClick={() => {
              if (!editMode) onOpenApp(app.url);
            }}
            onDragStart={(event) => onStartDrag(event, app.url)}
            onDragOver={(event) => {
              if (editMode) event.preventDefault();
            }}
            onDrop={(event) => onDropApp(event, app.url)}
            onDragEnd={onClearDragging}
            className={cn(
              "group grid size-12 place-items-center rounded-xl transition liquid-glass-icon hover:bg-white/10",
              compactDesktop && "size-11 shrink-0 rounded-xl",
              tabletDesktop && "size-11",
              mobileDesktop && "size-10 rounded-xl",
              editMode && "cursor-move ring-2 ring-primary/50",
              draggingUrl === app.url && "scale-95 opacity-45",
            )}
            title={`${getAppName(app.name)} · ${getAppDesc(app.description)}`}
          >
            <DesktopAppLogo
              app={app}
              className="size-full rounded-xl"
              iconClassName={cn(
                "size-[58%]",
                compactDesktop && "size-[56%]",
                mobileDesktop && "size-[54%]",
              )}
            />
          </button>
          {editMode && (
            <button
              type="button"
              onClick={() => onRemoveFromDock(app.url)}
              className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-destructive text-white shadow-[var(--shadow-md)] transition hover:bg-destructive"
              title={bt.removeFromDock}
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      ))}
      {editMode && (
        <button
          type="button"
          onClick={onOpenAddPanel}
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-lg border-dashed border border-border-subtle/70 text-muted-foreground transition",
            "bg-card/50 hover:bg-card/70 hover:text-muted-foreground",
            compactDesktop && "size-11 rounded-lg",
            tabletDesktop && "size-11",
            mobileDesktop && "size-10 rounded-lg",
          )}
          title={bt.addToDock}
        >
          <Plus className="size-5" />
        </button>
      )}
    </div>
  );
}

export function EditWidgetDialog({
  editWidgetState,
  setEditWidgetState,
  onSave,
}: {
  editWidgetState: EditWidgetState;
  setEditWidgetState: Dispatch<SetStateAction<EditWidgetState>>;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const wt = t.browser.webviewTab;

  return (
    <Dialog
      open={editWidgetState.visible}
      onOpenChange={(open) =>
        setEditWidgetState((prev) => ({ ...prev, visible: open }))
      }
    >
      <DialogContent
        showCloseButton={false}
        className="max-w-md border-border-subtle bg-card/95 p-6 text-foreground backdrop-blur-md"
      >
        <div className="flex items-center justify-between mb-6">
          <DialogTitle className="text-lg font-medium text-foreground">
            {wt.editWidgetDialogTitle}
          </DialogTitle>
          <button
            type="button"
            aria-label={t.common.close}
            onClick={() =>
              setEditWidgetState((prev) => ({ ...prev, visible: false }))
            }
            className="rounded-lg p-1 text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm text-muted-foreground mb-2">
              {wt.editWidgetTitleLabel}
            </label>
            <input
              aria-label={wt.editWidgetTitleLabel}
              type="text"
              value={editWidgetState.title}
              onChange={(e) =>
                setEditWidgetState((prev) => ({
                  ...prev,
                  title: e.target.value,
                }))
              }
              className="w-full bg-input border border-border-subtle rounded-md px-4 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              placeholder={wt.editWidgetTitlePlaceholder}
            />
          </div>
          <div>
            <label className="block text-sm text-muted-foreground mb-2">
              {wt.editWidgetTypeLabel}
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  type: "weather" as const,
                  label: wt.editWidgetTypeWeather,
                },
                {
                  type: "calendar" as const,
                  label: wt.editWidgetTypeCalendar,
                },
                { type: "notes" as const, label: wt.editWidgetTypeNotes },
                { type: "system" as const, label: wt.editWidgetTypeSystem },
                {
                  type: "ai-tools" as const,
                  label: wt.editWidgetTypeAiTools,
                },
                {
                  type: "bookmarks" as const,
                  label: wt.editWidgetTypeBookmarks,
                },
              ].map(({ type, label }) => (
                <button
                  aria-pressed={editWidgetState.type === type}
                  key={type}
                  onClick={() =>
                    setEditWidgetState((prev) => ({ ...prev, type }))
                  }
                  className={cn(
                    "flex flex-col items-center gap-1 p-2 rounded-md border transition-all",
                    editWidgetState.type === type
                      ? "bg-accent border-primary text-foreground"
                      : "bg-card/60 border-border-subtle text-muted-foreground hover:bg-card",
                  )}
                >
                  <span className="text-xs">{label}</span>
                </button>
              ))}
            </div>
          </div>
          <button
            disabled={!editWidgetState.title.trim()}
            onClick={onSave}
            className="w-full py-3 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors font-medium"
          >
            {wt.editWidgetSave}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
