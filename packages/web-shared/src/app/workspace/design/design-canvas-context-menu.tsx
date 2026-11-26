"use client";
import {
  CopyIcon,
  CopyPlusIcon,
  DownloadIcon,
  FolderInputIcon,
  FolderOpenIcon,
  GroupIcon,
  LibraryIcon,
  Loader2Icon,
  MessageSquarePlusIcon,
  PencilIcon,
  TagIcon,
  Trash2Icon,
  UngroupIcon,
} from "lucide-react";
import {
  cn,
} from "@/lib/utils";
import {
  NODE_WIDTH,
  NODE_HEIGHT,
} from "./design-types";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";
import type { DesignCanvasSyncState } from "./use-design-canvas-sync";
import type { DesignCanvasActionsState } from "./use-design-canvas-actions";
import type { DesignCanvasStageState } from "./use-design-canvas-stage";

export function DesignCanvasContextMenu({
  base,
  sync,
  actions,
  stage,
}: {
  base: DesignCanvasBaseState;
  sync: DesignCanvasSyncState;
  actions: DesignCanvasActionsState;
  stage: DesignCanvasStageState;
}) {
  const {
    assetAction,
    canvasClipboard,
    canvasFileInputRef,
    nodeContextMenu,
    projectId,
    redoCanvas,
    redoHistoryRef,
    selectedIds,
    setAddNodePosition,
    setAddOpen,
    setNodeContextMenu,
    setRenameNode,
    setStickerOpen,
    setTagNode,
    undoCanvas,
    undoHistoryRef,
  } = base;
  const {
    copyNodeAssetReference,
    downloadNodeAsset,
    duplicateSelection,
    groupSelection,
    pasteSelection,
    removeSelected,
    revealNodeAsset,
    selectedNode,
    ungroupSelection,
  } = actions;
  const {
    addNodeAssetToChat,
    saveNodeToLibrary,
    saveNodeToProject,
  } = stage;
  return (
    <>
      {nodeContextMenu ? (
        <div
          role="menu"
          aria-label="画布节点菜单"
          data-canvas-context-menu
          onPointerDown={(event) => event.stopPropagation()}
          className={cn(
            "absolute z-50 border border-black/[0.08] bg-popover/95 shadow-[0_16px_40px_-18px_rgba(0,0,0,.38)] backdrop-blur dark:border-white/10",
            nodeContextMenu.target === "pane"
              ? "flex w-[240px] flex-col gap-0.5 rounded-lg p-1"
              : "w-48 overflow-hidden rounded-lg p-0",
          )}
          style={{ left: nodeContextMenu.x, top: nodeContextMenu.y }}
        >
          {nodeContextMenu.target === "pane" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  canvasFileInputRef.current?.click();
                  setNodeContextMenu(null);
                }}
                className="flex h-9 w-full items-center justify-between rounded-md px-2 text-left text-sm hover:bg-muted"
              >
                上传
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setAddNodePosition({
                    x: nodeContextMenu.flowX - NODE_WIDTH / 2,
                    y: nodeContextMenu.flowY - NODE_HEIGHT / 2,
                  });
                  setAddOpen(true);
                  setNodeContextMenu(null);
                }}
                className="flex h-9 w-full items-center justify-between rounded-md px-2 text-left text-sm hover:bg-muted"
              >
                添加节点
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setStickerOpen(true);
                  setAddOpen(false);
                  setNodeContextMenu(null);
                }}
                className="flex h-9 w-full items-center justify-between rounded-md px-2 text-left text-sm hover:bg-muted"
              >
                添加贴纸
              </button>
              <div className="my-1 h-px bg-border-subtle" />
              <button
                type="button"
                role="menuitem"
                disabled={!undoHistoryRef.current.length}
                onClick={() => {
                  undoCanvas();
                  setNodeContextMenu(null);
                }}
                className="flex h-9 w-full items-center justify-between rounded-md px-2 text-left text-sm hover:bg-muted disabled:opacity-35"
              >
                <span>撤销</span>
                <kbd className="text-[10px] text-muted-foreground">
                  {typeof navigator !== "undefined" &&
                  /Mac/.test(navigator.userAgent)
                    ? "⌘Z"
                    : "Ctrl+Z"}
                </kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!redoHistoryRef.current.length}
                onClick={() => {
                  redoCanvas();
                  setNodeContextMenu(null);
                }}
                className="flex h-9 w-full items-center justify-between rounded-md px-2 text-left text-sm hover:bg-muted disabled:opacity-35"
              >
                <span>重做</span>
                <kbd className="text-[10px] text-muted-foreground">
                  {typeof navigator !== "undefined" &&
                  /Mac/.test(navigator.userAgent)
                    ? "⇧⌘Z"
                    : "Shift+Ctrl+Z"}
                </kbd>
              </button>
              <div className="my-1 h-px bg-border-subtle" />
              <button
                type="button"
                role="menuitem"
                disabled={!canvasClipboard?.nodes.length}
                onClick={() =>
                  pasteSelection(canvasClipboard, {
                    x: nodeContextMenu.flowX,
                    y: nodeContextMenu.flowY,
                  })
                }
                className="flex h-9 w-full items-center justify-between rounded-md px-2 text-left text-sm hover:bg-muted disabled:opacity-35"
              >
                <span className="flex-1">粘贴</span>
                <kbd className="text-[10px] text-muted-foreground">
                  {typeof navigator !== "undefined" &&
                  /Mac/.test(navigator.userAgent)
                    ? "⌘V"
                    : "Ctrl+V"}
                </kbd>
              </button>
            </>
          ) : (
            <>
              {selectedIds.length === 1 && selectedNode?.asset?.url ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => addNodeAssetToChat(selectedNode)}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                  >
                    <MessageSquarePlusIcon className="size-3.5" />
                    添加到对话
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setNodeContextMenu(null);
                      void copyNodeAssetReference(selectedNode);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                  >
                    <CopyIcon className="size-3.5" />
                    复制
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setNodeContextMenu(null);
                      void downloadNodeAsset(selectedNode);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                  >
                    <DownloadIcon className="size-3.5" />
                    另存为
                  </button>
                </>
              ) : null}
              {selectedIds.length === 1 && selectedNode ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRenameNode({
                      id: selectedNode.id,
                      value: selectedNode.title,
                    });
                    setNodeContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                >
                  <PencilIcon className="size-3.5" />
                  重命名
                </button>
              ) : null}
              {selectedIds.length === 1 && selectedNode ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTagNode({
                      id: selectedNode.id,
                      value: (selectedNode.tags ?? []).join("，"),
                    });
                    setNodeContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                >
                  <TagIcon className="size-3.5" />
                  标签
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                disabled={!selectedIds.length}
                onClick={duplicateSelection}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted disabled:opacity-35"
              >
                <CopyPlusIcon className="size-3.5" />
                复制节点
              </button>
              {selectedIds.length === 1 && selectedNode?.asset?.url ? (
                <>
                  <div className="mx-1.5 my-1.5 h-px bg-border-subtle" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={assetAction !== null}
                    onClick={() => {
                      setNodeContextMenu(null);
                      void saveNodeToLibrary(selectedNode);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted disabled:opacity-50"
                  >
                    {assetAction === "library" ? (
                      <Loader2Icon className="size-3.5 animate-spin" />
                    ) : (
                      <LibraryIcon className="size-3.5" />
                    )}
                    存为资产
                  </button>
                  {projectId && selectedNode.asset.projectId !== projectId ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={assetAction !== null}
                      onClick={() => {
                        setNodeContextMenu(null);
                        void saveNodeToProject(selectedNode);
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted disabled:opacity-50"
                    >
                      {assetAction === "project" ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <FolderInputIcon className="size-3.5" />
                      )}
                      存到项目资产
                    </button>
                  ) : null}
                  {selectedNode.asset.path?.startsWith("/") &&
                  window.echo?.desktop ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setNodeContextMenu(null);
                        void revealNodeAsset(selectedNode);
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                    >
                      <FolderOpenIcon className="size-3.5" />在 Finder 中打开
                    </button>
                  ) : null}
                </>
              ) : null}
            </>
          )}
          {nodeContextMenu.target === "node" &&
          (selectedIds.length > 1 || selectedNode?.kind === "group") ? (
            <>
              <div className="mx-1.5 my-1.5 h-px bg-border-subtle" />
              {selectedNode?.kind === "group" ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    ungroupSelection();
                    setNodeContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                >
                  <UngroupIcon className="size-3.5" />
                  解散分组
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    groupSelection();
                    setNodeContextMenu(null);
                  }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                >
                  <GroupIcon className="size-3.5" />
                  编组
                </button>
              )}
            </>
          ) : null}
          {nodeContextMenu.target === "node" && selectedIds.length ? (
            <>
              <div className="mx-1.5 my-1.5 h-px bg-border-subtle" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  removeSelected();
                  setNodeContextMenu(null);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm font-medium text-destructive hover:bg-destructive/10"
              >
                <Trash2Icon className="size-3.5" />
                <span className="flex-1">删除</span>
                <kbd className="text-micro opacity-65">⌫</kbd>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
