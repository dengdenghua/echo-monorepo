/** Node editing, connections, clipboard, artifact exports, feedback, and pointer handlers for ``DesignPage``. */

import {
  useCallback,
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { toast } from "sonner";

import type { DesignCapabilities } from "@/core/design/capabilities";

import {
  appendDesignNode,
  connectDesignNodes,
  copyDesignSelection,
  deleteDesignSelection,
  groupDesignNodes,
  pasteDesignSelection,
  planDesignSelectionDeletion,
  ungroupDesignNode,
  type DesignCanvasClipboard,
  type DesignCanvasDeletionPlan,
  type DesignCanvasDocument,
  type DesignCanvasNode,
  type DesignNodeKind,
} from "./canvas-model";
import { useDesignAssetActions } from "./design-canvas-assets-actions";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  NODE_HEIGHT,
  NODE_WIDTH,
  nextNodeId,
  type CanvasSyncState,
  type ToolMode,
} from "./design-canvas-types";
import type { DesignSection, WorkspaceLayout } from "./design-catalog";

function useDismissOnOutsidePointer(
  open: boolean,
  insideSelector: string,
  onDismiss: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest(insideSelector)
      ) {
        return;
      }
      onDismiss();
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismissWithEscape);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismissWithEscape);
    };
  }, [insideSelector, onDismiss, open]);
}

export function useDesignCanvasActions({
  projectId,
  creativeProjectId,
  personaId,
  embeddedProject,
  stageRef,
  document,
  setDocumentState,
  setDocument,
  layout,
  setLayout,
  setSection,
  canvasSyncState,
  serverRevisionRef,
  presencePointerRef,
  selectedId,
  setSelectedId,
  selectedIds,
  setSelectedIds,
  selectedNode,
  setSelectionRect,
  connectionSourceId,
  setConnectionSourceId,
  setConnectionPointer,
  canvasClipboard,
  setCanvasClipboard,
  canvasPasteCountRef,
  nodeContextMenu,
  setNodeContextMenu,
  setPendingLargeDelete,
  setAssetAction,
  toolMode,
  toolModeOpen,
  setToolModeOpen,
  helpOpen,
  setHelpOpen,
  feedbackDialog,
  setFeedbackDialog,
  feedbackText,
  setFeedbackText,
  setFeedbackSaving,
  spacePanning,
  zoom,
  setZoom,
  pan,
  setPan,
  setTidyOpen,
  setTidySnapshot,
  addOpen,
  setAddOpen,
  setStickerOpen,
  stickerMode,
  addNodePosition,
  setAddNodePosition,
  activeDesignCapabilities,
  designThreadId,
  setEmbeddedChatUrl,
}: {
  projectId: string | null;
  creativeProjectId: string | null;
  personaId: string;
  embeddedProject?: { id: string; name?: string | null };
  stageRef: RefObject<HTMLDivElement | null>;
  document: DesignCanvasDocument;
  setDocumentState: Dispatch<SetStateAction<DesignCanvasDocument>>;
  setDocument: (action: SetStateAction<DesignCanvasDocument>) => void;
  layout: WorkspaceLayout;
  setLayout: Dispatch<SetStateAction<WorkspaceLayout>>;
  setSection: Dispatch<SetStateAction<DesignSection>>;
  canvasSyncState: CanvasSyncState;
  serverRevisionRef: MutableRefObject<number>;
  presencePointerRef: MutableRefObject<{ x: number; y: number } | null>;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  selectedIds: string[];
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  selectedNode: DesignCanvasNode | undefined;
  setSelectionRect: Dispatch<
    SetStateAction<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>
  >;
  connectionSourceId: string | null;
  setConnectionSourceId: Dispatch<SetStateAction<string | null>>;
  setConnectionPointer: Dispatch<
    SetStateAction<{ x: number; y: number } | null>
  >;
  canvasClipboard: DesignCanvasClipboard | null;
  setCanvasClipboard: Dispatch<SetStateAction<DesignCanvasClipboard | null>>;
  canvasPasteCountRef: MutableRefObject<number>;
  nodeContextMenu: {
    x: number;
    y: number;
    target: "node" | "pane";
    flowX: number;
    flowY: number;
  } | null;
  setNodeContextMenu: Dispatch<
    SetStateAction<{
      x: number;
      y: number;
      target: "node" | "pane";
      flowX: number;
      flowY: number;
    } | null>
  >;
  setPendingLargeDelete: Dispatch<
    SetStateAction<{
      plan: DesignCanvasDeletionPlan;
      snapshot: string;
    } | null>
  >;
  setAssetAction: Dispatch<SetStateAction<"library" | "project" | null>>;
  toolMode: ToolMode;
  toolModeOpen: boolean;
  setToolModeOpen: Dispatch<SetStateAction<boolean>>;
  helpOpen: boolean;
  setHelpOpen: Dispatch<SetStateAction<boolean>>;
  feedbackDialog: "feedback" | "wish" | null;
  setFeedbackDialog: Dispatch<SetStateAction<"feedback" | "wish" | null>>;
  feedbackText: string;
  setFeedbackText: Dispatch<SetStateAction<string>>;
  setFeedbackSaving: Dispatch<SetStateAction<boolean>>;
  spacePanning: boolean;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  pan: { x: number; y: number };
  setPan: Dispatch<SetStateAction<{ x: number; y: number }>>;
  setTidyOpen: Dispatch<SetStateAction<boolean>>;
  setTidySnapshot: Dispatch<SetStateAction<DesignCanvasDocument | null>>;
  addOpen: boolean;
  setAddOpen: Dispatch<SetStateAction<boolean>>;
  setStickerOpen: Dispatch<SetStateAction<boolean>>;
  stickerMode: "follow" | "free";
  addNodePosition: { x: number; y: number } | null;
  setAddNodePosition: Dispatch<
    SetStateAction<{ x: number; y: number } | null>
  >;
  activeDesignCapabilities: DesignCapabilities | undefined;
  designThreadId: string | null;
  setEmbeddedChatUrl: Dispatch<SetStateAction<string | null>>;
}) {
  const selectNode = useCallback(
    (id: string, additive: boolean) => {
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
    },
    [setSelectedId, setSelectedIds],
  );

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
    [setDocument, setDocumentState],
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
    [selectedIds, setDocumentState],
  );

  const connectFromTo = useCallback(
    (sourceId: string, targetId: string) => {
      setDocument((current) => connectDesignNodes(current, sourceId, targetId));
      setConnectionSourceId(null);
      setConnectionPointer(null);
    },
    [setConnectionPointer, setConnectionSourceId, setDocument],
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
    [
      connectFromTo,
      document.nodes,
      pan.x,
      pan.y,
      setAddNodePosition,
      setAddOpen,
      setConnectionPointer,
      setConnectionSourceId,
      stageRef,
      zoom,
    ],
  );

  const copySelection = useCallback(() => {
    if (!selectedIds.length) return;
    const clipboard = copyDesignSelection(document, selectedIds);
    setCanvasClipboard(clipboard);
    canvasPasteCountRef.current = 0;
    setNodeContextMenu(null);
    toast.success(`已复制 ${clipboard.nodes.length} 个节点`);
  }, [
    canvasPasteCountRef,
    document,
    selectedIds,
    setCanvasClipboard,
    setNodeContextMenu,
  ]);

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
    [
      canvasClipboard,
      canvasPasteCountRef,
      document,
      setDocument,
      setNodeContextMenu,
      setSelectedId,
      setSelectedIds,
    ],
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
  }, [document.nodes, selectedIds, setDocument, setSelectedId, setSelectedIds]);

  const ungroupSelection = useCallback(() => {
    if (!selectedNode || selectedNode.kind !== "group") return;
    const children = selectedNode.childIds ?? [];
    setDocument((current) => ungroupDesignNode(current, selectedNode.id));
    setSelectedIds(children);
    setSelectedId(children.at(-1) ?? null);
  }, [selectedNode, setDocument, setSelectedId, setSelectedIds]);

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
      setAddNodePosition,
      setAddOpen,
      setConnectionPointer,
      setConnectionSourceId,
      setDocument,
      setSelectedId,
      setSelectedIds,
      stageRef,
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
    [
      document.mode,
      pan.x,
      pan.y,
      selectedNode,
      setDocument,
      setSelectedId,
      setSelectedIds,
      setStickerOpen,
      stageRef,
      stickerMode,
      zoom,
    ],
  );

  const applyDeletion = useCallback(
    (nodeIds: string[]) => {
      setDocument((current) => deleteDesignSelection(current, nodeIds));
      setSelectedId(null);
      setSelectedIds([]);
    },
    [setDocument, setSelectedId, setSelectedIds],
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
  }, [
    applyDeletion,
    document,
    selectedIds,
    setNodeContextMenu,
    setPendingLargeDelete,
  ]);

  useEffect(() => {
    const onClipboardShortcut = (event: KeyboardEvent) => {
      const element =
        event.target instanceof HTMLElement ? event.target : null;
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

  const dismissContextMenu = useCallback(
    () => setNodeContextMenu(null),
    [setNodeContextMenu],
  );
  useDismissOnOutsidePointer(
    Boolean(nodeContextMenu),
    "[data-canvas-context-menu]",
    dismissContextMenu,
  );

  const dismissAddPopover = useCallback(() => {
    setAddOpen(false);
    if (connectionSourceId) {
      setConnectionSourceId(null);
      setConnectionPointer(null);
    }
  }, [
    connectionSourceId,
    setAddOpen,
    setConnectionPointer,
    setConnectionSourceId,
  ]);
  useDismissOnOutsidePointer(
    addOpen,
    "[data-add-node-menu], [data-add-node-trigger]",
    dismissAddPopover,
  );

  const dismissToolMode = useCallback(
    () => setToolModeOpen(false),
    [setToolModeOpen],
  );
  useDismissOnOutsidePointer(
    toolModeOpen,
    "[data-tool-mode-menu], [data-tool-mode-trigger]",
    dismissToolMode,
  );

  const dismissHelpMenu = useCallback(
    () => setHelpOpen(false),
    [setHelpOpen],
  );
  useDismissOnOutsidePointer(
    helpOpen,
    "[data-canvas-help-menu], [data-canvas-help-trigger]",
    dismissHelpMenu,
  );

  const assetActions = useDesignAssetActions({
    projectId,
    creativeProjectId,
    personaId,
    embeddedProject,
    stageRef,
    document,
    setDocument,
    layout,
    setLayout,
    setSection,
    canvasSyncState,
    serverRevisionRef,
    selectedId,
    setSelectedId,
    selectedIds,
    setSelectedIds,
    addNode,
    patchNode,
    setNodeContextMenu,
    setAssetAction,
    feedbackDialog,
    setFeedbackDialog,
    feedbackText,
    setFeedbackText,
    setFeedbackSaving,
    zoom,
    setZoom,
    setPan,
    setTidyOpen,
    setTidySnapshot,
    activeDesignCapabilities,
    designThreadId,
    setEmbeddedChatUrl,
  });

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

  return {
    selectNode,
    patchNode,
    moveCanvasNode,
    completeConnection,
    startConnection,
    copySelection,
    pasteSelection,
    duplicateSelection,
    groupSelection,
    ungroupSelection,
    addNode,
    addSticker,
    applyDeletion,
    removeSelected,
    ...assetActions,
    handleStagePointerDown,
    handleWheel,
    handleStagePointerMove,
  };
}
