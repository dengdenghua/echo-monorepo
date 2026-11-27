/** Bottom canvas dock, sticker picker, dialogs, inspector drawer, and embedded editor surfaces for ``DesignPage``. */

import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  FolderIcon,
  HandIcon,
  Loader2Icon,
  MessageSquareIcon,
  MousePointer2Icon,
  PlusIcon,
  Redo2Icon,
  SparklesIcon,
  Trash2Icon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getBackendBaseURL } from "@/core/config";
import type { DesignCapabilities } from "@/core/design/capabilities";
import { cn } from "@/lib/utils";

import {
  disconnectDesignEdge,
  setDesignStageStatus,
  type designStageBlockers,
  type DesignCanvasDeletionPlan,
  type DesignCanvasDocument,
  type DesignCanvasNode,
  type DesignNodeKind,
} from "./canvas-model";
import { ComfyWorkflowEditor } from "./comfy-workflow-editor";
import { DesignCanvasDialogs } from "./design-canvas-dialogs";
import { AddNodePopover } from "./design-canvas-panels";
import {
  GROUP_TONES,
  NODE_HEIGHT,
  NODE_WIDTH,
  STAGE_STATUS_STYLE,
  type EmbeddedSurface,
  type GroupTone,
  type ToolMode,
} from "./design-canvas-types";
import { DirectorStage } from "./director-stage";
import { PluginNodeFrame } from "./plugin-node-frame";

function isGroupTone(key: string): key is GroupTone {
  return key in GROUP_TONES;
}

export function DesignCanvasOverlays({
  stageRef,
  projectId,
  document,
  setDocument,
  selectedNode,
  selectedStageBlockers,
  setSelectedId,
  setSelectedIds,
  patchNode,
  beginCanvasTransaction,
  endCanvasTransaction,
  addNode,
  addSticker,
  removeSelected,
  applyDeletion,
  runCanvas,
  submitDesignFeedback,
  pan,
  zoom,
  toolMode,
  setToolMode,
  toolModeOpen,
  setToolModeOpen,
  assetsOpen,
  setAssetsOpen,
  helpOpen,
  setHelpOpen,
  helpDialog,
  setHelpDialog,
  feedbackDialog,
  setFeedbackDialog,
  feedbackText,
  setFeedbackText,
  feedbackSaving,
  stickerOpen,
  setStickerOpen,
  stickerMode,
  setStickerMode,
  clearStickersConfirmOpen,
  setClearStickersConfirmOpen,
  addOpen,
  setAddOpen,
  addNodePosition,
  setAddNodePosition,
  renameNode,
  setRenameNode,
  tagNode,
  setTagNode,
  pendingLargeDelete,
  setPendingLargeDelete,
  embeddedSurface,
  setEmbeddedSurface,
  comfyNative,
  setComfyNative,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  projectId: string | null;
  document: DesignCanvasDocument;
  setDocument: (action: SetStateAction<DesignCanvasDocument>) => void;
  selectedNode: DesignCanvasNode | undefined;
  selectedStageBlockers: ReturnType<typeof designStageBlockers>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  patchNode: (
    id: string,
    patch: Partial<DesignCanvasNode>,
    record?: boolean,
  ) => void;
  beginCanvasTransaction: () => void;
  endCanvasTransaction: () => void;
  addNode: (
    kind: DesignNodeKind,
    title: string,
    description: string,
    binding?: DesignCanvasNode["binding"],
    extras?: Pick<DesignCanvasNode, "asset" | "height" | "width">,
  ) => string;
  addSticker: (emoji: string) => void;
  removeSelected: () => void;
  applyDeletion: (nodeIds: string[]) => void;
  runCanvas: (extra?: string, capabilities?: DesignCapabilities) => void;
  submitDesignFeedback: () => Promise<void>;
  pan: { x: number; y: number };
  zoom: number;
  toolMode: ToolMode;
  setToolMode: Dispatch<SetStateAction<ToolMode>>;
  toolModeOpen: boolean;
  setToolModeOpen: Dispatch<SetStateAction<boolean>>;
  assetsOpen: boolean;
  setAssetsOpen: Dispatch<SetStateAction<boolean>>;
  helpOpen: boolean;
  setHelpOpen: Dispatch<SetStateAction<boolean>>;
  helpDialog: "tutorial" | "shortcuts" | null;
  setHelpDialog: Dispatch<SetStateAction<"tutorial" | "shortcuts" | null>>;
  feedbackDialog: "feedback" | "wish" | null;
  setFeedbackDialog: Dispatch<SetStateAction<"feedback" | "wish" | null>>;
  feedbackText: string;
  setFeedbackText: Dispatch<SetStateAction<string>>;
  feedbackSaving: boolean;
  stickerOpen: boolean;
  setStickerOpen: Dispatch<SetStateAction<boolean>>;
  stickerMode: "follow" | "free";
  setStickerMode: Dispatch<SetStateAction<"follow" | "free">>;
  clearStickersConfirmOpen: boolean;
  setClearStickersConfirmOpen: Dispatch<SetStateAction<boolean>>;
  addOpen: boolean;
  setAddOpen: Dispatch<SetStateAction<boolean>>;
  addNodePosition: { x: number; y: number } | null;
  setAddNodePosition: Dispatch<
    SetStateAction<{ x: number; y: number } | null>
  >;
  renameNode: { id: string; value: string } | null;
  setRenameNode: Dispatch<
    SetStateAction<{ id: string; value: string } | null>
  >;
  tagNode: { id: string; value: string } | null;
  setTagNode: Dispatch<SetStateAction<{ id: string; value: string } | null>>;
  pendingLargeDelete: {
    plan: DesignCanvasDeletionPlan;
    snapshot: string;
  } | null;
  setPendingLargeDelete: Dispatch<
    SetStateAction<{
      plan: DesignCanvasDeletionPlan;
      snapshot: string;
    } | null>
  >;
  embeddedSurface: EmbeddedSurface;
  setEmbeddedSurface: Dispatch<SetStateAction<EmbeddedSurface>>;
  comfyNative: boolean;
  setComfyNative: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <>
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
      <DesignCanvasDialogs
        document={document}
        setDocument={setDocument}
        selectedNode={selectedNode}
        setSelectedId={setSelectedId}
        setSelectedIds={setSelectedIds}
        patchNode={patchNode}
        applyDeletion={applyDeletion}
        submitDesignFeedback={submitDesignFeedback}
        setStickerOpen={setStickerOpen}
        clearStickersConfirmOpen={clearStickersConfirmOpen}
        setClearStickersConfirmOpen={setClearStickersConfirmOpen}
        renameNode={renameNode}
        setRenameNode={setRenameNode}
        tagNode={tagNode}
        setTagNode={setTagNode}
        helpDialog={helpDialog}
        setHelpDialog={setHelpDialog}
        feedbackDialog={feedbackDialog}
        setFeedbackDialog={setFeedbackDialog}
        feedbackText={feedbackText}
        setFeedbackText={setFeedbackText}
        feedbackSaving={feedbackSaving}
        pendingLargeDelete={pendingLargeDelete}
        setPendingLargeDelete={setPendingLargeDelete}
      />
      {addOpen ? (
        <AddNodePopover
          position={
            addNodePosition
              ? (() => {
                  const bounds = stageRef.current?.getBoundingClientRect();
                  const rawX =
                    pan.x + (addNodePosition.x + NODE_WIDTH / 2) * zoom;
                  const rawY =
                    pan.y + (addNodePosition.y + NODE_HEIGHT / 2) * zoom;
                  return {
                    x: Math.max(
                      12,
                      Math.min(rawX, (bounds?.width ?? 900) - 248),
                    ),
                    y: Math.max(
                      12,
                      Math.min(rawY, (bounds?.height ?? 700) - 500),
                    ),
                  };
                })()
              : null
          }
          onAdd={addNode}
        />
      ) : null}
      {selectedNode ? (
        <div className="absolute bottom-4 right-4 z-30 max-h-[calc(100%-32px)] w-64 overflow-y-auto rounded-[12px] border border-border/60 bg-popover p-3 shadow-[0_8px_32px_rgba(0,0,0,.08),0_2px_8px_rgba(0,0,0,.04)]">
          <div className="flex items-center">
            <span className="text-xs font-semibold">节点设置</span>
            <span className="flex-1" />
            <button
              onClick={() => {
                setSelectedId(null);
                setSelectedIds([]);
              }}
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
          <Input
            value={selectedNode.title}
            onFocus={beginCanvasTransaction}
            onBlur={endCanvasTransaction}
            onChange={(event) =>
              patchNode(selectedNode.id, { title: event.target.value }, false)
            }
            className="mt-3 h-8 text-xs"
          />
          <Textarea
            value={selectedNode.description}
            onFocus={beginCanvasTransaction}
            onBlur={endCanvasTransaction}
            onChange={(event) =>
              patchNode(
                selectedNode.id,
                { description: event.target.value },
                false,
              )
            }
            className="mt-2 min-h-20 resize-none text-xs"
          />
          {selectedNode.stage ? (
            <div
              data-testid="design-stage-controls"
              className="mt-3 rounded-xl border border-border-subtle bg-muted/35 p-2.5"
            >
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "size-2 rounded-full",
                    STAGE_STATUS_STYLE[selectedNode.stage.status].dot,
                  )}
                />
                <span className="text-xs font-semibold">
                  {STAGE_STATUS_STYLE[selectedNode.stage.status].label}
                </span>
                <span className="flex-1" />
                <span className="text-micro text-muted-foreground">
                  尝试 {selectedNode.stage.attempt} 次
                </span>
              </div>
              {selectedStageBlockers.length > 0 ? (
                <p className="mt-2 text-micro leading-4 text-muted-foreground">
                  等待前置阶段：
                  {selectedStageBlockers.map((stage) => stage.title).join("、")}
                </p>
              ) : null}
              {selectedNode.stage.lastError ? (
                <p className="mt-2 line-clamp-3 text-micro leading-4 text-breach">
                  {selectedNode.stage.lastError}
                </p>
              ) : null}
              <div className="mt-2 flex gap-1.5">
                {selectedNode.stage.status === "review" ? (
                  <Button
                    size="sm"
                    className="h-7 flex-1 rounded-lg text-xs"
                    onClick={() => {
                      setDocument((current) =>
                        setDesignStageStatus(
                          current,
                          selectedNode.id,
                          "approved",
                        ),
                      );
                      toast.success("阶段已通过，可继续下一阶段");
                    }}
                  >
                    <CheckIcon className="mr-1 size-3" />
                    审核通过
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant={
                    selectedNode.stage.status === "review"
                      ? "outline"
                      : "default"
                  }
                  className="h-7 flex-1 rounded-lg text-xs"
                  disabled={
                    selectedNode.stage.status === "running" ||
                    selectedStageBlockers.length > 0
                  }
                  onClick={() => runCanvas()}
                >
                  {selectedNode.stage.status === "running" ? (
                    <Loader2Icon className="mr-1 size-3 animate-spin" />
                  ) : (
                    <Redo2Icon className="mr-1 size-3" />
                  )}
                  {selectedNode.stage.status === "pending"
                    ? "运行此阶段"
                    : selectedNode.stage.status === "running"
                      ? "正在执行"
                      : "仅重试此阶段"}
                </Button>
              </div>
              {selectedNode.stage.status === "pending" &&
              selectedStageBlockers.length === 0 ? (
                <button
                  type="button"
                  className="mt-2 w-full text-center text-micro text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setDocument((current) =>
                      setDesignStageStatus(current, selectedNode.id, "skipped"),
                    );
                    toast.info("阶段已标记为使用现有内容");
                  }}
                >
                  已有合格内容，跳过生成
                </button>
              ) : null}
            </div>
          ) : null}
          {document.mode === "workflow" &&
          document.edges.some(
            (edge) =>
              edge.source === selectedNode.id ||
              edge.target === selectedNode.id,
          ) ? (
            <div className="mt-3 border-t border-border-subtle pt-2">
              <div className="text-micro text-muted-foreground">节点关系</div>
              <div className="mt-1 space-y-1">
                {document.edges
                  .filter(
                    (edge) =>
                      edge.source === selectedNode.id ||
                      edge.target === selectedNode.id,
                  )
                  .map((edge) => {
                    const outgoing = edge.source === selectedNode.id;
                    const other = document.nodes.find(
                      (node) =>
                        node.id === (outgoing ? edge.target : edge.source),
                    );
                    return (
                      <div
                        key={edge.id}
                        className="flex h-7 items-center gap-1.5 rounded-lg bg-muted/60 px-2 text-micro"
                      >
                        <span className="text-muted-foreground">
                          {outgoing ? "输出到" : "来自"}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {other?.title || "未知节点"}
                        </span>
                        <button
                          type="button"
                          aria-label="解除连接"
                          onClick={() =>
                            setDocument((current) =>
                              disconnectDesignEdge(current, edge.id),
                            )
                          }
                          className="grid size-5 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground"
                        >
                          <XIcon className="size-3" />
                        </button>
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : null}
          {selectedNode.kind === "group" ? (
            <div className="mt-3 border-t border-border-subtle pt-2">
              <div className="text-micro text-muted-foreground">分组颜色</div>
              <div className="mt-2 flex gap-1.5">
                {Object.keys(GROUP_TONES)
                  .filter(isGroupTone)
                  .map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={`分组颜色：${GROUP_TONES[color].name}`}
                      onClick={() => patchNode(selectedNode.id, { color })}
                      className={cn(
                        "size-5 rounded-full border border-black/10",
                        GROUP_TONES[color].swatch,
                        selectedNode.color === color &&
                          "ring-2 ring-foreground ring-offset-1",
                      )}
                    />
                  ))}
              </div>
            </div>
          ) : null}
          {selectedNode.kind === "director" ? (
            <Button
              className="mt-2 w-full rounded-lg text-xs"
              onClick={() => setEmbeddedSurface("director")}
            >
              打开导演台
            </Button>
          ) : null}
          {selectedNode.kind === "editor" ? (
            <Button
              className="mt-2 w-full rounded-lg text-xs"
              onClick={() => setEmbeddedSurface("editor")}
            >
              打开剪辑工坊
            </Button>
          ) : null}
          {selectedNode.kind === "comfyui" ? (
            <Button
              className="mt-2 w-full rounded-lg text-xs"
              onClick={() => {
                setComfyNative(false);
                setEmbeddedSurface("comfyui");
              }}
            >
              打开 ComfyUI
            </Button>
          ) : null}
          <button
            onClick={removeSelected}
            className="mt-2 flex items-center gap-1.5 text-xs text-destructive"
          >
            <Trash2Icon className="size-3" />
            删除节点
          </button>
        </div>
      ) : null}
      {embeddedSurface ? (
        <div className="absolute inset-0 z-50 flex flex-col overflow-hidden bg-background">
          {embeddedSurface === "director" ? (
            <DirectorStage
              sceneId={projectId || selectedNode?.id || "default"}
              onClose={() => setEmbeddedSurface(null)}
            />
          ) : embeddedSurface === "editor" ? (
            <PluginNodeFrame
              title="AI 剪辑工坊"
              src={`${getBackendBaseURL()}/api/plugins/clip-studio/page?project=${encodeURIComponent(projectId || selectedNode?.id || "default")}`}
              projectId={projectId || selectedNode?.id || "default"}
              pluginId="clip-studio"
              nodeId={selectedNode?.id || "clip-studio"}
              onRequestClose={() => setEmbeddedSurface(null)}
              className="min-h-0 flex-1 border-0 bg-background"
            />
          ) : !comfyNative ? (
            <ComfyWorkflowEditor
              workflowId={
                selectedNode?.binding?.type === "workflow"
                  ? selectedNode.binding.id
                  : "blank"
              }
              onClose={() => setEmbeddedSurface(null)}
              onOpenNative={() => setComfyNative(true)}
            />
          ) : (
            <>
              <div className="flex h-11 shrink-0 items-center border-b border-border-subtle px-3">
                <span className="text-xs font-semibold">ComfyUI 工作流</span>
                <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-micro text-muted-foreground">
                  本机原生界面
                </span>
                <span className="flex-1" />
                <Button
                  variant="ghost"
                  size="sm"
                  className="mr-1 h-8 text-xs"
                  onClick={() => setComfyNative(false)}
                >
                  返回 ECHO AI 编辑器
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  onClick={() => setEmbeddedSurface(null)}
                >
                  <XIcon className="size-4" />
                </Button>
              </div>
              <iframe
                title="ComfyUI 工作流"
                src="http://127.0.0.1:8188"
                className="min-h-0 flex-1 border-0 bg-background"
                sandbox="allow-scripts allow-same-origin allow-downloads allow-forms"
                referrerPolicy="no-referrer"
              />
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
