/**
 * Local-model cookbook: hardware-aware recommendations + download -> verify -> activate.
 *
 * `/api/cookbook/snapshot` (public) returns detected hardware + ranked models;
 * `/api/cookbook/pull`, `/api/cookbook/verify`, `/api/cookbook/activate` manage
 * the explicit download -> verification -> activation lifecycle.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import {
  EchoAPIError,
  apiFetch,
  apiGet,
  readResponseJson,
  untypedApi,
  type ApiFailure,
} from "@/core/api/request";
import { coderQueryKeys, updateCoderModelProfile } from "@/core/coder/api";
import { getLocalSettings, saveLocalSettings } from "@/core/settings/local";
import { isRecord } from "@/core/utils/guards";
import { useAuth } from "@/providers/AuthProvider";

export interface CookbookHardware {
  backend: string;
  gpu_name?: string | null;
  vram_gb: number;
  ram_gb: number;
  bandwidth_gbps?: number | null;
  unified_memory: boolean;
  note?: string | null;
}

export interface CookbookRec {
  tag: string;
  label: string;
  params_b: number;
  quant: string;
  est_mem_gb: number;
  fits: boolean;
  verdict: string;
  est_tokens_per_s?: number | null;
  installed: boolean;
  score: number;
  family: string;
}

export interface CookbookVerification {
  supports_tool_use?: boolean;
  supports_vision?: boolean;
  latency_ms?: number | null;
  error?: string | null;
}

export interface CookbookSnapshot {
  hardware: CookbookHardware | null;
  ollama_available: boolean;
  recommendations: CookbookRec[];
  pulls: Record<string, string>;
  verifications?: Record<string, CookbookVerification>;
  source?: string; // "huggingface" (live) | "static" (snapshot / cold cache)
}

const KEY = ["cookbook-snapshot"] as const;

const EMPTY: CookbookSnapshot = {
  hardware: null,
  ollama_available: false,
  recommendations: [],
  pulls: {},
  verifications: {},
  source: "static",
};

async function fetchSnapshot(
  signal?: AbortSignal,
  contextTokens?: number,
): Promise<CookbookSnapshot> {
  try {
    if (
      typeof contextTokens === "number" &&
      Number.isFinite(contextTokens) &&
      contextTokens > 0
    ) {
      return await untypedApi.get<CookbookSnapshot>("/api/cookbook/snapshot", {
        reason: "context_tokens query parameter is not in OpenAPI snapshot",
        query: { context_tokens: contextTokens },
        signal,
      });
    }
    return (await apiGet("/api/cookbook/snapshot", {
      signal,
    })) as CookbookSnapshot;
  } catch (error) {
    // Any HTTP failure falls back to the empty static snapshot.
    if (error instanceof EchoAPIError) return EMPTY;
    throw error;
  }
}

export function useCookbook(contextTokens?: number): {
  snapshot: CookbookSnapshot | undefined;
  isLoading: boolean;
  error: Error | null;
} {
  const { data, isLoading, error } = useQuery({
    queryKey: [...KEY, contextTokens ?? null],
    queryFn: ({ signal }) => fetchSnapshot(signal, contextTokens),
    // Poll while a pull or verification is in flight, or while the catalog is
    // still the cold-start static fallback; stop once it's live and idle.
    refetchInterval: (query) => {
      const s = query.state.data;
      if (!s) return 6_000;
      const busy = Object.values(s.pulls || {}).some(
        (v) => v === "pulling" || v === "verifying",
      );
      const awaitingLive = s.source !== "huggingface";
      return busy || awaitingLive ? 6_000 : false;
    },
    staleTime: 5_000,
    refetchOnWindowFocus: false,
  });
  return {
    snapshot: data,
    isLoading,
    error: error instanceof Error ? error : null,
  };
}

function extractMessage(data: unknown): string | null {
  if (!isRecord(data)) return null;
  for (const field of ["detail", "error", "message"] as const) {
    const value = data[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

async function postCookbookAction(
  path: "/api/cookbook/pull" | "/api/cookbook/verify" | "/api/cookbook/activate",
  tag: string,
  fallbackMessage: string,
): Promise<Record<string, unknown>> {
  const options = {
    body: { tag },
    errorMessage: ({ payload, status }: ApiFailure) =>
      extractMessage(payload) ?? `${fallbackMessage}: ${status}`,
  };
  const response =
    path === "/api/cookbook/pull"
      ? await apiFetch("post", path, options)
      : await untypedApi.fetch("post", path, {
          ...options,
          reason: "Cookbook verify and activate are missing from the OpenAPI snapshot",
        });
  const data = await readResponseJson<unknown>(response, {
    nullOnInvalid: true,
  });
  if (isRecord(data) && data.status === "error") {
    throw new Error(extractMessage(data) ?? fallbackMessage);
  }
  return isRecord(data) ? data : {};
}

interface ActivateResult {
  aborted: boolean;
  actor: string;
  tag: string;
}

export function useCookbookPull(): {
  pull: (tag: string) => void;
  verify: (tag: string) => void;
  activate: (tag: string) => void;
  pendingTag: string | null;
  error: Error | null;
  activatedTag: string | null;
} {
  const { user } = useAuth();
  const principal = user?.actor_id || user?.user_id || "local";
  const currentPrincipalRef = useRef(principal);
  currentPrincipalRef.current = principal;
  const qc = useQueryClient();
  const [error, setError] = useState<Error | null>(null);
  const [activatedTag, setActivatedTag] = useState<string | null>(null);
  const [pendingTag, setPendingTag] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setActivatedTag(null);
  }, [principal]);

  const handleError = (err: unknown) => {
    setError(err instanceof Error ? err : new Error(String(err)));
  };

  const pullMutation = useMutation({
    mutationFn: (tag: string) =>
      postCookbookAction("/api/cookbook/pull", tag, "pull failed"),
    onMutate: (tag) => {
      setPendingTag(tag);
      setError(null);
    },
    onError: handleError,
    onSettled: () => {
      setPendingTag(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (tag: string) =>
      postCookbookAction("/api/cookbook/verify", tag, "verify failed"),
    onMutate: (tag) => {
      setPendingTag(tag);
      setError(null);
    },
    onError: handleError,
    onSettled: () => {
      setPendingTag(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });

  const activateMutation = useMutation({
    mutationFn: async (tag: string): Promise<ActivateResult> => {
      const actor = currentPrincipalRef.current;
      const data = await postCookbookAction(
        "/api/cookbook/activate",
        tag,
        "activate failed",
      );
      if (actor !== currentPrincipalRef.current) {
        throw new Error("signed-in user changed");
      }
      const selectionId =
        typeof data.selection_id === "string" && data.selection_id.trim()
          ? data.selection_id.trim()
          : tag;
      const profile = await updateCoderModelProfile({
        source: "follow_system",
        model: selectionId,
      });
      if (actor !== currentPrincipalRef.current) {
        return { aborted: true, actor, tag };
      }
      qc.setQueryData(coderQueryKeys(actor).profile, profile);
      const local = getLocalSettings();
      saveLocalSettings({
        ...local,
        context: {
          ...local.context,
          model_name: selectionId,
        },
      });
      return { aborted: false, actor, tag };
    },
    onMutate: (tag) => {
      setPendingTag(tag);
      setError(null);
    },
    onSuccess: (result) => {
      if (!result.aborted && result.actor === currentPrincipalRef.current) {
        setActivatedTag(result.tag);
      }
    },
    onError: handleError,
    onSettled: () => {
      setPendingTag(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });

  return {
    pull: (tag: string) => pullMutation.mutate(tag),
    verify: (tag: string) => verifyMutation.mutate(tag),
    activate: (tag: string) => activateMutation.mutate(tag),
    pendingTag,
    error,
    activatedTag,
  };
}
