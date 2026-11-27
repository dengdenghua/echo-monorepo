/** Sprite clips and mood helpers for the v5 Echo 小怪兽 (`echo-imp`) desktop pet. */

export type CompanionMood =
  | "idle"
  | "thinking"
  | "working"
  | "waiting"
  | "success"
  | "error"
  | "offline";

export type CompanionClipName =
  | "idle"
  | "think"
  | "work"
  | "wait"
  | "success"
  | "greet";

export interface CompanionClipSpec {
  readonly file: string;
  readonly frames: number;
  readonly columns: number;
  readonly size: number;
  readonly loop: boolean;
  readonly sequence: readonly number[];
}

export const COMPANION_ASSETS_BASE = "/companion-assets";
export const COMPANION_ASSET_VERSION = "5";
export const COMPANION_DROPLET_URL = `${COMPANION_ASSETS_BASE}/droplet.png?v=${COMPANION_ASSET_VERSION}`;

function expandRuns(runs: ReadonlyArray<readonly [number, number]>): number[] {
  const out: number[] = [];
  for (const [tile, count] of runs) {
    for (let i = 0; i < count; i += 1) out.push(tile);
  }
  return out;
}

/** Frame choreography matching v5 `electron/companion-assets/animations.js`. */
export const COMPANION_CLIPS: Record<CompanionClipName, CompanionClipSpec> = {
  idle: {
    file: "idle.webp",
    frames: 96,
    columns: 4,
    size: 320,
    loop: true,
    sequence: expandRuns([
      [0, 14],
      [1, 6],
      [2, 10],
      [0, 8],
      [4, 3],
      [0, 7],
      [3, 10],
      [7, 6],
      [8, 6],
      [9, 8],
      [8, 6],
      [6, 6],
      [0, 6],
    ]),
  },
  think: {
    file: "think.webp",
    frames: 72,
    columns: 3,
    size: 320,
    loop: true,
    sequence: expandRuns([
      [0, 14],
      [1, 8],
      [3, 12],
      [0, 10],
      [4, 12],
      [5, 8],
      [2, 8],
    ]),
  },
  work: {
    file: "work.webp",
    frames: 72,
    columns: 3,
    size: 320,
    loop: true,
    sequence: expandRuns([
      [0, 12],
      [1, 10],
      [2, 12],
      [3, 12],
      [4, 12],
      [2, 8],
      [5, 6],
    ]),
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
    sequence: expandRuns([
      [0, 6],
      [1, 6],
      [2, 10],
      [3, 8],
      [4, 10],
      [5, 8],
    ]),
  },
  greet: {
    file: "idle.webp",
    frames: 48,
    columns: 4,
    size: 320,
    loop: false,
    sequence: expandRuns([
      [0, 4],
      [7, 5],
      [8, 6],
      [9, 8],
      [10, 6],
      [9, 7],
      [7, 6],
      [0, 6],
    ]),
  },
};

export function clipForMood(mood: CompanionMood): CompanionClipName {
  if (mood === "thinking") return "think";
  if (mood === "working") return "work";
  if (mood === "waiting") return "wait";
  if (mood === "success") return "success";
  return "idle";
}

export function moodForStatus(status: string, phase?: string): CompanionMood {
  if (status === "running" && phase === "thinking") return "thinking";
  if (["running", "verifying", "repairing"].includes(status)) return "working";
  if (status === "pending" || status === "thinking") return "thinking";
  if (["paused", "waiting_approval", "waiting"].includes(status)) {
    return "waiting";
  }
  if (status === "completed" || status === "success") return "success";
  if (status === "failed" || status === "error") return "error";
  if (["offline", "disconnected", "signed_out"].includes(status)) {
    return "offline";
  }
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

export function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
