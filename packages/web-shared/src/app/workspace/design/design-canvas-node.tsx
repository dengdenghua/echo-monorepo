"use client";

import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AudioLinesIcon,
  CirclePlayIcon,
  DownloadIcon,
  ImageIcon,
  VideoIcon,
} from "lucide-react";

import { getBackendBaseURL } from "@/core/config";
import { cn } from "@/lib/utils";

import { type DesignCanvasDocument, type DesignCanvasNode } from "./canvas-model";
import {
  GROUP_TONES,
  KIND_STYLE,
  NODE_HEIGHT,
  NODE_WIDTH,
  STAGE_STATUS_STYLE,
  type GroupTone,
  type ToolMode,
} from "./design-canvas-types";

export function EdgeLayer({
  document,
  connectionSourceId,
  pointer,
}: {
  document: DesignCanvasDocument;
  connectionSourceId?: string | null;
  pointer?: { x: number; y: number } | null;
}) {
  if (document.mode !== "workflow") return null;
  const connectionSource = connectionSourceId
    ? document.nodes.find((node) => node.id === connectionSourceId)
    : null;
  return (
    <svg className="pointer-events-none absolute inset-0 size-full overflow-visible">
      {document.edges.map((edge) => {
        const source = document.nodes.find((node) => node.id === edge.source);
        const target = document.nodes.find((node) => node.id === edge.target);
        if (!source || !target) return null;
        const sx = source.x + (source.width ?? NODE_WIDTH);
        const sy = source.y + (source.height ?? NODE_HEIGHT) / 2;
        const tx = target.x;
        const ty = target.y + (target.height ?? NODE_HEIGHT) / 2;
        const bend = Math.max(64, Math.abs(tx - sx) * 0.45);
        return (
          <path
            key={edge.id}
            d={`M ${sx} ${sy} C ${sx + bend} ${sy}, ${tx - bend} ${ty}, ${tx} ${ty}`}
            fill="none"
            className="stroke-foreground/25"
            strokeWidth="1.5"
          />
        );
      })}
      {connectionSource && pointer ? (
        <path
          d={`M ${connectionSource.x + (connectionSource.width ?? NODE_WIDTH)} ${connectionSource.y + (connectionSource.height ?? NODE_HEIGHT) / 2} C ${connectionSource.x + (connectionSource.width ?? NODE_WIDTH) + 80} ${connectionSource.y + (connectionSource.height ?? NODE_HEIGHT) / 2}, ${pointer.x - 80} ${pointer.y}, ${pointer.x} ${pointer.y}`}
          fill="none"
          className="stroke-core"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
      ) : null}
    </svg>
  );
}

export function CanvasNode({
  node,
  selected,
  zoom,
  mode,
  onSelect,
  onMove,
  onMoveStart,
  onMoveEnd,
  onContextMenu,
  onDownload,
  onMediaDimensions,
  showPorts,
  connecting,
  onStartConnection,
  onCompleteConnection,
}: {
  node: DesignCanvasNode;
  selected: boolean;
  zoom: number;
  mode: ToolMode;
  onSelect: (additive: boolean) => void;
  onMove: (x: number, y: number) => void;
  onMoveStart: () => void;
  onMoveEnd: () => void;
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onDownload: () => void;
  onMediaDimensions: (width: number, height: number) => void;
  showPorts: boolean;
  connecting: boolean;
  onStartConnection: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onCompleteConnection: () => void;
}) {
  const style = KIND_STYLE[node.kind] ?? KIND_STYLE.text;
  const stageStyle = node.stage ? STAGE_STATUS_STYLE[node.stage.status] : null;
  const assetPreviewUrl = node.asset?.url
    ? node.asset.url.startsWith("/")
      ? `${getBackendBaseURL()}${node.asset.url}`
      : node.asset.url
    : null;
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (mode !== "select") return;
    event.stopPropagation();
    onSelect(event.shiftKey || event.metaKey);
    onMoveStart();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = node.x;
    const originY = node.y;
    const move = (next: PointerEvent) =>
      onMove(
        originX + (next.clientX - startX) / zoom,
        originY + (next.clientY - startY) / zoom,
      );
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      onMoveEnd();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
  };

  if (node.kind === "sticker") {
    return (
      <div
        data-testid={`design-node-${node.id}`}
        onPointerDown={startDrag}
        onContextMenu={onContextMenu}
        className={cn(
          "pointer-events-auto absolute grid select-none place-items-center rounded-[14px] text-[34px] drop-shadow-sm transition hover:scale-105",
          mode === "select" && "cursor-grab active:cursor-grabbing",
          selected &&
            "bg-white/75 ring-[3px] ring-foreground/10 backdrop-blur dark:bg-black/45",
        )}
        style={{
          width: node.width ?? 56,
          height: node.height ?? 56,
          transform: `translate(${node.x}px, ${node.y}px)`,
        }}
        title={node.attachedTo ? "跟随目标" : "自由贴纸"}
      >
        {node.emoji || "✨"}
      </div>
    );
  }

  if (node.kind === "group") {
    const groupColor = node.color === "orange" ? "red" : node.color;
    const tone = GROUP_TONES[groupColor as GroupTone] ?? GROUP_TONES.purple;
    return (
      <div
        data-testid={`design-node-${node.id}`}
        onPointerDown={startDrag}
        onContextMenu={onContextMenu}
        className={cn(
          "pointer-events-auto absolute rounded-[18px] border border-dashed transition",
          tone.frame,
          mode === "select" && "cursor-grab active:cursor-grabbing",
          selected && "ring-[3px] ring-core/15",
        )}
        style={{
          width: node.width ?? NODE_WIDTH,
          height: node.height ?? NODE_HEIGHT,
          transform: `translate(${node.x}px, ${node.y}px)`,
        }}
      >
        <span className="absolute left-3 top-2 rounded-md bg-card/90 px-2 py-1 text-xs font-medium shadow-sm backdrop-blur">
          {node.title} · {node.childIds?.length ?? 0}
        </span>
      </div>
    );
  }

  const isMediaNode =
    Boolean(assetPreviewUrl) &&
    (node.kind === "image" || node.kind === "video" || node.kind === "audio");

  if (isMediaNode) {
    const width = node.width ?? NODE_WIDTH;
    const height = node.height ?? (node.kind === "audio" ? 88 : 240);
    const bodyHeight = Math.max(64, height - 25);
    return (
      <div
        data-testid={`design-node-${node.id}`}
        data-media-node={node.kind}
        onPointerDown={startDrag}
        onContextMenu={onContextMenu}
        className={cn(
          "group/media pointer-events-auto absolute select-none",
          mode === "select" && "cursor-grab active:cursor-grabbing",
        )}
        style={{
          width,
          height,
          transform: `translate(${node.x}px, ${node.y}px)`,
        }}
      >
        <div className="flex h-[21px] items-start gap-1.5 px-0.5 text-xs leading-4">
          {node.kind === "image" ? (
            <ImageIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          ) : node.kind === "video" ? (
            <VideoIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          ) : (
            <AudioLinesIcon className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate font-medium text-foreground/85">
            {node.title}
          </span>
          {stageStyle ? (
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 py-0.5 text-micro font-medium",
                stageStyle.pill,
              )}
            >
              {stageStyle.label}
            </span>
          ) : (
            <span className="shrink-0 text-micro text-muted-foreground opacity-0 transition-opacity group-hover/media:opacity-100">
              {style.label}
            </span>
          )}
        </div>
        <div
          className={cn(
            "relative overflow-hidden rounded-[12px] border border-black/[0.07] bg-muted shadow-[0_2px_7px_rgba(0,0,0,.08)] transition dark:border-white/10",
            selected
              ? "ring-[3px] ring-foreground/12"
              : "group-hover/media:border-foreground/20",
          )}
          style={{ height: bodyHeight }}
        >
          {node.kind === "image" ? (
            <img
              src={assetPreviewUrl ?? undefined}
              alt={node.title}
              draggable={false}
              onLoad={(event) =>
                onMediaDimensions(
                  event.currentTarget.naturalWidth,
                  event.currentTarget.naturalHeight,
                )
              }
              className="size-full object-cover"
            />
          ) : node.kind === "video" ? (
            <video
              src={assetPreviewUrl ?? undefined}
              controls
              preload="metadata"
              onLoadedMetadata={(event) =>
                onMediaDimensions(
                  event.currentTarget.videoWidth,
                  event.currentTarget.videoHeight,
                )
              }
              onPointerDown={(event) => event.stopPropagation()}
              className="size-full bg-black object-cover"
            />
          ) : (
            <div className="flex size-full items-center gap-3 bg-gradient-to-br from-white/80 to-muted/75 px-3 dark:from-white/[0.07] dark:to-black/10">
              <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted">
                <CirclePlayIcon className="size-4" />
              </span>
              <audio
                src={assetPreviewUrl ?? undefined}
                controls
                preload="metadata"
                onPointerDown={(event) => event.stopPropagation()}
                className="h-8 min-w-0 flex-1"
              />
            </div>
          )}
          <button
            type="button"
            aria-label={`下载 ${node.title}`}
            title="另存为"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onDownload();
            }}
            className="absolute right-2 top-2 grid size-7 place-items-center rounded-[8px] border border-black/[0.08] bg-white/90 text-foreground/80 opacity-0 shadow-sm backdrop-blur transition hover:bg-white group-hover/media:opacity-100 focus-visible:opacity-100 dark:border-white/10 dark:bg-black/70"
          >
            <DownloadIcon className="size-3.5" />
          </button>
        </div>
        {showPorts ? (
          <button
            type="button"
            data-connection-target={node.id}
            aria-label={`连接到 ${node.title}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onCompleteConnection();
            }}
            className="absolute -left-1.5 z-10 size-3 rounded-full border-2 border-card bg-foreground/35 hover:scale-125 hover:bg-core"
            style={{ top: height / 2 - 6 }}
          />
        ) : null}
        {showPorts ? (
          <button
            type="button"
            aria-label={`从 ${node.title} 开始连接`}
            onPointerDown={(event) => {
              event.stopPropagation();
              onStartConnection(event);
            }}
            onClick={(event) => event.stopPropagation()}
            className={cn(
              "absolute -right-1.5 z-10 size-3 rounded-full border-2 border-card bg-foreground/55 hover:scale-125 hover:bg-core",
              connecting && "scale-125 bg-core ring-4 ring-core/15",
            )}
            style={{ top: height / 2 - 6 }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div
      data-testid={`design-node-${node.id}`}
      onPointerDown={startDrag}
      onContextMenu={onContextMenu}
      className={cn(
        "pointer-events-auto absolute rounded-[16px] border border-border bg-card shadow-[0_2px_5px_rgba(0,0,0,.08)] transition dark:shadow-[0_2px_5px_rgba(0,0,0,.15)]",
        mode === "select" && "cursor-grab active:cursor-grabbing",
        selected
          ? "border-foreground/45 ring-[3px] ring-foreground/8"
          : "hover:border-foreground/25",
      )}
      style={{
        width: node.width ?? NODE_WIDTH,
        minHeight: NODE_HEIGHT,
        height: node.height,
        transform: `translate(${node.x}px, ${node.y}px)`,
      }}
    >
      <div className="h-1 rounded-t-[15px] bg-foreground/10" />
      <div className="p-3.5">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg bg-muted">
            <span className="text-xs font-semibold text-foreground/70">
              {style.label.slice(0, 2)}
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold">
              {node.title}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {style.label}
            </div>
          </div>
          {stageStyle ? (
            <span
              className={cn(
                "shrink-0 rounded-full px-2 py-1 text-micro font-medium",
                stageStyle.pill,
              )}
            >
              {stageStyle.label}
            </span>
          ) : (
            <span className="size-1.5 rounded-full bg-core" />
          )}
        </div>
        {node.kind === "image" && assetPreviewUrl ? (
          <img
            src={assetPreviewUrl}
            alt=""
            className="mt-2.5 h-24 w-full rounded-[10px] border border-black/[0.06] object-cover"
          />
        ) : null}
        <p className="mt-2.5 line-clamp-2 text-xs leading-[17px] text-muted-foreground">
          {node.description}
        </p>
      </div>
      {showPorts ? (
        <button
          type="button"
          data-connection-target={node.id}
          aria-label={`连接到 ${node.title}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onCompleteConnection();
          }}
          className="absolute -left-1.5 z-10 size-3 rounded-full border-2 border-card bg-foreground/35 hover:scale-125 hover:bg-core"
          style={{ top: (node.height ?? NODE_HEIGHT) / 2 - 6 }}
        />
      ) : null}
      {showPorts ? (
        <button
          type="button"
          aria-label={`从 ${node.title} 开始连接`}
          onPointerDown={(event) => {
            event.stopPropagation();
            onStartConnection(event);
          }}
          onClick={(event) => event.stopPropagation()}
          className={cn(
            "absolute -right-1.5 z-10 size-3 rounded-full border-2 border-card bg-foreground/55 hover:scale-125 hover:bg-core",
            connecting && "scale-125 bg-core ring-4 ring-core/15",
          )}
          style={{ top: (node.height ?? NODE_HEIGHT) / 2 - 6 }}
        />
      ) : null}
    </div>
  );
}
