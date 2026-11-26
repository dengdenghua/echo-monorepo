"use client";
import type {
  DesignCapabilities,
} from "@/core/design/capabilities";
import {
  useCallback,
  useMemo,
  type PointerEvent as ReactPointerEvent,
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
  buildDesignCanvasAgentContext,
  embeddedDesignChatRoute,
} from "@/core/design/mode-bridge";
import {
  appendDesignNode,
  beginDesignStage,
  connectDesignNodes,
  copyDesignSelection,
  deleteDesignSelection,
  designCanvasRunPrompt,
  designStageBlockers,
  designStageRunPrompt,
  groupDesignNodes,
  pasteDesignSelection,
  planDesignSelectionDeletion,
  tidyDesignCanvas,
  ungroupDesignNode,
  type DesignCanvasNode,
  type DesignCanvasTidyMode,
  type DesignNodeKind,
} from "./canvas-model";
import {
  workspaceShellBase,
  type ProjectArtifact,
  NODE_WIDTH,
  NODE_HEIGHT,
  MIN_ZOOM,
  nextNodeId,
  artifactNodeKind,
} from "./design-types";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";
import type { DesignCanvasSyncState } from "./use-design-canvas-sync";

export function useDesignCanvasActions(
  base: DesignCanvasBaseState,
  sync: DesignCanvasSyncState,
) {
  const {
    activeDesignCapabilities,
    addNodePosition,
    canvasClipboard,
    canvasPasteCountRef,
    canvasSyncState,
    connectionSourceId,
    creativeProjectId,
    designThreadId,
    document,
    layout,
    pan,
    personaId,
    projectId,
    selectedId,
    selectedIds,
    serverRevisionRef,
    setAddNodePosition,
    setAddOpen,
    setCanvasClipboard,
    setConnectionPointer,
    setConnectionSourceId,
    setDocument,
    setDocumentState,
    setEmbeddedChatUrl,
    setLayout,
    setNodeContextMenu,
    setPan,
    setPendingLargeDelete,
    setSection,
    setSelectedId,
    setSelectedIds,
    setStickerOpen,
    setTidyOpen,
    setTidySnapshot,
    setZoom,
    stageRef,
    stickerMode,
    zoom,
  } = base;
  const selectedNode = document.nodes.find((node) => node.id === selectedId);

  const selectNode = useCallback((id: string, additive: boolean) => {
    if (!additive) {
      setSelectedIds([id]);
      setSelectedId(id);
      return;
    }
    setSelectedIds((current) => {
      const next = current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id];
      setSelectedId(next.at(-1) ?? null);
      return next;
    });
  }, []);

  const patchNode = useCallback(
    (id: string, patch: Partial<DesignCanvasNode>, record = true) =>
      (record ? setDocument : setDocumentState)((current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === id
            ? {
                ...node,
                ...patch,
                positions:
                  typeof patch.x === "number" || typeof patch.y === "number"
                    ? {
                        ...node.positions,
                        [current.mode]: {
                          x: patch.x ?? node.x,
                          y: patch.y ?? node.y,
                        },
                      }
                    : node.positions,
              }
            : node,
        ),
      })),
    [setDocument],
  );

  const moveCanvasNode = useCallback(
    (id: string, x: number, y: number) =>
      setDocumentState((current) => {
        const source = current.nodes.find((node) => node.id === id);
        if (!source) return current;
        const dx = x - source.x;
        const dy = y - source.y;
        const moving = new Set(
          source.kind === "group"
            ? [source.id, ...(source.childIds ?? [])]
            : selectedIds.includes(id) && selectedIds.length > 1
              ? selectedIds
              : [id],
        );
        if (source.kind !== "sticker") {
          current.nodes.forEach((node) => {
            if (
              node.kind === "sticker" &&
              node.attachedTo &&
              moving.has(node.attachedTo)
            )
              moving.add(node.id);
          });
        }
        return {
          ...current,
          nodes: current.nodes.map((node) => {
            if (!moving.has(node.id)) return node;
            const nextX = node.x + dx;
            const nextY = node.y + dy;
            return {
              ...node,
              x: nextX,
              y: nextY,
              positions: {
                ...node.positions,
                [current.mode]: { x: nextX, y: nextY },
              },
            };
          }),
        };
      }),
    [selectedIds],
  );

  const connectFromTo = useCallback(
    (sourceId: string, targetId: string) => {
      setDocument((current) => connectDesignNodes(current, sourceId, targetId));
      setConnectionSourceId(null);
      setConnectionPointer(null);
    },
    [setDocument],
  );

  const completeConnection = useCallback(
    (targetId: string) => {
      if (!connectionSourceId) return;
      connectFromTo(connectionSourceId, targetId);
    },
    [connectFromTo, connectionSourceId],
  );

  const startConnection = useCallback(
    (sourceId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
      setConnectionSourceId(sourceId);
      const source = document.nodes.find((node) => node.id === sourceId);
      if (source) {
        setConnectionPointer({
          x: source.x + (source.width ?? NODE_WIDTH) + 64,
          y: source.y + (source.height ?? NODE_HEIGHT) / 2,
        });
      }
      const startX = event.clientX;
      const startY = event.clientY;
      let dragged = false;
      const move = (next: PointerEvent) => {
        if (
          Math.abs(next.clientX - startX) > 4 ||
          Math.abs(next.clientY - startY) > 4
        )
          dragged = true;
        const bounds = stageRef.current?.getBoundingClientRect();
        if (!bounds) return;
        setConnectionPointer({
          x: (next.clientX - bounds.left - pan.x) / zoom,
          y: (next.clientY - bounds.top - pan.y) / zoom,
        });
      };
      const end = (next: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        if (!dragged) return;
        const target = globalThis.document
          .elementFromPoint(next.clientX, next.clientY)
          ?.closest<HTMLElement>("[data-connection-target]");
        const targetId = target?.dataset.connectionTarget;
        if (targetId) {
          connectFromTo(sourceId, targetId);
          return;
        }
        const bounds = stageRef.current?.getBoundingClientRect();
        if (
          !bounds ||
          next.clientX < bounds.left ||
          next.clientX > bounds.right ||
          next.clientY < bounds.top ||
          next.clientY > bounds.bottom
        )
          return;
        setAddNodePosition({
          x: (next.clientX - bounds.left - pan.x) / zoom - NODE_WIDTH / 2,
          y: (next.clientY - bounds.top - pan.y) / zoom - NODE_HEIGHT / 2,
        });
        setAddOpen(true);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end, { once: true });
    },
    [connectFromTo, document.nodes, pan.x, pan.y, zoom],
  );

  const copySelection = useCallback(() => {
    if (!selectedIds.length) return;
    const clipboard = copyDesignSelection(document, selectedIds);
    setCanvasClipboard(clipboard);
    canvasPasteCountRef.current = 0;
    setNodeContextMenu(null);
    toast.success(`已复制 ${clipboard.nodes.length} 个节点`);
  }, [document, selectedIds]);

  const pasteSelection = useCallback(
    (clipboard = canvasClipboard, targetCenter?: { x: number; y: number }) => {
      if (!clipboard?.nodes.length) return;
      canvasPasteCountRef.current += 1;
      const result = pasteDesignSelection(
        document,
        clipboard,
        Date.now().toString(36),
        targetCenter ? 0 : 32 * canvasPasteCountRef.current,
        targetCenter,
      );
      setDocument(result.document);
      setSelectedIds(result.nodeIds);
      setSelectedId(result.nodeIds.at(-1) ?? null);
      setNodeContextMenu(null);
    },
    [canvasClipboard, document, setDocument],
  );

  const duplicateSelection = useCallback(() => {
    if (!selectedIds.length) return;
    pasteSelection(copyDesignSelection(document, selectedIds));
  }, [document, pasteSelection, selectedIds]);

  const groupSelection = useCallback(() => {
    const eligible = selectedIds.filter(
      (id) => document.nodes.find((node) => node.id === id)?.kind !== "group",
    );
    if (eligible.length < 2) return;
    const groupId = nextNodeId("group");
    setDocument((current) => groupDesignNodes(current, eligible, groupId));
    setSelectedIds([groupId]);
    setSelectedId(groupId);
  }, [document.nodes, selectedIds, setDocument]);

  const ungroupSelection = useCallback(() => {
    if (!selectedNode || selectedNode.kind !== "group") return;
    const children = selectedNode.childIds ?? [];
    setDocument((current) => ungroupDesignNode(current, selectedNode.id));
    setSelectedIds(children);
    setSelectedId(children.at(-1) ?? null);
  }, [selectedNode, setDocument]);

  const addNode = useCallback(
    (
      kind: DesignNodeKind,
      title: string,
      description: string,
      binding?: DesignCanvasNode["binding"],
      extras?: Pick<DesignCanvasNode, "asset" | "height" | "width">,
    ) => {
      const rect = stageRef.current?.getBoundingClientRect();
      const node: DesignCanvasNode = {
        id: nextNodeId(kind),
        kind,
        title,
        description,
        binding,
        ...extras,
        x:
          addNodePosition?.x ??
          ((rect?.width ?? 850) / 2 - pan.x) / zoom - NODE_WIDTH / 2,
        y:
          addNodePosition?.y ??
          ((rect?.height ?? 620) / 2 - pan.y) / zoom - NODE_HEIGHT / 2,
      };
      node.positions = {
        [document.mode]: { x: node.x, y: node.y },
      };
      setDocument((current) =>
        appendDesignNode(
          current,
          node,
          current.mode === "workflow"
            ? (connectionSourceId ?? selectedId)
            : null,
        ),
      );
      setSelectedId(node.id);
      setSelectedIds([node.id]);
      setConnectionSourceId(null);
      setConnectionPointer(null);
      setAddOpen(false);
      setAddNodePosition(null);
      return node.id;
    },
    [
      addNodePosition,
      connectionSourceId,
      document.mode,
      pan.x,
      pan.y,
      selectedId,
      setDocument,
      zoom,
    ],
  );

  const addSticker = useCallback(
    (emoji: string) => {
      const rect = stageRef.current?.getBoundingClientRect();
      const target =
        stickerMode === "follow" &&
        selectedNode &&
        selectedNode.kind !== "sticker" &&
        selectedNode.kind !== "group"
          ? selectedNode
          : null;
      const x = target
        ? target.x + (target.width ?? NODE_WIDTH) - 24
        : ((rect?.width ?? 850) / 2 - pan.x) / zoom - 28;
      const y = target
        ? target.y - 24
        : ((rect?.height ?? 620) / 2 - pan.y) / zoom - 28;
      const node: DesignCanvasNode = {
        id: nextNodeId("sticker"),
        kind: "sticker",
        title: target ? "跟随目标" : "自由贴纸",
        description: target ? `跟随 ${target.title}` : "固定在画布位置",
        emoji,
        attachedTo: target?.id,
        x,
        y,
        width: 56,
        height: 56,
        positions: { [document.mode]: { x, y } },
      };
      setDocument((current) => appendDesignNode(current, node));
      setSelectedId(node.id);
      setSelectedIds([node.id]);
      setStickerOpen(false);
    },
    [document.mode, pan.x, pan.y, selectedNode, setDocument, stickerMode, zoom],
  );

  const placeOrLocateArtifact = useCallback(
    (artifact: ProjectArtifact) => {
      const existing = document.nodes.find(
        (node) => node.asset?.id === artifact.id,
      );
      if (existing) {
        const rect = stageRef.current?.getBoundingClientRect();
        setSelectedId(existing.id);
        setSelectedIds([existing.id]);
        setPan({
          x:
            (rect?.width ?? 850) / 2 -
            (existing.x + (existing.width ?? NODE_WIDTH) / 2) * zoom,
          y:
            (rect?.height ?? 620) / 2 -
            (existing.y + (existing.height ?? NODE_HEIGHT) / 2) * zoom,
        });
        toast.success("已在画布中定位");
        return;
      }
      const kind = artifactNodeKind(artifact);
      addNode(
        kind,
        artifact.name,
        artifact.summary || artifact.path || artifact.kind || "可复用资产",
        { type: "asset", id: artifact.id },
        {
          height: artifact.url
            ? kind === "audio"
              ? 88
              : kind === "image" || kind === "video"
                ? 240
                : undefined
            : undefined,
          asset: {
            id: artifact.id,
            kind: artifact.kind || kind,
            path: artifact.path,
            url: artifact.url,
            projectId: artifact.category ? undefined : (projectId ?? undefined),
            source: artifact.task_id || artifact.milestone_id,
          },
        },
      );
      toast.success("资产已加入画布");
    },
    [addNode, document.nodes, projectId, zoom],
  );

  const uploadHomeFiles = useCallback(
    async (files: FileList | File[]) => {
      if (!projectId) {
        toast.info("请先从输入框下方选择一个项目");
        return;
      }
      const body = new FormData();
      Array.from(files)
        .slice(0, 12)
        .forEach((file) => body.append("files", file));
      try {
        const response = await fetch(
          `${getBackendBaseURL()}/api/design/projects/${encodeURIComponent(projectId)}/assets`,
          { method: "POST", headers: authHeaders(), body },
        );
        const payload = (await response.json()) as {
          items?: ProjectArtifact[];
        };
        if (!response.ok || !payload.items?.length)
          throw new Error("project upload failed");
        for (const artifact of payload.items) placeOrLocateArtifact(artifact);
        setSection("canvas");
        toast.success(`已把 ${payload.items.length} 个文件加入画布`);
        return payload.items;
      } catch {
        toast.error("项目文件上传失败");
      }
    },
    [placeOrLocateArtifact, projectId],
  );

  const applyDeletion = useCallback(
    (nodeIds: string[]) => {
      setDocument((current) => deleteDesignSelection(current, nodeIds));
      setSelectedId(null);
      setSelectedIds([]);
    },
    [setDocument],
  );

  const removeSelected = useCallback(() => {
    if (!selectedIds.length) return;
    const plan = planDesignSelectionDeletion(document, selectedIds);
    if (plan.highBlast) {
      setPendingLargeDelete({ plan, snapshot: JSON.stringify(document) });
      setNodeContextMenu(null);
      return;
    }
    applyDeletion(plan.nodeIds);
  }, [applyDeletion, document, selectedIds]);

  const fitCanvas = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || !document.nodes.length) return;
    const minX = Math.min(...document.nodes.map((node) => node.x));
    const minY = Math.min(...document.nodes.map((node) => node.y));
    const maxX = Math.max(
      ...document.nodes.map((node) => node.x + (node.width ?? NODE_WIDTH)),
    );
    const maxY = Math.max(
      ...document.nodes.map((node) => node.y + (node.height ?? NODE_HEIGHT)),
    );
    const next = Math.min(
      1,
      Math.max(
        MIN_ZOOM,
        Math.min(
          (rect.width - 120) / (maxX - minX),
          (rect.height - 120) / (maxY - minY),
        ),
      ),
    );
    setZoom(next);
    setPan({
      x: (rect.width - (maxX - minX) * next) / 2 - minX * next,
      y: (rect.height - (maxY - minY) * next) / 2 - minY * next,
    });
  }, [document.nodes]);

  const applyTidy = useCallback(
    (mode: DesignCanvasTidyMode) => {
      setTidySnapshot(document);
      setDocument(tidyDesignCanvas(document, mode));
      setTidyOpen(false);
    },
    [document, setDocument],
  );

  const canvasAgentContext = useMemo(
    () =>
      buildDesignCanvasAgentContext({
        document,
        selectedNodeIds: selectedIds,
        revision: canvasSyncState === "local" ? 0 : serverRevisionRef.current,
        projectId,
        creativeProjectId,
      }),
    [canvasSyncState, creativeProjectId, document, projectId, selectedIds],
  );

  const runCanvas = useCallback(
    (extra?: string, capabilities?: DesignCapabilities) => {
      const activeStage = selectedId
        ? document.nodes.find(
            (node) => node.id === selectedId && Boolean(node.stage),
          )
        : null;
      let executionDocument = document;
      if (activeStage) {
        const blockers = designStageBlockers(document, activeStage.id);
        if (blockers.length > 0) {
          toast.info(
            `请先通过前置阶段：${blockers.map((stage) => stage.title).join("、")}`,
          );
          return;
        }
        executionDocument = beginDesignStage(document, activeStage.id);
        setDocument(executionDocument);
      }
      const base = activeStage
        ? designStageRunPrompt(executionDocument, activeStage.id)
        : designCanvasRunPrompt(executionDocument);
      const prompt = extra?.trim() ? `${extra.trim()}\n\n${base}` : base;
      const agent =
        document.nodes.find((node) => node.binding?.type === "agent")?.binding
          ?.id ?? "general";
      const route = embeddedDesignChatRoute({
        threadId: designThreadId,
        prompt,
        agent,
        projectId,
        creationSpace: !embeddedProject ? personaId : undefined,
        creativeProjectId: !embeddedProject ? creativeProjectId : undefined,
        parentOrigin: window.location.origin,
        targetStageNodeId: activeStage?.id,
        capabilities: capabilities ?? activeDesignCapabilities,
      });
      setEmbeddedChatUrl(`${workspaceShellBase()}#${route}`);
      if (layout === "canvas") setLayout("chat-left");
    },
    [
      creativeProjectId,
      activeDesignCapabilities,
      designThreadId,
      document,
      embeddedProject,
      layout,
      personaId,
      projectId,
      selectedId,
      setDocument,
    ],
  );

  const nodeAssetFile = useCallback(async (node: DesignCanvasNode) => {
    if (!node.asset?.url) throw new Error("当前节点没有可保存的文件");
    const url = node.asset.url.startsWith("/")
      ? `${getBackendBaseURL()}${node.asset.url}`
      : node.asset.url;
    const response = await fetch(url, { headers: authHeaders() });
    if (!response.ok) throw new Error(`读取画布文件失败 (${response.status})`);
    const blob = await response.blob();
    const pathName = node.asset.path?.split("/").at(-1)?.trim();
    const urlName = (() => {
      try {
        return new URL(url, window.location.href).pathname.split("/").at(-1);
      } catch {
        return undefined;
      }
    })();
    const fallbackExtension =
      node.kind === "image"
        ? ".png"
        : node.kind === "video"
          ? ".mp4"
          : node.kind === "audio"
            ? ".mp3"
            : ".bin";
    const rawName = pathName || urlName || `${node.title}${fallbackExtension}`;
    const filename =
      rawName.replace(/[\\/:*?"<>|]/g, "-").slice(0, 180) ||
      `asset${fallbackExtension}`;
    return new File([blob], filename, {
      type: blob.type || "application/octet-stream",
    });
  }, []);

  const copyNodeAssetReference = useCallback(async (node: DesignCanvasNode) => {
    const reference =
      node.asset?.path || node.asset?.url || node.asset?.id || node.id;
    try {
      await navigator.clipboard.writeText(reference);
      toast.success("已复制资产引用");
    } catch {
      toast.error("复制失败，请检查剪贴板权限");
    }
  }, []);

  const downloadNodeAsset = useCallback(
    async (node: DesignCanvasNode) => {
      try {
        const file = await nodeAssetFile(node);
        const url = URL.createObjectURL(file);
        const anchor = globalThis.document.createElement("a");
        anchor.href = url;
        anchor.download = file.name;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success("已开始另存文件");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "另存文件失败");
      }
    },
    [nodeAssetFile],
  );

  const revealNodeAsset = useCallback(async (node: DesignCanvasNode) => {
    if (!node.asset?.path || !window.echo?.desktop) return;
    const result = await window.echo.desktop.openItem(node.asset.path);
    if (!result.ok) toast.error(result.error || "无法在 Finder 中打开");
  }, []);

  return {
    addNode,
    addSticker,
    applyDeletion,
    applyTidy,
    canvasAgentContext,
    completeConnection,
    copyNodeAssetReference,
    copySelection,
    downloadNodeAsset,
    duplicateSelection,
    fitCanvas,
    groupSelection,
    moveCanvasNode,
    nodeAssetFile,
    pasteSelection,
    patchNode,
    placeOrLocateArtifact,
    removeSelected,
    revealNodeAsset,
    runCanvas,
    selectNode,
    selectedNode,
    startConnection,
    ungroupSelection,
    uploadHomeFiles,
  };
}

export type DesignCanvasActionsState = ReturnType<typeof useDesignCanvasActions>;
