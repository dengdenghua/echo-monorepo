"use client";
import { type DesignCapabilities } from "@/core/design/capabilities";
import { useIsMobile } from "@/hooks/use-mobile";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useActiveAgentId } from "@/core/agents/active";
import { DEFAULT_PRIMARY_AGENT_ID } from "@/core/agents/persona-policy";
import {
  CREATIVE_PROJECTS_CHANGED_EVENT,
  creativeCanvasStorageKey,
  readLocalCreativeProjects,
  type LocalCreativeProject,
} from "@/core/design/local-projects";
import { embeddedDesignChatRoute } from "@/core/design/mode-bridge";
import { useAuth } from "@/providers/AuthProvider";

import {
  DESIGN_CANVAS_STORAGE_KEY,
  createDramaSeriesCanvas,
  designStageBlockers,
  listDesignWorkflowStages,
  parseDesignCanvas,
  type DesignCanvasClipboard,
  type DesignCanvasDeletionPlan,
  type DesignCanvasDocument,
} from "./canvas-model";
import { AssetsView } from "./design-assets-view";
import { useDesignCanvasActions } from "./design-canvas-actions";
import { CanvasAssetsPanel } from "./design-canvas-assets-panel";
import {
  readInitialCanvasView,
  useDesignCanvasHistory,
  useDesignCanvasShortcuts,
} from "./design-canvas-history";
import { DesignCanvasOverlays } from "./design-canvas-overlays";
import { ChatPanel } from "./design-canvas-panels";
import {
  DesignCanvasStage,
  type CanvasViewState,
  type NodeContextMenuState,
} from "./design-canvas-stage";
import { useDesignCanvasSync } from "./design-canvas-sync";
import {
  CANVAS_BACKGROUND_TONES,
  CANVAS_VIEW_STORAGE_KEY,
  NODE_HEIGHT,
  NODE_WIDTH,
  WORKSPACE_LAYOUT_STORAGE_KEY,
  workspaceHostOrigin,
  workspaceShellBase,
  type CanvasPresenceMember,
  type CanvasSyncState,
  type EmbeddedSurface,
  type PendingCanvasConflict,
  type ToolMode,
} from "./design-canvas-types";
import { type DesignSection, type WorkspaceLayout } from "./design-catalog";
import { ComfyUIView } from "./design-comfyui-view";
import { CreativeProjectSelector, DesignHomeView } from "./design-home-view";
import { DesignPageHeader, isWorkspaceLayout } from "./design-page-header";

export default function DesignPage({
  embeddedProject,
}: {
  embeddedProject?: { id: string; name?: string | null };
} = {}) {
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
  // Standalone Design mode may be opened from a project task. Keep that
  // project identity instead of discarding it simply because this page is not
  // mounted inside the project workbench wrapper.
  const projectId =
    embeddedProject?.id || searchParams.get("project")?.trim() || null;
  const projectName =
    embeddedProject?.name?.trim() || searchParams.get("name")?.trim() || null;
  const sourceThreadId = searchParams.get("thread")?.trim() || null;
  const newTaskNonce = searchParams.get("new_task")?.trim() || null;
  // The sidebar opens the canvas itself; task deep links keep their chat layout.
  const canvasOnly = !sourceThreadId && !newTaskNonce && !embeddedProject;
  const creativeProjectId = embeddedProject
    ? null
    : searchParams.get("creative_project")?.trim() || null;
  const currentCreativeProject = creativeProjects.find(
    (item) => item.id === creativeProjectId,
  );
  const canvasScopeName =
    projectName || currentCreativeProject?.name || "个人工作区";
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
    return saved && isWorkspaceLayout(saved) ? saved : "chat-left";
  });
  const [projectDetailsOpen, setProjectDetailsOpen] = useState(false);
  const [stagePlanOpen, setStagePlanOpen] = useState(false);
  const isMobile = useIsMobile();
  const [mobileView, setMobileView] = useState<"chat" | "canvas">("canvas");
  const displayLayout = isMobile ? mobileView : layout;
  const activeDesignSection =
    section === "canvas" && displayLayout === "chat" ? "home" : section;
  useEffect(() => {
    window.parent.postMessage(
      {
        type: "echo:design-view",
        canvasVisible: section === "canvas" && displayLayout !== "chat",
      },
      workspaceHostOrigin(),
    );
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
  const {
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
  } = useDesignCanvasHistory({
    storageKey,
    canvasScopeName,
    setSection,
    setLayout,
    setMobileView,
  });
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
  const [nodeContextMenu, setNodeContextMenu] =
    useState<NodeContextMenuState | null>(null);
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
  const [canvasView, setCanvasView] = useState<CanvasViewState>(
    readInitialCanvasView,
  );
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
  const [activeDesignCapabilities, setActiveDesignCapabilities] =
    useState<DesignCapabilities>();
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
  useEffect(() => {
    if (!newTaskNonce || handledNewTaskNonceRef.current === newTaskNonce)
      return;
    handledNewTaskNonceRef.current = newTaskNonce;
    setDesignThreadId(null);
    designChatWindowRef.current = null;
    setEmbeddedChatUrl(null);
    setEmbeddedSurface(null);
    setSection("home");
    setLayout("chat");
    setMobileView("chat");
  }, [layout, newTaskNonce]);
  useEffect(() => {
    if (!sourceThreadId) return;
    const route = embeddedDesignChatRoute({
      threadId: sourceThreadId,
      projectId,
      creativeProjectId,
      creationSpace: personaId,
      parentOrigin: window.location.origin,
    });
    setDesignThreadId(sourceThreadId);
    setEmbeddedChatUrl(`${workspaceShellBase()}#${route}`);
    setSection("canvas");
    const saved = parseDesignCanvas(window.localStorage.getItem(storageKey));
    setLayout(
      window.localStorage.getItem(storageKey) && saved.nodes.length
        ? "chat-left"
        : "chat",
    );
  }, [creativeProjectId, personaId, projectId, sourceThreadId, storageKey]);
  useEffect(() => {
    window.localStorage.setItem(
      CANVAS_VIEW_STORAGE_KEY,
      JSON.stringify(canvasView),
    );
  }, [canvasView]);
  useEffect(() => {
    if (!embeddedProject)
      window.localStorage.setItem(WORKSPACE_LAYOUT_STORAGE_KEY, layout);
  }, [embeddedProject, layout]);
  useEffect(() => {
    if (document.mode !== "workflow") {
      setConnectionSourceId(null);
      setConnectionPointer(null);
    }
  }, [document.mode]);
  useDesignCanvasShortcuts({
    undoCanvas,
    redoCanvas,
    setConnectionSourceId,
    setConnectionPointer,
    setSelectionRect,
    setSpacePanning,
    setToolMode,
  });

  const presenceDisplayName =
    user?.username?.trim() || user?.actor_id?.trim() || "本地成员";

  const { resolveCanvasConflict } = useDesignCanvasSync({
    projectId,
    canvasProjectId,
    creativeProjectId,
    personaId,
    canvasScopeName,
    storageKey,
    section,
    searchParams,
    document,
    setDocumentState,
    setDocument,
    documentRef,
    localCanvasWriter,
    activeStorageKeyRef,
    undoHistoryRef,
    redoHistoryRef,
    setHistoryVersion,
    serverRevisionRef,
    serverReadyRef,
    activeServerProjectRef,
    lastSyncedDocumentRef,
    serverSaveChainRef,
    canvasChannelRef,
    presenceClientIdRef,
    presencePointerRef,
    presenceDisplayName,
    setPresenceMembers,
    setCanvasSyncState,
    pendingCanvasConflict,
    setPendingCanvasConflict,
    selectedId,
    setSelectedId,
    selectedIds,
    setSelectedIds,
    setCanvasClipboard,
    setEmbeddedSurface,
    designThreadId,
    setDesignThreadId,
    designChatWindowRef,
  });

  const selectedNode = document.nodes.find((node) => node.id === selectedId);
  const actions = useDesignCanvasActions({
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
  });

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

  const designMenuTitle =
    activeDesignSection === "home"
      ? "创作空间"
      : document.title || "未命名作品";

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-background">
      <DesignPageHeader
        designMenuTitle={designMenuTitle}
        canvasScopeName={canvasScopeName}
        canvasOnly={canvasOnly}
        projectId={projectId}
        projectName={projectName}
        personaId={personaId}
        creativeProjects={creativeProjects}
        creativeProjectId={creativeProjectId}
        handleCreativeProjectChange={handleCreativeProjectChange}
        canvasSyncState={canvasSyncState}
        presenceDisplayName={presenceDisplayName}
        presenceMembers={presenceMembers}
        pendingCanvasConflict={pendingCanvasConflict}
        resolveCanvasConflict={resolveCanvasConflict}
        section={section}
        setSection={setSection}
        activeDesignSection={activeDesignSection}
        displayLayout={displayLayout}
        setLayout={setLayout}
        setMobileView={setMobileView}
        isMobile={isMobile}
        projectDetailsOpen={projectDetailsOpen}
        setProjectDetailsOpen={setProjectDetailsOpen}
        documentTitle={document.title}
        setDocumentState={setDocumentState}
        beginCanvasTransaction={beginCanvasTransaction}
        endCanvasTransaction={endCanvasTransaction}
      />
      {section === "canvas" && isMobile && (
        <div
          className="flex shrink-0 gap-2 border-b bg-background p-2"
          aria-label="画布视图"
        >
          {(["canvas", "chat"] as const).map((view) => (
            <Button
              key={view}
              size="sm"
              variant={mobileView === view ? "secondary" : "ghost"}
              aria-pressed={mobileView === view}
              onClick={() => setMobileView(view)}
            >
              {view === "canvas" ? "画布" : "对话"}
            </Button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {section === "home" ? (
          <DesignHomeView
            spaceSelector={
              <CreativeProjectSelector
                personaId={personaId}
                projects={creativeProjects}
                currentProjectId={creativeProjectId}
                onSelect={handleCreativeProjectChange}
                compact
              />
            }
            key={newTaskNonce || "current-design-task"}
            threadId={designThreadId ?? undefined}
            onStart={async (prompt, capabilities, files) => {
              const artifacts = files?.length
                ? await actions.uploadHomeFiles(files)
                : [];
              if (files?.length && !artifacts?.length) return;
              const attachmentNote = artifacts?.length
                ? `\n\n参考附件：${artifacts.map((item) => item.url).join("\n")}`
                : "";
              setActiveDesignCapabilities(capabilities);
              actions.addNode("brief", "创作需求", prompt);
              setSection("canvas");
              actions.runCanvas(`${prompt}${attachmentNote}`, capabilities);
            }}
            onUseTemplate={() => {
              const template = createDramaSeriesCanvas();
              setDocument(template);
              setSelectedId(template.nodes[0]?.id ?? null);
              setSelectedIds(template.nodes[0] ? [template.nodes[0].id] : []);
              setSection("canvas");
              if (layout === "canvas") setLayout("chat-left");
              toast.success("AI 漫剧工作流已创建，可从第一阶段开始");
            }}
            onOpenWorkflow={() => setSection("comfyui")}
          />
        ) : null}
        {section === "assets" ? (
          <AssetsView
            personaId={personaId}
            projectId={projectId}
            onUseArtifact={(artifact) => {
              actions.placeOrLocateArtifact(artifact);
              setSection("canvas");
            }}
          />
        ) : null}
        {section === "comfyui" ? (
          <ComfyUIView
            onUse={(id, title) => {
              actions.addNode(
                "comfyui",
                title,
                "连接本机 ComfyUI，运行节点式生成工作流",
                { type: "workflow", id },
              );
              setSection("canvas");
              toast.success("ComfyUI 工作流已加入画布");
            }}
          />
        ) : null}
        {section === "canvas" ? (
          <div className="relative flex h-full min-h-0">
            {displayLayout === "chat-left" || displayLayout === "chat" ? (
              <ChatPanel
                chatUrl={embeddedChatUrl}
                canvasContext={actions.canvasAgentContext}
                bridgeTargetOrigin={workspaceHostOrigin()}
                onFrameWindowChange={handleDesignFrameWindowChange}
                onRun={actions.runCanvas}
                onNew={() => setEmbeddedChatUrl(null)}
                onClose={() => {
                  setLayout("canvas");
                  setMobileView("canvas");
                }}
                surface={embeddedSurface}
                side="left"
                fullWidth={displayLayout === "chat"}
              />
            ) : null}
            {displayLayout !== "chat" ? (
              <DesignCanvasStage
                stageRef={stageRef}
                canvasFileInputRef={canvasFileInputRef}
                presencePointerRef={presencePointerRef}
                projectId={projectId}
                document={document}
                setDocument={setDocument}
                workflowStages={workflowStages}
                completedWorkflowStages={completedWorkflowStages}
                stagePlanOpen={stagePlanOpen}
                setStagePlanOpen={setStagePlanOpen}
                selectedId={selectedId}
                setSelectedId={setSelectedId}
                selectedIds={selectedIds}
                setSelectedIds={setSelectedIds}
                selectedNode={selectedNode}
                selectionRect={selectionRect}
                connectionSourceId={connectionSourceId}
                connectionPointer={connectionPointer}
                presenceMembers={presenceMembers}
                nodeContextMenu={nodeContextMenu}
                setNodeContextMenu={setNodeContextMenu}
                canvasClipboard={canvasClipboard}
                canUndo={undoHistoryRef.current.length > 0}
                canRedo={redoHistoryRef.current.length > 0}
                undoCanvas={undoCanvas}
                redoCanvas={redoCanvas}
                pasteSelection={actions.pasteSelection}
                duplicateSelection={actions.duplicateSelection}
                groupSelection={actions.groupSelection}
                ungroupSelection={actions.ungroupSelection}
                removeSelected={actions.removeSelected}
                selectNode={actions.selectNode}
                moveCanvasNode={actions.moveCanvasNode}
                patchNode={actions.patchNode}
                beginCanvasTransaction={beginCanvasTransaction}
                endCanvasTransaction={endCanvasTransaction}
                startConnection={actions.startConnection}
                completeConnection={actions.completeConnection}
                uploadHomeFiles={actions.uploadHomeFiles}
                downloadNodeAsset={actions.downloadNodeAsset}
                copyNodeAssetReference={actions.copyNodeAssetReference}
                saveNodeToLibrary={actions.saveNodeToLibrary}
                saveNodeToProject={actions.saveNodeToProject}
                revealNodeAsset={actions.revealNodeAsset}
                addNodeAssetToChat={actions.addNodeAssetToChat}
                assetAction={assetAction}
                toolMode={toolMode}
                spacePanning={spacePanning}
                zoom={zoom}
                setZoom={setZoom}
                pan={pan}
                canvasView={canvasView}
                setCanvasView={setCanvasView}
                canvasTone={canvasTone}
                minimapBounds={minimapBounds}
                fitCanvas={actions.fitCanvas}
                tidyOpen={tidyOpen}
                setTidyOpen={setTidyOpen}
                tidyGroup={tidyGroup}
                setTidyGroup={setTidyGroup}
                tidySnapshot={tidySnapshot}
                setTidySnapshot={setTidySnapshot}
                applyTidy={actions.applyTidy}
                canvasSettingsOpen={canvasSettingsOpen}
                setCanvasSettingsOpen={setCanvasSettingsOpen}
                setAddNodePosition={setAddNodePosition}
                setAddOpen={setAddOpen}
                setStickerOpen={setStickerOpen}
                setRenameNode={setRenameNode}
                setTagNode={setTagNode}
                handleStagePointerDown={actions.handleStagePointerDown}
                handleStagePointerMove={actions.handleStagePointerMove}
                handleWheel={actions.handleWheel}
              >
                <DesignCanvasOverlays
                  stageRef={stageRef}
                  projectId={projectId}
                  document={document}
                  setDocument={setDocument}
                  selectedNode={selectedNode}
                  selectedStageBlockers={selectedStageBlockers}
                  setSelectedId={setSelectedId}
                  setSelectedIds={setSelectedIds}
                  patchNode={actions.patchNode}
                  beginCanvasTransaction={beginCanvasTransaction}
                  endCanvasTransaction={endCanvasTransaction}
                  addNode={actions.addNode}
                  addSticker={actions.addSticker}
                  removeSelected={actions.removeSelected}
                  applyDeletion={actions.applyDeletion}
                  runCanvas={actions.runCanvas}
                  submitDesignFeedback={actions.submitDesignFeedback}
                  pan={pan}
                  zoom={zoom}
                  toolMode={toolMode}
                  setToolMode={setToolMode}
                  toolModeOpen={toolModeOpen}
                  setToolModeOpen={setToolModeOpen}
                  assetsOpen={assetsOpen}
                  setAssetsOpen={setAssetsOpen}
                  helpOpen={helpOpen}
                  setHelpOpen={setHelpOpen}
                  helpDialog={helpDialog}
                  setHelpDialog={setHelpDialog}
                  feedbackDialog={feedbackDialog}
                  setFeedbackDialog={setFeedbackDialog}
                  feedbackText={feedbackText}
                  setFeedbackText={setFeedbackText}
                  feedbackSaving={feedbackSaving}
                  stickerOpen={stickerOpen}
                  setStickerOpen={setStickerOpen}
                  stickerMode={stickerMode}
                  setStickerMode={setStickerMode}
                  clearStickersConfirmOpen={clearStickersConfirmOpen}
                  setClearStickersConfirmOpen={setClearStickersConfirmOpen}
                  addOpen={addOpen}
                  setAddOpen={setAddOpen}
                  addNodePosition={addNodePosition}
                  setAddNodePosition={setAddNodePosition}
                  renameNode={renameNode}
                  setRenameNode={setRenameNode}
                  tagNode={tagNode}
                  setTagNode={setTagNode}
                  pendingLargeDelete={pendingLargeDelete}
                  setPendingLargeDelete={setPendingLargeDelete}
                  embeddedSurface={embeddedSurface}
                  setEmbeddedSurface={setEmbeddedSurface}
                  comfyNative={comfyNative}
                  setComfyNative={setComfyNative}
                />
              </DesignCanvasStage>
            ) : null}
            {displayLayout !== "chat" && assetsOpen ? (
              <div className="absolute inset-0 z-30 bg-background md:contents">
                <CanvasAssetsPanel
                  personaId={personaId}
                  projectId={projectId}
                  document={document}
                  onClose={() => setAssetsOpen(false)}
                  onPick={actions.placeOrLocateArtifact}
                />
              </div>
            ) : null}
            {displayLayout === "split" ? (
              <ChatPanel
                chatUrl={embeddedChatUrl}
                canvasContext={actions.canvasAgentContext}
                bridgeTargetOrigin={workspaceHostOrigin()}
                onFrameWindowChange={handleDesignFrameWindowChange}
                onRun={actions.runCanvas}
                onNew={() => setEmbeddedChatUrl(null)}
                onClose={() => {
                  setLayout("canvas");
                  setMobileView("canvas");
                }}
                surface={embeddedSurface}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
