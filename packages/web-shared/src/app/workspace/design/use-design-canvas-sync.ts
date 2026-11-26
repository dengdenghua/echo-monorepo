"use client";
import {
  useCallback,
  useEffect,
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
  embeddedDesignChatRoute,
} from "@/core/design/mode-bridge";
import {
  mergeDesignCanvases,
  parseDesignCanvas,
} from "./canvas-model";
import {
  CANVAS_VIEW_STORAGE_KEY,
  WORKSPACE_LAYOUT_STORAGE_KEY,
  workspaceShellBase,
  type CanvasServerPayload,
  type CanvasPresenceMember,
} from "./design-types";
import type { DesignCanvasBaseState } from "./use-design-canvas-state";

export function useDesignCanvasSync(base: DesignCanvasBaseState) {
  const {
    activeServerProjectRef,
    activeStorageKeyRef,
    canvasChannelRef,
    canvasProjectId,
    canvasScopeName,
    canvasView,
    creativeProjectId,
    designChatWindowRef,
    document,
    documentRef,
    handledNewTaskNonceRef,
    lastSyncedDocumentRef,
    layout,
    localCanvasWriter,
    newTaskNonce,
    pendingCanvasConflict,
    personaId,
    presenceClientIdRef,
    presencePointerRef,
    projectId,
    redoCanvas,
    redoHistoryRef,
    section,
    serverReadyRef,
    serverRevisionRef,
    serverSaveChainRef,
    setCanvasClipboard,
    setCanvasSyncState,
    setConnectionPointer,
    setConnectionSourceId,
    setDesignThreadId,
    setDocument,
    setDocumentState,
    setEmbeddedChatUrl,
    setEmbeddedSurface,
    setHistoryVersion,
    setLayout,
    setMobileView,
    setPendingCanvasConflict,
    setPresenceMembers,
    setSection,
    setSelectedId,
    setSelectedIds,
    setSelectionRect,
    setSpacePanning,
    setToolMode,
    sourceThreadId,
    storageKey,
    undoCanvas,
    undoHistoryRef,
    user,
  } = base;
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

  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      const element = target as HTMLElement | null;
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
  }, [redoCanvas, undoCanvas]);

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
    [canvasProjectId, setDocument],
  );

  const pullRemoteCanvas = useCallback(async () => {
    if (!canvasProjectId || pendingCanvasConflict) return;
    const response = await fetch(
      `${getBackendBaseURL()}/api/design/projects/${encodeURIComponent(canvasProjectId)}/canvas`,
      { headers: authHeaders() },
    );
    if (!response.ok)
      throw new Error(`canvas refresh failed: ${response.status}`);
    reconcileRemoteCanvas((await response.json()) as CanvasServerPayload);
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
    void fetch(
      `${getBackendBaseURL()}/api/design/projects/${encodeURIComponent(canvasProjectId)}/canvas`,
      { headers: authHeaders(), signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok)
          throw new Error(`canvas load failed: ${response.status}`);
        return (await response.json()) as CanvasServerPayload;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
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
  }, [canvasProjectId, setDocument]);

  useEffect(() => {
    if (!canvasProjectId || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`echo:design:${canvasProjectId}`);
    canvasChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent<CanvasServerPayload>) => {
      reconcileRemoteCanvas(event.data);
    };
    return () => {
      canvasChannelRef.current = null;
      channel.close();
    };
  }, [canvasProjectId, reconcileRemoteCanvas]);

  const presenceDisplayName =
    user?.username?.trim() || user?.actor_id?.trim() || "本地成员";

  useEffect(() => {
    if (!canvasProjectId) {
      setPresenceMembers([]);
      return;
    }
    let stopped = false;
    let failureReported = false;
    const clientId = presenceClientIdRef.current;
    const endpoint = `${getBackendBaseURL()}/api/design/projects/${encodeURIComponent(canvasProjectId)}/presence`;
    const heartbeat = async () => {
      if (window.document.visibilityState === "hidden") return;
      const pointer = section === "canvas" ? presencePointerRef.current : null;
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({
            client_id: clientId,
            display_name: presenceDisplayName,
            x: pointer?.x ?? null,
            y: pointer?.y ?? null,
            section,
          }),
        });
        if (!response.ok)
          throw new Error(`presence heartbeat failed: ${response.status}`);
        const payload = (await response.json()) as {
          self_id?: string;
          items?: CanvasPresenceMember[];
        };
        if (stopped) return;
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
    const timer = window.setInterval(() => void heartbeat(), 750);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      setPresenceMembers([]);
      void fetch(`${endpoint}/${encodeURIComponent(clientId)}`, {
        method: "DELETE",
        headers: authHeaders(),
        keepalive: true,
      }).catch(() => undefined);
    };
  }, [presenceDisplayName, canvasProjectId, section]);

  useEffect(() => {
    if (!canvasProjectId || pendingCanvasConflict) return;
    const timer = window.setInterval(() => {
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
  }, [canvasScopeName, document, localCanvasWriter, storageKey]);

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
          const response = await fetch(
            `${getBackendBaseURL()}/api/design/projects/${encodeURIComponent(canvasProjectId)}/canvas`,
            {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                ...authHeaders(),
              },
              body: JSON.stringify({
                expected_revision: serverRevisionRef.current,
                document: JSON.parse(serialized) as Record<string, unknown>,
              }),
            },
          );
          if (response.status === 409) {
            await pullRemoteCanvas();
            return;
          }
          if (!response.ok)
            throw new Error(`canvas save failed: ${response.status}`);
          const payload = (await response.json()) as { revision?: number };
          if (activeServerProjectRef.current !== canvasProjectId) return;
          serverRevisionRef.current =
            payload.revision ?? serverRevisionRef.current + 1;
          lastSyncedDocumentRef.current = serialized;
          setCanvasSyncState("saved");
          canvasChannelRef.current?.postMessage({
            revision: serverRevisionRef.current,
            document: JSON.parse(serialized) as Record<string, unknown>,
          } satisfies CanvasServerPayload);
        } catch (error) {
          console.warn("Failed to save project canvas", error);
          setCanvasSyncState("error");
        }
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [document, canvasProjectId, pullRemoteCanvas]);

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
    [pendingCanvasConflict, setDocument],
  );

  return {
    presenceDisplayName,
    resolveCanvasConflict,
  };
}

export type DesignCanvasSyncState = ReturnType<typeof useDesignCanvasSync>;
