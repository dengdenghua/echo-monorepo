import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  askVisionModelForComputerActions,
  executeComputerAction,
  getComputerStatus,
  groundComputerActions,
  planComputerActions,
  previewComputerAction,
  releaseComputerLease,
  type ComputerAction,
  type ComputerActionPlan,
  type ComputerLease,
  type ComputerLeaseOwner,
  type ComputerPreview,
  type ComputerStatus,
} from "@/core/computer/api";
import {
  runControlSessionAction,
  type ControlEvidence,
  type ControlIndicatorMode,
  type ControlSessionOptions,
} from "@/core/control-session";
import { loadModels } from "@/core/models/api";
import type { Model } from "@/core/models/types";
import { swallow } from "@/core/utils/log";

import {
  getActiveAction,
  getCursorPoint,
  getDeviceState,
  getLeaseState,
  getRuntimeState,
  getVisualTarget,
  summarizeResult,
} from "./computer-state";
import type {
  ActionKind,
  BusyAction,
  LogItem,
  ScreenPoint,
  TranslateComputer,
} from "./computer-types";
import { useComputerScreen } from "./use-computer-screen";

function readPlanError(data: ComputerActionPlan): string | undefined {
  if ("error" in data && typeof data.error === "string") {
    return data.error;
  }
  return undefined;
}

export function useComputerAutomation(tc: TranslateComputer) {
  const [status, setStatus] = useState<ComputerStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [controlIndicator, setControlIndicator] = useState<{
    mode: ControlIndicatorMode;
    detail?: Record<string, unknown>;
    updatedAt: number;
  }>({ mode: "idle", updatedAt: Date.now() });
  const [controlEvidence, setControlEvidence] = useState<ControlEvidence[]>([]);
  const [actionKind, setActionKind] = useState<ActionKind>("click");
  const [x, setX] = useState("400");
  const [y, setY] = useState("300");
  const [text, setText] = useState("");
  const [keys, setKeys] = useState("ctrl+l");
  const [waitMs, setWaitMs] = useState("500");
  const [goal, setGoal] = useState("");
  const [visionModelId, setVisionModelId] = useState("");
  const [models, setModels] = useState<Model[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [visionOutput, setVisionOutput] = useState("");
  const [plan, setPlan] = useState<ComputerActionPlan | null>(null);
  const [preview, setPreview] = useState<ComputerPreview | null>(null);
  const [previewExpiresAt, setPreviewExpiresAt] = useState<number | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<ScreenPoint | null>(null);
  const [highlightedAction, setHighlightedAction] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [leaseOwner, setLeaseOwner] = useState<ComputerLeaseOwner | null>(null);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [busy, setBusy] = useState<BusyAction>(null);

  const addLog = useCallback((item: Omit<LogItem, "id">) => {
    setLogs((prev) =>
      [{ ...item, id: crypto.randomUUID() }, ...prev].slice(0, 12),
    );
  }, []);

  useEffect(() => {
    const key = "echo:computer-lease-owner";
    let ownerId = window.localStorage.getItem(key);
    if (!ownerId) {
      ownerId = crypto.randomUUID();
      window.localStorage.setItem(key, ownerId);
    }
    setLeaseOwner({
      owner_id: ownerId,
      owner_label: tc("Local computer automation"),
    });
  }, [tc]);

  const applyPreview = useCallback((next: ComputerPreview) => {
    setPreview(next);
    const ttl = Math.max(1, Number(next.expires_in_seconds || 90));
    setPreviewExpiresAt(Date.now() + ttl * 1000);
  }, []);

  const clearPreview = useCallback(() => {
    setPreview(null);
    setPreviewExpiresAt(null);
  }, []);

  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    if (previewExpiresAt === null) return;
    setNow(Date.now());
    const handle = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(handle);
  }, [previewExpiresAt]);

  const previewSecondsLeft =
    previewExpiresAt === null
      ? null
      : Math.max(0, Math.ceil((previewExpiresAt - now) / 1000));
  const previewExpired = previewExpiresAt !== null && previewSecondsLeft === 0;
  const runtimeState = getRuntimeState(status, tc);
  const deviceState = getDeviceState(status, tc);
  const leaseState = getLeaseState(status?.lease, leaseOwner, tc);
  const leaseBlocked = leaseState.tone === "blocked";
  const computerUnavailable = runtimeState.blocksActions;
  const computerActionDisabled = busy !== null || computerUnavailable;

  const leaseBlockedRef = useRef(leaseBlocked);
  useEffect(() => {
    leaseBlockedRef.current = leaseBlocked;
  }, [leaseBlocked]);

  const computerControlSession = useMemo<ControlSessionOptions>(
    () => ({
      sessionId: leaseOwner?.owner_id,
      ownerId: leaseOwner?.owner_id,
      ownerLabel: leaseOwner?.owner_label ?? tc("Local computer automation"),
      surface: "computer",
      targetId: "local-pc",
      getStopped: () => (leaseBlockedRef.current ? "lease_lost" : false),
      setIndicator: (mode, detail) => {
        setControlIndicator({
          mode,
          detail,
          updatedAt: Date.now(),
        });
      },
      recordEvidence: (evidence) => {
        setControlEvidence((prev) =>
          [
            {
              ...evidence,
              id:
                evidence.id ??
                `control-${Date.now()}-${Math.random()
                  .toString(36)
                  .slice(2, 8)}`,
              at: evidence.at ?? Date.now(),
            },
            ...prev,
          ].slice(0, 12),
        );
      },
    }),
    [leaseOwner, tc],
  );

  const screen = useComputerScreen({
    tc,
    addLog,
    setBusy,
    setSelectedPoint,
    setActionKind,
    setX,
    setY,
    setHighlightedAction,
    computerControlSession,
  });

  const activeAction = getActiveAction(
    {
      busy,
      preview,
      previewSecondsLeft,
      plan,
      screenshot: screen.screenshot,
    },
    tc,
  );
  const cursorPoint = getCursorPoint(status);
  const visualTarget = getVisualTarget(
    {
      highlightedAction,
      plan,
      preview,
      selectedPoint,
    },
    tc,
  );

  const runComputerControlAction = useCallback(
    async <T,>(action: string, run: () => Promise<T>): Promise<T> =>
      runControlSessionAction(action, run, {
        control: computerControlSession,
        interrupted: (reason) => {
          throw new Error(`computer control interrupted: ${reason}`);
        },
      }),
    [computerControlSession],
  );

  const mergeLease = useCallback((lease?: ComputerLease) => {
    if (!lease) return;
    setStatus((current) => (current ? { ...current, lease } : current));
  }, []);

  useEffect(() => {
    if (!previewExpired) return;
    addLog({
      title: tc("Confirmation expired"),
      detail: tc("The server cleared the token. Preview the action again."),
      tone: "warn",
    });
    clearPreview();
  }, [addLog, clearPreview, previewExpired, tc]);

  const openModelSettings = () => {
    window.dispatchEvent(
      new CustomEvent("echo:open-settings", {
        detail: { tab: "models" },
      }),
    );
  };

  const refreshStatus = useCallback(async () => {
    setBusy("status");
    setStatusError(null);
    let timeoutId: number | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error(tc("Connection timed out. Please retry."))),
          8000,
        );
      });
      const data = await Promise.race([getComputerStatus(), timeout]);
      const nextRuntimeState = getRuntimeState(data, tc);
      setStatus(data);
      addLog({
        title: nextRuntimeState.logTitle,
        detail: nextRuntimeState.detail,
        tone:
          nextRuntimeState.tone === "error"
            ? "error"
            : nextRuntimeState.tone === "warn"
              ? "warn"
              : "ok",
      });
    } catch (error) {
      swallow(error);
      setStatusError(
        error instanceof Error
          ? error.message
          : tc("Unable to check this computer."),
      );
      addLog({
        title: tc("Failed to read status"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      setBusy(null);
    }
  }, [addLog, tc]);

  const action = useMemo<ComputerAction>(() => {
    if (actionKind === "click" || actionKind === "move") {
      return {
        action: actionKind,
        x: Number(x),
        y: Number(y),
        button: "left",
        clicks: 1,
      };
    }
    if (actionKind === "type") {
      return { action: "type", text, interval: 0.01 };
    }
    if (actionKind === "key") {
      return { action: "key", keys };
    }
    return { action: "wait", ms: Number(waitMs) };
  }, [actionKind, keys, text, waitMs, x, y]);

  const visionModels = useMemo(
    () => models.filter((model) => model.supports_vision === true),
    [models],
  );

  const selectedVisionModel = useMemo(
    () => models.find((model) => model.id === visionModelId),
    [models, visionModelId],
  );

  const previewAction = async () => {
    setBusy("preview");
    clearPreview();
    try {
      const data = await runComputerControlAction("preview", () =>
        previewComputerAction(action, {
          leaseOwner,
          controlSessionId: computerControlSession.sessionId,
        }),
      );
      mergeLease(data.lease);
      applyPreview(data);
      addLog({
        title: tc("Action added to confirmation queue"),
        detail: `${data.action.action} · ${data.risk.level}`,
        tone: data.risk.level === "high" ? "warn" : "ok",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Action preview failed"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const previewSelectedPoint = async () => {
    if (!selectedPoint) return;
    setBusy("preview");
    clearPreview();
    setHighlightedAction(null);
    try {
      const data = await runComputerControlAction(
        "preview_selected_point",
        () =>
          previewComputerAction(
            {
              action: "click",
              x: selectedPoint.x,
              y: selectedPoint.y,
              button: "left",
              clicks: 1,
            },
            {
              leaseOwner,
              controlSessionId: computerControlSession.sessionId,
            },
          ),
      );
      mergeLease(data.lease);
      applyPreview(data);
      addLog({
        title: tc("Screen point added to confirmation queue"),
        detail: `${selectedPoint.x}, ${selectedPoint.y} · ${data.risk.level}`,
        tone: data.risk.level === "high" ? "warn" : "ok",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Point-click preview failed"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const planNextActions = async () => {
    setBusy("plan");
    setPlan(null);
    setHighlightedAction(null);
    clearPreview();
    try {
      const data = await runComputerControlAction("plan", () =>
        planComputerActions(goal, {
          capture: true,
          leaseOwner,
          controlSessionId: computerControlSession.sessionId,
        }),
      );
      setPlan(data);
      mergeLease(data.lease);
      if (data.screenshot) screen.setScreenshot(data.screenshot);
      addLog({
        title: data.suggestions.length
          ? tc("Next-step plan generated")
          : tc("No plan available"),
        detail: data.suggestions.length
          ? `${data.suggestions.length} ${tc("candidate actions awaiting confirmation")}`
          : tc("Describe the goal more specifically."),
        tone: data.suggestions.length ? "ok" : "warn",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Failed to generate plan"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const acceptSuggestion = (
    suggestion: ComputerActionPlan["suggestions"][number],
  ) => {
    setHighlightedAction(null);
    applyPreview({
      ok: true,
      token: suggestion.token,
      action: suggestion.action,
      risk: suggestion.risk,
      expires_in_seconds: suggestion.expires_in_seconds,
    });
    addLog({
      title: tc("Candidate action added to confirmation queue"),
      detail: `${suggestion.action.action} · ${suggestion.risk.level}`,
      tone: suggestion.risk.level === "high" ? "warn" : "ok",
    });
  };

  const runAgentLoopPreview = async () => {
    setBusy("plan");
    setPlan(null);
    setHighlightedAction(null);
    clearPreview();
    try {
      const data = await runComputerControlAction("agent_loop_preview", () =>
        planComputerActions(goal, {
          capture: true,
          leaseOwner,
          controlSessionId: computerControlSession.sessionId,
        }),
      );
      setPlan(data);
      mergeLease(data.lease);
      if (data.screenshot) screen.setScreenshot(data.screenshot);
      const first = data.suggestions[0];
      if (first) {
        acceptSuggestion(first);
        addLog({
          title: tc("Agent preview complete"),
          detail: tc(
            "The first step is awaiting your confirmation before it runs.",
          ),
          tone: "ok",
        });
      } else {
        addLog({
          title: tc("Agent has no executable next step"),
          detail: tc(
            "No candidate action was generated. Describe the goal more specifically.",
          ),
          tone: "warn",
        });
      }
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Agent loop preview failed"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const groundVisionOutput = async () => {
    setBusy("ground");
    setPlan(null);
    setHighlightedAction(null);
    clearPreview();
    try {
      const data = await runComputerControlAction("ground", () =>
        groundComputerActions(goal, visionOutput, {
          capture: true,
          leaseOwner,
          controlSessionId: computerControlSession.sessionId,
        }),
      );
      setPlan(data);
      mergeLease(data.lease);
      if (data.screenshot) screen.setScreenshot(data.screenshot);
      addLog({
        title: data.suggestions.length
          ? tc("Vision output validated")
          : tc("No action found"),
        detail: data.suggestions.length
          ? `${data.suggestions.length} ${tc("actions awaiting confirmation")}`
          : tc("Paste a valid JSON action."),
        tone: data.suggestions.length ? "ok" : "warn",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Failed to parse vision output"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const askVisionModel = async () => {
    setBusy("vision");
    setPlan(null);
    setHighlightedAction(null);
    clearPreview();
    try {
      const data = await runComputerControlAction("vision", () =>
        askVisionModelForComputerActions(goal, visionModelId, {
          leaseOwner,
          controlSessionId: computerControlSession.sessionId,
        }),
      );
      setPlan(data);
      mergeLease(data.lease);
      if (data.screenshot) screen.setScreenshot(data.screenshot);
      addLog({
        title: data.ok
          ? tc("Vision model returned actions")
          : tc("Vision model is not ready"),
        detail: data.ok
          ? `${data.suggestions.length} ${tc("actions awaiting confirmation")}`
          : readPlanError(data) || tc("Configure a vision model."),
        tone: data.ok ? "ok" : "warn",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Vision model request failed"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const executePreview = async () => {
    if (!preview) return;
    setBusy("execute");
    try {
      const data = await runComputerControlAction("execute", () =>
        executeComputerAction(preview.token, {
          leaseOwner,
          controlSessionId: computerControlSession.sessionId,
          controlActionId: `computer-preview-${preview.token}`,
        }),
      );
      mergeLease(data.lease);
      clearPreview();
      addLog({
        title: data.ok ? tc("Action executed") : tc("Action failed"),
        detail: summarizeResult(data),
        tone: data.ok ? "ok" : "error",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Execution request failed"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  const releaseLease = async () => {
    if (!leaseOwner) return;
    setBusy("release");
    try {
      const data = await releaseComputerLease(leaseOwner, {
        controlSessionId: computerControlSession.sessionId,
      });
      mergeLease(data.lease);
      addLog({
        title: tc("Computer control released"),
        detail: tc("Other projects can now take control of this computer."),
        tone: "ok",
      });
    } catch (error) {
      swallow(error);
      addLog({
        title: tc("Failed to release control"),
        detail: String(error),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void refreshStatus();
    void loadModels()
      .then((data) => {
        setModels(data);
        const firstVisionModel = data.find(
          (model) => model.supports_vision === true,
        );
        if (firstVisionModel) {
          setVisionModelId((current) => current || firstVisionModel.id);
        }
      })
      .catch((error) => setModelsError(String(error)));
  }, [refreshStatus]);

  const useSelectedPoint = (point: ScreenPoint) => {
    setActionKind("click");
    setX(String(point.x));
    setY(String(point.y));
  };

  return {
    status,
    statusError,
    controlIndicator,
    controlEvidence,
    actionKind,
    setActionKind,
    x,
    setX,
    y,
    setY,
    text,
    setText,
    keys,
    setKeys,
    waitMs,
    setWaitMs,
    goal,
    setGoal,
    visionModelId,
    setVisionModelId,
    modelsError,
    visionOutput,
    setVisionOutput,
    plan,
    preview,
    previewSecondsLeft,
    previewExpired,
    selectedPoint,
    highlightedAction,
    setHighlightedAction,
    logs,
    busy,
    runtimeState,
    deviceState,
    activeAction,
    cursorPoint,
    visualTarget,
    leaseState,
    leaseBlocked,
    computerUnavailable,
    computerActionDisabled,
    computerControlSession,
    visionModels,
    selectedVisionModel,
    openModelSettings,
    refreshStatus,
    previewAction,
    previewSelectedPoint,
    planNextActions,
    acceptSuggestion,
    runAgentLoopPreview,
    groundVisionOutput,
    askVisionModel,
    executePreview,
    releaseLease,
    useSelectedPoint,
    screen,
  };
}
