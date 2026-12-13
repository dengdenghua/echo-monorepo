import type { DragEvent as ReactDragEvent } from "react";
import {
  COMPANION_HIDDEN_KEY,
  COMPANION_POS_KEY,
  COMPANION_TV_POS_KEY,
} from "./companion-preferences";

export type CompanionMood =
  | "idle"
  | "thinking"
  | "working"
  | "waiting"
  | "success"
  | "error"
  | "offline";

export interface CompanionRoleItem {
  id: string;
  name: string;
  defaultEngine?: string;
}

export interface CompanionEngineItem {
  id: string;
  label: string;
  available: boolean;
}

export interface CompanionProjection {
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

export interface ClipSpec {
  file: string;
  frames: number;
  columns: number;
  size: number;
  loop: boolean;
  sequence: number[];
}

export interface CompanionPortalTargetOption {
  targetId: string;
  label: string;
}

export const ENGINE_LABELS: Record<string, string> = {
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

export const VALID_ENGINES = new Set([
  "auto",
  "echo",
  "codex",
  "opencode",
  "codebuddy",
  "dsh",
  "gemini",
]);
export const ACTIVE_STATUSES = new Set([
  "pending",
  "running",
  "verifying",
  "repairing",
  "waiting_approval",
  "paused",
]);

export const STATUS_LABELS: Record<string, string> = {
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

export const HIDDEN_ROUTES = ["/login", "/register", "/about", "/terms", "/privacy", "/share/"];
export const POS_STORAGE_KEY = COMPANION_POS_KEY;
export const TV_POS_STORAGE_KEY = COMPANION_TV_POS_KEY;
export const HIDDEN_STORAGE_KEY = COMPANION_HIDDEN_KEY;
export const PET_WIDTH = 136;
export const PET_HEIGHT = 152;

export const PORTAL_KEYFRAMES_CSS = `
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

export function expandRuns(runs: ReadonlyArray<readonly [number, number]>): number[] {
  const out: number[] = [];
  for (const [tile, count] of runs) {
    for (let i = 0; i < count; i += 1) out.push(tile);
  }
  return out;
}

export const CLIPS: Record<string, ClipSpec> = {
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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function formatEngineTag(engine: string): string {
  const key = engine.trim().toLowerCase();
  return ENGINE_LABELS[key] ?? (key ? engine.trim().slice(0, 20) : "");
}

export function readScope(): string {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem("echo_user") || "{}");
    if (isRecord(parsed)) {
      return String(parsed.actor_id || parsed.user_id || "local");
    }
  } catch {
    /* ignore */
  }
  return "local";
}

export function readAuthHeaders(): Record<string, string> {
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

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function positionKeyForPath(pathname: string): string {
  return pathname.startsWith("/tv") ? TV_POS_STORAGE_KEY : POS_STORAGE_KEY;
}

export function computeTvDockLimitY(_vh: number, baseMaxY: number): number {
  if (typeof document === "undefined") return baseMaxY;
  const launcher = document.querySelector<HTMLElement>(".tv-launcher");
  if (!launcher || launcher.closest("[hidden]")) return baseMaxY;
  const rect = launcher.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || rect.top <= 120) return baseMaxY;
  const dockSafeY = Math.round(rect.top - PET_HEIGHT - 20);
  return Math.max(44, Math.min(baseMaxY, dockSafeY));
}

export function clampPosition(x: number, y: number, pathname = ""): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const isTv = pathname.startsWith("/tv");
  const isDesktop = pathname.startsWith("/desktop");
  const bottomClearance = isTv ? Math.max(260, Math.round(vh * 0.4)) : isDesktop ? 88 : 12;
  const rawMaxY = Math.max(44, vh - PET_HEIGHT - bottomClearance);
  const maxY = isTv ? computeTvDockLimitY(vh, rawMaxY) : rawMaxY;
  const maxX = Math.max(8, vw - PET_WIDTH - 12);
  return {
    x: Math.round(Math.max(8, Math.min(x, maxX))),
    y: Math.round(Math.max(44, Math.min(y, maxY))),
  };
}

export function defaultPosition(pathname = ""): { x: number; y: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const isTv = pathname.startsWith("/tv");
  const isDesktop = pathname.startsWith("/desktop");
  const bottomOffset = isTv
    ? Math.max(412, Math.round(vh * 0.4) + PET_HEIGHT)
    : isDesktop
      ? 248
      : PET_HEIGHT + 12;
  return clampPosition(vw - (isTv || isDesktop ? 156 : 124), vh - bottomOffset, pathname);
}

export function loadSavedPosition(pathname = ""): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(positionKeyForPath(pathname));
    if (!raw) return defaultPosition(pathname);
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && typeof parsed.x === "number" && typeof parsed.y === "number") {
      return clampPosition(parsed.x, parsed.y, pathname);
    }
  } catch {
    /* ignore */
  }
  return defaultPosition(pathname);
}

export function isElectronShell(): boolean {
  if (typeof window === "undefined") return false;
  if (Reflect.get(window, "__ECHO_DESKTOP__") === true) return true;
  const echoObj = Reflect.get(window, "echo");
  return isRecord(echoObj) && Boolean(echoObj.desktopCompanion);
}

export function moodForStatus(status: string, phase?: string): CompanionMood {
  if (status === "running" && phase === "thinking") return "thinking";
  if (["running", "verifying", "repairing"].includes(status)) return "working";
  if (status === "pending") return "thinking";
  if (["paused", "waiting_approval"].includes(status)) return "waiting";
  if (status === "completed") return "success";
  if (status === "failed") return "error";
  if (["offline", "disconnected", "signed_out"].includes(status)) return "offline";
  return "idle";
}

export function moodIndicatorColor(mood: CompanionMood): string {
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

export function hasPetDraggedPayload(dt: ReactDragEvent["dataTransfer"] | null | undefined): boolean {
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
}
