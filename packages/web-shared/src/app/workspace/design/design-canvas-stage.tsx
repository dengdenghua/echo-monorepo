"use client";
import {
  ChevronDownIcon,
} from "lucide-react";
import {
  cn,
} from "@/lib/utils";
import {
  fitDesignMediaNodeDimensions,
} from "./canvas-model";
import {
  canvasToneStyle,
  presenceColor,
  NODE_WIDTH,
  NODE_HEIGHT,
  STAGE_STATUS_STYLE,
} from "./design-types";
import { EdgeLayer, CanvasNode } from "./design-canvas-node";
import { DesignCanvasContextMenu } from "./design-canvas-context-menu";
import { DesignCanvasToolbars } from "./design-canvas-toolbars";
import { DesignCanvasDialogs } from "./design-canvas-dialogs";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";
import type { DesignCanvasSyncState } from "./use-design-canvas-sync";
import type { DesignCanvasActionsState } from "./use-design-canvas-actions";
import type { DesignCanvasStageState } from "./use-design-canvas-stage";

export function DesignCanvasStage({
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
    beginCanvasTransaction,
    canvasFileInputRef,
    canvasView,
    connectionPointer,
    connectionSourceId,
    document,
    endCanvasTransaction,
    pan,
    presenceMembers,
    presencePointerRef,
    selectedId,
    selectedIds,
    selectionRect,
    setAddNodePosition,
    setAddOpen,
    setNodeContextMenu,
    setSelectedId,
    setSelectedIds,
    setStagePlanOpen,
    spacePanning,
    stagePlanOpen,
    stageRef,
    toolMode,
    zoom,
  } = base;
  const {
    completeConnection,
    downloadNodeAsset,
    moveCanvasNode,
    patchNode,
    selectNode,
    startConnection,
    uploadHomeFiles,
  } = actions;
  const {
    canvasTone,
    completedWorkflowStages,
    handleStagePointerDown,
    handleStagePointerMove,
    handleWheel,
    workflowStages,
  } = stage;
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
          <button type="button" onClick={() => setStagePlanOpen((open) => !open)} aria-expanded={stagePlanOpen} aria-controls="design-stage-list" className="flex w-full items-center gap-2 px-1">
            <span className="text-xs font-semibold">进度</span>
            <span className="text-micro text-muted-foreground">
              {completedWorkflowStages}/{workflowStages.length}
            </span>
            <ChevronDownIcon className={cn("size-3 transition-transform", stagePlanOpen && "rotate-180")} />
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-core transition-all"
                style={{
                  width: `${(completedWorkflowStages / workflowStages.length) * 100}%`,
                }}
              />
            </span>
          </button>
          <div id="design-stage-list" hidden={!stagePlanOpen} className={cn("mt-2 gap-1 overflow-x-auto pb-0.5", stagePlanOpen && "flex")}>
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
      <DesignCanvasContextMenu base={base} sync={sync} actions={actions} stage={stage} />
      <DesignCanvasToolbars base={base} sync={sync} actions={actions} stage={stage} />
      <DesignCanvasDialogs base={base} sync={sync} actions={actions} stage={stage} />
    </main>
  );
}
