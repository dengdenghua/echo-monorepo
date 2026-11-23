import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { companionActivitySnapshot } from "@/core/realtime/companion-activity";
import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";

type CompanionMood = "idle" | "thinking" | "working" | "waiting" | "success" | "error" | "offline";

interface CompanionRoleItem {
  id: string;
  name: string;
  defaultEngine?: string;
}

interface CompanionEngineItem {
  id: string;
  label: string;
  available: boolean;
}

interface CompanionProjection {
  status: string;
  mood: CompanionMood;
  attention: boolean;
  label: string;
  title: string;
  threadId: string;
  activeCount: number;
  continuityApprovalCount: number;
  continuityRoute: string;
  agentName: string;
  executionEngine: string;
  meta: string;
  roles: CompanionRoleItem[];
  engines: CompanionEngineItem[];
  defaultEngine: string;
}

interface ClipSpec {
  file: string;
  frames: number;
  columns: number;
  size: number;
  loop: boolean;
  sequence: number[];
}

const ENGINE_LABELS: Record<string, string> = {
  dsh: "DSH",
  codex: "Codex",
  claude_code: "Claude",
  opencode: "OpenCode",
  codebuddy: "CodeBuddy",
  gemini: "Gemini",
  echo: "Echo",
  echo_native: "Echo",
  auto: "Auto",
};

const VALID_ENGINES = new Set(["auto", "echo", "codex", "opencode", "codebuddy", "dsh", "gemini"]);
const ACTIVE_STATUSES = new Set(["pending", "running", "verifying", "repairing", "waiting_approval", "paused"]);

const STATUS_LABELS: Record<string, string> = {
  idle: "我在，点我聊聊",
  pending: "正在排队",
  running: "正在处理",
  verifying: "正在核验",
  repairing: "正在修复",
  waiting_approval: "需要你确认",
  paused: "任务已暂停",
  completed: "任务已完成",
  failed: "任务未完成",
  cancelled: "任务已停止",
  disconnected: "任务连接已中断",
  offline: "正在重新连接",
  signed_out: "登录后陪你工作",
};

const HIDDEN_ROUTES = ["/login", "/register", "/about", "/terms", "/privacy", "/share/"];
const POS_STORAGE_KEY = "echo:web-companion:pos";
const HIDDEN_STORAGE_KEY = "echo:web-companion:hidden";
const PET_WIDTH = 136;
const PET_HEIGHT = 152;

const CLIPS: Record<string, ClipSpec> = {
  idle: {
    file: "idle.webp",
    frames: 96,
    columns: 4,
    size: 320,
    loop: true,
    sequence: [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6,
      3, 3, 3, 3, 3, 3, 3, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    ],
  },
  think: {
    file: "think.webp",
    frames: 72,
    columns: 3,
    size: 320,
    loop: true,
    sequence: [
      0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4,
      4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 4, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1,
    ],
  },
  work: {
    file: "work.webp",
    frames: 72,
    columns: 3,
    size: 320,
    loop: true,
    sequence: [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
      3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5,
    ],
  },
  wait: {
    file: "think.webp",
    frames: 72,
    columns: 3,
    size: 320,
    loop: true,
    sequence: Array.from({ length: 72 }, () => 2),
  },
  success: {
    file: "success.webp",
    frames: 48,
    columns: 3,
    size: 320,
    loop: false,
    sequence: [
      0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2,
      3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5,
    ],
  },
  greet: {
    file: "idle.webp",
    frames: 48,
    columns: 4,
    size: 320,
    loop: false,
    sequence: [
      0, 0, 0, 0, 0, 7, 7, 7, 7, 7, 8, 8, 8, 8, 8, 9, 9, 9, 9, 9, 8, 8, 8, 8,
      8, 10, 10, 10, 10, 10, 7, 7, 7, 7, 7, 6, 6, 6, 6, 6, 0, 0, 0, 0, 0, 0, 0, 0,
    ],
  },
};

function formatEngineTag(engine: string): string {
  const key = engine.trim().toLowerCase();
  return ENGINE_LABELS[key] ?? (key ? engine.trim().slice(0, 20) : "");
}

function readScope(): string {
  try {
    const raw = JSON.parse(sessionStorage.getItem("echo_user") || "{}") as Record<string, unknown>;
    return String(raw.actor_id || raw.user_id || "local");
  } catch {
    return "local";
  }
}

function readAuthHeaders(): Record<string, string> {
  try {
    const token = sessionStorage.getItem("echo_auth_token");
    if (token && token !== "__account_free__") {
      return { Authorization: `Bearer ${token}` };
    }
  } catch {
    /* ignore */
  }
  return {};
}

function clampPosition(x: number, y: number): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  return {
    x: Math.round(Math.max(8, Math.min(x, Math.max(8, vw - PET_WIDTH - 12)))),
    y: Math.round(Math.max(44, Math.min(y, Math.max(44, vh - PET_HEIGHT - 88)))),
  };
}

function defaultPosition(): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  return clampPosition(vw - 156, vh - 248);
}

function loadSavedPosition(): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY);
    if (!raw) return defaultPosition();
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return clampPosition(parsed.x, parsed.y);
    }
  } catch {
    /* ignore */
  }
  return defaultPosition();
}

function isElectronShell(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { __ECHO_DESKTOP__?: boolean; echo?: { desktopCompanion?: unknown } };
  return w.__ECHO_DESKTOP__ === true || Boolean(w.echo?.desktopCompanion);
}

function moodForStatus(status: string, phase?: string): CompanionMood {
  if (status === "running" && phase === "thinking") return "thinking";
  if (["running", "verifying", "repairing"].includes(status)) return "working";
  if (status === "pending") return "thinking";
  if (["paused", "waiting_approval"].includes(status)) return "waiting";
  if (status === "completed") return "success";
  if (status === "failed") return "error";
  if (["offline", "disconnected", "signed_out"].includes(status)) return "offline";
  return "idle";
}

function moodIndicatorColor(mood: CompanionMood): string {
  switch (mood) {
    case "error":
      return "#c77766";
    case "waiting":
      return "#c39a50";
    case "offline":
      return "#a4aab1";
    case "thinking":
    case "working":
      return "#42a8b8";
    default:
      return "#83bcb4";
  }
}

export function WebCompanionPet({
  brand = "Echo OS",
  forceVisible = false,
}: {
  brand?: string;
  forceVisible?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();

  const shouldSuppress =
    isElectronShell() ||
    (import.meta.env.MODE === "test" && !forceVisible) ||
    HIDDEN_ROUTES.some((prefix) => location.pathname.startsWith(prefix));

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDDEN_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [pos, setPos] = useState<{ x: number; y: number }>(() => loadSavedPosition());
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreenQuiet, setFullscreenQuiet] = useState(false);
  const [canvasReady, setCanvasReady] = useState(false);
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

  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const oneShotRef = useRef<{ clip: string; since: number } | null>(null);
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

  // Track fullscreen / TV video player suppression
  useEffect(() => {
    if (shouldSuppress || collapsed) return;
    const check = () => {
      setFullscreenQuiet(Boolean(document.fullscreenElement || document.querySelector(".tv-player")));
    };
    check();
    document.addEventListener("fullscreenchange", check);
    return () => document.removeEventListener("fullscreenchange", check);
  }, [shouldSuppress, collapsed, location.pathname]);

  // Keep position clamped on viewport resize
  useEffect(() => {
    if (shouldSuppress) return;
    const onResize = () => {
      setPos((prev) => clampPosition(prev.x, prev.y));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [shouldSuppress]);

  // Dismiss context menu on outside click / Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // Poll tasks, continuity snapshot & synced catalog
  const poll = useCallback(async (forceEco = false) => {
    if (shouldSuppress || collapsed || document.hidden) return;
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
      const reqJson = async (url: string) => {
        try {
          const res = await fetch(url, { headers, credentials: "include", cache: "no-store" });
          return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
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
          const obj = (item || {}) as Record<string, unknown>;
          return {
            title: String(obj.title || obj.summary || obj.action || obj.device_name || "").slice(0, 100),
            route: String(obj.route || "").slice(0, 160),
          };
        });
      }
      if (boot) {
        const rolesEnvelope = boot.roles as { roles?: unknown[] } | unknown[] | undefined;
        const rawRoles = Array.isArray(rolesEnvelope)
          ? rolesEnvelope
          : Array.isArray(rolesEnvelope?.roles)
            ? rolesEnvelope.roles
            : [];
        ecoCacheRef.current.roles = rawRoles.slice(0, 8).map((r) => {
          const obj = (r || {}) as Record<string, unknown>;
          return {
            id: String(obj.id || obj.name || "").slice(0, 64),
            name: String(obj.display_name || obj.name || obj.id || "").slice(0, 64),
            defaultEngine: String(obj.default_engine || "").slice(0, 32),
          };
        });

        const enginesEnvelope = boot.engines as { engines?: unknown[] } | unknown[] | undefined;
        const rawEngines = Array.isArray(enginesEnvelope)
          ? enginesEnvelope
          : Array.isArray(enginesEnvelope?.engines)
            ? enginesEnvelope.engines
            : [];
        ecoCacheRef.current.engines = rawEngines.slice(0, 8).map((e) => {
          const obj = (e || {}) as Record<string, unknown>;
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
        const body = (await res.json()) as { items?: unknown[]; tasks?: unknown[] };
        const rawList = Array.isArray(body.items) ? body.items : Array.isArray(body.tasks) ? body.tasks : [];
        items = rawList.filter((v): v is Record<string, unknown> => Boolean(v && typeof v === "object"));
      }
    } catch {
      /* backend starting or transient network glitch */
    }

    const streams = companionActivitySnapshot();
    const mapped = items.map((entry) => {
      const t = (entry.task_run && typeof entry.task_run === "object" ? entry.task_run : entry) as Record<string, unknown>;
      const metaObj = (t.metadata && typeof t.metadata === "object" ? t.metadata : {}) as Record<string, unknown>;
      return {
        taskId: String(t.task_id || ""),
        threadId: String(t.thread_id || ""),
        status: String(t.status || ""),
        title: String(t.title || "").slice(0, 100),
        agentName: String(t.agent_name || metaObj.agent_name || metaObj.agent_id || "").slice(0, 48),
        executionEngine: String(t.execution_engine || metaObj.execution_engine || metaObj.engine || "").slice(0, 32),
        phase: undefined as "thinking" | "working" | undefined,
        updated: Date.parse(String(t.updated_at || t.completed_at || t.created_at || "")) || 0,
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

    if (!signedOut && !["waiting_approval", "running", "verifying", "repairing"].includes(baseStatus) && approvals.length > 0) {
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
  }, [shouldSuppress, collapsed]);

  useEffect(() => {
    if (shouldSuppress || collapsed) return;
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
  }, [shouldSuppress, collapsed, poll]);

  // Sprite sheet animator (gracefully keeps droplet.png visible under reduced-motion or jsdom)
  useEffect(() => {
    if (shouldSuppress || collapsed || fullscreenQuiet) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d", { alpha: true });
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const motionQuery =
      typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    if (motionQuery?.matches) {
      setCanvasReady(false);
      return;
    }

    let disposed = false;
    let timer = 0;
    const cache = new Map<string, HTMLImageElement>();
    const failed = new Set<string>();
    let startedAt = performance.now();
    let activeClip = "";

    const targetClipName = () => {
      if (oneShotRef.current) {
        const elapsedFrames = Math.floor(((performance.now() - oneShotRef.current.since) * 24) / 1000);
        const spec = CLIPS[oneShotRef.current.clip];
        if (!spec || elapsedFrames >= spec.frames) {
          oneShotRef.current = null;
        } else {
          return oneShotRef.current.clip;
        }
      }
      if (projection.mood === "thinking") return "think";
      if (projection.mood === "working") return "work";
      if (projection.mood === "waiting") return "wait";
      if (projection.mood === "success") return "success";
      return "idle";
    };

    const loadImage = (file: string): HTMLImageElement | null => {
      if (failed.has(file)) return null;
      const existing = cache.get(file);
      if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
      const img = new Image();
      cache.set(file, img);
      img.onload = () => {
        if (!disposed) drawFrame();
      };
      img.onerror = () => {
        failed.add(file);
        cache.delete(file);
        if (!disposed) setCanvasReady(false);
      };
      img.src = `./companion-assets/${file}`;
      return null;
    };

    const drawFrame = () => {
      if (disposed || !ctx) return;
      const clipName = targetClipName();
      if (clipName !== activeClip) {
        activeClip = clipName;
        startedAt = performance.now();
      }
      const spec = CLIPS[clipName] ?? CLIPS.idle!;
      const img = loadImage(spec.file);
      if (img) {
        const framePos = Math.max(0, Math.floor(((performance.now() - startedAt) * 24) / 1000));
        const idx = spec.loop ? framePos % spec.frames : Math.min(framePos, spec.frames - 1);
        const spriteIndex = spec.sequence[idx] ?? 0;
        const sx = (spriteIndex % spec.columns) * spec.size;
        const sy = Math.floor(spriteIndex / spec.columns) * spec.size;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, sx, sy, spec.size, spec.size, 0, 0, canvas.width, canvas.height);
        setCanvasReady(true);
      }
      timer = window.setTimeout(drawFrame, 1000 / 24);
    };

    drawFrame();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      for (const img of cache.values()) {
        img.onload = null;
        img.onerror = null;
      }
      cache.clear();
    };
  }, [shouldSuppress, collapsed, fullscreenQuiet, projection.mood]);

  const openTarget = useCallback(
    (target: { threadId?: string; agentId?: string; engine?: string; route?: string }) => {
      setMenuOpen(false);
      oneShotRef.current = { clip: "greet", since: performance.now() };
      const scope = readScope();
      if (target.engine && VALID_ENGINES.has(target.engine)) {
        try {
          localStorage.setItem(`echo:execution-engine-last:${scope}`, target.engine);
          const tidMatch = /^\/workspace\/realtime\/([^?]+)/.exec(location.pathname);
          const tid = tidMatch?.[1] || target.threadId || "new";
          localStorage.setItem(`echo:execution-engine:${scope}:${tid}`, target.engine);
          window.dispatchEvent(new CustomEvent(DEFAULT_MODEL_ROUTE_EVENT, { detail: { principal: scope } }));
        } catch {
          /* ignore */
        }
        setProjection((prev) => ({
          ...prev,
          defaultEngine: target.engine!,
          executionEngine: target.engine!,
          meta: [prev.agentName, formatEngineTag(target.engine!)].filter(Boolean).join(" · "),
        }));
        if (!target.agentId && !target.route && !target.threadId) return;
      }
      if (target.route) {
        navigate(target.route.startsWith("/") ? target.route : "/workspace/devices");
        return;
      }
      if (location.pathname.startsWith("/tv") && !target.agentId) {
        window.dispatchEvent(new CustomEvent("echo:companion-chat", { detail: { threadId: target.threadId || "" } }));
        return;
      }
      const base = `/workspace/realtime/${target.threadId || "new"}`;
      navigate(target.agentId ? `${base}?agent=${encodeURIComponent(target.agentId)}` : base);
    },
    [location.pathname, navigate],
  );

  const handlePrimaryClick = useCallback(() => {
    if (projection.continuityApprovalCount > 0 && !projection.threadId) {
      openTarget({ route: projection.continuityRoute || "/workspace/devices" });
      return;
    }
    openTarget({ threadId: projection.threadId });
  }, [openTarget, projection.continuityApprovalCount, projection.continuityRoute, projection.threadId]);

  const handleToggleCollapse = useCallback((nextCollapsed: boolean) => {
    setMenuOpen(false);
    setCollapsed(nextCollapsed);
    try {
      if (nextCollapsed) localStorage.setItem(HIDDEN_STORAGE_KEY, "1");
      else localStorage.removeItem(HIDDEN_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  if (shouldSuppress || fullscreenQuiet) return null;

  if (collapsed) {
    return (
      <button
        type="button"
        data-testid="web-companion-wake"
        onClick={() => handleToggleCollapse(false)}
        className="fixed bottom-4 right-4 z-[90] flex items-center gap-1.5 rounded-full border border-white/60 bg-white/85 px-3 py-1.5 text-xs font-medium text-[#273942] shadow-lg backdrop-blur-md transition hover:scale-105 dark:border-white/15 dark:bg-slate-900/85 dark:text-slate-100"
        title={`唤醒 ${brand} 回芽玩伴`}
      >
        <img src="./companion-assets/droplet.png" alt="" className="h-4 w-4 object-contain" />
        <span>唤醒回芽</span>
      </button>
    );
  }

  return (
    <div
      ref={rootRef}
      data-testid="web-companion-pet"
      data-mood={projection.mood}
      data-attention={String(projection.attention)}
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
      className="group fixed z-[90] flex w-[136px] select-none flex-col items-center"
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen((v) => !v);
      }}
    >
      {/* Status Bubble */}
      <div
        role="status"
        aria-live="polite"
        className={`mb-1 flex max-w-[190px] items-center gap-1.5 rounded-full border border-white/85 bg-[#f7fdfd]/95 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[#273942] shadow-md backdrop-blur-md transition-all duration-150 ${
          projection.attention || menuOpen
            ? "pointer-events-auto translate-y-0 opacity-100"
            : "pointer-events-none translate-y-1 opacity-0 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100"
        }`}
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: moodIndicatorColor(projection.mood) }}
        />
        <span data-testid="web-companion-status" className="truncate">
          {projection.label}
        </span>
        {projection.activeCount > 1 ? (
          <span className="text-[10px] opacity-75">· {projection.activeCount}</span>
        ) : null}
        <button
          type="button"
          aria-label="打开玩伴菜单"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
          className="ml-0.5 rounded px-1 text-[11px] text-[#456775] hover:bg-black/5"
        >
          ⋮
        </button>
      </div>

      {/* Droplet Mascot Button */}
      <button
        type="button"
        data-testid="web-companion-trigger"
        aria-label={`和 ${brand} 聊聊，${projection.label}${projection.meta ? `，${projection.meta}` : ""}；可拖动移动`}
        title={`${projection.meta ? `${projection.meta} · ` : ""}点击对话 · 拖动移动 · 右键切换角色/引擎或收起`}
        className={`relative h-[104px] w-[104px] appearance-none border-0 bg-transparent p-0 outline-none focus-visible:drop-shadow-[0_0_4px_#448a9f] ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          dragRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origX: pos.x,
            origY: pos.y,
            moved: false,
          };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          const dx = e.clientX - d.startX;
          const dy = e.clientY - d.startY;
          if (!d.moved && Math.hypot(dx, dy) >= 5) {
            d.moved = true;
            setDragging(true);
          }
          if (d.moved) {
            setPos(clampPosition(d.origX + dx, d.origY + dy));
          }
        }}
        onPointerUp={(e) => {
          const d = dragRef.current;
          dragRef.current = null;
          setDragging(false);
          if (!d) return;
          if (d.moved) {
            const next = clampPosition(d.origX + (e.clientX - d.startX), d.origY + (e.clientY - d.startY));
            setPos(next);
            try {
              localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(next));
            } catch {
              /* ignore */
            }
            return;
          }
          handlePrimaryClick();
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragging(false);
        }}
        onClick={(e) => {
          if (e.detail === 0) handlePrimaryClick();
        }}
      >
        <img
          src="./companion-assets/droplet.png"
          alt={`${brand} 回芽玩伴`}
          draggable={false}
          hidden={canvasReady}
          className="h-full w-full object-contain drop-shadow-[0_6px_14px_rgba(24,62,74,0.2)]"
        />
        <canvas
          ref={canvasRef}
          width={320}
          height={320}
          aria-hidden="true"
          hidden={!canvasReady}
          className="h-full w-full object-contain drop-shadow-[0_6px_14px_rgba(24,62,74,0.2)]"
        />
      </button>

      {/* Active Task Title */}
      {projection.title ? (
        <div
          data-testid="web-companion-detail"
          className={`max-w-[168px] truncate rounded-md bg-white/88 px-1.5 py-0.5 text-[10px] text-[#315363] shadow-sm transition-opacity duration-150 ${
            projection.attention ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          {projection.title}
        </div>
      ) : null}

      {/* Role & Execution Engine Badge */}
      {projection.meta ? (
        <span
          data-testid="web-companion-meta"
          className={`mt-0.5 max-w-[168px] truncate rounded-md bg-[#f7fdfd]/90 px-1.5 py-0.5 text-[9.5px] font-medium text-[#456775] shadow-sm transition-opacity duration-150 ${
            projection.attention ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          {projection.meta}
        </span>
      ) : null}

      {/* Context Menu */}
      {menuOpen ? (
        <div
          role="menu"
          data-testid="web-companion-menu"
          className="absolute bottom-[114px] right-0 z-[95] w-48 rounded-xl border border-white/80 bg-white/95 p-1.5 text-xs text-[#273942] shadow-xl backdrop-blur-lg dark:border-white/15 dark:bg-slate-900/95 dark:text-slate-100"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => openTarget({ threadId: projection.threadId })}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-sky-500/10"
          >
            <span>和 {brand} 聊聊</span>
          </button>

          {projection.continuityApprovalCount > 0 ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => openTarget({ route: projection.continuityRoute || "/workspace/devices" })}
              className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
            >
              <span>处理跨设备待确认 ({projection.continuityApprovalCount})</span>
            </button>
          ) : null}

          {projection.roles.length > 0 ? (
            <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
              <div className="px-2.5 py-0.5 text-[10px] font-semibold opacity-60">切换角色</div>
              {projection.roles.slice(0, 6).map((role) => (
                <button
                  key={role.id}
                  type="button"
                  role="menuitem"
                  onClick={() => openTarget({ agentId: role.id, engine: role.defaultEngine || projection.defaultEngine })}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1 text-left hover:bg-sky-500/10"
                >
                  <span className="truncate">{role.name}</span>
                </button>
              ))}
            </div>
          ) : null}

          {projection.engines.length > 0 ? (
            <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
              <div className="px-2.5 py-0.5 text-[10px] font-semibold opacity-60">执行引擎</div>
              {projection.engines.map((engine) => (
                <button
                  key={engine.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={projection.defaultEngine === engine.id}
                  disabled={!engine.available}
                  onClick={() => openTarget({ engine: engine.id })}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1 text-left hover:bg-sky-500/10 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span className="truncate">
                    {engine.label}
                    {!engine.available ? " (未就绪)" : ""}
                  </span>
                  {projection.defaultEngine === engine.id ? <span className="text-sky-600">✓</span> : null}
                </button>
              ))}
            </div>
          ) : null}

          <div className="mt-1 border-t border-black/5 pt-1 dark:border-white/10">
            <button
              type="button"
              role="menuitem"
              onClick={() => handleToggleCollapse(true)}
              className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <span>收起玩伴</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
