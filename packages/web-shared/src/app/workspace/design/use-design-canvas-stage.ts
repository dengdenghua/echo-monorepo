"use client";
import {
  useCallback,
  useMemo,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  toast,
} from "sonner";
import {
  authHeaders,
} from "@/core/auth/api";
import {
  getBackendBaseURL,
} from "@/core/config";
import {
  designStageBlockers,
  listDesignWorkflowStages,
  type DesignCanvasNode,
} from "./canvas-model";
import {
  CANVAS_BACKGROUND_TONES,
  type ProjectArtifact,
  type DesignLibraryAsset,
  NODE_WIDTH,
  NODE_HEIGHT,
  MIN_ZOOM,
  MAX_ZOOM,
} from "./design-types";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";
import type { DesignCanvasSyncState } from "./use-design-canvas-sync";
import type { DesignCanvasActionsState } from "./use-design-canvas-actions";

export function useDesignCanvasStage(
  base: DesignCanvasBaseState,
  sync: DesignCanvasSyncState,
  actions: DesignCanvasActionsState,
) {
  const {
    canvasView,
    connectionSourceId,
    document,
    feedbackDialog,
    feedbackText,
    pan,
    personaId,
    presencePointerRef,
    projectId,
    setAddNodePosition,
    setAddOpen,
    setAssetAction,
    setConnectionPointer,
    setFeedbackDialog,
    setFeedbackSaving,
    setFeedbackText,
    setNodeContextMenu,
    setPan,
    setSelectedId,
    setSelectedIds,
    setSelectionRect,
    setZoom,
    spacePanning,
    stageRef,
    toolMode,
    zoom,
  } = base;
  const {
    nodeAssetFile,
    patchNode,
    runCanvas,
    selectedNode,
  } = actions;
  const saveNodeToLibrary = useCallback(
    async (node: DesignCanvasNode) => {
      setAssetAction("library");
      try {
        const file = await nodeAssetFile(node);
        const body = new FormData();
        body.append("file", file);
        body.append("name", node.title.trim() || file.name);
        body.append("category", "自定义");
        body.append("description", node.description.trim());
        body.append(
          "tags",
          node.tags?.length ? node.tags.join(",") : "画布,Design",
        );
        body.append("persona_id", personaId);
        const response = await fetch(
          `${getBackendBaseURL()}/api/design/assets`,
          {
            method: "POST",
            headers: authHeaders(),
            body,
          },
        );
        const payload = (await response.json().catch(() => ({}))) as {
          item?: DesignLibraryAsset;
          detail?: string;
        };
        if (!response.ok || !payload.item)
          throw new Error(payload.detail || "资产保存失败");
        toast.success("已存为资产，可在其他项目复用");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "资产保存失败");
      } finally {
        setAssetAction(null);
      }
    },
    [nodeAssetFile, personaId],
  );

  const saveNodeToProject = useCallback(
    async (node: DesignCanvasNode) => {
      if (!projectId) {
        toast.info("请先为画布选择项目");
        return;
      }
      setAssetAction("project");
      try {
        const file = await nodeAssetFile(node);
        const body = new FormData();
        body.append("files", file);
        const response = await fetch(
          `${getBackendBaseURL()}/api/design/projects/${encodeURIComponent(projectId)}/assets`,
          { method: "POST", headers: authHeaders(), body },
        );
        const payload = (await response.json().catch(() => ({}))) as {
          items?: ProjectArtifact[];
          detail?: string;
        };
        const artifact = payload.items?.[0];
        if (!response.ok || !artifact)
          throw new Error(payload.detail || "项目资产保存失败");
        patchNode(node.id, {
          binding: { type: "asset", id: artifact.id },
          asset: {
            id: artifact.id,
            kind: artifact.kind || node.asset?.kind || node.kind,
            path: artifact.path,
            url: artifact.url,
            projectId,
            source: node.asset?.source,
          },
        });
        toast.success("已存到项目资产，并绑定当前节点");
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "项目资产保存失败",
        );
      } finally {
        setAssetAction(null);
      }
    },
    [nodeAssetFile, patchNode, projectId],
  );

  const addNodeAssetToChat = useCallback(
    (node: DesignCanvasNode) => {
      const reference = [
        `请在本次对话中使用画布资产「${node.title}」。`,
        `资产 ID：${node.asset?.id ?? node.id}`,
        node.asset?.path ? `资产路径：${node.asset.path}` : "",
        node.asset?.url ? `资产地址：${node.asset.url}` : "",
        node.description ? `说明：${node.description}` : "",
        node.tags?.length ? `标签：${node.tags.join("、")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      runCanvas(reference);
      setNodeContextMenu(null);
      toast.success("已添加到对话");
    },
    [runCanvas],
  );

  const submitDesignFeedback = useCallback(async () => {
    if (!feedbackDialog || !feedbackText.trim()) return;
    setFeedbackSaving(true);
    try {
      const response = await fetch(`${getBackendBaseURL()}/api/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          sentiment: feedbackDialog === "wish" ? "liked" : "disliked",
          agent_id: "echo-design",
          reason:
            feedbackDialog === "wish"
              ? "design_feature_request"
              : "design_feedback",
          content_preview: feedbackText.trim(),
        }),
      });
      if (!response.ok) throw new Error(`反馈保存失败 (${response.status})`);
      toast.success(
        feedbackDialog === "wish" ? "功能愿望已记录" : "反馈已记录",
      );
      setFeedbackDialog(null);
      setFeedbackText("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "反馈保存失败");
    } finally {
      setFeedbackSaving(false);
    }
  }, [feedbackDialog, feedbackText]);

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    setNodeContextMenu(null);
    const isHand = toolMode === "hand" || spacePanning;
    if (connectionSourceId && event.target === event.currentTarget && !isHand) {
      const bounds = event.currentTarget.getBoundingClientRect();
      setAddNodePosition({
        x: (event.clientX - bounds.left - pan.x) / zoom - NODE_WIDTH / 2,
        y: (event.clientY - bounds.top - pan.y) / zoom - NODE_HEIGHT / 2,
      });
      setAddOpen(true);
      return;
    }
    if (event.target !== event.currentTarget && !isHand) return;
    const startX = event.clientX;
    const startY = event.clientY;
    if (isHand) {
      const origin = pan;
      const move = (next: PointerEvent) =>
        setPan({
          x: origin.x + next.clientX - startX,
          y: origin.y + next.clientY - startY,
        });
      const end = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end, { once: true });
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const originX = (startX - bounds.left - pan.x) / zoom;
    const originY = (startY - bounds.top - pan.y) / zoom;
    const additive = event.shiftKey || event.metaKey;
    let latest = { x: originX, y: originY, width: 0, height: 0 };
    setSelectionRect(latest);
    const move = (next: PointerEvent) => {
      const cursorX = (next.clientX - bounds.left - pan.x) / zoom;
      const cursorY = (next.clientY - bounds.top - pan.y) / zoom;
      latest = {
        x: Math.min(originX, cursorX),
        y: Math.min(originY, cursorY),
        width: Math.abs(cursorX - originX),
        height: Math.abs(cursorY - originY),
      };
      setSelectionRect(latest);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      setSelectionRect(null);
      if (latest.width < 3 && latest.height < 3) {
        if (!additive) {
          setSelectedId(null);
          setSelectedIds([]);
        }
        return;
      }
      const matched = document.nodes
        .filter((node) => {
          const width =
            node.width ?? (node.kind === "sticker" ? 56 : NODE_WIDTH);
          const height =
            node.height ?? (node.kind === "sticker" ? 56 : NODE_HEIGHT);
          return (
            node.x < latest.x + latest.width &&
            node.x + width > latest.x &&
            node.y < latest.y + latest.height &&
            node.y + height > latest.y
          );
        })
        .map((node) => node.id);
      setSelectedIds((current) => {
        const next = additive
          ? Array.from(new Set([...current, ...matched]))
          : matched;
        setSelectedId(next.at(-1) ?? null);
        return next;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end, { once: true });
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      setPan((current) => ({
        x: current.x - event.deltaX,
        y: current.y - event.deltaY,
      }));
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerX = event.clientX - bounds.left;
    const pointerY = event.clientY - bounds.top;
    setZoom((currentZoom) => {
      const nextZoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, currentZoom * (event.deltaY > 0 ? 0.9 : 1.1)),
      );
      const ratio = nextZoom / currentZoom;
      setPan((currentPan) => ({
        x: pointerX - (pointerX - currentPan.x) * ratio,
        y: pointerY - (pointerY - currentPan.y) * ratio,
      }));
      return nextZoom;
    });
  };

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const bounds = stageRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const pointer = {
      x: (event.clientX - bounds.left - pan.x) / zoom,
      y: (event.clientY - bounds.top - pan.y) / zoom,
    };
    presencePointerRef.current = pointer;
    if (connectionSourceId) setConnectionPointer(pointer);
  };

  const canvasTone =
    CANVAS_BACKGROUND_TONES.find((tone) => tone.id === canvasView.tone) ??
    CANVAS_BACKGROUND_TONES[0]!;

  const minimapBounds = useMemo(() => {
    if (!document.nodes.length) return null;
    const minX = Math.min(...document.nodes.map((node) => node.x));
    const minY = Math.min(...document.nodes.map((node) => node.y));
    const maxX = Math.max(
      ...document.nodes.map((node) => node.x + (node.width ?? NODE_WIDTH)),
    );
    const maxY = Math.max(
      ...document.nodes.map((node) => node.y + (node.height ?? NODE_HEIGHT)),
    );
    return {
      minX,
      minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }, [document.nodes]);

  const workflowStages = useMemo(
    () => listDesignWorkflowStages(document),
    [document],
  );

  const completedWorkflowStages = workflowStages.filter(
    (stage) => stage.status === "approved" || stage.status === "skipped",
  ).length;

  const selectedStageBlockers = selectedNode?.stage
    ? designStageBlockers(document, selectedNode.id)
    : [];

  return {
    addNodeAssetToChat,
    canvasTone,
    completedWorkflowStages,
    handleStagePointerDown,
    handleStagePointerMove,
    handleWheel,
    minimapBounds,
    saveNodeToLibrary,
    saveNodeToProject,
    selectedStageBlockers,
    submitDesignFeedback,
    workflowStages,
  };
}

export type DesignCanvasStageState = ReturnType<typeof useDesignCanvasStage>;
