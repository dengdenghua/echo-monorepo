"use client";
import {
  ArrowRightIcon,
  BookOpenIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  FolderIcon,
  Grid2X2Icon,
  HandIcon,
  MessageSquareIcon,
  MinusIcon,
  MousePointer2Icon,
  PlusIcon,
  Settings2Icon,
  SparklesIcon,
  WorkflowIcon,
} from "lucide-react";
import {
  cn,
} from "@/lib/utils";
import {
  switchDesignCanvasMode,
} from "./canvas-model";
import {
  CANVAS_BACKGROUND_TONES,
  canvasToneStyle,
  NODE_WIDTH,
  NODE_HEIGHT,
  MIN_ZOOM,
  MAX_ZOOM,
} from "./design-types";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";
import type { DesignCanvasSyncState } from "./use-design-canvas-sync";
import type { DesignCanvasActionsState } from "./use-design-canvas-actions";
import type { DesignCanvasStageState } from "./use-design-canvas-stage";

export function DesignCanvasToolbars({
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
    assetsOpen,
    canvasSettingsOpen,
    canvasView,
    connectionSourceId,
    document,
    helpOpen,
    selectedId,
    setAddNodePosition,
    setAddOpen,
    setAssetsOpen,
    setCanvasSettingsOpen,
    setCanvasView,
    setClearStickersConfirmOpen,
    setDocument,
    setFeedbackDialog,
    setFeedbackText,
    setHelpDialog,
    setHelpOpen,
    setStickerMode,
    setStickerOpen,
    setTidyGroup,
    setTidyOpen,
    setTidySnapshot,
    setToolMode,
    setToolModeOpen,
    setZoom,
    stickerMode,
    stickerOpen,
    tidyGroup,
    tidyOpen,
    tidySnapshot,
    toolMode,
    toolModeOpen,
    zoom,
  } = base;
  const {
    addSticker,
    applyTidy,
    fitCanvas,
    selectedNode,
  } = actions;
  const {
    minimapBounds,
  } = stage;
  return (
    <>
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
                    <span className="block text-xs font-medium">
                      {label}
                    </span>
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
            {([["freeform", "自由画布"], ["workflow", "工作流"]] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={document.mode === id}
                onClick={() => setDocument((current) => switchDesignCanvasMode(current, id))}
                className={cn("h-8 rounded-md text-xs", document.mode === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >{label}</button>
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
      {connectionSourceId ? (
        <div className="absolute bottom-[68px] left-1/2 z-30 -translate-x-1/2 rounded-full border border-border bg-background/92 px-3 py-1.5 text-micro font-medium text-foreground shadow-sm backdrop-blur">
          拖到目标端口完成连接 · 落到空白处新建并连接 · Esc 取消
        </div>
      ) : null}
      <div className="absolute bottom-4 left-1/2 z-30 flex h-11 -translate-x-1/2 items-center gap-1 rounded-[12px] border border-border/60 bg-popover/90 px-1.5 shadow-[0_2px_5px_rgba(0,0,0,.08)] backdrop-blur">
        <button
          onClick={() => {
            setAddNodePosition(null);
            setAddOpen((value) => !value);
            setStickerOpen(false);
          }}
          className="grid size-8 place-items-center rounded-full bg-foreground text-background"
          title="添加节点"
        >
          <PlusIcon className="size-4" />
        </button>
        <div className="relative flex items-center" data-tool-mode-trigger>
          <button
            type="button"
            onClick={() => setToolMode(toolMode)}
            className="grid size-8 place-items-center rounded-l-lg hover:bg-muted"
            title={toolMode === "select" ? "移动 V" : "小手工具 H"}
          >
            {toolMode === "select" ? (
              <MousePointer2Icon className="size-4" />
            ) : (
              <HandIcon className="size-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setToolModeOpen((value) => !value)}
            className="grid h-8 w-4 place-items-center rounded-r-lg hover:bg-muted"
            aria-label="移动 / 小手工具"
            aria-haspopup="menu"
            aria-expanded={toolModeOpen}
          >
            <ChevronDownIcon className="size-3" />
          </button>
          {toolModeOpen ? (
            <div
              data-tool-mode-menu
              role="menu"
              aria-label="移动 / 小手工具"
              className="absolute bottom-11 left-0 w-36 rounded-[10px] border border-black/[0.08] bg-background p-1 shadow-[0_8px_32px_rgba(0,0,0,.10)]"
            >
              {(
                [
                  ["select", "移动", "V", MousePointer2Icon],
                  ["hand", "小手工具", "H", HandIcon],
                ] as const
              ).map(([id, label, shortcut, Icon]) => (
                <button
                  key={id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={toolMode === id}
                  onClick={() => {
                    setToolMode(id);
                    setToolModeOpen(false);
                  }}
                  className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-xs font-medium hover:bg-muted"
                >
                  <Icon className="size-3.5" />
                  <span>{label}</span>
                  <kbd className="ml-auto text-micro text-muted-foreground">
                    {shortcut}
                  </kbd>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <button
          onClick={() => setAssetsOpen((value) => !value)}
          className={cn(
            "grid size-8 place-items-center rounded-lg",
            assetsOpen ? "bg-muted" : "hover:bg-muted",
          )}
          title="项目资产"
        >
          <FolderIcon className="size-4" />
        </button>
        <div className="relative" data-canvas-help-trigger>
          <button
            type="button"
            onClick={() => setHelpOpen((value) => !value)}
            className="grid size-8 place-items-center rounded-lg hover:bg-muted"
            aria-label="帮助指南"
            aria-haspopup="menu"
            aria-expanded={helpOpen}
          >
            <CircleHelpIcon className="size-4" />
          </button>
          {helpOpen ? (
            <div
              data-canvas-help-menu
              role="menu"
              aria-label="帮助指南"
              className="absolute bottom-11 right-0 w-40 rounded-[10px] border border-black/[0.08] bg-background p-1 shadow-[0_8px_32px_rgba(0,0,0,.10)]"
            >
              {(
                [
                  ["tutorial", "教程", BookOpenIcon],
                  ["feedback", "反馈", MessageSquareIcon],
                  ["wish", "功能许愿", SparklesIcon],
                  ["shortcuts", "快捷键", WorkflowIcon],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setHelpOpen(false);
                    if (id === "tutorial" || id === "shortcuts")
                      setHelpDialog(id);
                    else {
                      setFeedbackDialog(id);
                      setFeedbackText("");
                    }
                  }}
                  className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-xs font-medium hover:bg-muted"
                >
                  <Icon className="size-3.5" />
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {stickerOpen ? (
        <div className="absolute bottom-[72px] left-1/2 z-40 w-72 -translate-x-1/2 rounded-[16px] border border-border/60 bg-popover p-3 shadow-[0_8px_32px_rgba(0,0,0,.08)]">
          <div className="flex items-center">
            <span className="text-[12px] font-semibold">添加贴纸</span>
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => setClearStickersConfirmOpen(true)}
              disabled={!document.nodes.some((node) => node.kind === "sticker")}
              className="text-micro text-muted-foreground hover:text-foreground disabled:opacity-35"
            >
              清空全部贴纸
            </button>
          </div>
          <div className="mt-2 grid grid-cols-8 gap-1">
            {[
              "✨",
              "⭐",
              "❤️",
              "🔥",
              "💡",
              "✅",
              "🎬",
              "🎵",
              "📌",
              "🚀",
              "👏",
              "💬",
              "👀",
              "🎨",
              "⚡",
              "🌈",
            ].map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => addSticker(emoji)}
                className="grid size-7 place-items-center rounded-lg text-lg hover:bg-muted"
              >
                {emoji}
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-muted/65 p-1 text-micro">
            <button
              type="button"
              onClick={() => setStickerMode("follow")}
              className={cn(
                "h-7 rounded-md",
                stickerMode === "follow"
                  ? "bg-background font-medium shadow-sm"
                  : "text-muted-foreground",
              )}
            >
              跟随目标
            </button>
            <button
              type="button"
              onClick={() => setStickerMode("free")}
              className={cn(
                "h-7 rounded-md",
                stickerMode === "free"
                  ? "bg-background font-medium shadow-sm"
                  : "text-muted-foreground",
              )}
            >
              自由贴纸
            </button>
          </div>
          <p className="mt-2 text-micro leading-4 text-muted-foreground">
            {stickerMode === "follow"
              ? selectedNode &&
                selectedNode.kind !== "sticker" &&
                selectedNode.kind !== "group"
                ? `将跟随「${selectedNode.title}」移动`
                : "先选择一个产物；未选择时会作为自由贴纸添加"
              : "自由贴纸固定在画布位置，不跟随产物"}
          </p>
        </div>
      ) : null}
    </>
  );
}
