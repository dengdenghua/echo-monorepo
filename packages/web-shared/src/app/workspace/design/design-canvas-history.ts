/** Document state, undo/redo history transactions, persisted view reader, and keyboard shortcuts for ``DesignPage``. */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { createDeferredJsonWriter } from "@/core/persistence/deferred-json-writer";

import { parseDesignCanvas, type DesignCanvasDocument } from "./canvas-model";
import type { CanvasViewState } from "./design-canvas-stage";
import {
  CANVAS_BACKGROUND_TONES,
  CANVAS_VIEW_STORAGE_KEY,
  type ToolMode,
} from "./design-canvas-types";
import type { DesignSection, WorkspaceLayout } from "./design-catalog";

export function readInitialCanvasView(): CanvasViewState {
  const fallback: CanvasViewState = {
    pattern: "dots",
    tone: "default",
    showEdges: true,
    showMinimap: false,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(CANVAS_VIEW_STORAGE_KEY) || "null",
    );
    if (typeof parsed !== "object" || parsed === null) return fallback;
    const saved = new Map(Object.entries(parsed));
    const pattern = saved.get("pattern");
    const toneRaw = saved.get("tone");
    const matchedTone = CANVAS_BACKGROUND_TONES.find(
      (tone) => tone.id === toneRaw,
    );
    return {
      pattern: pattern === "grid" || pattern === "none" ? pattern : "dots",
      tone: matchedTone ? matchedTone.id : "default",
      showEdges: saved.get("showEdges") !== false,
      showMinimap: saved.get("showMinimap") === true,
    };
  } catch {
    return fallback;
  }
}

export function useDesignCanvasHistory({
  storageKey,
  canvasScopeName,
  setSection,
  setLayout,
  setMobileView,
}: {
  storageKey: string;
  canvasScopeName: string;
  setSection: Dispatch<SetStateAction<DesignSection>>;
  setLayout: Dispatch<SetStateAction<WorkspaceLayout>>;
  setMobileView: Dispatch<SetStateAction<"chat" | "canvas">>;
}) {
  const [document, setDocumentState] = useState<DesignCanvasDocument>(() => {
    const raw =
      typeof window === "undefined"
        ? null
        : window.localStorage.getItem(storageKey);
    const initial = parseDesignCanvas(raw);
    return canvasScopeName && !raw
      ? {
          ...initial,
          title: `${canvasScopeName} · 创作画布`,
          nodes: [],
          edges: [],
        }
      : initial;
  });
  const undoHistoryRef = useRef<DesignCanvasDocument[]>([]);
  const previousCanvasContentRef = useRef({
    key: storageKey,
    count: document.nodes.length,
  });
  useEffect(() => {
    const previous = previousCanvasContentRef.current;
    previousCanvasContentRef.current = {
      key: storageKey,
      count: document.nodes.length,
    };
    if (
      previous.key === storageKey &&
      previous.count === 0 &&
      document.nodes.length > 0
    ) {
      setSection("canvas");
      setLayout("chat-left");
      setMobileView("canvas");
    }
  }, [document.nodes.length, setLayout, setMobileView, setSection, storageKey]);
  const redoHistoryRef = useRef<DesignCanvasDocument[]>([]);
  const dragHistorySnapshotRef = useRef<DesignCanvasDocument | null>(null);
  const [, setHistoryVersion] = useState(0);
  const setDocument = useCallback(
    (action: SetStateAction<DesignCanvasDocument>) => {
      setDocumentState((current) => {
        const next = typeof action === "function" ? action(current) : action;
        if (
          next === current ||
          JSON.stringify(next) === JSON.stringify(current)
        )
          return current;
        undoHistoryRef.current = [
          ...undoHistoryRef.current.slice(-79),
          structuredClone(current),
        ];
        redoHistoryRef.current = [];
        return next;
      });
      setHistoryVersion((value) => value + 1);
    },
    [],
  );
  const activeStorageKeyRef = useRef(storageKey);
  const localCanvasWriter = useMemo(() => createDeferredJsonWriter(450), []);
  const documentRef = useRef(document);
  documentRef.current = document;
  const undoCanvas = useCallback(() => {
    const previous = undoHistoryRef.current.pop();
    if (!previous) return;
    redoHistoryRef.current.push(structuredClone(documentRef.current));
    setDocumentState(previous);
    setHistoryVersion((value) => value + 1);
  }, []);
  const redoCanvas = useCallback(() => {
    const next = redoHistoryRef.current.pop();
    if (!next) return;
    undoHistoryRef.current.push(structuredClone(documentRef.current));
    setDocumentState(next);
    setHistoryVersion((value) => value + 1);
  }, []);
  const beginCanvasTransaction = useCallback(() => {
    dragHistorySnapshotRef.current = structuredClone(documentRef.current);
  }, []);
  const endCanvasTransaction = useCallback(() => {
    const before = dragHistorySnapshotRef.current;
    dragHistorySnapshotRef.current = null;
    if (
      !before ||
      JSON.stringify(before) === JSON.stringify(documentRef.current)
    )
      return;
    undoHistoryRef.current = [...undoHistoryRef.current.slice(-79), before];
    redoHistoryRef.current = [];
    setHistoryVersion((value) => value + 1);
  }, []);

  return {
    document,
    setDocumentState,
    setDocument,
    undoHistoryRef,
    redoHistoryRef,
    setHistoryVersion,
    activeStorageKeyRef,
    localCanvasWriter,
    documentRef,
    undoCanvas,
    redoCanvas,
    beginCanvasTransaction,
    endCanvasTransaction,
  };
}

export function useDesignCanvasShortcuts({
  undoCanvas,
  redoCanvas,
  setConnectionSourceId,
  setConnectionPointer,
  setSelectionRect,
  setSpacePanning,
  setToolMode,
}: {
  undoCanvas: () => void;
  redoCanvas: () => void;
  setConnectionSourceId: Dispatch<SetStateAction<string | null>>;
  setConnectionPointer: Dispatch<SetStateAction<{ x: number; y: number } | null>>;
  setSelectionRect: Dispatch<
    SetStateAction<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null>
  >;
  setSpacePanning: Dispatch<SetStateAction<boolean>>;
  setToolMode: Dispatch<SetStateAction<ToolMode>>;
}) {
  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      const element = target instanceof HTMLElement ? target : null;
      return Boolean(
        element?.isContentEditable ||
          element?.closest("input, textarea, select, [contenteditable='true']"),
      );
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditable(event.target)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redoCanvas();
        else undoCanvas();
      } else if (event.key === "Escape") {
        setConnectionSourceId(null);
        setConnectionPointer(null);
        setSelectionRect(null);
      } else if (event.code === "Space") {
        event.preventDefault();
        setSpacePanning(true);
      } else if (event.key.toLowerCase() === "v") {
        setToolMode("select");
      } else if (event.key.toLowerCase() === "h") {
        setToolMode("hand");
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpacePanning(false);
    };
    const onBlur = () => setSpacePanning(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    redoCanvas,
    setConnectionPointer,
    setConnectionSourceId,
    setSelectionRect,
    setSpacePanning,
    setToolMode,
    undoCanvas,
  ]);
}
