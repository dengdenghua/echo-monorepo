import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { coderQueryKeys, getCoderModelProfile } from "@/core/coder/api";
import { apiGet } from "@/core/api/request";
import { parseCodeBuddyStatus } from "@/core/agents/codebuddy-status";
import { fetchAntigravityStatus } from "@/core/agents/antigravity-status";
import { fetchDshStatus } from "@/core/agents/dsh-status";
import { fetchGeminiStatus } from "@/core/agents/gemini-status";
import type { EngineCapabilityChecks } from "@/core/agents/engine-capability-checks";
import { useModels } from "@/core/models/hooks";
import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";
import {
  hasAnsweringModel,
  opencodeServesSelection,
} from "@/core/models/readiness";
import {
  canAnswerOn,
  defaultExecutionEngine,
  type EngineReadiness,
} from "@/core/realtime/default-engine";
import {
  executionEnginePreference,
  previewExecutionEngine,
  type ExecutionEnginePreference,
} from "@/core/realtime/execution-policy";

function readPreference(key: string): ExecutionEnginePreference | null {
  try {
    const saved = window.localStorage.getItem(key);
    return saved === null ? null : executionEnginePreference(saved);
  } catch {
    return null;
  }
}

export function useExecutionEngine({
  threadId,
  parentThreadId,
  principal,
  roleBackend,
  codingTask,
  orchestrated,
  modelName,
  enabled,
}: {
  threadId: string;
  parentThreadId?: string;
  principal: string;
  roleBackend?: unknown;
  codingTask: boolean;
  orchestrated: boolean;
  nativeTopology?: boolean;
  /** The conversation's model pick; OpenCode needs one it can serve. */
  modelName?: string | null;
  enabled: boolean;
}) {
  const storageKey = `echo:execution-engine:${principal}:${threadId}`;
  // The person's last explicit pick, offered to their next new conversation.
  const lastChoiceKey = `echo:execution-engine-last:${principal}`;
  const parentStorageKey = parentThreadId
    ? `echo:execution-engine:${principal}:${parentThreadId}`
    : null;
  const inherited = parentStorageKey ? readPreference(parentStorageKey) : null;
  const [selection, setSelection] = useState(() => ({
    key: storageKey,
    value: readPreference(storageKey) ?? inherited,
  }));
  const [lastChoice, setLastChoice] = useState(() => ({
    key: lastChoiceKey,
    value: readPreference(lastChoiceKey),
  }));
  useEffect(() => {
    const changed = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (
        typeof detail !== "object" ||
        detail === null ||
        !("principal" in detail)
      )
        return;
      if (detail?.principal === principal)
        setLastChoice({
          key: lastChoiceKey,
          value: readPreference(lastChoiceKey),
        });
    };
    window.addEventListener(DEFAULT_MODEL_ROUTE_EVENT, changed);
    return () => window.removeEventListener(DEFAULT_MODEL_ROUTE_EVENT, changed);
  }, [principal, lastChoiceKey]);
  useEffect(() => {
    const saved = readPreference(storageKey);
    const parent = parentStorageKey ? readPreference(parentStorageKey) : null;
    setSelection({ key: storageKey, value: saved ?? parent });
    setLastChoice({ key: lastChoiceKey, value: readPreference(lastChoiceKey) });
    if (saved === null && parent !== null) {
      try {
        window.localStorage.setItem(storageKey, parent);
      } catch {
        /* Optional storage. */
      }
    }
  }, [storageKey, parentStorageKey, lastChoiceKey]);
  const opencode = useQuery({
    queryKey: ["opencode-status", principal],
    queryFn: async ({ signal }) =>
      (await apiGet("/api/config/opencode/status", {
        signal,
        errorMessage: () => "OpenCode status unavailable",
      })) as {
        available: boolean;
        reason: string | null;
        reason_code?: string;
        capability_checks?: EngineCapabilityChecks;
      },
    enabled,
    staleTime: 30_000,
  });
  const codebuddy = useQuery({
    queryKey: ["codebuddy-status", principal],
    queryFn: async ({ signal }) =>
      parseCodeBuddyStatus(
        await apiGet("/api/config/codebuddy/status", { signal }),
      ),
    enabled,
    staleTime: 30_000,
  });
  const antigravity = useQuery({
    queryKey: ["antigravity-status", principal],
    queryFn: ({ signal }) => fetchAntigravityStatus(signal),
    enabled,
    staleTime: 30_000,
  });
  const dsh = useQuery({
    queryKey: ["dsh-status", principal],
    queryFn: ({ signal }) => fetchDshStatus(signal),
    enabled,
    staleTime: 30_000,
  });
  const gemini = useQuery({
    queryKey: ["gemini-status", principal],
    queryFn: ({ signal }) => fetchGeminiStatus(signal),
    enabled,
    staleTime: 30_000,
  });
  const profile = useQuery({
    queryKey: coderQueryKeys(principal).profile,
    queryFn: ({ signal }) => getCoderModelProfile(signal),
    enabled,
    staleTime: 30_000,
  });
  const catalog = useModels({ enabled });
  // The slim desktop installer has no OpenCode until the store installs it;
  // Auto then runs on Echo's own models instead of failing the first message.
  const opencodeMissing = opencode.data?.reason_code === "not_installed";
  const catalogKnown = !catalog.isLoading && !catalog.error;
  const opencodeHasModel = opencodeServesSelection(catalog.models, modelName);
  const codexAvailable = profile.data?.execution_available === true;
  const readiness: EngineReadiness = {
    known:
      opencode.isSuccess &&
      !profile.isPending &&
      !codebuddy.isPending &&
      !antigravity.isPending &&
      !dsh.isPending &&
      !gemini.isPending &&
      catalogKnown,
    opencodeMissing,
    opencodeReady: opencode.data?.available === true && opencodeHasModel,
    codexReady: codexAvailable,
    codebuddyReady: codebuddy.data?.available === true,
    antigravityReady: antigravity.data?.available === true,
    dshReady: dsh.data?.available === true,
    geminiReady: gemini.data?.available === true,
    echoReady: !catalogKnown || hasAnsweringModel(catalog.models),
  };
  const savedPreference =
    (selection.key === storageKey
      ? selection.value
      : readPreference(storageKey)) ?? inherited;
  // Default synchronously: waiting for readiness would briefly submit Auto
  // and could send an early request to another provider. Once readiness
  // arrives, an unpicked conversation starts on an engine that can answer;
  // a pick the person made is never replaced.
  const preference =
    savedPreference ??
    defaultExecutionEngine({
      independent:
        enabled && !orchestrated && roleBackend !== "codex_app_server",
      lastChoice:
        lastChoice.key === lastChoiceKey
          ? lastChoice.value
          : readPreference(lastChoiceKey),
      modelHint: modelName,
      readiness,
    });
  const rememberForThread = useCallback(
    (id: string) => {
      setSelection({ key: storageKey, value: preference });
      try {
        window.localStorage.setItem(
          `echo:execution-engine:${principal}:${id}`,
          preference,
        );
      } catch {
        /* Storage is optional. */
      }
    },
    [principal, preference, storageKey],
  );
  const setPreference = useCallback(
    (value: ExecutionEnginePreference) => {
      setSelection({ key: storageKey, value });
      setLastChoice({ key: lastChoiceKey, value });
      try {
        window.localStorage.setItem(storageKey, value);
        window.localStorage.setItem(lastChoiceKey, value);
      } catch {
        /* Storage is optional. */
      }
    },
    [storageKey, lastChoiceKey],
  );
  const engine = previewExecutionEngine({
    preference,
    roleBackend,
    codingTask,
    orchestrated,
    codexAvailable,
    opencodeMissing,
    opencodeNoModel:
      opencode.data?.available === true && catalogKnown && !opencodeHasModel,
    echoReady: readiness.echoReady,
  });
  return {
    preference,
    setPreference,
    rememberForThread,
    engine,
    /** Whether the engine this conversation runs on can answer; null while
     * that is still being checked, false when it could not be checked. */
    engineReady:
      engine === "codebuddy"
        ? codebuddy.isPending
          ? null
          : codebuddy.data?.available === true
        : engine === "antigravity"
          ? antigravity.isPending
            ? null
            : antigravity.data?.available === true
          : engine === "dsh"
            ? dsh.isPending
              ? null
              : dsh.data?.available === true
            : engine === "gemini"
              ? gemini.isPending
                ? null
                : gemini.data?.available === true
              : readiness.known
                ? canAnswerOn(engine, readiness)
                : enabled &&
                    (opencode.isPending || profile.isPending || catalog.isLoading)
                  ? null
                  : false,
    codebuddyAvailable: codebuddy.data?.available === true,
    codebuddyUnavailableReason: codebuddy.data?.reason ?? null,
    codebuddyCapabilityChecks: codebuddy.data?.capability_checks,
    antigravityAvailable: antigravity.data?.available === true,
    antigravityUnavailableReason: antigravity.data?.reason ?? null,
    antigravityCapabilityChecks: antigravity.data?.capability_checks,
    dshAvailable: dsh.data?.available === true,
    dshUnavailableReason: dsh.data?.reason ?? null,
    dshCapabilityChecks: dsh.data?.capability_checks,
    geminiAvailable: gemini.data?.available === true,
    geminiUnavailableReason: gemini.data?.reason ?? null,
    codexAvailable,
    /** The model Codex turns run on, as the composer's Codex control shows it. */
    codexModel:
      profile.data?.selected_model || profile.data?.effective_model || null,
    codexCapabilityChecks: profile.data?.capability_checks,
    opencodeCapabilityChecks: opencode.data?.capability_checks,
    opencodeAvailable: opencode.data?.available === true,
    opencodeUnavailableReason: opencode.data?.reason ?? null,
    /** Readiness is still loading — not a failure, so nothing is flagged yet. */
    engineChecking:
      profile.isPending ||
      opencode.isPending ||
      (engine === "codebuddy" && codebuddy.isPending) ||
      (engine === "antigravity" && antigravity.isPending) ||
      (engine === "dsh" && dsh.isPending) ||
      (engine === "gemini" && gemini.isPending),
    codexUnavailableReason:
      profile.data?.execution_unavailable_reason ??
      (profile.isError
        ? "configuration_unavailable"
        : profile.isPending
          ? "checking"
          : null),
  };
}
