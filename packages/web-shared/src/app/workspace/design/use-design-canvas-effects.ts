"use client";
import {
  useEffect,
} from "react";
import {
  toast,
} from "sonner";
import {
  creativeCanvasStorageKey,
} from "@/core/design/local-projects";
import {
  DESIGN_CANVAS_CONTEXT_MESSAGE,
  DESIGN_MODE_CHANGE_MESSAGE,
  DESIGN_RESULT_MESSAGE,
  DESIGN_THREAD_STATE_MESSAGE,
  buildDesignCanvasAgentContext,
  type DesignResultMessage,
} from "@/core/design/mode-bridge";
import {
  appendDesignNode,
  DESIGN_CANVAS_STORAGE_KEY,
  groupDesignNodes,
  setDesignStageStatus,
} from "./canvas-model";
import {
  workspaceHostOrigin,
  NODE_WIDTH,
  nextNodeId,
} from "./design-types";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";
import type { DesignCanvasSyncState } from "./use-design-canvas-sync";
import type { DesignCanvasActionsState } from "./use-design-canvas-actions";
import type { DesignCanvasStageState } from "./use-design-canvas-stage";

export function useDesignCanvasEffects(
  base: DesignCanvasBaseState,
  sync: DesignCanvasSyncState,
  actions: DesignCanvasActionsState,
  stage: DesignCanvasStageState,
) {
  const {
    addOpen,
    connectionSourceId,
    creativeProjectId,
    designChatWindowRef,
    designThreadId,
    documentRef,
    helpOpen,
    navigate,
    nodeContextMenu,
    personaId,
    projectId,
    searchParams,
    selectedId,
    selectedIds,
    serverRevisionRef,
    setAddOpen,
    setConnectionPointer,
    setConnectionSourceId,
    setDesignThreadId,
    setDocument,
    setEmbeddedSurface,
    setHelpOpen,
    setNodeContextMenu,
    setSelectedId,
    setSelectedIds,
    setToolModeOpen,
    toolModeOpen,
  } = base;
  const {
    copySelection,
    duplicateSelection,
    pasteSelection,
    removeSelected,
  } = actions;
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== workspaceHostOrigin()) return;
      if (event.data?.type === "echo.design.close-surface") {
        setEmbeddedSurface(null);
        return;
      }
      if (event.source !== designChatWindowRef.current) return;
      if (event.data?.type === DESIGN_THREAD_STATE_MESSAGE) {
        const nextThreadId = String(event.data.threadId || "").trim();
        const targetStageNodeId = String(
          event.data.targetStageNodeId || "",
        ).trim();
        const runState = String(event.data.runState || "");
        if (
          targetStageNodeId &&
          (runState === "failed" || runState === "interrupted")
        ) {
          setDocument((current) => {
            const stage = current.nodes.find(
              (node) => node.id === targetStageNodeId,
            )?.stage;
            if (!stage || stage.status !== "running") return current;
            return setDesignStageStatus(current, targetStageNodeId, "failed", {
              error:
                runState === "interrupted"
                  ? "阶段执行已中断，可从当前阶段重试。"
                  : "阶段执行失败；已保留已通过阶段，可仅重试当前阶段。",
            });
          });
        }
        // Treat the child thread-state message as its ready handshake. The
        // iframe load event can fire before React installs the child's message
        // listener, so reply here to guarantee that canvas context arrives.
        designChatWindowRef.current?.postMessage(
          {
            type: DESIGN_CANVAS_CONTEXT_MESSAGE,
            context: buildDesignCanvasAgentContext({
              document: documentRef.current,
              selectedNodeIds: selectedIds,
              revision: serverRevisionRef.current,
              projectId,
              creativeProjectId,
            }),
          },
          workspaceHostOrigin(),
        );
        if (nextThreadId && nextThreadId !== "new") {
          setDesignThreadId(nextThreadId);
          if (searchParams.get("thread") !== nextThreadId) {
            const threadCanvasKey = projectId
              ? `${DESIGN_CANVAS_STORAGE_KEY}:project:${projectId}:task:${encodeURIComponent(nextThreadId)}`
              : creativeCanvasStorageKey(
                  DESIGN_CANVAS_STORAGE_KEY,
                  personaId,
                  creativeProjectId,
                  nextThreadId,
                );
            window.localStorage.setItem(
              threadCanvasKey,
              JSON.stringify(documentRef.current),
            );
            const next = new URLSearchParams(searchParams);
            next.set("thread", nextThreadId);
            next.delete("new_task");
            void navigate(`/workspace/design?${next.toString()}`, { replace: true });
          }
        }
        return;
      }
      if (event.data?.type === DESIGN_MODE_CHANGE_MESSAGE) {
        const nextThreadId = String(
          event.data.threadId || designThreadId || "",
        ).trim();
        void navigate(
          nextThreadId && nextThreadId !== "new"
            ? `/workspace/realtime/${encodeURIComponent(nextThreadId)}`
            : "/workspace/realtime/new",
        );
        return;
      }
      if (event.data?.type === DESIGN_RESULT_MESSAGE) {
        const result = event.data as DesignResultMessage;
        const threadResultId = `${result.threadId}:${result.messageId}`;
        if (
          documentRef.current.nodes.some(
            (node) =>
              node.origin?.type === "agent-result" &&
              `${node.origin.threadId}:${node.origin.messageId}` ===
                threadResultId,
          )
        ) {
          return;
        }
        const nodeId = nextNodeId("output");
        setDocument((current) => {
          if (
            current.nodes.some(
              (node) =>
                node.origin?.type === "agent-result" &&
                `${node.origin.threadId}:${node.origin.messageId}` ===
                  threadResultId,
            )
          ) {
            return current;
          }
          const anchorId = result.targetStageNodeId || selectedId;
          const anchor = anchorId
            ? current.nodes.find((node) => node.id === anchorId)
            : null;
          const maxX = current.nodes.reduce(
            (value, node) =>
              Math.max(value, node.x + (node.width ?? NODE_WIDTH)),
            0,
          );
          const description = [result.text, result.previewUrl]
            .filter(Boolean)
            .join("\n\n预览：");
          let nextDocument = appendDesignNode(
            current,
            {
              id: nodeId,
              kind: "output",
              title: result.title || "设计智能体输出",
              description,
              x: anchor
                ? anchor.x + (anchor.width ?? NODE_WIDTH) + 80
                : maxX + 80,
              y: anchor?.y ?? 160,
              width: 300,
              height: 180,
              origin: {
                type: "agent-result",
                threadId: result.threadId,
                messageId: result.messageId,
              },
            },
            current.mode === "workflow" ? anchor?.id : null,
          );
          const artifactNodeIds: string[] = [];
          for (const [index, artifact] of (result.artifacts ?? []).entries()) {
            if (!artifact.path?.trim()) continue;
            const artifactNodeId = nextNodeId("file");
            artifactNodeIds.push(artifactNodeId);
            nextDocument = appendDesignNode(
              nextDocument,
              {
                id: artifactNodeId,
                kind: "file",
                title:
                  artifact.title ||
                  artifact.path.split(/[\\/]/).at(-1) ||
                  "交付文件",
                description: artifact.path,
                x:
                  (anchor
                    ? anchor.x + (anchor.width ?? NODE_WIDTH) + 420
                    : maxX + 420) +
                  Math.floor(index / 4) * 270,
                y: (anchor?.y ?? 160) + (index % 4) * 150,
                asset: {
                  id: `${threadResultId}:${index}`,
                  kind: "file",
                  path: artifact.path,
                  source: result.threadId,
                },
              },
              current.mode === "workflow" ? nodeId : null,
            );
          }
          if (artifactNodeIds.length >= 2) {
            const groupId = nextNodeId("group");
            nextDocument = groupDesignNodes(
              nextDocument,
              artifactNodeIds,
              groupId,
            );
            nextDocument = {
              ...nextDocument,
              nodes: nextDocument.nodes.map((node) =>
                node.id === groupId
                  ? {
                      ...node,
                      title: `本轮输出 · ${result.title || "设计智能体"}`,
                    }
                  : node,
              ),
            };
          }
          if (
            result.targetStageNodeId &&
            nextDocument.nodes.some(
              (node) => node.id === result.targetStageNodeId && node.stage,
            )
          ) {
            const target = nextDocument.nodes.find(
              (node) => node.id === result.targetStageNodeId,
            );
            nextDocument = setDesignStageStatus(
              nextDocument,
              result.targetStageNodeId,
              target?.stage?.reviewRequired === false ? "approved" : "review",
            );
          }
          return nextDocument;
        });
        const nextSelection = result.targetStageNodeId || nodeId;
        setSelectedId(nextSelection);
        setSelectedIds([nextSelection]);
        toast.success(
          result.targetStageNodeId
            ? "阶段结果已放回画布，请审核后继续"
            : "智能体结果已放回画布",
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    creativeProjectId,
    designThreadId,
    navigate,
    personaId,
    projectId,
    searchParams,
    selectedId,
    selectedIds,
    setDocument,
  ]);

  useEffect(() => {
    const onClipboardShortcut = (event: KeyboardEvent) => {
      const element = event.target as HTMLElement | null;
      if (
        element?.isContentEditable ||
        element?.closest("input, textarea, select, [contenteditable='true']")
      )
        return;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (command && key === "c") {
        event.preventDefault();
        copySelection();
      } else if (command && key === "v") {
        event.preventDefault();
        pasteSelection();
      } else if (command && key === "d") {
        event.preventDefault();
        duplicateSelection();
      } else if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        removeSelected();
      }
    };
    window.addEventListener("keydown", onClipboardShortcut);
    return () => window.removeEventListener("keydown", onClipboardShortcut);
  }, [copySelection, duplicateSelection, pasteSelection, removeSelected]);

  useEffect(() => {
    if (!nodeContextMenu) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-canvas-context-menu]"))
        setNodeContextMenu(null);
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNodeContextMenu(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismissWithEscape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismissWithEscape);
    };
  }, [nodeContextMenu]);

  useEffect(() => {
    if (!addOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-add-node-menu], [data-add-node-trigger]"))
        return;
      setAddOpen(false);
      if (connectionSourceId) {
        setConnectionSourceId(null);
        setConnectionPointer(null);
      }
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAddOpen(false);
      setConnectionSourceId(null);
      setConnectionPointer(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismissWithEscape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismissWithEscape);
    };
  }, [addOpen, connectionSourceId]);

  useEffect(() => {
    if (!toolModeOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-tool-mode-menu], [data-tool-mode-trigger]"))
        return;
      setToolModeOpen(false);
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setToolModeOpen(false);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismissWithEscape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismissWithEscape);
    };
  }, [toolModeOpen]);

  useEffect(() => {
    if (!helpOpen) return;
    const dismiss = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest("[data-canvas-help-menu], [data-canvas-help-trigger]")
      )
        return;
      setHelpOpen(false);
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHelpOpen(false);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismissWithEscape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismissWithEscape);
    };
  }, [helpOpen]);
}
