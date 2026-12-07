/** State, persistence, drag/drop, and CRUD handlers for the customizable browser desktop board. */

import type { DragEvent, MouseEvent as ReactMouseEvent } from "react";
import { useCallback, useEffect, useState } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { swallow } from "@/core/utils/log";

import {
  FOLDERS_KEY,
  QUICK_LINKS_KEY,
  WIDGETS_KEY,
  type ContextMenuState,
  type DragState,
  type EditWidgetState,
  type QuickLink,
  type UserFolder,
  type Widget,
} from "./catalog";

type PromptFn = (opts: {
  title: string;
  defaultValue?: string;
}) => Promise<string | null>;

type ConfirmFn = (opts: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
}) => Promise<boolean>;

function readStoredList<T>(key: string): T[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    swallow(e);
    return [];
  }
}

export function useDesktopBoard({
  prompt,
  confirm,
}: {
  prompt: PromptFn;
  confirm: ConfirmFn;
}) {
  const { t } = useI18n();
  const wt = t.browser.webviewTab;
  const [quickLinks, setQuickLinks] = useState<QuickLink[]>(() =>
    readStoredList<QuickLink>(QUICK_LINKS_KEY),
  );
  const [folders, setFolders] = useState<UserFolder[]>(() =>
    readStoredList<UserFolder>(FOLDERS_KEY),
  );
  const [widgets, setWidgets] = useState<Widget[]>(() =>
    readStoredList<Widget>(WIDGETS_KEY),
  );
  const [folderOpenStates, setFolderOpenStates] = useState<
    Record<string, boolean>
  >({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    visible: false,
    x: 0,
    y: 0,
    targetId: null,
    targetType: "background",
  });
  const [dragState, setDragState] = useState<DragState>({
    draggedId: null,
    draggedType: null,
    dropTargetId: null,
    dropPosition: null,
  });
  const [editWidgetState, setEditWidgetState] = useState<EditWidgetState>({
    visible: false,
    widgetId: null,
    title: "",
    type: "notes",
    size: "medium",
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(QUICK_LINKS_KEY, JSON.stringify(quickLinks));
  }, [quickLinks]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders));
  }, [folders]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(WIDGETS_KEY, JSON.stringify(widgets));
  }, [widgets]);

  const handleContext = useCallback(
    (
      e: ReactMouseEvent,
      id: string | null,
      type: ContextMenuState["targetType"],
    ) => {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu({
        visible: true,
        x: Math.min(e.clientX, window.innerWidth - 180),
        y: Math.min(e.clientY, window.innerHeight - 300),
        targetId: id,
        targetType: type,
      });
    },
    [],
  );

  const handleBackgroundContext = useCallback(
    (e: ReactMouseEvent) => {
      handleContext(e, null, "background");
    },
    [handleContext],
  );

  const handleEdit = useCallback(
    async (id: string) => {
      const widget = widgets.find((w) => w.id === id);
      if (widget) {
        setEditWidgetState({
          visible: true,
          widgetId: id,
          title: widget.title,
          type: widget.type,
          size: widget.size,
        });
        return;
      }
      const link = quickLinks.find((item) => item.id === id);
      if (link) {
        const name = await prompt({
          title: wt.promptSiteName,
          defaultValue: link.name,
        });
        if (!name) return;
        const url = await prompt({
          title: wt.promptSiteUrl,
          defaultValue: link.url,
        });
        if (!url) return;
        setQuickLinks((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  name,
                  url: url.startsWith("http") ? url : `https://${url}`,
                }
              : item,
          ),
        );
        return;
      }
      const folder = folders.find((item) => item.id === id);
      if (folder) {
        const name = await prompt({
          title: wt.promptFolderName,
          defaultValue: folder.name,
        });
        if (!name) return;
        setFolders((prev) =>
          prev.map((item) => (item.id === id ? { ...item, name } : item)),
        );
      }
    },
    [
      folders,
      prompt,
      quickLinks,
      widgets,
      wt.promptFolderName,
      wt.promptSiteName,
      wt.promptSiteUrl,
    ],
  );

  const handleSaveWidget = useCallback(() => {
    const { widgetId, title, type, size } = editWidgetState;
    if (!widgetId) return;
    setWidgets((prev) =>
      prev.map((w) => (w.id === widgetId ? { ...w, title, type, size } : w)),
    );
    setEditWidgetState({
      visible: false,
      widgetId: null,
      title: "",
      type: "notes",
      size: "medium",
    });
  }, [editWidgetState]);

  const handleDelete = useCallback(
    async (id: string) => {
      if (
        !(await confirm({
          title: wt.deleteConfirmTitle,
          description: `${widgets.find((item) => item.id === id)?.title ?? quickLinks.find((item) => item.id === id)?.name ?? folders.find((item) => item.id === id)?.name ?? ""} — ${wt.deleteConfirmDescription}`,
          confirmLabel: wt.ctxDelete,
          destructive: true,
        }))
      )
        return;
      setQuickLinks((prev) => prev.filter((l) => l.id !== id));
      setWidgets((prev) => prev.filter((w) => w.id !== id));
      setFolders((prev) =>
        prev.map((f) => ({
          ...f,
          linkIds: f.linkIds.filter((linkId) => linkId !== id),
        })),
      );
    },
    [
      confirm,
      widgets,
      quickLinks,
      folders,
      wt.ctxDelete,
      wt.deleteConfirmDescription,
      wt.deleteConfirmTitle,
    ],
  );

  const handleResize = useCallback((id: string, size: string) => {
    if (size !== "small" && size !== "medium" && size !== "large") return;
    setWidgets((prev) =>
      prev.map((widget) =>
        widget.id === id ? { ...widget, size } : widget,
      ),
    );
  }, []);

  const handleAddWidget = useCallback(
    (type: Widget["type"] = "notes", title = wt.newWidget) => {
      const newWidget: Widget = {
        id: `w-${Date.now()}`,
        type,
        size: "medium",
        title,
      };
      setWidgets((prev) => [...prev, newWidget]);
    },
    [wt.newWidget],
  );

  const handleAddIcon = useCallback(async () => {
    const name = await prompt({ title: wt.promptSiteName });
    if (!name) return;
    const url = await prompt({ title: wt.promptSiteUrl });
    if (!url) return;
    const newLink: QuickLink = {
      id: Date.now().toString(),
      name,
      url: url.startsWith("http") ? url : `https://${url}`,
      icon: "Globe",
      category: "tool",
    };
    setQuickLinks((prev) => [...prev, newLink]);
  }, [prompt, wt.promptSiteName, wt.promptSiteUrl]);

  const handleCreateFolder = useCallback(async () => {
    const name = await prompt({ title: wt.promptFolderName });
    if (!name) return;
    const newFolder: UserFolder = {
      id: `folder-${Date.now()}`,
      name,
      linkIds: [],
    };
    setFolders((prev) => [...prev, newFolder]);
  }, [prompt, wt.promptFolderName]);

  const handleWidgetDragStart = useCallback((id: string) => {
    setDragState({
      draggedId: id,
      draggedType: "widget",
      dropTargetId: null,
      dropPosition: null,
    });
  }, []);

  const handleWidgetDragOver = useCallback(
    (e: DragEvent<HTMLElement>, id: string) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const position = e.clientY < midY ? "before" : "after";
      setDragState((prev) => ({
        ...prev,
        dropTargetId: id,
        dropPosition: position,
      }));
    },
    [],
  );

  const handleWidgetDrop = useCallback(
    (targetId: string) => {
      const { draggedId, draggedType, dropPosition } = dragState;
      if (!draggedId || draggedType !== "widget" || draggedId === targetId)
        return;
      setWidgets((prev) => {
        const draggedIndex = prev.findIndex((w) => w.id === draggedId);
        const targetIndex = prev.findIndex((w) => w.id === targetId);
        if (draggedIndex === -1 || targetIndex === -1) return prev;
        const newWidgets = [...prev];
        const [draggedWidget] = newWidgets.splice(draggedIndex, 1);
        const newTargetIndex = newWidgets.findIndex((w) => w.id === targetId);
        const insertIndex =
          dropPosition === "after" ? newTargetIndex + 1 : newTargetIndex;
        if (draggedWidget) newWidgets.splice(insertIndex, 0, draggedWidget);
        return newWidgets;
      });
      setDragState({
        draggedId: null,
        draggedType: null,
        dropTargetId: null,
        dropPosition: null,
      });
    },
    [dragState],
  );

  const handleIconDragStart = useCallback((id: string) => {
    setDragState({
      draggedId: id,
      draggedType: "icon",
      dropTargetId: null,
      dropPosition: null,
    });
  }, []);

  const handleIconDragOver = useCallback(
    (e: DragEvent<HTMLElement>, id: string) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const midX = rect.left + rect.width / 2;
      const position = e.clientX < midX ? "before" : "after";
      setDragState((prev) => ({
        ...prev,
        dropTargetId: id,
        dropPosition: position,
      }));
    },
    [],
  );

  const handleIconDrop = useCallback(
    (targetId: string) => {
      const { draggedId, draggedType, dropPosition } = dragState;
      if (!draggedId || draggedType !== "icon" || draggedId === targetId)
        return;
      setQuickLinks((prev) => {
        const nextStandaloneLinks = prev.filter((l) => !l.folderId);
        const draggedIndex = nextStandaloneLinks.findIndex(
          (l) => l.id === draggedId,
        );
        const targetIndex = nextStandaloneLinks.findIndex(
          (l) => l.id === targetId,
        );
        if (draggedIndex === -1 || targetIndex === -1) return prev;
        const draggedLink = prev.find((l) => l.id === draggedId);
        if (!draggedLink) return prev;
        const [removedDragged] = nextStandaloneLinks.splice(draggedIndex, 1);
        const newTargetIndex = nextStandaloneLinks.findIndex(
          (l) => l.id === targetId,
        );
        const insertIndex =
          dropPosition === "after" ? newTargetIndex + 1 : newTargetIndex;
        if (removedDragged)
          nextStandaloneLinks.splice(insertIndex, 0, removedDragged);
        const nextFolderLinks = prev.filter((l) => l.folderId);
        return [...nextStandaloneLinks, ...nextFolderLinks];
      });
      setDragState({
        draggedId: null,
        draggedType: null,
        dropTargetId: null,
        dropPosition: null,
      });
    },
    [dragState],
  );

  const handleDropOnFolder = useCallback(
    (folderId: string) => {
      const { draggedId, draggedType } = dragState;
      if (!draggedId || draggedType !== "icon") return;
      setFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? {
                ...f,
                linkIds: f.linkIds.includes(draggedId)
                  ? f.linkIds
                  : [...f.linkIds, draggedId],
              }
            : f,
        ),
      );
      setQuickLinks((prev) =>
        prev.map((l) => (l.id === draggedId ? { ...l, folderId } : l)),
      );
      setDragState({
        draggedId: null,
        draggedType: null,
        dropTargetId: null,
        dropPosition: null,
      });
    },
    [dragState],
  );

  const toggleFolder = useCallback((folderId: string) => {
    setFolderOpenStates((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  }, []);

  const handleDragEnd = useCallback(() => {
    setDragState({
      draggedId: null,
      draggedType: null,
      dropTargetId: null,
      dropPosition: null,
    });
  }, []);

  const standaloneLinks = quickLinks.filter((l) => !l.folderId);
  const folderLinks = folders.map((folder) => ({
    folder,
    links: quickLinks.filter((l) => folder.linkIds.includes(l.id)),
  }));

  return {
    widgets,
    contextMenu,
    setContextMenu,
    dragState,
    setDragState,
    editWidgetState,
    setEditWidgetState,
    folderOpenStates,
    standaloneLinks,
    folderLinks,
    handleContext,
    handleBackgroundContext,
    handleEdit,
    handleSaveWidget,
    handleDelete,
    handleResize,
    handleAddWidget,
    handleAddIcon,
    handleCreateFolder,
    handleWidgetDragStart,
    handleWidgetDragOver,
    handleWidgetDrop,
    handleIconDragStart,
    handleIconDragOver,
    handleIconDrop,
    handleDropOnFolder,
    toggleFolder,
    handleDragEnd,
  };
}
