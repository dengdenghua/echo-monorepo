import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { companionActivitySnapshot } from "@/core/realtime/companion-activity";
import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";
import {
  COMPANION_HIDDEN_KEY,
  COMPANION_POS_KEY,
  COMPANION_OVERLAY_EVENT,
  COMPANION_PREFS_EVENT,
  readCompanionOverlayActive,
  COMPANION_TV_POS_KEY,
  type CompanionPrefsDetail,
  emitCompanionPrefsChange,
} from "./companion-preferences";
import {
  COMPANION_FILE_DROP_EVENT,
  clearCompanionFiles,
  enqueueCompanionFiles,
  peekCompanionFiles,
  subscribeCompanionFiles,
  type CompanionFileDropDetail,
} from "./companion-file-queue";
import {
  COMPANION_PORTAL_CHANNEL,
  COMPANION_PORTAL_HOST_CLOSED_EVENT,
  findPortalDropTarget,
  isCompanionPortalMessage,
  isEmbeddedCompanionFrame,
  isTrustedPortalOrigin,
  listPortalTargets,
  postPortalMessage,
  setPortalHoverTarget,
  type CompanionPortalEntryPoint,
  type CompanionPortalPhase,
  type CompanionPortalRemote,
} from "./companion-portal";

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
const POS_STORAGE_KEY = COMPANION_POS_KEY;
const TV_POS_STORAGE_KEY = COMPANION_TV_POS_KEY;
const HIDDEN_STORAGE_KEY = COMPANION_HIDDEN_KEY;
const PET_WIDTH = 136;
const PET_HEIGHT = 152;

const PORTAL_KEYFRAMES_CSS = `
@keyframes echo-portal-spin {
  0% { transform: rotate(0deg) scale(0.96); }
  50% { transform: rotate(180deg) scale(1.06); }
  100% { transform: rotate(360deg) scale(0.96); }
}
@keyframes echo-portal-ripple {
  0% { transform: scale(0.75); opacity: 0.9; }
  70% { transform: scale(1.22); opacity: 0.35; }
  100% { transform: scale(1.36); opacity: 0; }
}
@keyframes echo-portal-out {
  0% { transform: translateY(0) scale(1) rotate(0deg); opacity: 1; }
  35% { transform: translateY(6px) scale(1.06, 0.88) rotate(-4deg); opacity: 1; }
  100% { transform: translateY(22px) scale(0.18) rotate(24deg); opacity: 0; }
}
@keyframes echo-portal-in {
  0% { transform: translateY(26px) scale(0.24) rotate(-18deg); opacity: 0; }
  52% { transform: translateY(-10px) scale(1.06) rotate(4deg); opacity: 1; }
  78% { transform: translateY(2px) scale(0.97) rotate(-1deg); opacity: 1; }
  100% { transform: translateY(0) scale(1) rotate(0deg); opacity: 1; }
}
@keyframes echo-portal-orb-pulse {
  0%, 100% { box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.38), 0 6px 20px rgba(14, 116, 144, 0.25); }
  50% { box-shadow: 0 0 0 2px rgba(245, 196, 81, 0.55), 0 8px 26px rgba(34, 211, 238, 0.38); }
}
.echo-companion-portal-out {
  animation: echo-portal-out 260ms cubic-bezier(0.5, 0, 0.75, 0.5) forwards;
}
.echo-companion-portal-in {
  animation: echo-portal-in 480ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.echo-companion-portal-ring {
  background: conic-gradient(from 0deg, rgba(56, 189, 248, 0.92), rgba(251, 191, 36, 0.9), rgba(45, 212, 191, 0.95), rgba(56, 189, 248, 0.92));
  animation: echo-portal-spin 1.1s linear infinite;
}
.echo-companion-portal-ripple {
  animation: echo-portal-ripple 0.9s ease-out infinite;
}
.echo-companion-portal-orb {
  animation: echo-portal-orb-pulse 2.2s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .echo-companion-portal-out,
  .echo-companion-portal-in,
  .echo-companion-portal-ring,
  .echo-companion-portal-ripple,
  .echo-companion-portal-orb {
    animation: none !important;
  }
}
`;

function expandRuns(runs: ReadonlyArray<readonly [number, number]>): number[] {
  const out: number[] = [];
  for (const [tile, count] of runs) {
    for (let i = 0; i < count; i += 1) out.push(tile);
  }
  return out;
}

const CLIPS: Record<string, ClipSpec> = {
  idle: {
    file: "idle.webp",
    frames: 96,
    columns: 4,
    size: 320,
    loop: true,
    sequence: expandRuns([
      [0, 14], [1, 6], [2, 10], [0, 8], [4, 3], [0, 7],
      [3, 10], [7, 6], [8, 6], [9, 8], [8, 6], [6, 6], [0, 6],
    ]),
  },
  think: {
    file: "think.webp",
    frames: 72,
    columns: 3,
    size: 320,
    loop: true,
    sequence: expandRuns([[0, 14], [1, 8], [3, 12], [0, 10], [4, 12], [5, 8], [2, 8]]),
  },
  work: {
    file: "work.webp",
    frames: 72,
    columns: 3,
    size: 320,
    loop: true,
    sequence: expandRuns([[0, 12], [1, 10], [2, 12], [3, 12], [4, 12], [2, 8], [5, 6]]),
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
    sequence: expandRuns([[0, 6], [1, 6], [2, 10], [3, 8], [4, 10], [5, 8]]),
  },
  greet: {
    file: "idle.webp",
    frames: 48,
    columns: 4,
    size: 320,
    loop: false,
    sequence: expandRuns([[0, 4], [7, 5], [8, 6], [9, 8], [10, 6], [9, 7], [7, 6], [0, 6]]),
  },
  portal_in: {
    file: "idle.webp",
    frames: 16,
    columns: 4,
    size: 320,
    loop: false,
    sequence: expandRuns([[12, 8], [11, 8]]),
  },
  portal_out: {
    file: "idle.webp",
    frames: 28,
    columns: 4,
    size: 320,
    loop: false,
    sequence: expandRuns([[11, 6], [8, 6], [9, 8], [7, 4], [0, 4]]),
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

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function positionKeyForPath(pathname: string): string {
  return pathname.startsWith("/tv") ? TV_POS_STORAGE_KEY : POS_STORAGE_KEY;
}

function computeTvDockLimitY(vh: number, baseMaxY: number): number {
  if (typeof document === "undefined") return baseMaxY;
  const launcher = document.querySelector<HTMLElement>(".tv-launcher");
  if (!launcher || launcher.closest("[hidden]")) return baseMaxY;
  const rect = launcher.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || rect.top <= 120) return baseMaxY;
  const dockSafeY = Math.round(rect.top - PET_HEIGHT - 20);
  return Math.max(44, Math.min(baseMaxY, dockSafeY));
}

function clampPosition(x: number, y: number, pathname = ""): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const isTv = pathname.startsWith("/tv");
  const bottomClearance = isTv ? Math.max(260, Math.round(vh * 0.4)) : 88;
  const rawMaxY = Math.max(44, vh - PET_HEIGHT - bottomClearance);
  const maxY = isTv ? computeTvDockLimitY(vh, rawMaxY) : rawMaxY;
  const maxX = Math.max(8, vw - PET_WIDTH - 12);
  return {
    x: Math.round(Math.max(8, Math.min(x, maxX))),
    y: Math.round(Math.max(44, Math.min(y, maxY))),
  };
}

function defaultPosition(pathname = ""): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const isTv = pathname.startsWith("/tv");
  const bottomOffset = isTv ? Math.max(412, Math.round(vh * 0.4) + PET_HEIGHT) : 248;
  return clampPosition(vw - 156, vh - bottomOffset, pathname);
}

function loadSavedPosition(pathname = ""): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(positionKeyForPath(pathname));
    if (!raw) return defaultPosition(pathname);
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return clampPosition(parsed.x, parsed.y, pathname);
    }
  } catch {
    /* ignore */
  }
  return defaultPosition(pathname);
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

  const embeddedFrame = useMemo(
    () => isEmbeddedCompanionFrame(location.search, typeof window !== "undefined" ? window.location.hash : ""),
    [location.search, location.pathname],
  );

  const shouldSuppress =
    isElectronShell() ||
    (import.meta.env.MODE === "test" && !forceVisible) ||
    (!forceVisible && location.pathname.startsWith("/workspace/realtime")) ||
    location.pathname === "/" ||
    HIDDEN_ROUTES.some((prefix) => location.pathname.startsWith(prefix));

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDDEN_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [ownsPresence, setOwnsPresence] = useState<boolean>(() => !embeddedFrame);
  const [portalPhase, setPortalPhase] = useState<CompanionPortalPhase>("idle");
  const [portalRemote, setPortalRemote] = useState<CompanionPortalRemote | null>(null);
  const [hoverTargetLabel, setHoverTargetLabel] = useState<string>("");
  const [availableTargets, setAvailableTargets] = useState<Array<{ targetId: string; label: string }>>([]);

  const [pos, setPos] = useState<{ x: number; y: number }>(() => loadSavedPosition(location.pathname));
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
  const portalTimersRef = useRef<number[]>([]);
  const portalRemoteRef = useRef<CompanionPortalRemote | null>(portalRemote);
  portalRemoteRef.current = portalRemote;
  const ownsPresenceRef = useRef<boolean>(ownsPresence);
  ownsPresenceRef.current = ownsPresence;
  const returnPosRef = useRef<{ x: number; y: number } | null>(null);
  const transferSeqRef = useRef(0);
  const pendingEmbeddedTargetIdRef = useRef<string>("tv-work-preview");
  const prevRealmRef = useRef<"tv" | "work">(location.pathname.startsWith("/tv") ? "tv" : "work");
  const [fileDropHover, setFileDropHover] = useState(false);
  const fileDragDepthRef = useRef(0);
  const [queuedFiles, setQueuedFiles] = useState<File[]>(() => peekCompanionFiles());

  useEffect(() => {
    setQueuedFiles(peekCompanionFiles());
    return subscribeCompanionFiles(setQueuedFiles);
  }, []);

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

  const clearPortalTimers = useCallback(() => {
    for (const id of portalTimersRef.current) {
      window.clearTimeout(id);
    }
    portalTimersRef.current = [];
  }, []);

  const schedulePortalTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    portalTimersRef.current.push(id);
    return id;
  }, []);

  useEffect(() => {
    return () => {
      clearPortalTimers();
      setPortalHoverTarget(null);
    };
  }, [clearPortalTimers]);

  // Ensure embedded iframes start dormant while top-level mounts own presence by default
  useEffect(() => {
    if (embeddedFrame) {
      setOwnsPresence(false);
      setPortalRemote(null);
    } else {
      setOwnsPresence(true);
    }
  }, [embeddedFrame]);

  // Sync visibility and position resets triggered from Settings or other tabs
  useEffect(() => {
    if (embeddedFrame) return;
    const onPrefsChange = (event: Event) => {
      const detail = (event as CustomEvent<CompanionPrefsDetail>).detail;
      if (!detail) return;
      if (detail.action === "visibility") {
        setMenuOpen(false);
        setPortalHoverTarget(null);
        setHoverTargetLabel("");
        if (!detail.visible) setPortalRemote(null);
        setCollapsed(!detail.visible);
      } else if (detail.action === "reset-position") {
        setMenuOpen(false);
        returnPosRef.current = null;
        setPortalRemote(null);
        setPos(defaultPosition(location.pathname));
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === HIDDEN_STORAGE_KEY) {
        const nextCollapsed = event.newValue === "1";
        if (nextCollapsed) setPortalRemote(null);
        setCollapsed(nextCollapsed);
      } else if (
        (event.key === POS_STORAGE_KEY || event.key === TV_POS_STORAGE_KEY) &&
        event.newValue === null
      ) {
        setPos(defaultPosition(location.pathname));
      }
    };
    window.addEventListener(COMPANION_PREFS_EVENT, onPrefsChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(COMPANION_PREFS_EVENT, onPrefsChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [embeddedFrame, location.pathname]);

  // Re-clamp when TV launcher dock appears/moves/resizes or viewport resizes
  useEffect(() => {
    if (shouldSuppress) return;
    const syncBounds = () => {
      setPos((prev) => {
        const next = clampPosition(prev.x, prev.y, location.pathname);
        return next.x === prev.x && next.y === prev.y ? prev : next;
      });
    };
    let syncRaf: number | null = null;
    const scheduleSync = () => {
      if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
        syncBounds();
        return;
      }
      if (syncRaf !== null) return;
      syncRaf = window.requestAnimationFrame(() => {
        syncRaf = null;
        syncBounds();
      });
    };
    syncBounds();
    window.addEventListener("resize", scheduleSync);

    const isTvOuter = location.pathname.startsWith("/tv") && !embeddedFrame && typeof document !== "undefined";
    let resizeObs: ResizeObserver | null = null;
    let attrObs: MutationObserver | null = null;
    let mutObs: MutationObserver | null = null;
    const attachLauncherObserver = () => {
      const launcher = document.querySelector<HTMLElement>(".tv-launcher");
      if (!launcher) return false;
      syncBounds();
      if (typeof ResizeObserver !== "undefined") {
        resizeObs = new ResizeObserver(scheduleSync);
        resizeObs.observe(launcher);
      }
      const tvHome = launcher.closest<HTMLElement>(".tv-home");
      if (tvHome && typeof MutationObserver !== "undefined") {
        attrObs = new MutationObserver(scheduleSync);
        attrObs.observe(tvHome, {
          attributes: true,
          attributeFilter: ["data-ambient", "data-preview-expanded"],
        });
      }
      return true;
    };

    if (isTvOuter) {
      window.addEventListener("scroll", scheduleSync, { capture: true, passive: true });
      window.addEventListener("transitionend", scheduleSync, { capture: true, passive: true });
      if (!attachLauncherObserver() && typeof MutationObserver !== "undefined" && document.body) {
        mutObs = new MutationObserver(() => {
          if (attachLauncherObserver()) {
            mutObs?.disconnect();
            mutObs = null;
          }
        });
        mutObs.observe(document.body, { childList: true, subtree: true });
      }
    }

    return () => {
      if (syncRaf !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(syncRaf);
        syncRaf = null;
      }
      window.removeEventListener("resize", scheduleSync);
      if (isTvOuter) {
        window.removeEventListener("scroll", scheduleSync, { capture: true });
        window.removeEventListener("transitionend", scheduleSync, { capture: true });
      }
      resizeObs?.disconnect();
      attrObs?.disconnect();
      mutObs?.disconnect();
    };
  }, [shouldSuppress, location.pathname, embeddedFrame]);

  const triggerArrivalPhase = useCallback(
    (pathname: string, nextPos?: { x: number; y: number }) => {
      if (nextPos) setPos(clampPosition(nextPos.x, nextPos.y, pathname));
      setPortalPhase("portal-in");
      oneShotRef.current = { clip: "portal_out", since: performance.now() };
      const inMs = prefersReducedMotion() ? 40 : 480;
      schedulePortalTimer(() => {
        setPortalPhase("idle");
      }, inMs);
    },
    [schedulePortalTimer],
  );

  // Realm crossing animation when navigating between TV mode (/tv) and Work mode (/desktop, /workspace)
  useEffect(() => {
    const nextRealm: "tv" | "work" = location.pathname.startsWith("/tv") ? "tv" : "work";
    if (nextRealm === prevRealmRef.current) return;
    prevRealmRef.current = nextRealm;

    if (embeddedFrame || shouldSuppress || collapsed) {
      setPos(loadSavedPosition(location.pathname));
      return;
    }

    clearPortalTimers();
    const wasInsideWorkPreview = portalRemoteRef.current !== null;
    if (wasInsideWorkPreview) {
      setPortalRemote(null);
      if (nextRealm === "work") {
        // User already dropped pet into Work Mode preview, then opened Work Mode: emerge smoothly!
        triggerArrivalPhase(location.pathname, loadSavedPosition(location.pathname));
        return;
      }
    }

    setPortalPhase("portal-out");
    oneShotRef.current = { clip: "portal_in", since: performance.now() };
    const outMs = prefersReducedMotion() ? 40 : 220;
    schedulePortalTimer(() => {
      triggerArrivalPhase(location.pathname, loadSavedPosition(location.pathname));
    }, outMs);
  }, [
    location.pathname,
    embeddedFrame,
    shouldSuppress,
    collapsed,
    clearPortalTimers,
    schedulePortalTimer,
    triggerArrivalPhase,
  ]);

  const enterPortalTarget = useCallback(
    (targetId: string, entryPoint?: CompanionPortalEntryPoint) => {
      if (embeddedFrame || portalPhase === "portal-out") return;
      const target = listPortalTargets().find((t) => t.targetId === targetId);
      if (!target) return;

      clearPortalTimers();
      setMenuOpen(false);
      setPortalHoverTarget(null);
      setHoverTargetLabel("");

      const restoreSpot = returnPosRef.current ?? pos;
      returnPosRef.current = restoreSpot;

      setPortalPhase("portal-out");
      oneShotRef.current = { clip: "portal_in", since: performance.now() };
      const outMs = prefersReducedMotion() ? 40 : 240;
      const transferId = `portal-${Date.now()}-${++transferSeqRef.current}`;

      schedulePortalTimer(() => {
        setPortalPhase("idle");
        setPortalRemote({ targetId: target.targetId, label: target.label });
        if (returnPosRef.current) {
          setPos(clampPosition(returnPosRef.current.x, returnPosRef.current.y, location.pathname));
          returnPosRef.current = null;
        }
        postPortalMessage(target.frame.contentWindow, {
          channel: COMPANION_PORTAL_CHANNEL,
          type: "portal:enter",
          targetId: target.targetId,
          transferId,
          entryPoint: entryPoint ?? { nx: 0.82, ny: 0.72 },
          mood: projection.mood,
          label: projection.label,
        });
      }, outMs);
    },
    [
      embeddedFrame,
      portalPhase,
      clearPortalTimers,
      pos,
      location.pathname,
      schedulePortalTimer,
      projection.mood,
      projection.label,
    ],
  );

  const recallFromPortal = useCallback(
    (immediate = false) => {
      const currentRemote = portalRemoteRef.current;
      if (!currentRemote || embeddedFrame) return;

      const completeRecall = () => {
        clearPortalTimers();
        setPortalRemote(null);
        triggerArrivalPhase(location.pathname);
      };

      if (immediate) {
        completeRecall();
        return;
      }

      const target = listPortalTargets().find((t) => t.targetId === currentRemote.targetId);
      if (!target) {
        completeRecall();
        return;
      }

      const transferId = `recall-${Date.now()}-${++transferSeqRef.current}`;
      postPortalMessage(target.frame.contentWindow, {
        channel: COMPANION_PORTAL_CHANNEL,
        type: "portal:recall",
        targetId: currentRemote.targetId,
        transferId,
      });
      schedulePortalTimer(completeRecall, prefersReducedMotion() ? 60 : 340);
    },
    [embeddedFrame, clearPortalTimers, triggerArrivalPhase, location.pathname, schedulePortalTimer],
  );

  const exitEmbeddedPortal = useCallback(
    (targetId?: string, transferId?: string) => {
      if (!embeddedFrame || !ownsPresenceRef.current) return;
      clearPortalTimers();
      setMenuOpen(false);
      setPortalPhase("portal-out");
      oneShotRef.current = { clip: "portal_in", since: performance.now() };
      const outMs = prefersReducedMotion() ? 40 : 220;
      const resolvedTargetId = targetId || pendingEmbeddedTargetIdRef.current || "tv-work-preview";
      const resolvedTransferId = transferId || `exit-${Date.now()}-${++transferSeqRef.current}`;

      schedulePortalTimer(() => {
        setOwnsPresence(false);
        setPortalPhase("idle");
        postPortalMessage(window.parent, {
          channel: COMPANION_PORTAL_CHANNEL,
          type: "portal:exited",
          targetId: resolvedTargetId,
          transferId: resolvedTransferId,
        });
      }, outMs);
    },
    [embeddedFrame, clearPortalTimers, schedulePortalTimer],
  );

  // Cross-frame postMessage & host-closed event bridge
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isTrustedPortalOrigin(event.origin)) return;
      if (!isCompanionPortalMessage(event.data)) return;
      const msg = event.data;

      if (embeddedFrame) {
        if (msg.type === "portal:enter") {
          clearPortalTimers();
          pendingEmbeddedTargetIdRef.current = msg.targetId;
          const vw = window.innerWidth || 1280;
          const vh = window.innerHeight || 720;
          const nx = msg.entryPoint?.nx ?? 0.82;
          const ny = msg.entryPoint?.ny ?? 0.72;
          const landingPos = clampPosition(
            vw * nx - PET_WIDTH / 2,
            vh * ny - PET_HEIGHT / 2,
            location.pathname,
          );
          setPos(landingPos);
          setOwnsPresence(true);
          triggerArrivalPhase(location.pathname, landingPos);
          postPortalMessage(window.parent, {
            channel: COMPANION_PORTAL_CHANNEL,
            type: "portal:entered",
            targetId: msg.targetId,
            transferId: msg.transferId,
          });
        } else if (msg.type === "portal:recall") {
          exitEmbeddedPortal(msg.targetId, msg.transferId);
        }
        return;
      }

      if (msg.type === "portal:exited" && portalRemoteRef.current?.targetId === msg.targetId) {
        clearPortalTimers();
        setPortalRemote(null);
        triggerArrivalPhase(location.pathname);
      }
    };

    const onHostClosed = (event: Event) => {
      if (embeddedFrame) return;
      const detail = (event as CustomEvent<{ targetId?: string }>).detail;
      const currentRemote = portalRemoteRef.current;
      if (!currentRemote) return;
      if (!detail?.targetId || detail.targetId === currentRemote.targetId) {
        recallFromPortal(true);
      }
    };

    window.addEventListener("message", onMessage);
    window.addEventListener(COMPANION_PORTAL_HOST_CLOSED_EVENT, onHostClosed);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener(COMPANION_PORTAL_HOST_CLOSED_EVENT, onHostClosed);
    };
  }, [embeddedFrame, location.pathname, clearPortalTimers, triggerArrivalPhase, exitEmbeddedPortal, recallFromPortal]);

  // Safety watcher: if target host disappears/hides while companion is remotely docked, recall automatically
  useEffect(() => {
    if (embeddedFrame || !portalRemote) return;
    const timer = window.setInterval(() => {
      const stillVisible = listPortalTargets().some((t) => t.targetId === portalRemote.targetId);
      if (!stillVisible) {
        recallFromPortal(true);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [embeddedFrame, portalRemote, recallFromPortal]);

  const effectiveActive = !shouldSuppress && !collapsed && ownsPresence && !portalRemote;

  // Track fullscreen / TV overlay / TV video player suppression
  useEffect(() => {
    if (shouldSuppress || !ownsPresence) return;
    const check = () => {
      const isTvOuter = location.pathname.startsWith("/tv") && !embeddedFrame;
      const tvOverlayOpen =
        isTvOuter && document.documentElement.dataset.tvOverlayOpen === "1";
      setFullscreenQuiet(
        Boolean(
          document.fullscreenElement ||
            document.querySelector(".tv-player") ||
            tvOverlayOpen,
        ),
      );
    };
    check();
    document.addEventListener("fullscreenchange", check);
    window.addEventListener("echo:tv-overlay-change", check);
    return () => {
      document.removeEventListener("fullscreenchange", check);
      window.removeEventListener("echo:tv-overlay-change", check);
    };
  }, [shouldSuppress, ownsPresence, location.pathname, embeddedFrame]);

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

  useEffect(() => {
    if (!menuOpen || embeddedFrame) {
      setAvailableTargets([]);
      return;
    }
    setAvailableTargets(listPortalTargets().map(({ targetId, label }) => ({ targetId, label })));
  }, [menuOpen, embeddedFrame]);

  // Poll tasks, continuity snapshot & synced catalog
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
        const t = (entry.task_run && typeof entry.task_run === "object" ? entry.task_run : entry) as Record<
          string,
          unknown
        >;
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

  // Sprite sheet animator (gracefully keeps droplet.png visible under reduced-motion or jsdom)
  useEffect(() => {
    if (!effectiveActive || fullscreenQuiet) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d", { alpha: true });
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    if (prefersReducedMotion()) {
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
  }, [effectiveActive, fullscreenQuiet, projection.mood]);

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
    setPortalHoverTarget(null);
    setHoverTargetLabel("");
    if (nextCollapsed) {
      setPortalRemote(null);
    }
    setCollapsed(nextCollapsed);
    try {
      if (nextCollapsed) localStorage.setItem(HIDDEN_STORAGE_KEY, "1");
      else localStorage.removeItem(HIDDEN_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    emitCompanionPrefsChange({ action: "visibility", visible: !nextCollapsed });
  }, []);

  if (shouldSuppress || fullscreenQuiet || !ownsPresence) return null;

  if (collapsed) {
    return (
      <button
        type="button"
        data-testid="web-companion-wake"
        onClick={() => handleToggleCollapse(false)}
        className="fixed bottom-4 right-4 z-[90] flex items-center gap-1.5 rounded-full border border-white/60 bg-white/85 px-3 py-1.5 text-xs font-medium text-[#273942] shadow-lg backdrop-blur-md transition hover:scale-105 dark:border-white/15 dark:bg-slate-900/85 dark:text-slate-100"
        title={`唤醒 ${brand} 小怪兽`}
      >
        <img src="./companion-assets/droplet.png" alt="" className="h-4 w-4 object-contain" />
        <span>唤醒小怪兽</span>
      </button>
    );
  }

  if (portalRemote) {
    const orbPos = clampPosition(pos.x, pos.y, location.pathname);
    return (
      <>
        <style>{PORTAL_KEYFRAMES_CSS}</style>
        <button
          type="button"
          data-testid="web-companion-portal-orb"
          data-portal-target={portalRemote.targetId}
          style={{ left: `${orbPos.x + 12}px`, top: `${orbPos.y + 84}px` }}
          onClick={() => recallFromPortal(false)}
          title={`小怪兽已穿入「${portalRemote.label}」，点击穿门召回`}
          aria-label={`召回小怪兽，当前在${portalRemote.label}中`}
          className="echo-companion-portal-orb fixed z-[90] flex items-center gap-2 rounded-full border border-cyan-200/80 bg-[#0d2636]/78 px-3 py-1.5 text-xs font-medium text-cyan-50 backdrop-blur-md transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
        >
          <span className="relative flex h-4 w-4 items-center justify-center">
            <span className="echo-companion-portal-ring absolute inset-0 rounded-full opacity-90" />
            <span className="relative h-2 w-2 rounded-full bg-amber-100 shadow-[0_0_6px_#fde68a]" />
          </span>
          <span>召回小怪兽</span>
        </button>
      </>
    );
  }

  const portalActive = portalPhase !== "idle" || Boolean(hoverTargetLabel);
  const isTvRoute = location.pathname.startsWith("/tv");
  const mascotZClass =
    dragging || portalActive || menuOpen
      ? "z-[95]"
      : isTvRoute
        ? "z-[90]"
        : "z-[35]";
  const mascotAnimClass =
    portalPhase === "portal-out"
      ? "echo-companion-portal-out"
      : portalPhase === "portal-in"
        ? "echo-companion-portal-in"
        : "";

  const hasPetDraggedPayload = (dt: DataTransfer | null | undefined): boolean => {
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    if (dt.types && dt.types.length > 0) {
      return (
        Array.from(dt.types).includes("Files") ||
        Array.from(dt.types).includes("text/uri-list") ||
        Array.from(dt.types).includes("text/plain")
      );
    }
    return false;
  };

  const handlePetDragEnter = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasPetDraggedPayload(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    fileDragDepthRef.current += 1;
    setFileDropHover(true);
  };

  const handlePetDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasPetDraggedPayload(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (!fileDropHover) setFileDropHover(true);
  };

  const handlePetDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!fileDropHover && !hasPetDraggedPayload(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
    const next = e.relatedTarget as Node | null;
    if (fileDragDepthRef.current === 0 || (next && !e.currentTarget.contains(next))) {
      fileDragDepthRef.current = 0;
      setFileDropHover(false);
    }
  };

  const handlePetDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    const dropped = Array.from(e.dataTransfer?.files ?? []);
    const getData =
      typeof e.dataTransfer?.getData === "function"
        ? (type: string) => e.dataTransfer!.getData(type)
        : () => "";
    const droppedText = (
      getData("text/uri-list") ||
      getData("text/plain") ||
      ""
    ).trim();
    fileDragDepthRef.current = 0;
    setFileDropHover(false);
    if (dropped.length === 0 && !droppedText) return;
    e.preventDefault();
    e.stopPropagation();
    if (dropped.length > 0) {
      const detail: CompanionFileDropDetail = { files: dropped, claimed: false };
      window.dispatchEvent(
        new CustomEvent<CompanionFileDropDetail>(COMPANION_FILE_DROP_EVENT, {
          detail,
        }),
      );
      if (!detail.claimed) {
        enqueueCompanionFiles(dropped);
      }
      return;
    }
    const textDetail = { text: droppedText.slice(0, 4000), claimed: false };
    window.dispatchEvent(
      new CustomEvent("echo:companion-text-drop", { detail: textDetail }),
    );
    if (!textDetail.claimed) {
      navigate(
        `/workspace/realtime/new?prompt=${encodeURIComponent(textDetail.text.slice(0, 1200))}`,
      );
    }
  };

  return (
    <>
      <style>{PORTAL_KEYFRAMES_CSS}</style>
      <div
        ref={rootRef}
        data-testid="web-companion-pet"
        data-mood={projection.mood}
        data-attention={String(projection.attention)}
        data-portal-state={portalPhase}
        data-embedded={embeddedFrame ? "true" : "false"}
        data-file-drop={fileDropHover ? "true" : undefined}
        style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
        className={`group fixed ${mascotZClass} flex w-[136px] select-none flex-col items-center`}
        onDragEnter={handlePetDragEnter}
        onDragOver={handlePetDragOver}
        onDragLeave={handlePetDragLeave}
        onDrop={handlePetDrop}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuOpen((v) => !v);
        }}
      >
        {queuedFiles.length > 0 ? (
          <div
            data-testid="web-companion-handoff-card"
            className="mb-1.5 flex items-center gap-1.5 rounded-full border border-cyan-300/80 bg-[#0d2636]/92 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-cyan-50 shadow-lg backdrop-blur-md"
          >
            <span>{`已暂存 ${queuedFiles.length} 个文件`}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigate("/desktop");
              }}
              className="rounded-full bg-cyan-400/25 px-2 py-0.5 text-[10px] font-semibold text-cyan-100 transition hover:bg-cyan-400/40"
            >
              带回意图桌面
            </button>
            <button
              type="button"
              aria-label="清空暂存文件"
              onClick={(e) => {
                e.stopPropagation();
                clearCompanionFiles();
              }}
              className="rounded-full px-1 text-[11px] text-cyan-200/80 hover:bg-white/10 hover:text-white"
            >
              ×
            </button>
          </div>
        ) : null}

        {/* Drag-to-portal or Drag-to-feed file target hint */}
        {hoverTargetLabel ? (
          <div
            data-testid="web-companion-portal-hint"
            className="pointer-events-none mb-1 flex items-center gap-1 rounded-full border border-cyan-200/85 bg-[#0e3044]/90 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-cyan-50 shadow-lg backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 shadow-[0_0_6px_#67e8f9]" />
            <span>{`松手穿入${hoverTargetLabel}`}</span>
          </div>
        ) : fileDropHover ? (
          <div
            data-testid="web-companion-file-drop-hint"
            className="pointer-events-none mb-1 flex items-center gap-1 rounded-full border border-cyan-300/85 bg-[#0e3044]/92 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-cyan-50 shadow-[0_6px_18px_rgba(34,211,238,0.35)] backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300 shadow-[0_0_6px_#67e8f9]" />
            <span>松手喂给回芽处理</span>
          </div>
        ) : (
          /* Status Bubble */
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
        )}

        {/* Droplet Mascot Button + Liquid-Glass Portal Ring */}
        <button
          type="button"
          data-testid="web-companion-trigger"
          aria-label={`和 ${brand} 聊聊，${projection.label}${projection.meta ? `，${projection.meta}` : ""}；可拖动移动`}
          title={`${projection.meta ? `${projection.meta} · ` : ""}点击对话 · 拖入预览窗可穿门 · 右键菜单`}
          className={`relative h-[104px] w-[104px] appearance-none border-0 bg-transparent p-0 outline-none focus-visible:drop-shadow-[0_0_4px_#448a9f] ${
            dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          onPointerDown={(e) => {
            if (e.button !== 0 || portalPhase === "portal-out") return;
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
              setPos(clampPosition(d.origX + dx, d.origY + dy, location.pathname));
              if (!embeddedFrame) {
                const match = findPortalDropTarget(e.clientX, e.clientY);
                setPortalHoverTarget(match?.element ?? null);
                setHoverTargetLabel(match ? match.label : "");
              }
            }
          }}
          onPointerUp={(e) => {
            const d = dragRef.current;
            dragRef.current = null;
            setDragging(false);
            if (!d) return;
            if (d.moved) {
              const match = !embeddedFrame ? findPortalDropTarget(e.clientX, e.clientY) : null;
              setPortalHoverTarget(null);
              setHoverTargetLabel("");
              if (match) {
                returnPosRef.current = { x: d.origX, y: d.origY };
                enterPortalTarget(match.targetId, { nx: match.nx, ny: match.ny });
                return;
              }
              const next = clampPosition(
                d.origX + (e.clientX - d.startX),
                d.origY + (e.clientY - d.startY),
                location.pathname,
              );
              setPos(next);
              try {
                localStorage.setItem(positionKeyForPath(location.pathname), JSON.stringify(next));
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
            setPortalHoverTarget(null);
            setHoverTargetLabel("");
          }}
          onClick={(e) => {
            if (e.detail === 0) handlePrimaryClick();
          }}
        >
          {portalActive ? (
            <div
              data-testid="web-companion-portal-vortex"
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 left-1/2 flex h-9 w-[108px] -translate-x-1/2 items-center justify-center [transform:translateX(-50%)_perspective(220px)_rotateX(62deg)]"
            >
              <span className="echo-companion-portal-ripple absolute inset-0 rounded-full border-2 border-cyan-300/75" />
              <span className="echo-companion-portal-ring absolute inset-1 rounded-full opacity-95 blur-[0.5px]" />
              <span className="relative h-[68%] w-[78%] rounded-full bg-[#092738]/85 shadow-[inset_0_0_14px_rgba(103,232,249,0.85)]" />
            </div>
          ) : null}

          <div
            className={`relative h-full w-full transition-transform duration-150 ${mascotAnimClass} ${
              fileDropHover
                ? "scale-110 drop-shadow-[0_0_20px_rgba(34,211,238,0.72)]"
                : ""
            }`}
          >
            <img
              src="./companion-assets/droplet.png"
              alt={`${brand} 小怪兽`}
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
          </div>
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

        {/* Lightweight Action Micro-Card on attention or completed result */}
        {queuedFiles.length === 0 &&
        (projection.attention || projection.mood === "success") &&
        projection.title ? (
          <button
            type="button"
            data-testid="web-companion-action-card"
            onClick={(e) => {
              e.stopPropagation();
              handlePrimaryClick();
            }}
            className={`mt-1 inline-flex max-w-[172px] items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold shadow-sm backdrop-blur-md transition hover:scale-105 ${
              projection.attention
                ? "border-amber-300/85 bg-amber-50/95 text-amber-900"
                : "border-emerald-300/80 bg-emerald-50/95 text-emerald-900"
            }`}
          >
            <span>{projection.attention ? "立即处理" : "查看结果"}</span>
            <span aria-hidden="true">→</span>
          </button>
        ) : null}

        {/* Interactive Companion Organ Quick Pills (Tasks / SuperHub / Intent) */}
        <div
          data-testid="web-companion-organ-bar"
          className={`mt-1 flex items-center gap-1 rounded-full border border-white/75 bg-[#f7fdfd]/92 px-1.5 py-0.5 text-[10px] font-medium text-[#2c4b59] shadow-sm backdrop-blur-md transition-opacity duration-150 ${
            projection.attention || menuOpen
              ? "pointer-events-auto opacity-100"
              : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(
                new CustomEvent("echo:companion-quick-action", {
                  detail: { action: "open-task-space" },
                }),
              );
            }}
            className="rounded-full px-1.5 py-0.5 transition hover:bg-sky-500/15"
          >
            任务
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(new Event("echo:open-edge-superhub"));
            }}
            className="rounded-full px-1.5 py-0.5 transition hover:bg-sky-500/15"
          >
            中转站
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!location.pathname.startsWith("/desktop")) {
                navigate("/desktop");
                return;
              }
              window.dispatchEvent(
                new CustomEvent("echo:companion-quick-action", {
                  detail: { action: "focus-intent" },
                }),
              );
            }}
            className="rounded-full px-1.5 py-0.5 transition hover:bg-sky-500/15"
          >
            意图
          </button>
        </div>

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

            {!embeddedFrame && availableTargets.length > 0 ? (
              <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
                {availableTargets.map((target) => (
                  <button
                    key={target.targetId}
                    type="button"
                    role="menuitem"
                    onClick={() => enterPortalTarget(target.targetId)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300"
                  >
                    <span className="truncate">{`穿越进「${target.label}」`}</span>
                    <span aria-hidden="true">✦</span>
                  </button>
                ))}
              </div>
            ) : null}

            {embeddedFrame ? (
              <div className="my-1 border-t border-black/5 pt-1 dark:border-white/10">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => exitEmbeddedPortal()}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-medium text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300"
                >
                  <span>穿回外层界面</span>
                  <span aria-hidden="true">↩</span>
                </button>
              </div>
            ) : null}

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
    </>
  );
}
