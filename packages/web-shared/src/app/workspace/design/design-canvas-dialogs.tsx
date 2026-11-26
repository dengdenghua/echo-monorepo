"use client";
import {
  CheckIcon,
  Loader2Icon,
  Redo2Icon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  Button,
} from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Input,
} from "@/components/ui/input";
import {
  Textarea,
} from "@/components/ui/textarea";
import {
  getBackendBaseURL,
} from "@/core/config";
import {
  cn,
} from "@/lib/utils";
import {
  disconnectDesignEdge,
  setDesignStageStatus,
} from "./canvas-model";
import {
  DirectorStage,
} from "./director-stage";
import {
  ComfyWorkflowEditor,
} from "./comfy-workflow-editor";
import {
  PluginNodeFrame,
} from "./plugin-node-frame";
import {
  NODE_WIDTH,
  NODE_HEIGHT,
  STAGE_STATUS_STYLE,
  GROUP_TONES,
  type GroupTone,
} from "./design-types";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";
import type { DesignCanvasSyncState } from "./use-design-canvas-sync";
import type { DesignCanvasActionsState } from "./use-design-canvas-actions";
import type { DesignCanvasStageState } from "./use-design-canvas-stage";
import { AddNodePopover } from "./design-chat-panel";

export function DesignCanvasDialogs({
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
    addNodePosition,
    addOpen,
    beginCanvasTransaction,
    clearStickersConfirmOpen,
    comfyNative,
    document,
    embeddedSurface,
    endCanvasTransaction,
    feedbackDialog,
    feedbackSaving,
    feedbackText,
    helpDialog,
    pan,
    pendingLargeDelete,
    projectId,
    renameNode,
    setClearStickersConfirmOpen,
    setComfyNative,
    setDocument,
    setEmbeddedSurface,
    setFeedbackDialog,
    setFeedbackText,
    setHelpDialog,
    setPendingLargeDelete,
    setRenameNode,
    setSelectedId,
    setSelectedIds,
    setStickerOpen,
    setTagNode,
    stageRef,
    tagNode,
    zoom,
  } = base;
  const {
    addNode,
    applyDeletion,
    patchNode,
    removeSelected,
    runCanvas,
    selectedNode,
  } = actions;
  const {
    selectedStageBlockers,
    submitDesignFeedback,
  } = stage;
  return (
    <>
      <Dialog
        open={clearStickersConfirmOpen}
        onOpenChange={setClearStickersConfirmOpen}
      >
        <DialogContent className="max-w-sm rounded-[16px]">
          <DialogHeader>
            <DialogTitle>清空全部贴纸？</DialogTitle>
            <DialogDescription>
              将移除当前画布中的跟随贴纸和自由贴纸。此操作可以整体撤销一次。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setClearStickersConfirmOpen(false)}
            >
              取消
            </Button>
            <Button
              onClick={() => {
                setDocument((current) => ({
                  ...current,
                  nodes: current.nodes.filter(
                    (node) => node.kind !== "sticker",
                  ),
                }));
                if (selectedNode?.kind === "sticker") {
                  setSelectedId(null);
                  setSelectedIds([]);
                }
                setClearStickersConfirmOpen(false);
                setStickerOpen(false);
              }}
            >
              清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(renameNode)}
        onOpenChange={(open) => {
          if (!open) setRenameNode(null);
        }}
      >
        <DialogContent className="max-w-sm rounded-[16px]">
          <DialogHeader>
            <DialogTitle>重命名画布节点</DialogTitle>
            <DialogDescription>
              名称会同步到画布保存记录和其他协作成员。
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={renameNode?.value ?? ""}
            maxLength={120}
            aria-label="节点名称"
            onChange={(event) =>
              setRenameNode((current) =>
                current ? { ...current, value: event.target.value } : current,
              )
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              const value = renameNode?.value.trim();
              if (!renameNode || !value) return;
              patchNode(renameNode.id, { title: value });
              setRenameNode(null);
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameNode(null)}>
              取消
            </Button>
            <Button
              disabled={!renameNode?.value.trim()}
              onClick={() => {
                const value = renameNode?.value.trim();
                if (!renameNode || !value) return;
                patchNode(renameNode.id, { title: value });
                setRenameNode(null);
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(tagNode)}
        onOpenChange={(open) => {
          if (!open) setTagNode(null);
        }}
      >
        <DialogContent className="max-w-sm rounded-[16px]">
          <DialogHeader>
            <DialogTitle>编辑节点标签</DialogTitle>
            <DialogDescription>
              使用逗号分隔，最多保留 12 个标签；标签会随项目画布同步。
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={tagNode?.value ?? ""}
            maxLength={400}
            aria-label="节点标签"
            placeholder="例如：角色，白港，竖屏"
            onChange={(event) =>
              setTagNode((current) =>
                current ? { ...current, value: event.target.value } : current,
              )
            }
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setTagNode(null)}>
              取消
            </Button>
            <Button
              onClick={() => {
                if (!tagNode) return;
                const tags = Array.from(
                  new Set(
                    tagNode.value
                      .split(/[,，]/)
                      .map((tag) => tag.trim().slice(0, 32))
                      .filter(Boolean),
                  ),
                ).slice(0, 12);
                patchNode(tagNode.id, { tags });
                setTagNode(null);
              }}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(helpDialog)}
        onOpenChange={(open) => {
          if (!open) setHelpDialog(null);
        }}
      >
        <DialogContent className="max-w-md rounded-[16px]">
          <DialogHeader>
            <DialogTitle>
              {helpDialog === "shortcuts" ? "画布快捷键" : "画布教程"}
            </DialogTitle>
            <DialogDescription>
              {helpDialog === "shortcuts"
                ? "在未编辑文字时可直接使用。"
                : "从素材、能力到执行结果都保留在同一项目画布。"}
            </DialogDescription>
          </DialogHeader>
          {helpDialog === "shortcuts" ? (
            <div className="grid grid-cols-[1fr_auto] gap-x-5 gap-y-2 text-[12px]">
              {[
                ["移动工具", "V"],
                ["小手工具", "H / Space"],
                ["撤销 / 重做", "Ctrl/⌘+Z / Shift+Ctrl/⌘+Z"],
                ["复制 / 粘贴", "Ctrl/⌘+C / Ctrl/⌘+V"],
                ["复制节点", "Ctrl/⌘+D"],
                ["删除节点", "Delete"],
                ["取消操作", "Esc"],
              ].map(([label, shortcut]) => (
                <div key={label} className="contents">
                  <span>{label}</span>
                  <kbd className="rounded bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    {shortcut}
                  </kbd>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3 text-[12px] leading-5 text-muted-foreground">
              <p>1. 从底部“+”添加媒体、导演台、剪辑或 ComfyUI 节点。</p>
              <p>2. 工作流模式下拖动端口建立依赖；落到空白处可新建并连接。</p>
              <p>3. 从资产中心和技能市场加入真实项目素材与执行能力。</p>
              <p>
                4. 在个人工作台发送需求时，会自动附带当前节点、连线和资产身份。
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(feedbackDialog)}
        onOpenChange={(open) => {
          if (!open && !feedbackSaving) {
            setFeedbackDialog(null);
            setFeedbackText("");
          }
        }}
      >
        <DialogContent className="max-w-md rounded-[16px]">
          <DialogHeader>
            <DialogTitle>
              {feedbackDialog === "wish" ? "功能许愿" : "反馈"}
            </DialogTitle>
            <DialogDescription>
              内容会保存到 ECHO AI 的反馈记录，便于后续产品迭代。
            </DialogDescription>
          </DialogHeader>
          <Textarea
            autoFocus
            value={feedbackText}
            maxLength={400}
            onChange={(event) => setFeedbackText(event.target.value)}
            placeholder={
              feedbackDialog === "wish"
                ? "希望 Design 增加什么能力？"
                : "哪里不好用，或与你预期不一致？"
            }
            className="min-h-28 resize-none"
          />
          <DialogFooter>
            <Button
              variant="outline"
              disabled={feedbackSaving}
              onClick={() => {
                setFeedbackDialog(null);
                setFeedbackText("");
              }}
            >
              取消
            </Button>
            <Button
              disabled={!feedbackText.trim() || feedbackSaving}
              onClick={() => void submitDesignFeedback()}
            >
              {feedbackSaving ? (
                <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
              ) : null}
              提交
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(pendingLargeDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingLargeDelete(null);
        }}
      >
        <DialogContent className="max-w-sm rounded-[16px]">
          <DialogHeader>
            <DialogTitle>确认删除大量画布内容</DialogTitle>
            <DialogDescription>
              此操作将从画布移除 {pendingLargeDelete?.plan.nodeIds.length ?? 0}{" "}
              个节点和 {pendingLargeDelete?.plan.edgeIds.length ?? 0}{" "}
              条连线。为防止误清空，请确认是否继续。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setPendingLargeDelete(null)}
            >
              取消
            </Button>
            <Button
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!pendingLargeDelete) return;
                if (pendingLargeDelete.snapshot !== JSON.stringify(document)) {
                  toast.info("画布内容已发生变化，本次删除已取消，请重新操作");
                  setPendingLargeDelete(null);
                  return;
                }
                applyDeletion(pendingLargeDelete.plan.nodeIds);
                setPendingLargeDelete(null);
              }}
            >
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
                {(Object.keys(GROUP_TONES) as GroupTone[]).map((color) => (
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
              />
            </>
          )}
        </div>
      ) : null}
    </>
  );
}
