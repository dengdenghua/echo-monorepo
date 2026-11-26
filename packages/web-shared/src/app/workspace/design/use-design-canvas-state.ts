"use client";
import {
  createDeferredJsonWriter,
} from "@/core/persistence/deferred-json-writer";
import type {
  DesignCapabilities,
} from "@/core/design/capabilities";
import {
  useIsMobile,
} from "@/hooks/use-mobile";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import {
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  useActiveAgentId,
} from "@/core/agents/active";
import {
  DEFAULT_PRIMARY_AGENT_ID,
} from "@/core/agents/persona-policy";
import {
  CREATIVE_PROJECTS_CHANGED_EVENT,
  creativeCanvasStorageKey,
  readLocalCreativeProjects,
  type LocalCreativeProject,
} from "@/core/design/local-projects";
import {
  embeddedDesignChatRoute,
} from "@/core/design/mode-bridge";
import {
  useAuth,
} from "@/providers/AuthProvider";
import {
  DESIGN_CANVAS_STORAGE_KEY,
  parseDesignCanvas,
  type DesignCanvasDocument,
  type DesignCanvasClipboard,
  type DesignCanvasDeletionPlan,
} from "./canvas-model";
import type {
  DesignSection,
  WorkspaceLayout,
} from "./design-catalog";
import {
  type ToolMode,
  type EmbeddedSurface,
  CANVAS_VIEW_STORAGE_KEY,
  WORKSPACE_LAYOUT_STORAGE_KEY,
  workspaceHostOrigin,
  workspaceShellBase,
  type CanvasBackgroundPattern,
  type CanvasBackgroundTone,
  CANVAS_BACKGROUND_TONES,
  type CanvasSyncState,
  type PendingCanvasConflict,
  type CanvasPresenceMember,
} from "./design-types";

export function useDesignCanvasState(embeddedProject?: { id: string; name?: string | null }) {
  const navigate = useNavigate();

  const [searchParams] = useSearchParams();

  const { user } = useAuth();

  const personaId = useActiveAgentId() ?? DEFAULT_PRIMARY_AGENT_ID;

  const [creativeProjects, setCreativeProjects] = useState<
    LocalCreativeProject[]
  >(() => readLocalCreativeProjects(personaId));

  useEffect(() => {
    const refresh = () =>
      setCreativeProjects(readLocalCreativeProjects(personaId));
    refresh();
    window.addEventListener(CREATIVE_PROJECTS_CHANGED_EVENT, refresh);
    return () =>
      window.removeEventListener(CREATIVE_PROJECTS_CHANGED_EVENT, refresh);
  }, [personaId]);

  const projectId =
    embeddedProject?.id || searchParams.get("project")?.trim() || null;

  const projectName =
    embeddedProject?.name || searchParams.get("name")?.trim() || null;

  const sourceThreadId = searchParams.get("thread")?.trim() || null;

  const newTaskNonce = searchParams.get("new_task")?.trim() || null;

  const canvasOnly = !sourceThreadId && !newTaskNonce && !embeddedProject;

  const creativeProjectId = embeddedProject
    ? null
    : searchParams.get("creative_project")?.trim() || null;

  const currentCreativeProject = creativeProjects.find(
    (project) => project.id === creativeProjectId,
  );

  const canvasScopeName =
    projectName || currentCreativeProject?.name || "创作空间";

  const canvasTaskId = newTaskNonce || sourceThreadId;

  const canvasProjectId = canvasTaskId ? null : projectId;

  const storageKey = projectId
    ? `${DESIGN_CANVAS_STORAGE_KEY}:project:${projectId}${canvasTaskId ? `:task:${encodeURIComponent(canvasTaskId)}` : ""}`
    : creativeCanvasStorageKey(
        DESIGN_CANVAS_STORAGE_KEY,
        personaId,
        creativeProjectId,
        newTaskNonce || sourceThreadId,
      );

  const stageRef = useRef<HTMLDivElement>(null);

  const canvasFileInputRef = useRef<HTMLInputElement>(null);

  const [section, setSection] = useState<DesignSection>(
    canvasOnly || projectId || creativeProjectId ? "canvas" : "home",
  );

  const [layout, setLayout] = useState<WorkspaceLayout>(() => {
    if (canvasOnly) return "canvas";
    if (sourceThreadId || newTaskNonce) return "chat";
    if (embeddedProject) return "canvas";
    if (typeof window === "undefined") return "chat-left";
    const saved = window.localStorage.getItem(WORKSPACE_LAYOUT_STORAGE_KEY);
    return saved === "split" ||
      saved === "chat-left" ||
      saved === "chat" ||
      saved === "canvas"
      ? saved
      : "chat-left";
  });

  const [projectDetailsOpen, setProjectDetailsOpen] = useState(false);

  const [stagePlanOpen, setStagePlanOpen] = useState(false);

  const isMobile = useIsMobile();

  const [mobileView, setMobileView] = useState<"chat" | "canvas">("canvas");

  const displayLayout = isMobile ? mobileView : layout;

  const activeDesignSection = section === "canvas" && displayLayout === "chat" ? "home" : section;

  useEffect(() => {
    window.parent.postMessage({ type: "echo:design-view", canvasVisible: section === "canvas" && displayLayout !== "chat" }, workspaceHostOrigin());
  }, [section, displayLayout]);

  useEffect(() => {
    if (!canvasOnly) return;
    setSection("canvas");
    setLayout("canvas");
    setMobileView("canvas");
  }, [canvasOnly]);

  const handleCreativeProjectChange = useCallback(
    (nextProjectId: string | null) => {
      const next = new URLSearchParams(searchParams);
      next.delete("project");
      next.delete("name");
      next.delete("workspace_path");
      if (nextProjectId) {
        next.set("creative_project", nextProjectId);
      } else {
        next.delete("creative_project");
      }
      setSection("canvas");
      const query = next.toString();
      void navigate(`/workspace/design${query ? `?${query}` : ""}`);
    },
    [navigate, searchParams],
  );

  useEffect(() => {
    if (embeddedProject) return;
    if (!searchParams.has("workspace_path")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("workspace_path");
    const query = next.toString();
    void navigate(`/workspace/design${query ? `?${query}` : ""}`, {
      replace: true,
    });
  }, [embeddedProject, navigate, searchParams]);

  useEffect(() => {
    if (creativeProjectId && !currentCreativeProject) {
      handleCreativeProjectChange(null);
    }
  }, [creativeProjectId, currentCreativeProject, handleCreativeProjectChange]);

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
  }, [document.nodes.length, storageKey]);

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

  const serverRevisionRef = useRef(0);

  const serverReadyRef = useRef(false);

  const activeServerProjectRef = useRef<string | null>(projectId);

  const lastSyncedDocumentRef = useRef("");

  const serverSaveChainRef = useRef(Promise.resolve());

  const canvasChannelRef = useRef<BroadcastChannel | null>(null);

  const presenceClientIdRef = useRef(
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `canvas-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
  );

  const presencePointerRef = useRef<{ x: number; y: number } | null>(null);

  const [presenceMembers, setPresenceMembers] = useState<
    CanvasPresenceMember[]
  >([]);

  const [canvasSyncState, setCanvasSyncState] = useState<CanvasSyncState>(
    projectId ? "loading" : "local",
  );

  const [pendingCanvasConflict, setPendingCanvasConflict] =
    useState<PendingCanvasConflict | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [selectionRect, setSelectionRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const [connectionSourceId, setConnectionSourceId] = useState<string | null>(
    null,
  );

  const [connectionPointer, setConnectionPointer] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const [canvasClipboard, setCanvasClipboard] =
    useState<DesignCanvasClipboard | null>(null);

  const canvasPasteCountRef = useRef(0);

  const [nodeContextMenu, setNodeContextMenu] = useState<{
    x: number;
    y: number;
    target: "node" | "pane";
    flowX: number;
    flowY: number;
  } | null>(null);

  const [pendingLargeDelete, setPendingLargeDelete] = useState<{
    plan: DesignCanvasDeletionPlan;
    snapshot: string;
  } | null>(null);

  const [renameNode, setRenameNode] = useState<{
    id: string;
    value: string;
  } | null>(null);

  const [tagNode, setTagNode] = useState<{
    id: string;
    value: string;
  } | null>(null);

  const [assetAction, setAssetAction] = useState<"library" | "project" | null>(
    null,
  );

  const [toolMode, setToolMode] = useState<ToolMode>("select");

  const [toolModeOpen, setToolModeOpen] = useState(false);

  const [helpOpen, setHelpOpen] = useState(false);

  const [helpDialog, setHelpDialog] = useState<"tutorial" | "shortcuts" | null>(
    null,
  );

  const [feedbackDialog, setFeedbackDialog] = useState<
    "feedback" | "wish" | null
  >(null);

  const [feedbackText, setFeedbackText] = useState("");

  const [feedbackSaving, setFeedbackSaving] = useState(false);

  const [spacePanning, setSpacePanning] = useState(false);

  const [zoom, setZoom] = useState(0.83);

  const [pan, setPan] = useState({ x: 80, y: 80 });

  const [canvasView, setCanvasView] = useState<{
    pattern: CanvasBackgroundPattern;
    tone: CanvasBackgroundTone;
    showEdges: boolean;
    showMinimap: boolean;
  }>(() => {
    const fallback = {
      pattern: "dots" as CanvasBackgroundPattern,
      tone: "default" as CanvasBackgroundTone,
      showEdges: true,
      showMinimap: false,
    };
    if (typeof window === "undefined") return fallback;
    try {
      const saved = JSON.parse(
        window.localStorage.getItem(CANVAS_VIEW_STORAGE_KEY) || "null",
      ) as Partial<typeof fallback> | null;
      return {
        pattern:
          saved?.pattern === "grid" || saved?.pattern === "none"
            ? saved.pattern
            : "dots",
        tone: CANVAS_BACKGROUND_TONES.some((tone) => tone.id === saved?.tone)
          ? (saved?.tone as CanvasBackgroundTone)
          : "default",
        showEdges: saved?.showEdges !== false,
        showMinimap: saved?.showMinimap === true,
      };
    } catch {
      return fallback;
    }
  });

  const [canvasSettingsOpen, setCanvasSettingsOpen] = useState(false);

  const [tidyOpen, setTidyOpen] = useState(false);

  const [tidyGroup, setTidyGroup] = useState<"category" | "layout" | null>(
    null,
  );

  const [tidySnapshot, setTidySnapshot] = useState<DesignCanvasDocument | null>(
    null,
  );

  const [addOpen, setAddOpen] = useState(false);

  const [stickerOpen, setStickerOpen] = useState(false);

  const [stickerMode, setStickerMode] = useState<"follow" | "free">("follow");

  const [clearStickersConfirmOpen, setClearStickersConfirmOpen] =
    useState(false);

  const [addNodePosition, setAddNodePosition] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const [assetsOpen, setAssetsOpen] = useState(false);

  const [embeddedSurface, setEmbeddedSurface] = useState<EmbeddedSurface>(null);

  const [comfyNative, setComfyNative] = useState(false);

  const [activeDesignCapabilities, setActiveDesignCapabilities] = useState<DesignCapabilities>();

  const [designThreadId, setDesignThreadId] = useState<string | null>(
    sourceThreadId,
  );

  const designChatWindowRef = useRef<Window | null>(null);

  const handleDesignFrameWindowChange = useCallback(
    (frameWindow: Window | null) => {
      designChatWindowRef.current = frameWindow;
    },
    [],
  );

  const [embeddedChatUrl, setEmbeddedChatUrl] = useState<string | null>(() => {
    if (!sourceThreadId || typeof window === "undefined") return null;
    const route = embeddedDesignChatRoute({
      threadId: sourceThreadId,
      projectId,
      creativeProjectId,
      creationSpace: personaId,
      parentOrigin: window.location.origin,
    });
    return `${workspaceShellBase()}#${route}`;
  });

  const handledNewTaskNonceRef = useRef<string | null>(null);

  return {
    activeDesignCapabilities,
    activeDesignSection,
    activeServerProjectRef,
    activeStorageKeyRef,
    addNodePosition,
    addOpen,
    assetAction,
    assetsOpen,
    beginCanvasTransaction,
    canvasChannelRef,
    canvasClipboard,
    canvasFileInputRef,
    canvasOnly,
    canvasPasteCountRef,
    canvasProjectId,
    canvasScopeName,
    canvasSettingsOpen,
    canvasSyncState,
    canvasView,
    clearStickersConfirmOpen,
    comfyNative,
    connectionPointer,
    connectionSourceId,
    creativeProjectId,
    creativeProjects,
    designChatWindowRef,
    designThreadId,
    displayLayout,
    document,
    documentRef,
    embeddedChatUrl,
    embeddedSurface,
    endCanvasTransaction,
    feedbackDialog,
    feedbackSaving,
    feedbackText,
    handleCreativeProjectChange,
    handleDesignFrameWindowChange,
    handledNewTaskNonceRef,
    helpDialog,
    helpOpen,
    isMobile,
    lastSyncedDocumentRef,
    layout,
    localCanvasWriter,
    mobileView,
    navigate,
    newTaskNonce,
    nodeContextMenu,
    pan,
    pendingCanvasConflict,
    pendingLargeDelete,
    personaId,
    presenceClientIdRef,
    presenceMembers,
    presencePointerRef,
    projectDetailsOpen,
    projectId,
    projectName,
    redoCanvas,
    redoHistoryRef,
    renameNode,
    searchParams,
    section,
    selectedId,
    selectedIds,
    selectionRect,
    serverReadyRef,
    serverRevisionRef,
    serverSaveChainRef,
    setActiveDesignCapabilities,
    setAddNodePosition,
    setAddOpen,
    setAssetAction,
    setAssetsOpen,
    setCanvasClipboard,
    setCanvasSettingsOpen,
    setCanvasSyncState,
    setCanvasView,
    setClearStickersConfirmOpen,
    setComfyNative,
    setConnectionPointer,
    setConnectionSourceId,
    setDesignThreadId,
    setDocument,
    setDocumentState,
    setEmbeddedChatUrl,
    setEmbeddedSurface,
    setFeedbackDialog,
    setFeedbackSaving,
    setFeedbackText,
    setHelpDialog,
    setHelpOpen,
    setHistoryVersion,
    setLayout,
    setMobileView,
    setNodeContextMenu,
    setPan,
    setPendingCanvasConflict,
    setPendingLargeDelete,
    setPresenceMembers,
    setProjectDetailsOpen,
    setRenameNode,
    setSection,
    setSelectedId,
    setSelectedIds,
    setSelectionRect,
    setSpacePanning,
    setStagePlanOpen,
    setStickerMode,
    setStickerOpen,
    setTagNode,
    setTidyGroup,
    setTidyOpen,
    setTidySnapshot,
    setToolMode,
    setToolModeOpen,
    setZoom,
    sourceThreadId,
    spacePanning,
    stagePlanOpen,
    stageRef,
    stickerMode,
    stickerOpen,
    storageKey,
    tagNode,
    tidyGroup,
    tidyOpen,
    tidySnapshot,
    toolMode,
    toolModeOpen,
    undoCanvas,
    undoHistoryRef,
    user,
    zoom,
  };
}

export type DesignCanvasBaseState = ReturnType<typeof useDesignCanvasState>;
