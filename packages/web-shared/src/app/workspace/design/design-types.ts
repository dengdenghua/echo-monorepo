import type {
  CSSProperties,
} from "react";
import {
  categoricalSlotAt,
  categoricalVar,
} from "@/lib/categorical-palette";
import type {
  DesignCanvasDocument,
  DesignNodeKind,
  DesignStageStatus,
} from "./canvas-model";
import type {
  DesignSection,
} from "./design-catalog";

export type ToolMode = "select" | "hand";
export type EmbeddedSurface = "director" | "editor" | "comfyui" | null;

export const COMFY_WORKFLOW_COVERS = [
  "/images/browser-wallpapers/aurora-lab.png",
  "/images/browser-wallpapers/sky-studio.png",
  "/images/browser-wallpapers/forest-calm.png",
  "/images/browser-wallpapers/ember-dusk.png",
  "/images/browser-wallpapers/mist-glass.png",
  "/images/browser-wallpapers/focus-nocturne.png",
  "/images/browser-wallpapers/clear-productivity.png",
] as const;
export const CANVAS_VIEW_STORAGE_KEY = "echo.design.canvas-view.v1";
export const WORKSPACE_LAYOUT_STORAGE_KEY = "echo.design.workspace-layout.v1";

export function workspaceHostOrigin(): string {
  const requested = new URLSearchParams(window.location.search).get(
    "echo_host_origin",
  );
  if (requested) {
    try {
      const parsed = new URL(requested);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      // Fall back to the current origin for a directly mounted workbench.
    }
  }
  return window.location.origin;
}

export function workspaceShellBase(): string {
  return `${workspaceHostOrigin().replace(/\/$/, "")}/`;
}

export type CanvasBackgroundPattern = "dots" | "grid" | "none";
export type CanvasBackgroundTone =
  | "default"
  | "paper"
  | "cool-gray"
  | "warm-gray"
  | "mist-blue"
  | "sage"
  | "lavender"
  | "blush"
  | "sand";

// Each tone has a dark counterpart: an inline light color used to override the
// dark theme, leaving a white canvas under dark toolbars and unreadable hints.
// Snow and Graphite steps, two with a faint signal or core tint; the ids
// predate the ECHO palette and are kept for saved canvas views.
export const CANVAS_BACKGROUND_TONES: Array<{
  id: CanvasBackgroundTone;
  label: string;
  color: string;
  darkColor: string;
}> = [
  { id: "default", label: "默认", color: "#f8f9fa", darkColor: "#101216" },
  { id: "paper", label: "纸白", color: "#ffffff", darkColor: "#0b0c0f" },
  { id: "blush", label: "雾灰", color: "#f2f3f5", darkColor: "#14161b" },
  { id: "cool-gray", label: "冷灰", color: "#eef0f3", darkColor: "#171a1f" },
  { id: "warm-gray", label: "中灰", color: "#e6e9ed", darkColor: "#1c1f25" },
  { id: "lavender", label: "银灰", color: "#dde1e6", darkColor: "#22262c" },
  { id: "sand", label: "石墨", color: "#d3d8de", darkColor: "#292e35" },
  { id: "mist-blue", label: "雾蓝", color: "#eef2f9", darkColor: "#0f1420" },
  { id: "sage", label: "雾青", color: "#ebf4f6", darkColor: "#0c1719" },
];

/** Light and dark tone colors as CSS variables; `dark:` picks between them. */
export function canvasToneStyle(tone: { color: string; darkColor: string }) {
  return {
    "--canvas-tone": tone.color,
    "--canvas-tone-dark": tone.darkColor,
  } as CSSProperties;
}

/** A collaborator's colour: the slot the server gave them on the ramp. */
export function presenceColor(member: CanvasPresenceMember): string {
  return categoricalVar(categoricalSlotAt(member.color_index, member.id));
}
export type CanvasSyncState =
  | "local"
  | "loading"
  | "saving"
  | "saved"
  | "conflict"
  | "error";
export type CanvasServerPayload = {
  revision?: number;
  document?: Record<string, unknown> | null;
  updated_at?: string | null;
};
export type PendingCanvasConflict = {
  revision: number;
  remote: DesignCanvasDocument;
  merged: DesignCanvasDocument;
  conflicts: string[];
};
export type CanvasPresenceMember = {
  id: string;
  client_id: string;
  display_name: string;
  x: number | null;
  y: number | null;
  section: DesignSection;
  color_index?: number;
  updated_at: string;
};
export type ProjectArtifact = {
  id: string;
  name: string;
  category?: string;
  kind?: string;
  path?: string;
  url?: string;
  summary?: string;
  task_id?: string;
  milestone_id?: string;
};
export type DesignLibraryAsset = ProjectArtifact & {
  category: "角色" | "场景" | "风格包" | "道具" | "自定义";
  description?: string;
  tags?: string[];
  filename?: string;
  size?: number;
  created_at?: string;
};

export const NODE_WIDTH = 236;
export const NODE_HEIGHT = 122;
export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 1.8;

// Kinds are told apart by label, not hue: every node shares one neutral chip.
export const KIND_STYLE: Record<DesignNodeKind, { label: string }> = {
  brief: { label: "需求" },
  agent: { label: "角色" },
  skill: { label: "技能" },
  plugin: { label: "插件" },
  frame: { label: "画板" },
  component: { label: "组件" },
  token: { label: "规范" },
  preview: { label: "预览" },
  text: { label: "文本" },
  table: { label: "表格" },
  image: { label: "图片" },
  video: { label: "视频" },
  audio: { label: "音频" },
  file: { label: "文件" },
  placeholder: { label: "生成中" },
  group: { label: "分组" },
  sticker: { label: "贴纸" },
  director: { label: "3D" },
  editor: { label: "剪辑" },
  comfyui: { label: "ComfyUI" },
  output: { label: "交付" },
};

export const STAGE_STATUS_STYLE: Record<
  DesignStageStatus,
  { label: string; dot: string; pill: string }
> = {
  pending: {
    label: "待执行",
    dot: "bg-muted-foreground/50",
    pill: "bg-muted text-foreground/70",
  },
  running: {
    label: "执行中",
    dot: "bg-core animate-pulse",
    pill: "bg-core/10 text-core",
  },
  review: {
    label: "待审核",
    dot: "bg-warning",
    pill: "bg-warning/10 text-warning",
  },
  approved: {
    label: "已通过",
    dot: "bg-core",
    pill: "bg-core/10 text-core",
  },
  failed: {
    label: "失败",
    dot: "bg-breach",
    pill: "bg-breach/10 text-breach",
  },
  skipped: {
    label: "已跳过",
    dot: "bg-muted-foreground/25",
    pill: "bg-muted text-muted-foreground",
  },
};

// A group's colour is the user's own label, so it sits on the categorical
// ramp (AI-45). The stored keys predate the ramp and are kept: purple, the
// default, is graphite; orange shares red's slot and is no longer offered.
export const GROUP_TONES = {
  purple: {
    name: "灰",
    frame: "border-cat-5/50 bg-cat-5/5 text-cat-5",
    swatch: "bg-cat-5",
  },
  cyan: {
    name: "青",
    frame: "border-cat-1/50 bg-cat-1/5 text-cat-1",
    swatch: "bg-cat-1",
  },
  blue: {
    name: "蓝",
    frame: "border-cat-2/50 bg-cat-2/5 text-cat-2",
    swatch: "bg-cat-2",
  },
  red: {
    name: "玫瑰",
    frame: "border-cat-3/50 bg-cat-3/5 text-cat-3",
    swatch: "bg-cat-3",
  },
  yellow: {
    name: "紫",
    frame: "border-cat-4/50 bg-cat-4/5 text-cat-4",
    swatch: "bg-cat-4",
  },
  green: {
    name: "深青",
    frame: "border-cat-6/50 bg-cat-6/5 text-cat-6",
    swatch: "bg-cat-6",
  },
} as const;
export type GroupTone = keyof typeof GROUP_TONES;

export function nextNodeId(kind: DesignNodeKind): string {
  return `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function artifactNodeKind(artifact: ProjectArtifact): DesignNodeKind {
  const marker =
    `${artifact.kind ?? ""} ${artifact.path ?? ""} ${artifact.url ?? ""}`.toLowerCase();
  if (/\.(mp4|mov|webm|mkv)\b|\bvideo\b/.test(marker)) return "video";
  if (/\.(mp3|wav|m4a|aac|flac)\b|\baudio\b/.test(marker)) return "audio";
  if (/\.(png|jpe?g|webp|gif|svg)\b|\bimage\b/.test(marker)) return "image";
  if (/\.(csv|xlsx?|ods)\b|\btable\b/.test(marker)) return "table";
  return "file";
}
