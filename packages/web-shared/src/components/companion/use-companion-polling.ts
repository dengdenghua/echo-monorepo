import type { ParsedTaskRow } from "./companion-store";
import { useCallback, useEffect, useRef, useState } from "react";

import { companionActivitySnapshot } from "@/core/realtime/companion-activity";
import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";
import {
  ACTIVE_STATUSES,
  STATUS_LABELS,
  formatEngineTag,
  isRecord,
  moodForStatus,
  readAuthHeaders,
  readScope,
  type CompanionEngineItem,
  type CompanionProjection,
  type CompanionRoleItem,
} from "./companion-pet-model";

function extractEnvelopeArray(raw: unknown, key: string): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (isRecord(raw)) {
    const inner = raw[key];
    if (Array.isArray(inner)) return inner;
  }
  return [];
}

/**
 * Polls active task runs, continuity approvals, and synced roles/engines
 * to project the companion pet's current mood, status label, and quick menu catalog.
 */
export function useCompanionPolling(effectiveActive: boolean) {
  const [projection, setProjection] = useState<CompanionProjection>(() => ({
    status: "idle",
    mood: "idle",
    attention: false,
    label: "我在，点我聊聊",
    title: "",
    threadId: "",
    activeCount: 0,
    continuityApprovalCount: 0,
    continuityRoute: "",
    agentName: "",
    executionEngine: "",
    meta: "",
    roles: [],
    engines: [],
    defaultEngine: "",
  }));

  const ecoCacheRef = useRef<{
    fetchedAt: number;
    pendingApprovals: Array<{ title: string; route: string }>;
    roles: CompanionRoleItem[];
    engines: CompanionEngineItem[];
    defaultEngine: string;
  }>({
    fetchedAt: 0,
    pendingApprovals: [],
    roles: [],
    engines: [],
    defaultEngine: "",
  });

  const poll = useCallback(
    async (forceEco = false) => {
      if (!effectiveActive || document.hidden) return;
      const headers = readAuthHeaders();
      const scope = readScope();
      let savedDefaultEngine = "";
      try {
        savedDefaultEngine = localStorage.getItem(`echo:execution-engine-last:${scope}`) || "";
      } catch {
        /* ignore */
      }

      const now = Date.now();
      if (forceEco || now - ecoCacheRef.current.fetchedAt >= 15_000) {
        ecoCacheRef.current.fetchedAt = now;
        const reqJson = async (url: string): Promise<Record<string, unknown> | null> => {
          try {
            const res = await fetch(url, { headers, credentials: "include", cache: "no-store" });
            if (!res.ok) return null;
            const json: unknown = await res.json();
            return isRecord(json) ? json : null;
          } catch {
            return null;
          }
        };
        const [cont, boot] = await Promise.all([
          reqJson("/api/continuity/snapshot"),
          reqJson("/api/sync/bootstrap?include_visuals=false"),
        ]);
        if (cont) {
          const rawApprovals = Array.isArray(cont.pending_approvals) ? cont.pending_approvals : [];
          ecoCacheRef.current.pendingApprovals = rawApprovals.slice(0, 8).map((item) => {
            const obj = isRecord(item) ? item : {};
            return {
              title: String(obj.title || obj.summary || obj.action || obj.device_name || "").slice(0, 100),
              route: String(obj.route || "").slice(0, 160),
            };
          });
        }
        if (boot) {
          const rawRoles = extractEnvelopeArray(boot.roles, "roles");
          ecoCacheRef.current.roles = rawRoles.slice(0, 8).map((r) => {
            const obj = isRecord(r) ? r : {};
            return {
              id: String(obj.id || obj.name || "").slice(0, 64),
              name: String(obj.display_name || obj.name || obj.id || "").slice(0, 64),
              defaultEngine: String(obj.default_engine || "").slice(0, 32),
            };
          });

          const rawEngines = extractEnvelopeArray(boot.engines, "engines");
          ecoCacheRef.current.engines = rawEngines.slice(0, 8).map((e) => {
            const obj = isRecord(e) ? e : {};
            return {
              id: String(obj.id || "").slice(0, 32),
              label: String(obj.display_name || obj.label || obj.id || "").slice(0, 32),
              available: obj.available !== false,
            };
          });
        }
      }

      const effectiveDefaultEngine =
        savedDefaultEngine ||
        ecoCacheRef.current.engines.find((e) => e.available && e.id !== "auto")?.id ||
        "";
      ecoCacheRef.current.defaultEngine = effectiveDefaultEngine;

      let signedOut = false;
      let items: Array<Record<string, unknown>> = [];
      try {
        const res = await fetch("/api/task-runs?limit=30", {
          headers,
          credentials: "include",
          cache: "no-store",
        });
        if (res.status === 401 || res.status === 403) {
          signedOut = true;
        } else if (res.ok) {
          const body: unknown = await res.json();
          const rawList = isRecord(body)
            ? Array.isArray(body.items)
              ? body.items
              : Array.isArray(body.tasks)
                ? body.tasks
                : []
            : [];
          items = rawList.filter((v): v is Record<string, unknown> => isRecord(v));
        }
      } catch {
        /* backend starting or transient network glitch */
      }

      const streams = companionActivitySnapshot();
      const mapped: ParsedTaskRow[] = items.map((entry) => {
        const t = isRecord(entry.task_run) ? entry.task_run : entry;
        const metaObj = isRecord(t.metadata) ? t.metadata : {};
        return {
          taskId: String(t.task_id || ""),
          threadId: String(t.thread_id || ""),
          status: String(t.status || ""),
          title: String(t.title || "").slice(0, 100),
          agentName: String(
            t.agent_name || metaObj.agent_name || metaObj.agent_id || "",
          ).slice(0, 48),
          executionEngine: String(
            t.execution_engine ||
              metaObj.execution_engine ||
              metaObj.engine ||
              "",
          ).slice(0, 32),
          phase: undefined,
          updated:
            Date.parse(
              String(t.updated_at || t.completed_at || t.created_at || ""),
            ) || 0,
        };
      });

      const coveredIds = new Set(mapped.map((m) => m.taskId));
      for (const s of streams) {
        if (coveredIds.has(s.task_id)) {
          const target = mapped.find((m) => m.taskId === s.task_id);
          if (target && s.status === "running") target.phase = s.phase;
          continue;
        }
        mapped.push({
          taskId: s.task_id,
          threadId: s.thread_id,
          status: s.status,
          title: s.title,
          agentName: "",
          executionEngine: effectiveDefaultEngine,
          phase: s.phase,
          updated: Date.parse(s.updated_at) || Date.now(),
        });
      }

      mapped.sort((a, b) => b.updated - a.updated);
      const liveTasks = mapped.filter((t) => ACTIVE_STATUSES.has(t.status));
      const selected =
        liveTasks.find((t) => t.status === "waiting_approval") ??
        liveTasks.find((t) => t.status !== "paused") ??
        liveTasks[0];

      const approvals = ecoCacheRef.current.pendingApprovals;
      const baseStatus = signedOut ? "signed_out" : selected?.status || "idle";
      const activeAgent = selected?.agentName || "";
      const activeEngine = selected?.executionEngine || effectiveDefaultEngine;
      const metaText = [activeAgent, formatEngineTag(activeEngine)].filter(Boolean).join(" · ");

      if (
        !signedOut &&
        !["waiting_approval", "running", "verifying", "repairing"].includes(baseStatus) &&
        approvals.length > 0
      ) {
        const first = approvals[0];
        setProjection({
          status: "waiting_approval",
          mood: "waiting",
          attention: true,
          label: "跨设备待确认",
          title: first?.title || "",
          threadId: "",
          activeCount: Math.max(liveTasks.length, approvals.length),
          continuityApprovalCount: approvals.length,
          continuityRoute: first?.route || "/workspace/devices",
          agentName: activeAgent,
          executionEngine: activeEngine,
          meta: metaText,
          roles: ecoCacheRef.current.roles,
          engines: ecoCacheRef.current.engines,
          defaultEngine: effectiveDefaultEngine,
        });
        return;
      }

      const nextMood = moodForStatus(baseStatus, selected?.phase);
      const nextLabel =
        baseStatus === "running" && selected?.phase === "thinking"
          ? "正在思考"
          : STATUS_LABELS[baseStatus] || `我在，点我聊聊`;

      setProjection({
        status: baseStatus,
        mood: nextMood,
        attention: ["waiting", "success", "error"].includes(nextMood),
        label: nextLabel,
        title: selected?.title || "",
        threadId: selected?.threadId || "",
        activeCount: liveTasks.length,
        continuityApprovalCount: approvals.length,
        continuityRoute: "",
        agentName: activeAgent,
        executionEngine: activeEngine,
        meta: metaText,
        roles: ecoCacheRef.current.roles,
        engines: ecoCacheRef.current.engines,
        defaultEngine: effectiveDefaultEngine,
      });
    },
    [effectiveActive],
  );

  useEffect(() => {
    if (!effectiveActive) return;
    void poll(true);
    const timer = window.setInterval(() => void poll(false), 4000);
    const onFocus = () => void poll(true);
    const onRouteEvent = () => void poll(true);
    window.addEventListener("focus", onFocus);
    window.addEventListener(DEFAULT_MODEL_ROUTE_EVENT, onRouteEvent);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(DEFAULT_MODEL_ROUTE_EVENT, onRouteEvent);
    };
  }, [effectiveActive, poll]);

  return { projection, setProjection };
}
