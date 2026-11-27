/** Asset placement, uploads, layout fitting/tidying, workflow execution, and feedback actions for ``DesignPage``. */

import {
  useCallback,
  useMemo,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import { toast } from "sonner";

import { apiPost, untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";
import type { DesignCapabilities } from "@/core/design/capabilities";
import {
  buildDesignCanvasAgentContext,
  embeddedDesignChatRoute,
} from "@/core/design/mode-bridge";

import {
  beginDesignStage,
  designCanvasRunPrompt,
  designStageBlockers,
  designStageRunPrompt,
  tidyDesignCanvas,
  type DesignCanvasDocument,
  type DesignCanvasNode,
  type DesignCanvasTidyMode,
  type DesignNodeKind,
} from "./canvas-model";
import {
  MIN_ZOOM,
  NODE_HEIGHT,
  NODE_WIDTH,
  artifactNodeKind,
  workspaceShellBase,
  type CanvasSyncState,
  type DesignLibraryAsset,
  type ProjectArtifact,
} from "./design-canvas-types";
import type { NodeContextMenuState } from "./design-canvas-stage";
import type { DesignSection, WorkspaceLayout } from "./design-catalog";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseProjectArtifact(raw: unknown): ProjectArtifact | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.name !== "string") {
    return null;
  }
  return {
    id: raw.id,
    name: raw.name,
    category: typeof raw.category === "string" ? raw.category : undefined,
    kind: typeof raw.kind === "string" ? raw.kind : undefined,
    path: typeof raw.path === "string" ? raw.path : undefined,
    url: typeof raw.url === "string" ? raw.url : undefined,
    summary: typeof raw.summary === "string" ? raw.summary : undefined,
    task_id: typeof raw.task_id === "string" ? raw.task_id : undefined,
    milestone_id:
      typeof raw.milestone_id === "string" ? raw.milestone_id : undefined,
  };
}

function parseProjectArtifactsPayload(raw: unknown): {
  items?: ProjectArtifact[];
  detail?: string;
} {
  if (!isRecord(raw)) return {};
  const detail = typeof raw.detail === "string" ? raw.detail : undefined;
  if (!Array.isArray(raw.items)) return { detail };
  const items = raw.items
    .map(parseProjectArtifact)
    .filter((item): item is ProjectArtifact => item !== null);
  return { items, detail };
}

function isAssetCategory(
  value: unknown,
): value is DesignLibraryAsset["category"] {
  return (
    value === "角色" ||
    value === "场景" ||
    value === "风格包" ||
    value === "道具" ||
    value === "自定义"
  );
}

function parseLibraryAssetPayload(raw: unknown): {
  item?: DesignLibraryAsset;
  detail?: string;
} {
  if (!isRecord(raw)) return {};
  const detail = typeof raw.detail === "string" ? raw.detail : undefined;
  const base = parseProjectArtifact(raw.item);
  if (!base || !isRecord(raw.item)) return { detail };
  const rawItem = raw.item;
  const item: DesignLibraryAsset = {
    ...base,
    category: isAssetCategory(rawItem.category) ? rawItem.category : "自定义",
    description:
      typeof rawItem.description === "string" ? rawItem.description : undefined,
    tags: Array.isArray(rawItem.tags)
      ? rawItem.tags.filter((tag): tag is string => typeof tag === "string")
      : undefined,
    filename:
      typeof rawItem.filename === "string" ? rawItem.filename : undefined,
    size: typeof rawItem.size === "number" ? rawItem.size : undefined,
    created_at:
      typeof rawItem.created_at === "string" ? rawItem.created_at : undefined,
  };
  return { item, detail };
}

export function useDesignAssetActions({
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
}: {
  projectId: string | null;
  creativeProjectId: string | null;
  personaId: string;
  embeddedProject?: { id: string; name?: string | null };
  stageRef: RefObject<HTMLDivElement | null>;
  document: DesignCanvasDocument;
  setDocument: (action: SetStateAction<DesignCanvasDocument>) => void;
  layout: WorkspaceLayout;
  setLayout: Dispatch<SetStateAction<WorkspaceLayout>>;
  setSection: Dispatch<SetStateAction<DesignSection>>;
  canvasSyncState: CanvasSyncState;
  serverRevisionRef: MutableRefObject<number>;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  selectedIds: string[];
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  addNode: (
    kind: DesignNodeKind,
    title: string,
    description: string,
    binding?: DesignCanvasNode["binding"],
    extras?: Pick<DesignCanvasNode, "asset" | "height" | "width">,
  ) => string;
  patchNode: (
    id: string,
    patch: Partial<DesignCanvasNode>,
    record?: boolean,
  ) => void;
  setNodeContextMenu: Dispatch<SetStateAction<NodeContextMenuState | null>>;
  setAssetAction: Dispatch<SetStateAction<"library" | "project" | null>>;
  feedbackDialog: "feedback" | "wish" | null;
  setFeedbackDialog: Dispatch<SetStateAction<"feedback" | "wish" | null>>;
  feedbackText: string;
  setFeedbackText: Dispatch<SetStateAction<string>>;
  setFeedbackSaving: Dispatch<SetStateAction<boolean>>;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  setPan: Dispatch<SetStateAction<{ x: number; y: number }>>;
  setTidyOpen: Dispatch<SetStateAction<boolean>>;
  setTidySnapshot: Dispatch<SetStateAction<DesignCanvasDocument | null>>;
  activeDesignCapabilities: DesignCapabilities | undefined;
  designThreadId: string | null;
  setEmbeddedChatUrl: Dispatch<SetStateAction<string | null>>;
}) {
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
    [
      addNode,
      document.nodes,
      projectId,
      setPan,
      setSelectedId,
      setSelectedIds,
      stageRef,
      zoom,
    ],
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
        const raw = await apiPost("/api/design/projects/{project_id}/assets", {
          path: { project_id: projectId },
          body,
        });
        const payload = parseProjectArtifactsPayload(raw);
        if (!payload.items?.length) throw new Error("project upload failed");
        for (const artifact of payload.items) placeOrLocateArtifact(artifact);
        setSection("canvas");
        toast.success(`已把 ${payload.items.length} 个文件加入画布`);
        return payload.items;
      } catch {
        toast.error("项目文件上传失败");
      }
    },
    [placeOrLocateArtifact, projectId, setSection],
  );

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
  }, [document.nodes, setPan, setZoom, stageRef]);

  const applyTidy = useCallback(
    (mode: DesignCanvasTidyMode) => {
      setTidySnapshot(document);
      setDocument(tidyDesignCanvas(document, mode));
      setTidyOpen(false);
    },
    [document, setDocument, setTidyOpen, setTidySnapshot],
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
    [
      canvasSyncState,
      creativeProjectId,
      document,
      projectId,
      selectedIds,
      serverRevisionRef,
    ],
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
      activeDesignCapabilities,
      creativeProjectId,
      designThreadId,
      document,
      embeddedProject,
      layout,
      personaId,
      projectId,
      selectedId,
      setDocument,
      setEmbeddedChatUrl,
      setLayout,
    ],
  );

  const nodeAssetFile = useCallback(async (node: DesignCanvasNode) => {
    if (!node.asset?.url) throw new Error("当前节点没有可保存的文件");
    const isRelative = node.asset.url.startsWith("/");
    const url = isRelative
      ? `${getBackendBaseURL()}${node.asset.url}`
      : node.asset.url;
    const response = await untypedApi.fetch("get", node.asset.url, {
      baseUrl: isRelative ? undefined : "",
      reason: "read canvas node asset file",
      errorMessage: (failure) => `读取画布文件失败 (${failure.status})`,
    });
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
    const reveal = window.echo.desktop.revealItem ?? window.echo.desktop.openItem;
    const result = await reveal(node.asset.path);
    if (!result.ok) toast.error(result.error || "无法在 Finder 中打开");
  }, []);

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
        const raw = await apiPost("/api/design/assets", { body });
        const payload = parseLibraryAssetPayload(raw);
        if (!payload.item) throw new Error(payload.detail || "资产保存失败");
        toast.success("已存为资产，可在其他项目复用");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "资产保存失败");
      } finally {
        setAssetAction(null);
      }
    },
    [nodeAssetFile, personaId, setAssetAction],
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
        const raw = await apiPost("/api/design/projects/{project_id}/assets", {
          path: { project_id: projectId },
          body,
        });
        const payload = parseProjectArtifactsPayload(raw);
        const artifact = payload.items?.[0];
        if (!artifact) throw new Error(payload.detail || "项目资产保存失败");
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
    [nodeAssetFile, patchNode, projectId, setAssetAction],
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
    [runCanvas, setNodeContextMenu],
  );

  const submitDesignFeedback = useCallback(async () => {
    if (!feedbackDialog || !feedbackText.trim()) return;
    setFeedbackSaving(true);
    try {
      await apiPost("/api/feedback", {
        body: {
          sentiment: feedbackDialog === "wish" ? "liked" : "disliked",
          agent_id: "echo-design",
          reason:
            feedbackDialog === "wish"
              ? "design_feature_request"
              : "design_feedback",
          content_preview: feedbackText.trim(),
        },
        errorMessage: (failure) => `反馈保存失败 (${failure.status})`,
      });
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
  }, [
    feedbackDialog,
    feedbackText,
    setFeedbackDialog,
    setFeedbackSaving,
    setFeedbackText,
  ]);

  return {
    placeOrLocateArtifact,
    uploadHomeFiles,
    fitCanvas,
    applyTidy,
    canvasAgentContext,
    runCanvas,
    copyNodeAssetReference,
    downloadNodeAsset,
    revealNodeAsset,
    saveNodeToLibrary,
    saveNodeToProject,
    addNodeAssetToChat,
    submitDesignFeedback,
  };
}
