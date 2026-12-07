/** Server sync, BroadcastChannel, presence polling, local persistence, and postMessage handshake hooks for ``DesignPage``. */

import {
  useCallback,
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { apiFetch, apiGet, apiPost, apiPut, isApiErrorStatus } from "@/core/api/request";
import { creativeCanvasStorageKey } from "@/core/design/local-projects";
import {
  DESIGN_CANVAS_CONTEXT_MESSAGE,
  DESIGN_MODE_CHANGE_MESSAGE,
  DESIGN_RESULT_MESSAGE,
  DESIGN_THREAD_STATE_MESSAGE,
  buildDesignCanvasAgentContext,
  type DesignResultMessage,
} from "@/core/design/mode-bridge";
import type { createDeferredJsonWriter } from "@/core/persistence/deferred-json-writer";

import {
  DESIGN_CANVAS_STORAGE_KEY,
  appendDesignNode,
  groupDesignNodes,
  mergeDesignCanvases,
  parseDesignCanvas,
  setDesignStageStatus,
  type DesignCanvasClipboard,
  type DesignCanvasDocument,
} from "./canvas-model";
import {
  NODE_WIDTH,
  nextNodeId,
  workspaceHostOrigin,
  type CanvasPresenceMember,
  type CanvasServerPayload,
  type CanvasSyncState,
  type EmbeddedSurface,
  type PendingCanvasConflict,
} from "./design-canvas-types";
import type { DesignSection } from "./design-catalog";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonRecord(serialized: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(serialized);
  return isRecord(parsed) ? parsed : {};
}

function isDesignSection(value: unknown): value is DesignSection {
  return (
    value === "home" ||
    value === "canvas" ||
    value === "assets" ||
    value === "comfyui"
  );
}

function parseCanvasServerPayload(raw: unknown): CanvasServerPayload {
  if (!isRecord(raw)) return {};
  return {
    revision: typeof raw.revision === "number" ? raw.revision : undefined,
    document: isRecord(raw.document) ? raw.document : undefined,
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : undefined,
  };
}

function parseRevisionPayload(raw: unknown): { revision?: number } {
  if (!isRecord(raw)) return {};
  return {
    revision: typeof raw.revision === "number" ? raw.revision : undefined,
  };
}

function parsePresencePayload(raw: unknown): {
  self_id?: string;
  items?: CanvasPresenceMember[];
} {
  if (!isRecord(raw)) return {};
  const selfId = typeof raw.self_id === "string" ? raw.self_id : undefined;
  if (!Array.isArray(raw.items)) return { self_id: selfId };
  const items: CanvasPresenceMember[] = [];
  for (const item of raw.items) {
    if (!isRecord(item)) continue;
    if (
      typeof item.id !== "string" ||
      typeof item.client_id !== "string" ||
      typeof item.display_name !== "string" ||
      !isDesignSection(item.section) ||
      typeof item.updated_at !== "string"
    ) {
      continue;
    }
    const x = typeof item.x === "number" || item.x === null ? item.x : null;
    const y = typeof item.y === "number" || item.y === null ? item.y : null;
    items.push({
      id: item.id,
      client_id: item.client_id,
      display_name: item.display_name,
      x,
      y,
      section: item.section,
      color_index:
        typeof item.color_index === "number" ? item.color_index : undefined,
      updated_at: item.updated_at,
    });
  }
  return { self_id: selfId, items };
}

function parseDesignResultMessage(raw: unknown): DesignResultMessage | null {
  if (!isRecord(raw) || raw.type !== DESIGN_RESULT_MESSAGE) return null;
  if (
    typeof raw.threadId !== "string" ||
    typeof raw.messageId !== "string" ||
    typeof raw.title !== "string" ||
    typeof raw.text !== "string"
  ) {
    return null;
  }
  const artifacts: Array<{ path: string; title: string }> | undefined =
    Array.isArray(raw.artifacts)
      ? raw.artifacts
          .filter(
            (item): item is { path: string; title: string } =>
              isRecord(item) &&
              typeof item.path === "string" &&
              typeof item.title === "string",
          )
      : undefined;
  return {
    type: DESIGN_RESULT_MESSAGE,
    threadId: raw.threadId,
    messageId: raw.messageId,
    title: raw.title,
    text: raw.text,
    previewUrl: typeof raw.previewUrl === "string" ? raw.previewUrl : undefined,
    artifacts,
    targetStageNodeId:
      typeof raw.targetStageNodeId === "string"
        ? raw.targetStageNodeId
        : undefined,
  };
}

export function useDesignCanvasSync({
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
}: {
  projectId: string | null;
  canvasProjectId: string | null;
  creativeProjectId: string | null;
  personaId: string;
  canvasScopeName: string | undefined;
  storageKey: string;
  section: DesignSection;
  searchParams: URLSearchParams;
  document: DesignCanvasDocument;
  setDocumentState: Dispatch<SetStateAction<DesignCanvasDocument>>;
  setDocument: (action: SetStateAction<DesignCanvasDocument>) => void;
  documentRef: MutableRefObject<DesignCanvasDocument>;
  localCanvasWriter: ReturnType<typeof createDeferredJsonWriter>;
  activeStorageKeyRef: MutableRefObject<string>;
  undoHistoryRef: MutableRefObject<DesignCanvasDocument[]>;
  redoHistoryRef: MutableRefObject<DesignCanvasDocument[]>;
  setHistoryVersion: Dispatch<SetStateAction<number>>;
  serverRevisionRef: MutableRefObject<number>;
  serverReadyRef: MutableRefObject<boolean>;
  activeServerProjectRef: MutableRefObject<string | null>;
  lastSyncedDocumentRef: MutableRefObject<string>;
  serverSaveChainRef: MutableRefObject<Promise<void>>;
  canvasChannelRef: MutableRefObject<BroadcastChannel | null>;
  presenceClientIdRef: MutableRefObject<string>;
  presencePointerRef: MutableRefObject<{ x: number; y: number } | null>;
  presenceDisplayName: string;
  setPresenceMembers: Dispatch<SetStateAction<CanvasPresenceMember[]>>;
  setCanvasSyncState: Dispatch<SetStateAction<CanvasSyncState>>;
  pendingCanvasConflict: PendingCanvasConflict | null;
  setPendingCanvasConflict: Dispatch<
    SetStateAction<PendingCanvasConflict | null>
  >;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  selectedIds: string[];
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  setCanvasClipboard: Dispatch<SetStateAction<DesignCanvasClipboard | null>>;
  setEmbeddedSurface: Dispatch<SetStateAction<EmbeddedSurface>>;
  designThreadId: string | null;
  setDesignThreadId: Dispatch<SetStateAction<string | null>>;
  designChatWindowRef: MutableRefObject<Window | null>;
}) {
  const navigate = useNavigate();

  const reconcileRemoteCanvas = useCallback(
    (payload: CanvasServerPayload) => {
      if (!canvasProjectId || !payload.document) return;
      const revision = payload.revision ?? 0;
      if (revision <= serverRevisionRef.current) return;
      const remote = parseDesignCanvas(JSON.stringify(payload.document));
      const remoteSerialized = JSON.stringify(remote);
      const local = documentRef.current;
      const localSerialized = JSON.stringify(local);
      const isDirty = localSerialized !== lastSyncedDocumentRef.current;

      serverRevisionRef.current = revision;
      if (!isDirty) {
        lastSyncedDocumentRef.current = remoteSerialized;
        serverReadyRef.current = true;
        setPendingCanvasConflict(null);
        setDocument(remote);
        setCanvasSyncState("saved");
        return;
      }

      const base = parseDesignCanvas(lastSyncedDocumentRef.current);
      const merged = mergeDesignCanvases(base, local, remote);
      lastSyncedDocumentRef.current = remoteSerialized;
      if (merged.conflicts.length === 0) {
        serverReadyRef.current = true;
        setDocument(merged.document);
        setCanvasSyncState("saving");
        toast.success("已合并其他成员的画布更新");
        return;
      }

      serverReadyRef.current = false;
      setPendingCanvasConflict({
        revision,
        remote,
        merged: merged.document,
        conflicts: merged.conflicts,
      });
      setDocument(merged.document);
      setCanvasSyncState("conflict");
      toast.warning("同一画布内容被多人修改，请确认保留方式");
    },
    [
      canvasProjectId,
      documentRef,
      lastSyncedDocumentRef,
      serverReadyRef,
      serverRevisionRef,
      setCanvasSyncState,
      setDocument,
      setPendingCanvasConflict,
    ],
  );

  const pullRemoteCanvas = useCallback(async () => {
    if (!canvasProjectId || pendingCanvasConflict) return;
    const raw = await apiGet("/api/design/projects/{project_id}/canvas", {
      path: { project_id: canvasProjectId },
    });
    reconcileRemoteCanvas(parseCanvasServerPayload(raw));
  }, [pendingCanvasConflict, canvasProjectId, reconcileRemoteCanvas]);

  useEffect(() => {
    activeServerProjectRef.current = canvasProjectId;
    serverReadyRef.current = false;
    serverRevisionRef.current = 0;
    lastSyncedDocumentRef.current = "";
    setPendingCanvasConflict(null);
    if (!canvasProjectId) {
      setCanvasSyncState("local");
      return;
    }
    const controller = new AbortController();
    setCanvasSyncState("loading");
    void apiGet("/api/design/projects/{project_id}/canvas", {
      path: { project_id: canvasProjectId },
      signal: controller.signal,
    })
      .then((raw) => {
        if (controller.signal.aborted) return;
        const payload = parseCanvasServerPayload(raw);
        serverRevisionRef.current = payload.revision ?? 0;
        serverReadyRef.current = true;
        if (payload.document) {
          const remote = parseDesignCanvas(JSON.stringify(payload.document));
          lastSyncedDocumentRef.current = JSON.stringify(remote);
          setDocument(remote);
        } else {
          // Trigger the save effect once so an existing local project canvas
          // becomes the first shared server revision.
          setDocument((current) => ({ ...current }));
        }
        setCanvasSyncState("saved");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Failed to load project canvas", error);
        setCanvasSyncState("error");
      });
    return () => controller.abort();
  }, [
    activeServerProjectRef,
    canvasProjectId,
    lastSyncedDocumentRef,
    serverReadyRef,
    serverRevisionRef,
    setCanvasSyncState,
    setDocument,
    setPendingCanvasConflict,
  ]);

  useEffect(() => {
    if (!canvasProjectId || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`echo:design:${canvasProjectId}`);
    canvasChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent<unknown>) => {
      reconcileRemoteCanvas(parseCanvasServerPayload(event.data));
    };
    return () => {
      canvasChannelRef.current = null;
      channel.close();
    };
  }, [canvasChannelRef, canvasProjectId, reconcileRemoteCanvas]);

  useEffect(() => {
    if (!canvasProjectId) {
      setPresenceMembers([]);
      return;
    }
    let stopped = false;
    let failureReported = false;
    const clientId = presenceClientIdRef.current;
    const heartbeat = async () => {
      if (window.document.visibilityState === "hidden") return;
      const pointer = section === "canvas" ? presencePointerRef.current : null;
      try {
        const raw = await apiPost("/api/design/projects/{project_id}/presence", {
          path: { project_id: canvasProjectId },
          body: {
            client_id: clientId,
            display_name: presenceDisplayName,
            x: pointer?.x ?? null,
            y: pointer?.y ?? null,
            section,
          },
        });
        if (stopped) return;
        const payload = parsePresencePayload(raw);
        setPresenceMembers(
          (payload.items ?? []).filter(
            (member) => member.id !== payload.self_id,
          ),
        );
        failureReported = false;
      } catch (error) {
        if (!failureReported) {
          console.warn("Failed to update Design presence", error);
          failureReported = true;
        }
      }
    };
    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      setPresenceMembers([]);
      void apiFetch(
        "delete",
        "/api/design/projects/{project_id}/presence/{client_id}",
        {
          path: { project_id: canvasProjectId, client_id: clientId },
          keepalive: true,
        },
      ).catch(() => undefined);
    };
  }, [
    presenceDisplayName,
    canvasProjectId,
    presenceClientIdRef,
    presencePointerRef,
    section,
    setPresenceMembers,
  ]);

  useEffect(() => {
    if (!canvasProjectId || pendingCanvasConflict) return;
    const timer = window.setInterval(() => {
      if (window.document.visibilityState === "hidden") return;
      void pullRemoteCanvas().catch((error: unknown) => {
        console.warn("Failed to refresh project canvas", error);
      });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [pendingCanvasConflict, canvasProjectId, pullRemoteCanvas]);

  useEffect(() => {
    if (activeStorageKeyRef.current !== storageKey) {
      localCanvasWriter.flush();
      activeStorageKeyRef.current = storageKey;
      const raw = window.localStorage.getItem(storageKey);
      const next = parseDesignCanvas(raw);
      undoHistoryRef.current = [];
      redoHistoryRef.current = [];
      setSelectedId(null);
      setSelectedIds([]);
      setCanvasClipboard(null);
      setHistoryVersion((value) => value + 1);
      setDocumentState(
        canvasScopeName && !raw
          ? {
              ...next,
              title: `${canvasScopeName} · 创作画布`,
              nodes: [],
              edges: [],
            }
          : next,
      );
      return;
    }
    localCanvasWriter.schedule(storageKey, document);
  }, [
    activeStorageKeyRef,
    canvasScopeName,
    document,
    localCanvasWriter,
    redoHistoryRef,
    setCanvasClipboard,
    setDocumentState,
    setHistoryVersion,
    setSelectedId,
    setSelectedIds,
    storageKey,
    undoHistoryRef,
  ]);

  useEffect(() => {
    const flush = () => localCanvasWriter.flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [localCanvasWriter]);

  useEffect(() => {
    if (!canvasProjectId || !serverReadyRef.current) return;
    const timer = window.setTimeout(() => {
      const serialized = JSON.stringify(document);
      if (serialized === lastSyncedDocumentRef.current) return;
      serverSaveChainRef.current = serverSaveChainRef.current.then(async () => {
        if (
          !serverReadyRef.current ||
          activeServerProjectRef.current !== canvasProjectId
        )
          return;
        setCanvasSyncState("saving");
        try {
          const parsedDoc = parseJsonRecord(serialized);
          const raw = await apiPut("/api/design/projects/{project_id}/canvas", {
            path: { project_id: canvasProjectId },
            body: {
              expected_revision: serverRevisionRef.current,
              document: parsedDoc,
            },
          });
          if (activeServerProjectRef.current !== canvasProjectId) return;
          const payload = parseRevisionPayload(raw);
          serverRevisionRef.current =
            payload.revision ?? serverRevisionRef.current + 1;
          lastSyncedDocumentRef.current = serialized;
          setCanvasSyncState("saved");
          canvasChannelRef.current?.postMessage({
            revision: serverRevisionRef.current,
            document: parsedDoc,
          } satisfies CanvasServerPayload);
        } catch (error) {
          if (isApiErrorStatus(error, 409)) {
            await pullRemoteCanvas();
            return;
          }
          console.warn("Failed to save project canvas", error);
          setCanvasSyncState("error");
        }
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [
    activeServerProjectRef,
    canvasChannelRef,
    canvasProjectId,
    document,
    lastSyncedDocumentRef,
    pullRemoteCanvas,
    serverReadyRef,
    serverRevisionRef,
    serverSaveChainRef,
    setCanvasSyncState,
  ]);

  const resolveCanvasConflict = useCallback(
    (choice: "merge" | "remote") => {
      if (!pendingCanvasConflict) return;
      serverRevisionRef.current = pendingCanvasConflict.revision;
      serverReadyRef.current = true;
      setPendingCanvasConflict(null);
      if (choice === "remote") {
        const serialized = JSON.stringify(pendingCanvasConflict.remote);
        lastSyncedDocumentRef.current = serialized;
        setDocument(pendingCanvasConflict.remote);
        setCanvasSyncState("saved");
        toast.success("已载入成员的最新画布");
        return;
      }
      setCanvasSyncState("saving");
      setDocument({ ...pendingCanvasConflict.merged });
    },
    [
      lastSyncedDocumentRef,
      pendingCanvasConflict,
      serverReadyRef,
      serverRevisionRef,
      setCanvasSyncState,
      setDocument,
      setPendingCanvasConflict,
    ],
  );

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== workspaceHostOrigin()) return;
      if (
        isRecord(event.data) &&
        event.data.type === "echo.design.close-surface"
      ) {
        setEmbeddedSurface(null);
        return;
      }
      if (event.source !== designChatWindowRef.current) return;
      if (
        isRecord(event.data) &&
        event.data.type === DESIGN_THREAD_STATE_MESSAGE
      ) {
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
            void navigate(`/workspace/design?${next.toString()}`, {
              replace: true,
            });
          }
        }
        return;
      }
      if (
        isRecord(event.data) &&
        event.data.type === DESIGN_MODE_CHANGE_MESSAGE
      ) {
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
      const result = parseDesignResultMessage(event.data);
      if (result) {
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
    designChatWindowRef,
    designThreadId,
    documentRef,
    navigate,
    personaId,
    projectId,
    searchParams,
    selectedId,
    selectedIds,
    serverRevisionRef,
    setDesignThreadId,
    setDocument,
    setEmbeddedSurface,
    setSelectedId,
    setSelectedIds,
  ]);

  return {
    pullRemoteCanvas,
    resolveCanvasConflict,
  };
}
