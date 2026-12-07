import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import type { EchoGlassIcon } from "@/core/icons/echo-glass-icons";
import type { TaskTone } from "@/appliance/task-presentation";

export const DESKTOP_MODE_STORAGE_KEY = "echo-desktop-mode";

export function readPersistedDesktopMode(): DesktopMode | null {
  try {
    const saved = readActorScopedStorageValue(DESKTOP_MODE_STORAGE_KEY);
    return saved === "pure" || saved === "workspace" ? saved : null;
  } catch {
    return null;
  }
}

export function persistDesktopMode(mode: DesktopMode) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      actorScopedStorageKey(DESKTOP_MODE_STORAGE_KEY),
      mode,
    );
  } catch {
    // 存储不可用时静默降级为会话内状态
  }
}

export type DesktopMode = "pure" | "workspace";
export type DesktopTheme = "theme-white" | "theme-glass" | "theme-dark";

/** 按真实 Agent 的职能识别轻量视觉类别；未知 Agent 归入通用调研类。 */
export function roomForAgent(
  agentId: string | null | undefined,
): "researcher" | "builder" | "operator" {
  const id = (agentId ?? "").toLowerCase();
  if (/(coder|developer|engineer|codex|opencode|builder)/.test(id)) {
    return "builder";
  }
  if (/(operator|admin|device|desktop)/.test(id)) return "operator";
  return "researcher";
}

export interface DesktopAgentOption {
  id: string;
  name: string;
  icon?: string | null;
  avatarUrl?: string | null;
  description?: string | null;
}

export const DESKTOP_CARD_LIMIT = 4;

export const TONE_CHIP: Record<TaskTone, string> = {
  active: "bg-core/10 text-core",
  attention: "bg-warning/15 text-warning",
  done: "bg-core/10 text-core",
  failed: "bg-breach/10 text-breach",
  muted: "bg-foreground/5 text-muted-foreground",
};

export interface IntentSuggestion {
  label: string;
  prompt: string;
  icon: EchoGlassIcon;
  badge?: string;
  source?: "default" | "ambient" | "pinned";
  ambientId?: string;
  pinnedId?: string;
}

export const INTENT_EXAMPLES: IntentSuggestion[] = [
  {
    label: "整理下载文件夹",
    prompt: "把下载文件夹里的文件按类型整理归档，完成后告诉我改动了什么",
    icon: { icon: "folder", tone: "ocean" },
  },
  {
    label: "总结最近的照片",
    prompt: "总结最近一周新增的照片，按地点和人物分组",
    icon: { icon: "flower", tone: "amber" },
  },
  {
    label: "检查存储健康",
    prompt: "检查存储池和硬盘的健康状况，用通俗的话解释有什么风险",
    icon: { icon: "drive", tone: "lagoon" },
  },
  {
    label: "写本周周报",
    prompt: "根据我本周完成的任务写一份简洁的周报",
    icon: { icon: "quill", tone: "violet" },
  },
];

export const DEFAULT_INTENT_SUGGESTIONS: readonly IntentSuggestion[] =
  INTENT_EXAMPLES;

export const DEFAULT_AGENT_ID = "general";
export const ATTACHMENT_FALLBACK_PROMPT =
  "请分析我投喂的附件并告诉我关键结论";

export interface AttachedComposerFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, bytes)} B`;
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

export function revokePreviewUrl(url: string | null): void {
  if (!url || typeof URL === "undefined") return;
  if (typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export function getSafeInitialMode(initialMode: DesktopMode): DesktopMode {
  if (typeof window === "undefined") return initialMode;
  const saved = readPersistedDesktopMode();
  return saved ?? initialMode;
}

export function getSafeInitialTheme(initialTheme: DesktopTheme): DesktopTheme {
  if (typeof window === "undefined") return initialTheme;
  try {
    const saved = localStorage.getItem(
      "echo-desktop-theme",
    ) as DesktopTheme | null;
    return saved === "theme-white" ||
      saved === "theme-glass" ||
      saved === "theme-dark"
      ? saved
      : initialTheme;
  } catch {
    return initialTheme;
  }
}
