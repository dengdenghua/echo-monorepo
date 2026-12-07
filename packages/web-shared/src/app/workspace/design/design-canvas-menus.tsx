/** Canvas context menu, tidy arrangement popovers, and canvas background settings panel for ``DesignCanvasStage``. */

import {
  ArrowRightIcon,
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
import type { Dispatch, RefObject, SetStateAction } from "react";

import { cn } from "@/lib/utils";

import {
  switchDesignCanvasMode,
  type DesignCanvasClipboard,
  type DesignCanvasDocument,
  type DesignCanvasNode,
  type DesignCanvasTidyMode,
} from "./canvas-model";
import type { CanvasViewState, NodeContextMenuState } from "./design-canvas-stage";
import {
  CANVAS_BACKGROUND_TONES,
  NODE_HEIGHT,
  NODE_WIDTH,
  canvasToneStyle,
} from "./design-canvas-types";

export function DesignCanvasContextMenu({
  nodeContextMenu,
  setNodeContextMenu,
  canvasFileInputRef,
  projectId,
  selectedIds,
  selectedNode,
  canvasClipboard,
  canUndo,
  canRedo,
  undoCanvas,
  redoCanvas,
  pasteSelection,
  duplicateSelection,
  groupSelection,
  ungroupSelection,
  removeSelected,
  downloadNodeAsset,
  copyNodeAssetReference,
  saveNodeToLibrary,
  saveNodeToProject,
  revealNodeAsset,
  addNodeAssetToChat,
  assetAction,
  setAddNodePosition,
  setAddOpen,
  setStickerOpen,
  setRenameNode,
  setTagNode,
}: {
  nodeContextMenu: NodeContextMenuState;
  setNodeContextMenu: Dispatch<SetStateAction<NodeContextMenuState | null>>;
  canvasFileInputRef: RefObject<HTMLInputElement | null>;
  projectId: string | null;
  selectedIds: string[];
  selectedNode: DesignCanvasNode | undefined;
  canvasClipboard: DesignCanvasClipboard | null;
  canUndo: boolean;
  canRedo: boolean;
  undoCanvas: () => void;
  redoCanvas: () => void;
  pasteSelection: (
    clipboard?: DesignCanvasClipboard | null,
    targetCenter?: { x: number; y: number },
  ) => void;
  duplicateSelection: () => void;
  groupSelection: () => void;
  ungroupSelection: () => void;
  removeSelected: () => void;
  downloadNodeAsset: (node: DesignCanvasNode) => Promise<void>;
  copyNodeAssetReference: (node: DesignCanvasNode) => Promise<void>;
  saveNodeToLibrary: (node: DesignCanvasNode) => Promise<void>;
  saveNodeToProject: (node: DesignCanvasNode) => Promise<void>;
  revealNodeAsset: (node: DesignCanvasNode) => Promise<void>;
  addNodeAssetToChat: (node: DesignCanvasNode) => void;
  assetAction: "library" | "project" | null;
  setAddNodePosition: Dispatch<
    SetStateAction<{ x: number; y: number } | null>
  >;
  setAddOpen: Dispatch<SetStateAction<boolean>>;
  setStickerOpen: Dispatch<SetStateAction<boolean>>;
  setRenameNode: Dispatch<
    SetStateAction<{ id: string; value: string } | null>
  >;
  setTagNode: Dispatch<SetStateAction<{ id: string; value: string } | null>>;
}) {
  return (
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
            disabled={!canUndo}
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
            disabled={!canRedo}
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
                  <FolderOpenIcon className="size-3.5" />
                  在 Finder 中打开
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
  );
}

export function DesignCanvasTidyAndSettingsPopovers({
  document,
  setDocument,
  canvasView,
  setCanvasView,
  tidyOpen,
  tidyGroup,
  setTidyGroup,
  tidySnapshot,
  setTidySnapshot,
  applyTidy,
  canvasSettingsOpen,
}: {
  document: DesignCanvasDocument;
  setDocument: (action: SetStateAction<DesignCanvasDocument>) => void;
  canvasView: CanvasViewState;
  setCanvasView: Dispatch<SetStateAction<CanvasViewState>>;
  tidyOpen: boolean;
  tidyGroup: "category" | "layout" | null;
  setTidyGroup: Dispatch<SetStateAction<"category" | "layout" | null>>;
  tidySnapshot: DesignCanvasDocument | null;
  setTidySnapshot: Dispatch<SetStateAction<DesignCanvasDocument | null>>;
  applyTidy: (mode: DesignCanvasTidyMode) => void;
  canvasSettingsOpen: boolean;
}) {
  return (
    <>
      {tidyOpen ? (
        <div className="absolute left-1/2 top-14 z-40 w-36 -translate-x-[142px] rounded-[12px] border border-black/[0.08] bg-popover/95 p-1.5 shadow-[0_16px_40px_-20px_rgba(0,0,0,.38)] backdrop-blur dark:border-white/10">
          {(
            [
              ["category", "分类整理"],
              ["layout", "布局整理"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onMouseEnter={() => setTidyGroup(id)}
              onClick={() => setTidyGroup(id)}
              className={cn(
                "flex h-8 w-full items-center rounded-lg px-2 text-left text-xs hover:bg-muted",
                tidyGroup === id && "bg-muted",
              )}
            >
              <span className="flex-1 font-medium">{label}</span>
              <ArrowRightIcon className="size-3 text-muted-foreground" />
            </button>
          ))}
          {tidyGroup ? (
            <div className="absolute right-[calc(100%+6px)] top-0 w-52 rounded-[12px] border border-black/[0.08] bg-popover/95 p-1.5 shadow-[0_16px_40px_-20px_rgba(0,0,0,.38)] backdrop-blur dark:border-white/10">
              {(tidyGroup === "category"
                ? ([
                    ["connections", "按连线", "按上下游关系分层"],
                    ["media", "按媒体类型", "文本、图片、视频分组"],
                  ] as const)
                : ([
                    ["grid", "网格", "紧凑排列全部节点"],
                    ["horizontal", "水平", "从左到右排列"],
                    ["vertical", "垂直", "从上到下排列"],
                  ] as const)
              ).map(([id, label, description]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => applyTidy(id)}
                  className="flex w-full items-center rounded-lg px-2 py-2 text-left hover:bg-muted"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium">{label}</span>
                    <span className="block text-micro text-muted-foreground">
                      {description}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {tidySnapshot ? (
        <div className="absolute bottom-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-[12px] border border-black/[0.08] bg-popover/95 px-3 py-2 text-xs shadow-[0_12px_30px_-18px_rgba(0,0,0,.45)] backdrop-blur dark:border-white/10">
          <span className="font-medium">已整理画布</span>
          <button
            type="button"
            onClick={() => setTidySnapshot(null)}
            className="rounded-md bg-foreground px-2 py-1 text-background"
          >
            保留
          </button>
          <button
            type="button"
            onClick={() => {
              setDocument(tidySnapshot);
              setTidySnapshot(null);
            }}
            className="rounded-md px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            恢复
          </button>
        </div>
      ) : null}
      {canvasSettingsOpen ? (
        <div className="absolute right-3 top-14 z-40 w-64 max-w-[calc(100%-1.5rem)] max-h-[calc(100%-5rem)] overflow-y-auto rounded-[14px] border border-black/[0.08] bg-popover/95 p-3 shadow-[0_16px_40px_-20px_rgba(0,0,0,.38)] backdrop-blur dark:border-white/10">
          <div className="text-xs font-semibold">画布设置</div>
          <div className="mt-3 text-micro text-muted-foreground">画布模式</div>
          <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-muted/60 p-1">
            {(
              [
                ["freeform", "自由画布"],
                ["workflow", "工作流"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={document.mode === id}
                onClick={() =>
                  setDocument((current) => switchDesignCanvasMode(current, id))
                }
                className={cn(
                  "h-8 rounded-md text-xs",
                  document.mode === id
                    ? "bg-background font-medium shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 text-micro text-muted-foreground">背景样式</div>
          <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-lg bg-muted/60 p-1">
            {(
              [
                ["dots", "点阵"],
                ["grid", "网格"],
                ["none", "纯色"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() =>
                  setCanvasView((current) => ({ ...current, pattern: id }))
                }
                className={cn(
                  "h-7 rounded-md text-micro",
                  canvasView.pattern === id
                    ? "bg-background font-medium shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 text-micro text-muted-foreground">背景颜色</div>
          <div className="mt-2 grid grid-cols-9 gap-1.5">
            {CANVAS_BACKGROUND_TONES.map((tone) => (
              <button
                key={tone.id}
                onClick={() =>
                  setCanvasView((current) => ({
                    ...current,
                    tone: tone.id,
                  }))
                }
                title={tone.label}
                aria-label={`背景颜色：${tone.label}`}
                className={cn(
                  "size-5 rounded-full border border-black/10 bg-[var(--canvas-tone)] dark:border-white/15 dark:bg-[var(--canvas-tone-dark)]",
                  canvasView.tone === tone.id &&
                    "ring-2 ring-foreground ring-offset-1",
                )}
                style={canvasToneStyle(tone)}
              />
            ))}
          </div>
          <div className="mt-3 border-t border-border-subtle pt-2 text-micro text-muted-foreground">
            画布偏好会自动保存在本机
          </div>
        </div>
      ) : null}
    </>
  );
}
