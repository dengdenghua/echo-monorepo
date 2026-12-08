/**
 * Execution engines installed from the store (``/api/engines``).
 *
 * The list polls once a second while an install runs. When an install ends,
 * the engine readiness the composer reads (Codex model profile, OpenCode
 * status) is refreshed so the newly installed engine becomes selectable.
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import {
  CUSTOM_ACP_ENGINES_KEY,
  CUSTOM_ACP_STATUS_KEY,
  MANAGED_ACP_AUTH_KEY,
} from "@/core/engines/acp-api";
import {
  apiDelete,
  apiGet,
  apiPost,
  type ApiData,
} from "@/core/api/request";

type GeneratedEngineList = ApiData<"/api/engines", "get">;
type GeneratedEngineStatus = GeneratedEngineList["engines"][number];
type GeneratedEngineInstallJob = NonNullable<GeneratedEngineStatus["job"]>;

export interface EngineInstallJob extends GeneratedEngineInstallJob {
  error_detail?: string | null;
}

export interface EngineStatus extends Omit<GeneratedEngineStatus, "tier"> {
  tier?: "primary" | "acp_preset";
  detected_version?: string | null;
  latest_version?: string | null;
  update_checked_at?: number | null;
  update_check_error?: string | null;
  job?: EngineInstallJob | null;
}

export interface EngineList {
  engines: EngineStatus[];
  checking_updates?: boolean;
  updates_checked_at?: number | null;
}

export interface CheckEngineUpdatesSummary {
  updatableCount: number;
  failedCount: number;
  checkedAt: number | null;
}

export type EngineAction = "install" | "update" | "rollback" | "uninstall";

export const ENGINES_QUERY_KEY = ["engines"] as const;

export function engineMegabytes(bytes: number | null | undefined): number {
  return Math.max(1, Math.round((bytes ?? 0) / 1_000_000));
}

export function engineProgress(engine: EngineStatus): number {
  const job = engine.job;
  if (!job?.total) return 0;
  return Math.min(100, Math.floor((job.received * 100) / job.total));
}

function refreshEngineReadiness(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ["coder", "codex"] });
  void queryClient.invalidateQueries({ queryKey: ["opencode-status"] });
  void queryClient.invalidateQueries({ queryKey: ["codebuddy-models"] });
  void queryClient.invalidateQueries({ queryKey: ["codebuddy-status"] });
  void queryClient.invalidateQueries({
    queryKey: ["codebuddy-settings-status"],
  });
  void queryClient.invalidateQueries({ queryKey: ["antigravity-models"] });
  void queryClient.invalidateQueries({ queryKey: ["antigravity-status"] });
  void queryClient.invalidateQueries({
    queryKey: ["antigravity-settings-status"],
  });
  void queryClient.invalidateQueries({ queryKey: ["dsh-models"] });
  void queryClient.invalidateQueries({ queryKey: ["dsh-status"] });
  void queryClient.invalidateQueries({
    queryKey: ["dsh-settings-status"],
  });
  void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_STATUS_KEY });
  void queryClient.invalidateQueries({ queryKey: CUSTOM_ACP_ENGINES_KEY });
  void queryClient.invalidateQueries({ queryKey: MANAGED_ACP_AUTH_KEY });
}

export function useEngines(enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ENGINES_QUERY_KEY,
    queryFn: ({ signal }): Promise<EngineList> =>
      apiGet("/api/engines", { signal }),
    enabled,
    staleTime: 30_000,
    placeholderData: (previousData) => previousData,
    refetchInterval: (current) => {
      const list = Array.isArray(current.state.data?.engines)
        ? current.state.data.engines
        : [];
      return current.state.data?.checking_updates ||
        list.some(
          (engine) =>
            engine.state === "installing" ||
            engine.state === "pending_activation",
        )
        ? 1000
        : 30_000;
    },
  });
  const engineList = Array.isArray(query.data?.engines)
    ? query.data.engines
    : [];
  const installing = engineList.some(
    (engine) =>
      engine.state === "installing" || engine.state === "pending_activation",
  );
  const revision = Array.isArray(query.data?.engines)
    ? engineList
        .map(
          (engine) => `${engine.id}:${engine.revision}:${engine.installed_version}`,
        )
        .join("|")
    : undefined;
  const previousRevision = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      previousRevision.current !== undefined &&
      previousRevision.current !== revision
    )
      refreshEngineReadiness(queryClient);
    previousRevision.current = revision;
  }, [revision, queryClient]);
  const wasInstalling = useRef(false);
  useEffect(() => {
    if (wasInstalling.current && !installing) {
      refreshEngineReadiness(queryClient);
    }
    wasInstalling.current = Boolean(installing);
  }, [installing, queryClient]);
  return query;
}

export function useEngineAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: EngineAction }) =>
      action === "update"
        ? apiPost("/api/engines/{engine_id}/update", {
            path: { engine_id: id },
          })
        : action === "rollback"
          ? apiPost("/api/engines/{engine_id}/rollback", {
              path: { engine_id: id },
            })
          : action === "install"
            ? apiPost("/api/engines/{engine_id}/install", {
                path: { engine_id: id },
              })
            : apiDelete("/api/engines/{engine_id}", {
                path: { engine_id: id },
              }),
    onSuccess: (updated) => {
      queryClient.setQueryData<EngineList>(ENGINES_QUERY_KEY, (current) =>
        current
          ? {
              ...current,
              engines: current.engines.map((engine) =>
                engine.id === updated.id ? updated : engine,
              ),
            }
          : current,
      );
      void queryClient.invalidateQueries({ queryKey: ENGINES_QUERY_KEY });
      refreshEngineReadiness(queryClient);
    },
  });
}

function summarizeUpdateCheck(payload: unknown): CheckEngineUpdatesSummary {
  if (typeof payload !== "object" || payload === null) {
    return { updatableCount: 0, failedCount: 0, checkedAt: null };
  }
  const rawEngines = Reflect.get(payload, "engines");
  const checkedAtRaw = Reflect.get(payload, "updates_checked_at");
  let updatableCount = 0;
  let failedCount = 0;
  if (Array.isArray(rawEngines)) {
    for (const item of rawEngines) {
      if (typeof item !== "object" || item === null) continue;
      if (
        Reflect.get(item, "supported") === true &&
        Reflect.get(item, "update_available") === true
      ) {
        updatableCount += 1;
      }
      if (typeof Reflect.get(item, "update_check_error") === "string") {
        failedCount += 1;
      }
    }
  }
  return {
    updatableCount,
    failedCount,
    checkedAt: typeof checkedAtRaw === "number" ? checkedAtRaw : null,
  };
}

export function useCheckEngineUpdates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (force: boolean): Promise<CheckEngineUpdatesSummary> => {
      const payload = await apiPost("/api/engines/check-updates", {
        body: { force },
      });
      return summarizeUpdateCheck(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ENGINES_QUERY_KEY });
    },
  });
}
