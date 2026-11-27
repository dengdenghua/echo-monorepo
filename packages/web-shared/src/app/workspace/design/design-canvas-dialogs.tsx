/** Modal confirmation, rename, tagging, help, and feedback dialogs for ``DesignCanvasOverlays``. */

import { Loader2Icon } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import type {
  DesignCanvasDeletionPlan,
  DesignCanvasDocument,
  DesignCanvasNode,
} from "./canvas-model";

export function DesignCanvasDialogs({
  document,
  setDocument,
  selectedNode,
  setSelectedId,
  setSelectedIds,
  patchNode,
  applyDeletion,
  submitDesignFeedback,
  setStickerOpen,
  clearStickersConfirmOpen,
  setClearStickersConfirmOpen,
  renameNode,
  setRenameNode,
  tagNode,
  setTagNode,
  helpDialog,
  setHelpDialog,
  feedbackDialog,
  setFeedbackDialog,
  feedbackText,
  setFeedbackText,
  feedbackSaving,
  pendingLargeDelete,
  setPendingLargeDelete,
}: {
  document: DesignCanvasDocument;
  setDocument: (action: SetStateAction<DesignCanvasDocument>) => void;
  selectedNode: DesignCanvasNode | undefined;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  patchNode: (
    id: string,
    patch: Partial<DesignCanvasNode>,
    record?: boolean,
  ) => void;
  applyDeletion: (nodeIds: string[]) => void;
  submitDesignFeedback: () => Promise<void>;
  setStickerOpen: Dispatch<SetStateAction<boolean>>;
  clearStickersConfirmOpen: boolean;
  setClearStickersConfirmOpen: Dispatch<SetStateAction<boolean>>;
  renameNode: { id: string; value: string } | null;
  setRenameNode: Dispatch<
    SetStateAction<{ id: string; value: string } | null>
  >;
  tagNode: { id: string; value: string } | null;
  setTagNode: Dispatch<SetStateAction<{ id: string; value: string } | null>>;
  helpDialog: "tutorial" | "shortcuts" | null;
  setHelpDialog: Dispatch<SetStateAction<"tutorial" | "shortcuts" | null>>;
  feedbackDialog: "feedback" | "wish" | null;
  setFeedbackDialog: Dispatch<SetStateAction<"feedback" | "wish" | null>>;
  feedbackText: string;
  setFeedbackText: Dispatch<SetStateAction<string>>;
  feedbackSaving: boolean;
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
}) {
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
    </>
  );
}
