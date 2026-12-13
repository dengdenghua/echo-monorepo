import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  deleteContextNode,
  dismissContinuityTrigger,
  fetchContinuitySnapshot,
  fetchContinuitySnapshotWithStatus,
  readEventTriggerRules,
  recordContextNode,
  writeEventTriggerRules,
  type ContinuitySnapshot,
  type EventTriggerRuleConfig,
  type RecordContextNodeInput,
} from "@/appliance/context-graph";
import type { ServiceHealthStatus } from "@/appliance/diagnostics";
import {
  dismissEphemeralResult,
  isEphemeralResultDismissed,
  parseEphemeralResult,
  selectReadyEphemeralTask,
} from "@/appliance/ephemeral-result-parser";
import { fetchStorageUsage, type StorageUsage } from "@/appliance/files";
import {
  dismissProactiveSignal,
  selectAmbientContextCards,
  selectTopProactiveWhisper,
  type ProactiveWhisper,
} from "@/appliance/proactive-ambient-engine";
import type { EchoTaskProjection } from "@/appliance/task-space";
import type { CrossScreenHandoff } from "@/core/ambient";
import { EchoAPIError } from "@/core/api/client";
import {
  getBrowserRelayStatus,
  subscribeBrowserRelayStatus,
  type BrowserRelayStatus,
} from "@/core/settings/automation-status-api";
import type { AmbientSuggestion } from "@/hooks/use-ambient-suggestions";

export interface UseDesktopIntelligenceOptions {
  actor: string;
  tasks: readonly EchoTaskProjection[] | undefined;
  failedCount: number;
  incomingTvHandoffs: readonly CrossScreenHandoff[];
  serviceHealth: ServiceHealthStatus | null;
  trashCount: number;
  ambientSuggestions: readonly AmbientSuggestion[] | undefined;
  dismissAmbientSuggestion: (ambientId: string) => Promise<unknown>;
  refreshAmbientSuggestions: () => Promise<unknown>;
  stagedHubCount?: number;
  stagedHubPreview?: string;
  recentIntentPrompt?: string | null;
}

export function useDesktopIntelligence({
  actor,
  tasks,
  failedCount,
  incomingTvHandoffs,
  serviceHealth,
  trashCount,
  ambientSuggestions,
  dismissAmbientSuggestion,
  refreshAmbientSuggestions,
  stagedHubCount = 0,
  stagedHubPreview = "",
  recentIntentPrompt = null,
}: UseDesktopIntelligenceOptions) {
  const [ephemeralResultTask, setEphemeralResultTask] =
    useState<EchoTaskProjection | null>(null);
  const [proactiveRevision, setProactiveRevision] = useState(0);
  const [refreshingInsights, setRefreshingInsights] = useState(false);
  const [storageUsage, setStorageUsage] = useState<StorageUsage | null>(null);
  const [relayStatusSnapshot, setRelayStatusSnapshot] =
    useState<BrowserRelayStatus | null>(null);
  const [continuitySnapshot, setContinuitySnapshot] =
    useState<ContinuitySnapshot | null>(null);
  const [eventTriggerRules, setEventTriggerRules] =
    useState<EventTriggerRuleConfig>(() => readEventTriggerRules(actor));

  useEffect(() => {
    setEventTriggerRules(readEventTriggerRules(actor));
  }, [actor]);

  const refreshContinuity = useCallback(async () => {
    const snap = await fetchContinuitySnapshot();
    if (snap) setContinuitySnapshot(snap);
  }, []);

  useEffect(() => {
    let alive = true;
    fetchStorageUsage(false)
      .then((usage) => {
        if (alive) setStorageUsage(usage);
      })
      .catch(() => {
        // Storage inspection is optional in degraded environments.
      });
    let unsubscribeRelay: (() => void) | undefined;
    setRelayStatusSnapshot(null);
    const onRelay = (status: BrowserRelayStatus) => {
      if (alive) setRelayStatusSnapshot(status);
    };
    // HTTP and WS require the same permission. Don't retry a denied socket
    // indefinitely, but preserve reconnection on transient network failures.
    void getBrowserRelayStatus()
      .then(
        (status) => {
          onRelay(status);
          return true;
        },
        (error: unknown) =>
          !(error instanceof EchoAPIError && [401, 403].includes(error.status)),
      )
      .then((allowed) => {
        if (alive && allowed)
          unsubscribeRelay = subscribeBrowserRelayStatus(onRelay);
      });
    let authBlocked = false;
    fetchContinuitySnapshotWithStatus()
      .then((res) => {
        authBlocked = res.authBlocked;
        if (alive && res.snapshot) setContinuitySnapshot(res.snapshot);
      })
      .catch(() => {
        // Continuity API may be unavailable during offline startup.
      });
    const continuityTimer = window.setInterval(() => {
      if (authBlocked) return;
      void fetchContinuitySnapshotWithStatus()
        .then((res) => {
          authBlocked = res.authBlocked;
          if (alive && res.snapshot) setContinuitySnapshot(res.snapshot);
        })
        .catch(() => {});
    }, 15_000);
    return () => {
      alive = false;
      window.clearInterval(continuityTimer);
      unsubscribeRelay?.();
    };
  }, [actor]);

  const prevTaskStatusesRef = useRef<Map<string, string>>(new Map());
  const hasSeededTaskStatusesRef = useRef(false);
  useEffect(() => {
    if (!tasks) return;
    if (!hasSeededTaskStatusesRef.current) {
      hasSeededTaskStatusesRef.current = true;
      prevTaskStatusesRef.current = new Map(
        tasks.map((task) => [task.id, task.displayStatus]),
      );
      return;
    }
    const prevMap = prevTaskStatusesRef.current;
    let newlyCompleted: EchoTaskProjection | null = null;
    for (const task of tasks) {
      const prevStatus = prevMap.get(task.id);
      if (
        prevStatus &&
        prevStatus !== "completed" &&
        task.displayStatus === "completed" &&
        !isEphemeralResultDismissed(actor, task.id) &&
        parseEphemeralResult(task)
      ) {
        newlyCompleted = task;
        break;
      }
    }
    prevTaskStatusesRef.current = new Map(
      tasks.map((task) => [task.id, task.displayStatus]),
    );
    if (newlyCompleted) {
      setEphemeralResultTask(newlyCompleted);
    }
  }, [actor, tasks]);

  const ephemeralReadyTask = useMemo(
    () => selectReadyEphemeralTask(tasks ?? [], actor),
    [actor, proactiveRevision, tasks],
  );

  const handleDismissEphemeralTask = useCallback(
    (taskId: string) => {
      dismissEphemeralResult(actor, taskId);
      setEphemeralResultTask((current) =>
        current?.id === taskId ? null : current,
      );
      setProactiveRevision((prev) => prev + 1);
    },
    [actor],
  );

  const reversibleTask = useMemo(
    () =>
      (tasks ?? []).find(
        (task) =>
          task.displayStatus === "completed" &&
          (task.changeProvider === "echo-os.files" ||
            task.changeProvider === "echo-agent.files"),
      ) ?? null,
    [tasks],
  );

  const signalSnapshot = useMemo(
    () => ({
      incomingTvHandoffs,
      serviceHealth,
      failedCount,
      storageUsage,
      trashCount,
      trashBytes: storageUsage?.trash.bytes ?? 0,
      pendingAmbientSuggestions: ambientSuggestions ?? [],
      relayHumanActivity: relayStatusSnapshot?.recent_human_activity,
      stagedHubCount,
      stagedHubPreview,
      reversibleTask,
      recentIntentPrompt,
      continuitySnapshot,
      eventTriggerRules,
    }),
    [
      ambientSuggestions,
      continuitySnapshot,
      eventTriggerRules,
      failedCount,
      incomingTvHandoffs,
      recentIntentPrompt,
      relayStatusSnapshot?.recent_human_activity,
      reversibleTask,
      serviceHealth,
      stagedHubCount,
      stagedHubPreview,
      storageUsage,
      trashCount,
    ],
  );

  const proactiveWhisper = useMemo(
    () => selectTopProactiveWhisper(signalSnapshot, actor),
    [actor, proactiveRevision, signalSnapshot],
  );

  const ambientContextCards = useMemo(() => {
    const exclude = new Set<string>();
    if (proactiveWhisper) exclude.add(proactiveWhisper.id);
    return selectAmbientContextCards(
      signalSnapshot,
      actor,
      Date.now(),
      3,
      exclude,
    );
  }, [actor, proactiveRevision, proactiveWhisper, signalSnapshot]);

  const handleDismissProactiveWhisper = useCallback(
    (whisper: ProactiveWhisper) => {
      if (whisper.ambientId) {
        void dismissAmbientSuggestion(whisper.ambientId).catch(() => {});
      }
      if (whisper.triggerId) {
        void dismissContinuityTrigger(whisper.triggerId).then(() =>
          refreshContinuity(),
        );
      }
      dismissProactiveSignal(actor, whisper.id);
      setProactiveRevision((prev) => prev + 1);
    },
    [actor, dismissAmbientSuggestion, refreshContinuity],
  );

  const recordDesktopContext = useCallback(
    async (input: RecordContextNodeInput) => {
      const created = await recordContextNode(input);
      if (created) {
        setContinuitySnapshot((prev) => {
          if (!prev) return prev;
          const rest = prev.context_graph.nodes.filter(
            (n) => n.id !== created.id,
          );
          return {
            ...prev,
            context_graph: {
              ...prev.context_graph,
              nodes: [created, ...rest].slice(0, 32),
            },
          };
        });
      }
      return created;
    },
    [],
  );

  const removeDesktopContextNode = useCallback(async (nodeId: string) => {
    const ok = await deleteContextNode(nodeId);
    if (ok) {
      setContinuitySnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          context_graph: {
            nodes: prev.context_graph.nodes.filter((n) => n.id !== nodeId),
            edges: prev.context_graph.edges.filter(
              (e) => e.fromId !== nodeId && e.toId !== nodeId,
            ),
          },
        };
      });
    }
    return ok;
  }, []);

  const toggleEventTriggerRule = useCallback(
    (key: keyof EventTriggerRuleConfig) => {
      setEventTriggerRules((prev) =>
        writeEventTriggerRules(actor, { [key]: !prev[key] }),
      );
    },
    [actor],
  );

  const handleRefreshProactiveInsights = useCallback(() => {
    setRefreshingInsights(true);
    void refreshAmbientSuggestions()
      .catch(() => {
        toast.info("暂时无法生成新洞察，请确认后端 AI 服务在线");
      })
      .finally(() => {
        setRefreshingInsights(false);
        setProactiveRevision((prev) => prev + 1);
      });
  }, [refreshAmbientSuggestions]);

  return {
    ephemeralResultTask,
    setEphemeralResultTask,
    ephemeralReadyTask,
    proactiveWhisper,
    ambientContextCards,
    continuitySnapshot,
    contextNodes: continuitySnapshot?.context_graph.nodes ?? [],
    eventTriggerRules,
    refreshingInsights,
    recordDesktopContext,
    removeDesktopContextNode,
    toggleEventTriggerRule,
    handleDismissEphemeralTask,
    handleDismissProactiveWhisper,
    handleRefreshProactiveInsights,
  };
}
