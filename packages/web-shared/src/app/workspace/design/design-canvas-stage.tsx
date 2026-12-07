/** Primary interactive stage, nodes/edges, context menu, minimap, zoom toolbar, and settings panel for ``DesignPage``. */

import {
  ChevronDownIcon,
  Grid2X2Icon,
  MinusIcon,
  PlusIcon,
  Settings2Icon,
  WorkflowIcon,
} from "lucide-react";
import type {
  Dispatch,
  MutableRefObject,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  RefObject,
  SetStateAction,
  WheelEvent as ReactWheelEvent,
} from "react";

import { cn } from "@/lib/utils";

import {
  fitDesignMediaNodeDimensions,
  type DesignCanvasClipboard,
  type DesignCanvasDocument,
  type DesignCanvasNode,
  type DesignCanvasTidyMode,
  type listDesignWorkflowStages,
} from "./canvas-model";
import {
  DesignCanvasContextMenu,
  DesignCanvasTidyAndSettingsPopovers,
} from "./design-canvas-menus";
import { CanvasNode, EdgeLayer } from "./design-canvas-node";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  NODE_HEIGHT,
  NODE_WIDTH,
  STAGE_STATUS_STYLE,
  canvasToneStyle,
  presenceColor,
  type CANVAS_BACKGROUND_TONES,
  type CanvasBackgroundPattern,
  type CanvasBackgroundTone,
  type CanvasPresenceMember,
  type ToolMode,
} from "./design-canvas-types";

export interface CanvasViewState {
  pattern: CanvasBackgroundPattern;
  tone: CanvasBackgroundTone;
  showEdges: boolean;
  showMinimap: boolean;
}

export interface NodeContextMenuState {
  x: number;
  y: number;
  target: "node" | "pane";
  flowX: number;
  flowY: number;
}

export function DesignCanvasStage({
  stageRef,
  canvasFileInputRef,
  presencePointerRef,
  projectId,
  document,
  setDocument,
  workflowStages,
  completedWorkflowStages,
  stagePlanOpen,
  setStagePlanOpen,
  selectedId,
  setSelectedId,
  selectedIds,
  setSelectedIds,
  selectedNode,
  selectionRect,
  connectionSourceId,
  connectionPointer,
  presenceMembers,
  nodeContextMenu,
  setNodeContextMenu,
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
  selectNode,
  moveCanvasNode,
  patchNode,
  beginCanvasTransaction,
  endCanvasTransaction,
  startConnection,
  completeConnection,
  uploadHomeFiles,
  downloadNodeAsset,
  copyNodeAssetReference,
  saveNodeToLibrary,
  saveNodeToProject,
  revealNodeAsset,
  addNodeAssetToChat,
  assetAction,
  toolMode,
  spacePanning,
  zoom,
  setZoom,
  pan,
  canvasView,
  setCanvasView,
  canvasTone,
  minimapBounds,
  fitCanvas,
  tidyOpen,
  setTidyOpen,
  tidyGroup,
  setTidyGroup,
  tidySnapshot,
  setTidySnapshot,
  applyTidy,
  canvasSettingsOpen,
  setCanvasSettingsOpen,
  setAddNodePosition,
  setAddOpen,
  setStickerOpen,
  setRenameNode,
  setTagNode,
  handleStagePointerDown,
  handleStagePointerMove,
  handleWheel,
  children,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  canvasFileInputRef: RefObject<HTMLInputElement | null>;
  presencePointerRef: MutableRefObject<{ x: number; y: number } | null>;
  projectId: string | null;
  document: DesignCanvasDocument;
  setDocument: (action: SetStateAction<DesignCanvasDocument>) => void;
  workflowStages: ReturnType<typeof listDesignWorkflowStages>;
  completedWorkflowStages: number;
  stagePlanOpen: boolean;
  setStagePlanOpen: Dispatch<SetStateAction<boolean>>;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  selectedIds: string[];
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  selectedNode: DesignCanvasNode | undefined;
  selectionRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  connectionSourceId: string | null;
  connectionPointer: { x: number; y: number } | null;
  presenceMembers: CanvasPresenceMember[];
  nodeContextMenu: NodeContextMenuState | null;
  setNodeContextMenu: Dispatch<SetStateAction<NodeContextMenuState | null>>;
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
  selectNode: (id: string, additive: boolean) => void;
  moveCanvasNode: (id: string, x: number, y: number) => void;
  patchNode: (
    id: string,
    patch: Partial<DesignCanvasNode>,
    record?: boolean,
  ) => void;
  beginCanvasTransaction: () => void;
  endCanvasTransaction: () => void;
  startConnection: (
    sourceId: string,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  completeConnection: (targetId: string) => void;
  uploadHomeFiles: (files: FileList | File[]) => Promise<unknown>;
  downloadNodeAsset: (node: DesignCanvasNode) => Promise<void>;
  copyNodeAssetReference: (node: DesignCanvasNode) => Promise<void>;
  saveNodeToLibrary: (node: DesignCanvasNode) => Promise<void>;
  saveNodeToProject: (node: DesignCanvasNode) => Promise<void>;
  revealNodeAsset: (node: DesignCanvasNode) => Promise<void>;
  addNodeAssetToChat: (node: DesignCanvasNode) => void;
  assetAction: "library" | "project" | null;
  toolMode: ToolMode;
  spacePanning: boolean;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  pan: { x: number; y: number };
  canvasView: CanvasViewState;
  setCanvasView: Dispatch<SetStateAction<CanvasViewState>>;
  canvasTone: (typeof CANVAS_BACKGROUND_TONES)[number];
  minimapBounds: {
    minX: number;
    minY: number;
    width: number;
    height: number;
  } | null;
  fitCanvas: () => void;
  tidyOpen: boolean;
  setTidyOpen: Dispatch<SetStateAction<boolean>>;
  tidyGroup: "category" | "layout" | null;
  setTidyGroup: Dispatch<SetStateAction<"category" | "layout" | null>>;
  tidySnapshot: DesignCanvasDocument | null;
  setTidySnapshot: Dispatch<SetStateAction<DesignCanvasDocument | null>>;
  applyTidy: (mode: DesignCanvasTidyMode) => void;
  canvasSettingsOpen: boolean;
  setCanvasSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setAddNodePosition: Dispatch<
    SetStateAction<{ x: number; y: number } | null>
  >;
  setAddOpen: Dispatch<SetStateAction<boolean>>;
  setStickerOpen: Dispatch<SetStateAction<boolean>>;
  setRenameNode: Dispatch<
    SetStateAction<{ id: string; value: string } | null>
  >;
  setTagNode: Dispatch<SetStateAction<{ id: string; value: string } | null>>;
  handleStagePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  handleStagePointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  handleWheel: (event: ReactWheelEvent<HTMLDivElement>) => void;
  children?: ReactNode;
}) {
  return (
    <main
      ref={stageRef}
      data-testid="design-infinite-canvas"
      onPointerDown={handleStagePointerDown}
      onDoubleClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        setAddNodePosition({
          x: (event.clientX - bounds.left - pan.x) / zoom - NODE_WIDTH / 2,
          y: (event.clientY - bounds.top - pan.y) / zoom - NODE_HEIGHT / 2,
        });
        setAddOpen(true);
      }}
      onContextMenu={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        setSelectedId(null);
        setSelectedIds([]);
        setNodeContextMenu({
          x: Math.max(
            8,
            Math.min(event.clientX - bounds.left, bounds.width - 248),
          ),
          y: Math.max(
            8,
            Math.min(event.clientY - bounds.top, bounds.height - 230),
          ),
          target: "pane",
          flowX: (event.clientX - bounds.left - pan.x) / zoom,
          flowY: (event.clientY - bounds.top - pan.y) / zoom,
        });
      }}
      onPointerMove={handleStagePointerMove}
      onPointerLeave={() => {
        presencePointerRef.current = null;
      }}
      onWheel={handleWheel}
      className={cn(
        "relative min-h-0 min-w-0 flex-1 touch-none overflow-clip transition-colors bg-[var(--canvas-tone)] dark:bg-[var(--canvas-tone-dark)]",
        (toolMode === "hand" || spacePanning) &&
          "cursor-grab active:cursor-grabbing",
      )}
      style={canvasToneStyle(canvasTone)}
    >
      <input
        ref={canvasFileInputRef}
        type="file"
        multiple
        hidden
        accept="image/*,video/*,audio/*,.pdf,.txt,.md,.csv,.xls,.xlsx,.ppt,.pptx,.doc,.docx"
        onChange={(event) => {
          if (event.target.files?.length)
            void uploadHomeFiles(event.target.files);
          event.target.value = "";
        }}
      />
      {workflowStages.length > 0 ? (
        <div
          data-testid="design-stage-plan"
          className={cn(
            stagePlanOpen ? "w-[min(420px,calc(100%-24px))]" : "w-auto",
            "absolute left-3 top-14 z-20 rounded-[14px] border border-black/[0.08] bg-popover/92 p-2.5 shadow-[0_8px_24px_-18px_rgba(0,0,0,.45)] backdrop-blur dark:border-white/10",
          )}
        >
          <button
            type="button"
            onClick={() => setStagePlanOpen((open) => !open)}
            aria-expanded={stagePlanOpen}
            aria-controls="design-stage-list"
            className="flex w-full items-center gap-2 px-1"
          >
            <span className="text-xs font-semibold">进度</span>
            <span className="text-micro text-muted-foreground">
              {completedWorkflowStages}/{workflowStages.length}
            </span>
            <ChevronDownIcon
              className={cn(
                "size-3 transition-transform",
                stagePlanOpen && "rotate-180",
              )}
            />
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-core transition-all"
                style={{
                  width: `${(completedWorkflowStages / workflowStages.length) * 100}%`,
                }}
              />
            </span>
          </button>
          <div
            id="design-stage-list"
            hidden={!stagePlanOpen}
            className={cn(
              "mt-2 gap-1 overflow-x-auto pb-0.5",
              stagePlanOpen && "flex",
            )}
          >
            {workflowStages.map((stage) => {
              const status = STAGE_STATUS_STYLE[stage.status];
              return (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(stage.nodeId);
                    setSelectedIds([stage.nodeId]);
                  }}
                  className={cn(
                    "flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-micro transition hover:bg-muted",
                    selectedId === stage.nodeId
                      ? "border-foreground/30 bg-muted font-medium"
                      : "border-transparent",
                  )}
                  title={`${stage.title} · 第 ${stage.attempt} 次尝试`}
                >
                  <span className={cn("size-1.5 rounded-full", status.dot)} />
                  <span>{stage.order}</span>
                  <span>{status.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {canvasView.pattern !== "none" ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-55"
          style={{
            backgroundImage:
              canvasView.pattern === "dots"
                ? "radial-gradient(circle, color-mix(in oklab, var(--foreground) 18%, transparent) 1px, transparent 1px)"
                : "linear-gradient(color-mix(in oklab, var(--foreground) 10%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklab, var(--foreground) 10%, transparent) 1px, transparent 1px)",
            backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
            backgroundPosition: `${pan.x}px ${pan.y}px`,
          }}
        />
      ) : null}
      <div
        className="pointer-events-none absolute left-0 top-0 h-[3000px] w-[4200px] origin-top-left"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {canvasView.showEdges ? (
          <EdgeLayer
            document={document}
            connectionSourceId={connectionSourceId}
            pointer={connectionPointer}
          />
        ) : null}
        {[...document.nodes]
          .sort((left, right) =>
            left.kind === "group" && right.kind !== "group"
              ? -1
              : right.kind === "group" && left.kind !== "group"
                ? 1
                : 0,
          )
          .map((node) => (
            <CanvasNode
              key={node.id}
              node={node}
              selected={selectedIds.includes(node.id)}
              zoom={zoom}
              mode={spacePanning ? "hand" : toolMode}
              onSelect={(additive) => selectNode(node.id, additive)}
              onMove={(x, y) => moveCanvasNode(node.id, x, y)}
              onMoveStart={beginCanvasTransaction}
              onMoveEnd={endCanvasTransaction}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!selectedIds.includes(node.id)) selectNode(node.id, false);
                const bounds = stageRef.current?.getBoundingClientRect();
                setNodeContextMenu({
                  x: Math.max(
                    8,
                    Math.min(
                      event.clientX - (bounds?.left ?? 0),
                      (bounds?.width ?? 900) - 188,
                    ),
                  ),
                  y: Math.max(
                    8,
                    Math.min(
                      event.clientY - (bounds?.top ?? 0),
                      (bounds?.height ?? 700) - 230,
                    ),
                  ),
                  target: "node",
                  flowX: (event.clientX - (bounds?.left ?? 0) - pan.x) / zoom,
                  flowY: (event.clientY - (bounds?.top ?? 0) - pan.y) / zoom,
                });
              }}
              onDownload={() => void downloadNodeAsset(node)}
              onMediaDimensions={(mediaWidth, mediaHeight) => {
                const next = fitDesignMediaNodeDimensions(
                  mediaWidth,
                  mediaHeight,
                );
                if (node.width === next.width && node.height === next.height)
                  return;
                patchNode(node.id, next, false);
              }}
              showPorts={document.mode === "workflow"}
              connecting={connectionSourceId === node.id}
              onStartConnection={(event) => startConnection(node.id, event)}
              onCompleteConnection={() => completeConnection(node.id)}
            />
          ))}
        {selectionRect ? (
          <div
            aria-hidden
            className="absolute border border-core/70 bg-core/10"
            style={{
              transform: `translate(${selectionRect.x}px, ${selectionRect.y}px)`,
              width: selectionRect.width,
              height: selectionRect.height,
            }}
          />
        ) : null}
      </div>
      {!document.nodes.length ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="rounded-[14px] border border-black/[0.06] bg-white/75 px-5 py-3 text-center text-foreground shadow-[0_8px_28px_-20px_rgba(0,0,0,.35)] backdrop-blur dark:border-white/10 dark:bg-white/[0.06]">
            <div className="text-xs font-medium">
              双击画布，自由生成节点
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              拖动框选 · 滚动缩放 · 按住 Space 拖动画布
            </div>
          </div>
        </div>
      ) : null}
      {presenceMembers
        .filter(
          (member) =>
            member.section === "canvas" &&
            typeof member.x === "number" &&
            typeof member.y === "number",
        )
        .map((member) => (
          <div
            key={member.id}
            aria-hidden
            className="pointer-events-none absolute z-10 transition-[left,top] duration-200 ease-out"
            style={{
              left: pan.x + (member.x ?? 0) * zoom,
              top: pan.y + (member.y ?? 0) * zoom,
            }}
          >
            <svg
              width="18"
              height="22"
              viewBox="0 0 18 22"
              className="drop-shadow-sm"
            >
              <path
                d="M2 1.5 16 12l-7.1 1.2L5.4 20Z"
                fill={presenceColor(member)}
                stroke="white"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className="absolute left-3 top-4 whitespace-nowrap rounded-md px-1.5 py-0.5 text-micro font-medium text-background shadow-sm"
              style={{ backgroundColor: presenceColor(member) }}
            >
              {member.display_name}
            </span>
          </div>
        ))}
      {nodeContextMenu ? (
        <DesignCanvasContextMenu
          nodeContextMenu={nodeContextMenu}
          setNodeContextMenu={setNodeContextMenu}
          canvasFileInputRef={canvasFileInputRef}
          projectId={projectId}
          selectedIds={selectedIds}
          selectedNode={selectedNode}
          canvasClipboard={canvasClipboard}
          canUndo={canUndo}
          canRedo={canRedo}
          undoCanvas={undoCanvas}
          redoCanvas={redoCanvas}
          pasteSelection={pasteSelection}
          duplicateSelection={duplicateSelection}
          groupSelection={groupSelection}
          ungroupSelection={ungroupSelection}
          removeSelected={removeSelected}
          downloadNodeAsset={downloadNodeAsset}
          copyNodeAssetReference={copyNodeAssetReference}
          saveNodeToLibrary={saveNodeToLibrary}
          saveNodeToProject={saveNodeToProject}
          revealNodeAsset={revealNodeAsset}
          addNodeAssetToChat={addNodeAssetToChat}
          assetAction={assetAction}
          setAddNodePosition={setAddNodePosition}
          setAddOpen={setAddOpen}
          setStickerOpen={setStickerOpen}
          setRenameNode={setRenameNode}
          setTagNode={setTagNode}
        />
      ) : null}
      {canvasView.showMinimap && minimapBounds ? (
        <button
          type="button"
          onClick={fitCanvas}
          aria-label="小地图，点击适配全部内容"
          className="absolute bottom-16 right-3 z-20 h-28 w-40 overflow-hidden rounded-[12px] border border-black/[0.08] bg-white/88 shadow-[0_8px_24px_-16px_rgba(0,0,0,.4)] backdrop-blur dark:border-white/10 dark:bg-black/70"
        >
          <span className="absolute left-2 top-1.5 text-micro font-medium text-muted-foreground">
            小地图
          </span>
          <span className="absolute inset-x-2 bottom-2 top-6 rounded-lg bg-black/[0.035] dark:bg-white/[0.05]">
            {document.nodes.map((node) => (
              <span
                key={node.id}
                className={cn(
                  "absolute min-h-1 min-w-1 rounded-[2px] border border-black/10 bg-foreground/35",
                  node.id === selectedId && "bg-core/80",
                )}
                style={{
                  left: `${((node.x - minimapBounds.minX) / minimapBounds.width) * 100}%`,
                  top: `${((node.y - minimapBounds.minY) / minimapBounds.height) * 100}%`,
                  width: `${Math.max(4, ((node.width ?? NODE_WIDTH) / minimapBounds.width) * 100)}%`,
                  height: `${Math.max(4, ((node.height ?? NODE_HEIGHT) / minimapBounds.height) * 100)}%`,
                }}
              />
            ))}
          </span>
        </button>
      ) : null}
      <div
        aria-label="画布缩放与视图工具"
        className="absolute left-1/2 top-3 z-20 flex h-9 -translate-x-1/2 items-center gap-0.5 rounded-[12px] border border-border/60 bg-popover/90 px-1 shadow-[0_2px_5px_rgba(0,0,0,.08)] backdrop-blur"
      >
        <button
          data-add-node-trigger
          onClick={() => {
            setTidyOpen((value) => !value);
            setTidyGroup(null);
            setCanvasSettingsOpen(false);
          }}
          className="grid size-7 place-items-center rounded-lg hover:bg-muted"
          title="整理"
        >
          <Grid2X2Icon className="size-3.5" />
        </button>
        <button
          onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - 0.1))}
          className="grid size-7 place-items-center rounded-lg hover:bg-muted"
          title="缩小"
        >
          <MinusIcon className="size-3.5" />
        </button>
        <button
          onClick={fitCanvas}
          className="min-w-10 px-1 text-[10px] text-muted-foreground"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + 0.1))}
          className="grid size-7 place-items-center rounded-lg hover:bg-muted"
          title="放大"
        >
          <PlusIcon className="size-3.5" />
        </button>
        <button
          onClick={() => setCanvasSettingsOpen((value) => !value)}
          className={cn(
            "grid size-7 place-items-center rounded-lg hover:bg-muted",
            canvasSettingsOpen && "bg-muted",
          )}
          title="画布设置"
        >
          <Settings2Icon className="size-3.5" />
        </button>
        <button
          onClick={() =>
            setCanvasView((current) => ({
              ...current,
              showEdges: !current.showEdges,
            }))
          }
          className={cn(
            "grid size-7 place-items-center rounded-lg hover:bg-muted",
            !canvasView.showEdges && "bg-muted",
          )}
          title={canvasView.showEdges ? "隐藏连线" : "显示连线"}
        >
          <WorkflowIcon className="size-3.5" />
        </button>
        <button
          onClick={() =>
            setCanvasView((current) => ({
              ...current,
              showMinimap: !current.showMinimap,
            }))
          }
          className={cn(
            "grid size-7 place-items-center rounded-lg hover:bg-muted",
            canvasView.showMinimap && "bg-muted",
          )}
          title={canvasView.showMinimap ? "关闭小地图" : "小地图"}
        >
          <Grid2X2Icon className="size-3.5" />
        </button>
      </div>
      <DesignCanvasTidyAndSettingsPopovers
        document={document}
        setDocument={setDocument}
        canvasView={canvasView}
        setCanvasView={setCanvasView}
        tidyOpen={tidyOpen}
        tidyGroup={tidyGroup}
        setTidyGroup={setTidyGroup}
        tidySnapshot={tidySnapshot}
        setTidySnapshot={setTidySnapshot}
        applyTidy={applyTidy}
        canvasSettingsOpen={canvasSettingsOpen}
      />
      {connectionSourceId ? (
        <div className="absolute bottom-[68px] left-1/2 z-30 -translate-x-1/2 rounded-full border border-border bg-background/92 px-3 py-1.5 text-micro font-medium text-foreground shadow-sm backdrop-blur">
          拖到目标端口完成连接 · 落到空白处新建并连接 · Esc 取消
        </div>
      ) : null}
      {children}
    </main>
  );
}
