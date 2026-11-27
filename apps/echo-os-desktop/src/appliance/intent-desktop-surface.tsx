"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowRightIcon,
  BotIcon,
  BrainCircuitIcon,
  CheckIcon,
  ChevronDownIcon,
  Columns2Icon,
  DropletIcon,
  FileTextIcon,
  GlobeIcon,
  LaptopIcon,
  ListChecksIcon,
  MicIcon,
  MonitorIcon,
  MoonIcon,
  PaperclipIcon,
  PictureInPicture2Icon,
  PinIcon,
  ShieldAlertIcon,
  SparklesIcon,
  SunIcon,
  TvIcon,
  XIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { LinkedDevice } from "./device-link";
import { cn } from "@/lib/utils";
import {
  DesktopAutomationTargetPicker,
  formatAutomationBindingLabel,
  type DesktopAutomationBinding,
} from "./desktop-automation-target-picker";
import {
  analyzeTaskSentinel,
  resolveExecutionTrack,
  useVoiceDictation,
  type CrossScreenHandoff,
} from "@/core/ambient";
import { currentActorId } from "@/core/auth/api";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import { getBackendBaseURL } from "@/core/config";
import { useLocalSettings } from "@/core/settings/hooks";
import { normalizePermissionMode } from "@/core/permissions";
import { PermissionIndicator } from "@/components/workspace/permission-indicator";
import {
  actorScopedStorageKey,
  readActorScopedStorageValue,
} from "@/core/auth/scoped-storage";
import { formatTimeAgo } from "@/core/utils/datetime";
import type { EchoGlassIcon } from "@/core/icons/echo-glass-icons";
import { EchoAppIcon } from "@/core/icons/echo-app-icons";
import "@/styles/echo-glass-icons.css";
import {
  COMPANION_FILE_DROP_EVENT,
  drainCompanionFiles,
  type CompanionFileDropDetail,
} from "@/components/companion/companion-file-queue";
import {
  extractIntentUrl,
  inferFileIntentActions,
  inferIntentPlanPreview,
  inferUrlIntentActions,
  resolveDesktopMoment,
  resolveInstantDesktopAction,
  SLASH_OFFICE_COMMANDS,
  type InstantDesktopAction,
} from "./intent-actions";
import {
  readIntentHistory,
  readPinnedIntents,
  recordIntentHistory,
  removePinnedIntent,
  togglePinnedIntent,
  type PinnedIntentItem,
} from "./intent-history";
import { AgentPipMonitor, type PipTask } from "./agent-pip-monitor";
import {
  ACTIVE_TASK_STATUSES,
  FAILED_TASK_STATUSES,
  type EchoTaskProjection,
} from "./task-space";
import {
  approvalText,
  attentionRank,
  selectDesktopTasks,
  taskHeadline,
  taskProgress,
  taskStatusView,
  type TaskTone,
} from "./task-presentation";
import { parseEphemeralResult } from "./ephemeral-result-parser";
import type { ProactiveWhisper } from "./proactive-ambient-engine";
import { ProactiveAmbientWhisper } from "./proactive-ambient-whisper";

/**
 * 桌面意图面：用户在这里说出想完成的事，并看到 Agent 正在为自己做的事。
 *
 * 只呈现真实数据：任务来自任务投影（task projection），Agent 来自后端
 * 名册。没有数据时显示空状态，不用演示内容填充首屏。
 *
 * 桌面形态（pure / workspace）按**账号作用域**保存。依据仓库既定的偏好边界
 * （`docs/desktop-workbench-ux-optimization.md`）："工作形态"类偏好一律
 * actor 作用域；旧设备级键由 `readActorScopedStorageValue` 按当前账号做一次性迁移。
 */
const DESKTOP_MODE_STORAGE_KEY = "echo-desktop-mode";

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

/** 后端 Agent 名册中的一项（由桌面页从 `useAgents` 传入）。 */
export interface DesktopAgentOption {
  id: string;
  name: string;
  icon?: string | null;
  avatarUrl?: string | null;
  description?: string | null;
}

function resolveMenuAgentAvatarSrc(url?: string | null): string | null {
  const trimmed = url?.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("blob:")
  ) {
    return withAgentAvatarVersion(trimmed);
  }
  if (trimmed.startsWith("/api/") || trimmed.startsWith("api/")) {
    const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return withAgentAvatarVersion(`${getBackendBaseURL()}${path}`);
  }
  return withAgentAvatarVersion(trimmed);
}

function AgentMenuAvatar({
  agent,
  sizeClassName,
  iconClassName,
}: {
  agent?: DesktopAgentOption | null;
  sizeClassName: string;
  iconClassName: string;
}) {
  const src = resolveMenuAgentAvatarSrc(agent?.avatarUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return <BotIcon className={iconClassName} aria-hidden />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex shrink-0 overflow-hidden rounded-full bg-black/5 ring-1 ring-black/10 dark:bg-white/10 dark:ring-white/15",
        sizeClassName,
      )}
    >
      <img
        src={src}
        alt=""
        className="size-full object-cover"
        decoding="async"
        onError={() => setFailedSrc(src)}
      />
    </span>
  );
}

export interface IntentDesktopSurfaceProps {
  initialMode?: DesktopMode;
  initialTheme?: DesktopTheme;
  mode?: DesktopMode;
  onModeChange?: (mode: DesktopMode) => void;
  theme?: DesktopTheme;
  onThemeChange?: (theme: DesktopTheme) => void;
  hideTopControlBar?: boolean;
  /** 打开工作台并带上意图草稿；agentId 缺省时由工作台使用默认 Agent。 */
  onOpenWorkbench?: (prompt?: string, agentId?: string, files?: File[]) => void;
  /**
   * 把意图直接交给 Agent 在后台执行（不打开工作台窗口）。任务被接受时
   * resolve 为 true；为 false 表示调用方已经提示过失败并接管了草稿。
   * 未提供时，提交意图退化为只在工作台里准备草稿。
   */
  onDispatchIntent?: (
    prompt: string,
    agentId?: string,
    files?: File[],
  ) => Promise<boolean>;
  onOpenApp?: (appId: string) => void;
  onOpenPhoneMirror?: (device: LinkedDevice) => void;
  /** 任务投影；undefined 表示尚未加载。 */
  tasks?: readonly EchoTaskProjection[];
  /** 任务服务明确不可用时为 false。 */
  tasksAvailable?: boolean;
  agents?: readonly DesktopAgentOption[];
  /** 在工作台中打开任务所在的会话；artifact 为要定位的产物 resourceId。 */
  onOpenTask?: (task: EchoTaskProjection, artifact?: string) => void;
  /** 打开任务空间；带 taskId 时展开该任务的详情（审批、接管、恢复都在那里）。 */
  onOpenTaskSpace?: (taskId?: string) => void;
  /** 在桌面上直接发起经过会话核验的批准或拒绝确认。 */
  onRequestApprovalDecision?: (
    task: EchoTaskProjection,
    approved: boolean,
  ) => void;
  /** 可选真实上下文起步建议；缺省时回退到默认起步意图。 */
  suggestions?: readonly IntentSuggestion[];
  /** 已启用受信任 MCP 节点数（用于 OSTA HMAF 双轨路由判定）。 */
  trustedMcpCount?: number;
  /** 在线 Android 设备数（用于设备 GUI 触手兜底判定）。 */
  onlineAndroidDeviceCount?: number;
  /** 打开双层白盒记忆与 Muse Sentinel 守卫抽屉。 */
  onOpenMemorySentinel?: () => void;
  /** 将桌面会话显式投送到客厅大屏继续。 */
  onHandoffTaskToTV?: (task: EchoTaskProjection) => void;
  /** 来自客厅大屏接力回桌面的待处理任务列表。 */
  incomingHandoffs?: readonly CrossScreenHandoff[];
  onAcceptHandoff?: (handoff: CrossScreenHandoff) => void;
  onDismissHandoff?: (handoffId: string) => void;
  /** 供外部（如 Sentinel 代理凭证面板）向意图框追加 `@cred://...` 并聚焦。 */
  exposeInsertTextRef?: MutableRefObject<((snippet: string) => void) | null>;
  /** 瞬时直达系统动作执行器；返回 true 表示已完成响应，无需转交 Agent。 */
  onExecuteInstantAction?: (action: InstantDesktopAction) => boolean | void;
  /** 主动情境提案点击直接执行 / 忽略时的回调。 */
  onAcceptSuggestion?: (suggestion: IntentSuggestion) => void;
  onDismissSuggestion?: (suggestion: IntentSuggestion) => void;
  automationBinding?: DesktopAutomationBinding;
  onAutomationBindingChange?: (binding: DesktopAutomationBinding) => void;
  onOpenOperatorPip?: () => void;
  onOpenComputerConsole?: () => void;
  onOpenBrowser?: () => void;
  proactiveWhisper?: ProactiveWhisper | null;
  proactiveInsightsRefreshing?: boolean;
  onExecuteProactiveWhisper?: (whisper: ProactiveWhisper) => void;
  onDismissProactiveWhisper?: (whisper: ProactiveWhisper) => void;
  onRefreshProactiveInsights?: () => void;
  ephemeralReadyTask?: EchoTaskProjection | null;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
  onDismissEphemeralResult?: (taskId: string) => void;
  onOpenAutomationSetup?: () => void;
  /** 工作台模式有前景窗口或专注模式开启时，自动退隐背景浮层与任务卡片避免透底干扰。 */
  suppressBackgroundSurface?: boolean;
  /** 纯净态直达办公布局预设（编程双栏 / 调研双栏 / 极简专注）。 */
  onQuickOfficeLayout?: (preset: "coding" | "research" | "focus") => void;
  children?: ReactNode;
  className?: string;
}

const DESKTOP_CARD_LIMIT = 4;

const TONE_CHIP: Record<TaskTone, string> = {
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

/** 与具体 Agent 无关的起步示例，交给当前选择的 Agent。 */
const INTENT_EXAMPLES: IntentSuggestion[] = [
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

const DEFAULT_AGENT_ID = "general";
const ATTACHMENT_FALLBACK_PROMPT = "请分析我投喂的附件并告诉我关键结论";

interface AttachedComposerFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, bytes)} B`;
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

function revokePreviewUrl(url: string | null): void {
  if (!url || typeof URL === "undefined") return;
  if (typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

function getSafeInitialMode(initialMode: DesktopMode): DesktopMode {
  if (typeof window === "undefined") return initialMode;
  const saved = readPersistedDesktopMode();
  return saved ?? initialMode;
}

function getSafeInitialTheme(initialTheme: DesktopTheme): DesktopTheme {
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

export function IntentDesktopSurface({
  initialMode = "workspace",
  initialTheme = "theme-white",
  mode: controlledMode,
  onModeChange,
  theme: controlledTheme,
  onThemeChange,
  hideTopControlBar = false,
  onOpenWorkbench,
  onDispatchIntent,
  onOpenPhoneMirror,
  tasks,
  tasksAvailable = true,
  agents = [],
  onOpenTask,
  onOpenTaskSpace,
  onRequestApprovalDecision,
  suggestions,
  trustedMcpCount,
  onlineAndroidDeviceCount,
  onOpenMemorySentinel,
  onHandoffTaskToTV,
  incomingHandoffs,
  onAcceptHandoff,
  onDismissHandoff,
  exposeInsertTextRef,
  onExecuteInstantAction,
  onAcceptSuggestion,
  onDismissSuggestion,
  automationBinding = null,
  onAutomationBindingChange,
  onOpenOperatorPip,
  onOpenComputerConsole,
  onOpenBrowser,
  proactiveWhisper = null,
  proactiveInsightsRefreshing = false,
  onExecuteProactiveWhisper,
  onDismissProactiveWhisper,
  onRefreshProactiveInsights,
  ephemeralReadyTask = null,
  onOpenEphemeralResult,
  onDismissEphemeralResult,
  onOpenAutomationSetup,
  suppressBackgroundSurface = false,
  onQuickOfficeLayout,
  children,
  className,
}: IntentDesktopSurfaceProps) {
  const actor = currentActorId();
  const isMac =
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const modeShortcutLabel = isMac ? "⌥D" : "Alt+D";
  const [settings, setSettings] = useLocalSettings();
  const [internalMode, setInternalMode] = useState<DesktopMode>(() =>
    getSafeInitialMode(initialMode),
  );
  const [internalTheme, setInternalTheme] = useState<DesktopTheme>(() =>
    getSafeInitialTheme(initialTheme),
  );

  // 账号切换：先重载新账号的桌面形态，避免旧账号的 pure/workspace 泄漏到新账号。
  const [modeActor, setModeActor] = useState(actor);
  useEffect(() => {
    if (modeActor === actor) return;
    setModeActor(actor);
    setInternalMode(readPersistedDesktopMode() ?? initialMode);
  }, [actor, modeActor, initialMode]);

  const theme = controlledTheme ?? internalTheme;

  const mode = controlledMode ?? internalMode;
  const backgroundSuppressed = mode === "workspace" && suppressBackgroundSurface;
  const setMode = useCallback(
    (nextOrFn: DesktopMode | ((prev: DesktopMode) => DesktopMode)) => {
      const next = typeof nextOrFn === "function" ? nextOrFn(mode) : nextOrFn;
      setInternalMode(next);
      onModeChange?.(next);
      persistDesktopMode(next);
    },
    [mode, onModeChange],
  );

  const [intentInput, setIntentInput] = useState("");
  const [intentHistory, setIntentHistory] = useState<string[]>(() =>
    readIntentHistory(actor),
  );
  const [historyCursor, setHistoryCursor] = useState(-1);
  const historyDraftRef = useRef("");
  const [pinnedIntents, setPinnedIntents] = useState<PinnedIntentItem[]>(() =>
    readPinnedIntents(actor),
  );
  const [dismissedPlanSignature, setDismissedPlanSignature] = useState<
    string | null
  >(null);
  useEffect(() => {
    setIntentHistory(readIntentHistory(actor));
    setPinnedIntents(readPinnedIntents(actor));
    setHistoryCursor(-1);
    historyDraftRef.current = "";
  }, [actor]);
  const [attachedItems, setAttachedItems] = useState<AttachedComposerFile[]>(
    [],
  );
  const attachedItemsRef = useRef<AttachedComposerFile[]>([]);
  attachedItemsRef.current = attachedItems;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [hiddenTaskIds, setHiddenTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pinnedTaskId, setPinnedTaskId] = useState<string | null>(null);
  const [pipDismissedId, setPipDismissedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isAgentMenuOpen, setIsAgentMenuOpen] = useState(false);
  const agentMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      for (const item of attachedItemsRef.current) {
        revokePreviewUrl(item.previewUrl);
      }
    };
  }, []);

  const appendAttachedFiles = useCallback((files: File[]) => {
    if (files.length === 0) return;
    const nextItems: AttachedComposerFile[] = files.map((file, idx) => ({
      id: `att_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl:
        file.type.startsWith("image/") &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
          ? URL.createObjectURL(file)
          : null,
    }));
    setAttachedItems((prev) => [...prev, ...nextItems]);
  }, []);

  const removeAttachedFile = useCallback((id: string) => {
    setAttachedItems((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) revokePreviewUrl(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const clearAttachedFiles = useCallback(() => {
    for (const item of attachedItemsRef.current) {
      revokePreviewUrl(item.previewUrl);
    }
    setAttachedItems([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    if (selected.length > 0) {
      appendAttachedFiles(selected);
      inputRef.current?.focus();
    }
    event.target.value = "";
  };

  const hasDraggedFiles = (dt: DataTransfer | null | undefined): boolean => {
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    if (dt.types && dt.types.length > 0) {
      return Array.from(dt.types).includes("Files");
    }
    return true;
  };

  const handleSurfaceDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };

  const handleSurfaceDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
    if (!isDragOver) setIsDragOver(true);
  };

  const handleSurfaceDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(event.dataTransfer) && !isDragOver) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    const nextTarget = event.relatedTarget as Node | null;
    if (
      dragDepthRef.current === 0 ||
      (nextTarget && !event.currentTarget.contains(nextTarget))
    ) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
    }
  };

  const handleSurfaceDrop = (event: DragEvent<HTMLDivElement>) => {
    const dropped = Array.from(event.dataTransfer?.files ?? []);
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (dropped.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    appendAttachedFiles(dropped);
    inputRef.current?.focus();
  };

  const extractClipboardFiles = useCallback(
    (clipboardData: DataTransfer | null | undefined): File[] => {
      if (!clipboardData) return [];
      const directFiles = Array.from(clipboardData.files ?? []);
      const itemFiles = Array.from(clipboardData.items ?? [])
        .filter((item) => item.kind === "file")
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      return directFiles.length > 0 ? directFiles : itemFiles;
    },
    [],
  );

  const handleInputPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pastedFiles = extractClipboardFiles(event.clipboardData);
    if (pastedFiles.length > 0) {
      event.preventDefault();
      appendAttachedFiles(pastedFiles);
      toast.success(
        `已粘贴 ${pastedFiles.length} 个文件，选择下方推荐意图即可执行`,
      );
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleWindowPaste = (event: globalThis.ClipboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [aria-modal="true"]',
        )
      ) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl === inputRef.current || event.target === inputRef.current) {
        return;
      }
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        return;
      }
      const pastedFiles = extractClipboardFiles(event.clipboardData);
      if (pastedFiles.length === 0) return;
      event.preventDefault();
      appendAttachedFiles(pastedFiles);
      inputRef.current?.focus();
      toast.success(
        `已粘贴 ${pastedFiles.length} 个文件，选择下方推荐意图即可执行`,
      );
    };
    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
  }, [appendAttachedFiles, extractClipboardFiles]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const queued = drainCompanionFiles();
    if (queued.length > 0) {
      appendAttachedFiles(queued);
      inputRef.current?.focus();
      toast.success(`已从回芽带回 ${queued.length} 个暂存文件`);
    }
    const handleCompanionDrop = (event: Event) => {
      const customEvent = event as CustomEvent<CompanionFileDropDetail>;
      const detail = customEvent.detail;
      const files = detail?.files?.filter((f): f is File => f instanceof File);
      if (!files || files.length === 0) return;
      if (detail) {
        detail.claimed = true;
      }
      appendAttachedFiles(files);
      inputRef.current?.focus();
      toast.success(`回芽已接住 ${files.length} 个文件，直接选择意图即可执行`);
    };
    window.addEventListener(COMPANION_FILE_DROP_EVENT, handleCompanionDrop);
    return () =>
      window.removeEventListener(
        COMPANION_FILE_DROP_EVENT,
        handleCompanionDrop,
      );
  }, [appendAttachedFiles]);

  const voice = useVoiceDictation({
    onTranscript: (finalText) => {
      setIntentInput((prev) => {
        if (!prev.trim()) return finalText;
        return /\s$/.test(prev)
          ? `${prev}${finalText}`
          : `${prev} ${finalText}`;
      });
    },
  });

  const lastVoiceErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (voice.error && voice.error !== lastVoiceErrorRef.current) {
      lastVoiceErrorRef.current = voice.error;
      toast.error(voice.error);
    } else if (!voice.error) {
      lastVoiceErrorRef.current = null;
    }
  }, [voice.error]);

  useEffect(() => {
    if (!exposeInsertTextRef) return;
    exposeInsertTextRef.current = (snippet: string) => {
      const clean = snippet.trim();
      if (!clean) return;
      setIntentInput((prev) => {
        if (!prev.trim()) return clean;
        return /\s$/.test(prev) ? `${prev}${clean}` : `${prev} ${clean}`;
      });
      inputRef.current?.focus();
    };
    return () => {
      exposeInsertTextRef.current = null;
    };
  }, [exposeInsertTextRef]);

  const executionTrack = useMemo(
    () =>
      resolveExecutionTrack({
        prompt: intentInput,
        trustedMcpCount,
        onlineAndroidDeviceCount,
      }),
    [intentInput, onlineAndroidDeviceCount, trustedMcpCount],
  );

  useEffect(() => {
    if (!isAgentMenuOpen) return;
    const handleClickOutside = (e: globalThis.MouseEvent) => {
      if (
        agentMenuRef.current &&
        !agentMenuRef.current.contains(e.target as Node)
      ) {
        setIsAgentMenuOpen(false);
      }
    };
    const handleMenuKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setIsAgentMenuOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleMenuKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleMenuKeyDown);
    };
  }, [isAgentMenuOpen]);

  // 任务卡片可以拖动摆放
  const [cardPositions, setCardPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const [activeDraggingCard, setActiveDraggingCard] = useState<string | null>(
    null,
  );
  const cardDragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    initX: number;
    initY: number;
  } | null>(null);

  const handleCardDragStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, cardId: string) => {
      if (
        (e.target as HTMLElement).closest(
          "button, a, input, select, textarea, [role='button']",
        )
      ) {
        return;
      }
      if (e.button !== 0) return;

      e.preventDefault();
      e.stopPropagation();

      const current = cardPositions[cardId] || { x: 0, y: 0 };
      cardDragRef.current = {
        id: cardId,
        startX: e.clientX,
        startY: e.clientY,
        initX: current.x,
        initY: current.y,
      };
      setActiveDraggingCard(cardId);

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (!cardDragRef.current || cardDragRef.current.id !== cardId) return;
        const dx = moveEvent.clientX - cardDragRef.current.startX;
        const dy = moveEvent.clientY - cardDragRef.current.startY;
        setCardPositions((prev) => ({
          ...prev,
          [cardId]: {
            x: Math.round(cardDragRef.current!.initX + dx),
            y: Math.round(cardDragRef.current!.initY + dy),
          },
        }));
      };

      const onPointerUp = () => {
        setActiveDraggingCard(null);
        cardDragRef.current = null;
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    },
    [cardPositions],
  );

  // ---- 真实数据 ----
  const agentById = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents],
  );
  const defaultAgent = agentById.get(DEFAULT_AGENT_ID) ?? agents[0] ?? null;
  const selectedAgent =
    (selectedAgentId ? agentById.get(selectedAgentId) : undefined) ??
    defaultAgent;
  const agentLabel = (agentId: string | null | undefined) =>
    (agentId ? agentById.get(agentId)?.name : undefined) ??
    (agentId && agentId !== DEFAULT_AGENT_ID ? agentId : defaultAgent?.name) ??
    "Echo";

  const desktopTasks = useMemo(
    () =>
      selectDesktopTasks(tasks ?? []).filter(
        (task) => !hiddenTaskIds.has(task.id),
      ),
    [hiddenTaskIds, tasks],
  );
  const visibleCards = desktopTasks.slice(0, DESKTOP_CARD_LIMIT);
  const overflowCount = desktopTasks.length - visibleCards.length;
  const activeCount = (tasks ?? []).filter((task) =>
    ACTIVE_TASK_STATUSES.includes(task.displayStatus),
  ).length;

  // 画中画盯住用户钉选的任务；没有钉选时盯住最需要关注的进行中任务。
  const watchedTask = useMemo(() => {
    const pinned = pinnedTaskId
      ? tasks?.find((task) => task.id === pinnedTaskId)
      : undefined;
    return (
      pinned ?? desktopTasks.find((task) => attentionRank(task) <= 2) ?? null
    );
  }, [desktopTasks, pinnedTaskId, tasks]);
  const pipTask: PipTask | null = watchedTask
    ? {
        id: watchedTask.id,
        title: watchedTask.title,
        agentName: agentLabel(watchedTask.agentId),
        agentType: roomForAgent(watchedTask.agentId),
        stepText:
          taskHeadline(watchedTask) ?? taskStatusView(watchedTask).label,
        progress: taskProgress(watchedTask),
        endedLabel:
          watchedTask.displayStatus === "completed" ||
          FAILED_TASK_STATUSES.includes(watchedTask.displayStatus)
            ? taskStatusView(watchedTask).label
            : undefined,
        needsApproval: watchedTask.displayStatus === "waiting_approval",
        approvalRiskMessage:
          watchedTask.displayStatus === "waiting_approval"
            ? approvalText(watchedTask)
            : undefined,
      }
    : null;

  const openTask = (task: EchoTaskProjection, artifact?: string) => {
    if (task.threadId && onOpenTask) onOpenTask(task, artifact);
    else onOpenTaskSpace?.(task.id);
  };

  const handlePinToPip = (task: EchoTaskProjection) => {
    setPinnedTaskId(task.id);
    setPipDismissedId(null);
    toast.success("已钉到右下角画中画", { description: task.title });
  };

  const handleHideTask = (task: EchoTaskProjection) => {
    setHiddenTaskIds((prev) => new Set(prev).add(task.id));
    if (pinnedTaskId === task.id) setPinnedTaskId(null);
    toast.info("已从桌面隐藏，任务本身不受影响", {
      description: "可在任务空间查看全部任务",
    });
  };

  const toggleMode = useCallback(() => {
    const next = mode === "pure" ? "workspace" : "pure";
    setMode(next);
    toast.info(
      next === "pure"
        ? "已进入意图纯净态，工作区窗口已收起"
        : "已恢复多窗口工作台",
      {
        description:
          next === "pure"
            ? "点击空白壁纸或按空格键可随时恢复窗口"
            : "点击空白壁纸或按空格键可返回意图纯净态",
      },
    );
  }, [mode, setMode]);

  const handleSelectTheme = useCallback(
    (newTheme: DesktopTheme) => {
      setInternalTheme(newTheme);
      onThemeChange?.(newTheme);
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem("echo-desktop-theme", newTheme);
        } catch {
          // ignore
        }
      }
      if (typeof document !== "undefined") {
        document.documentElement.classList.remove(
          "theme-white",
          "theme-glass",
          "theme-dark",
        );
        document.documentElement.classList.add(newTheme);
      }
      const themeNames = {
        "theme-white": "雪白",
        "theme-glass": "神经玻璃",
        "theme-dark": "石墨",
      };
      toast.success(`桌面主题已切换为：${themeNames[newTheme]}`);
    },
    [onThemeChange],
  );

  // 点击空白壁纸退散或召回窗口 (macOS 风格)
  const handleBackdropClick = (e: MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    // 忽略点击交互组件（按钮、链接、输入框、选择框、文本域、任务卡片、应用窗口、对话框等）
    if (
      target.closest(
        "button, a, input, select, textarea, [role='button'], [role='tab'], [role='dialog'], [data-desktop-interactive], [data-task-card]",
      )
    ) {
      return;
    }
    toggleMode();
  };

  // 点击窗口里的普通文字不会移动焦点（activeElement 仍是 body），所以要记住
  // 最近一次按下的位置：只有交互发生在桌面空白处时，Space/Escape 才切换形态。
  const lastPointerTarget = useRef<Element | null>(null);
  useEffect(() => {
    const remember = (event: globalThis.PointerEvent) => {
      lastPointerTarget.current =
        event.target instanceof Element ? event.target : null;
    };
    window.addEventListener("pointerdown", remember, true);
    return () => window.removeEventListener("pointerdown", remember, true);
  }, []);

  // 全局键盘人机工程学：Cmd+K / Ctrl+K / '/' 聚焦意图，Escape 退出，Space 双态互换
  useEffect(() => {
    const interactingWithSurface = () =>
      [document.activeElement, lastPointerTarget.current].some(
        (element) =>
          element instanceof Element &&
          element.closest(
            "[role='dialog'], [data-desktop-interactive], [data-task-card]",
          ) !== null,
      );
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.querySelector(
          '[role="dialog"][data-state="open"], [aria-modal="true"]',
        )
      )
        return;
      const activeTag = document.activeElement?.tagName?.toLowerCase();
      // Cmd/Ctrl+K 是本组件的"聚焦意图输入框"快捷键；当背景意图框因前景窗口或专注模式退让时，
      // 放行给桌面级指挥中心（MacSpotlight）。
      if (
        !backgroundSuppressed &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        inputRef.current?.focus();
        return;
      }
      // Alt+D / Option+D 全局形态快速切换
      if (e.altKey && (e.key.toLowerCase() === "d" || e.code === "KeyD")) {
        e.preventDefault();
        toggleMode();
        return;
      }

      // 其余组合键（Cmd/Ctrl/Alt）一律放行，交给系统/输入框默认行为，避免误吞粘贴、快捷键等
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const isInput =
        activeTag === "input" ||
        activeTag === "textarea" ||
        (document.activeElement as HTMLElement | null)?.isContentEditable ===
          true;

      // 仅主键区 '/'（排除小键盘 NumpadDivide），且不位于任何可聚焦控件内——
      // 否则小键盘 '/' 会吃掉输入、按钮内 '/' 会误触发聚焦。
      if (
        !backgroundSuppressed &&
        e.key === "/" &&
        e.code !== "NumpadDivide" &&
        !isInput
      ) {
        e.preventDefault();
        inputRef.current?.focus();
        return;
      }

      // Escape 退出输入框或退散回纯净态
      if (e.key === "Escape") {
        if (isInput) {
          (document.activeElement as HTMLElement)?.blur();
          return;
        }
        // 窗口、调度中心等表面里的 Escape 属于它们自己，不能顺带隐藏全部窗口。
        if (mode === "workspace" && !interactingWithSurface()) {
          toggleMode();
        }
        return;
      }

      // Space 双态互换；仅当焦点在 body 上（即无控件聚焦）时才全局响应——
      // Space 是按钮/链接的原生激活键，若焦点在可聚焦元素上须让位给默认行为。
      if (
        e.code === "Space" &&
        !isInput &&
        activeTag !== "button" &&
        activeTag !== "a" &&
        activeTag !== "select" &&
        activeTag !== "summary" &&
        !interactingWithSurface()
      ) {
        e.preventDefault();
        toggleMode();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [backgroundSuppressed, mode, toggleMode]);

  const canSubmitIntent =
    intentInput.trim().length > 0 || attachedItems.length > 0;

  const fileIntentActions = useMemo(
    () => inferFileIntentActions(attachedItems.map((item) => item.file)),
    [attachedItems],
  );

  const instantAction = useMemo(
    () => resolveInstantDesktopAction(intentInput),
    [intentInput],
  );

  const detectedUrl = useMemo(
    () => (attachedItems.length === 0 ? extractIntentUrl(intentInput) : null),
    [attachedItems.length, intentInput],
  );

  const urlIntentActions = useMemo(
    () => (detectedUrl ? inferUrlIntentActions(detectedUrl) : []),
    [detectedUrl],
  );

  const boundTargetLabel = formatAutomationBindingLabel(automationBinding);
  const planSignature = `${intentInput.trim()}::${attachedItems.map((i) => i.file.name).join(",")}::${boundTargetLabel ?? ""}`;
  const planPreview = useMemo(
    () =>
      inferIntentPlanPreview(
        intentInput,
        attachedItems.map((i) => i.file),
        boundTargetLabel,
      ),
    [attachedItems, boundTargetLabel, intentInput],
  );
  const showPlanPreview = Boolean(
    planPreview &&
      planPreview.length >= 2 &&
      dismissedPlanSignature !== planSignature,
  );

  const desktopMoment = useMemo(
    () => resolveDesktopMoment(new Date().getHours(), activeCount),
    [activeCount],
  );

  const [skippedStepIds, setSkippedStepIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  useEffect(() => {
    setSkippedStepIds(new Set());
  }, [planSignature]);

  const togglePlanStep = useCallback((stepId: string) => {
    setSkippedStepIds((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  }, []);

  const isCurrentPromptPinned = useMemo(
    () => pinnedIntents.some((item) => item.prompt === intentInput.trim()),
    [intentInput, pinnedIntents],
  );

  const handleTogglePinCurrent = useCallback(() => {
    const trimmed = intentInput.trim();
    if (trimmed.length < 2) return;
    const result = togglePinnedIntent(actor, trimmed);
    setPinnedIntents(result.items);
    toast.success(
      result.pinned ? "已固定为常用一键工作流胶囊" : "已取消固定工作流胶囊",
    );
  }, [actor, intentInput]);

  const purePulseTask = useMemo(
    () =>
      desktopTasks.find((task) => task.displayStatus === "waiting_approval") ??
      desktopTasks.find((task) =>
        ACTIVE_TASK_STATUSES.includes(task.displayStatus),
      ) ??
      desktopTasks.find((task) =>
        FAILED_TASK_STATUSES.includes(task.displayStatus),
      ) ??
      null,
    [desktopTasks],
  );

  const executeInstantAction = useCallback(
    (action: InstantDesktopAction): boolean => {
      if (action.kind === "theme-dark") {
        handleSelectTheme("theme-glass");
        setIntentInput("");
        return true;
      }
      if (action.kind === "theme-light") {
        handleSelectTheme("theme-white");
        setIntentInput("");
        return true;
      }
      if (action.kind === "open-workspace-mode") {
        setMode("workspace");
        setIntentInput("");
        toast.success("已展开多窗口任务视图");
        return true;
      }
      if (
        (action.kind === "layout-coding" ||
          action.kind === "layout-research" ||
          action.kind === "layout-focus") &&
        onQuickOfficeLayout
      ) {
        const preset =
          action.kind === "layout-coding"
            ? "coding"
            : action.kind === "layout-research"
              ? "research"
              : "focus";
        onQuickOfficeLayout(preset);
        setIntentInput("");
        return true;
      }
      const handled = onExecuteInstantAction?.(action) ?? false;
      if (handled) {
        setIntentInput("");
        return true;
      }
      return false;
    },
    [handleSelectTheme, onExecuteInstantAction, onQuickOfficeLayout, setMode],
  );

  // 提交意图。默认直接交给 Agent 开始执行；"先编辑"只在工作台里准备草稿，
  // 由用户确认后再发送。
  const handleSubmitIntent = (
    intent: "dispatch" | "draft" = "dispatch",
    promptOverride?: string,
  ) => {
    const trimmed = (promptOverride ?? intentInput).trim();
    const files = attachedItems.map((item) => item.file);
    if (!trimmed && files.length === 0) return;
    const basePrompt = trimmed || ATTACHMENT_FALLBACK_PROMPT;
    const enabledSteps =
      !promptOverride &&
      showPlanPreview &&
      planPreview &&
      skippedStepIds.size > 0
        ? planPreview.filter((step) => !skippedStepIds.has(step.id))
        : null;
    const effectivePrompt =
      enabledSteps && enabledSteps.length > 0 && basePrompt
        ? `${basePrompt}（执行偏好：仅执行 ${enabledSteps.map((s) => s.title).join(" → ")}）`
        : basePrompt;
    const agentName = selectedAgent?.name ?? "Echo";
    if (intent === "dispatch" && onDispatchIntent) {
      // 等服务端真正接受后再报喜；失败时调用方会提示并把草稿留在工作台。
      const dispatchPromise =
        files.length > 0
          ? onDispatchIntent(effectivePrompt, selectedAgent?.id, files)
          : onDispatchIntent(effectivePrompt, selectedAgent?.id);
      void dispatchPromise.then((accepted) => {
        if (!accepted) return;
        toast.success(`已交给 ${agentName}，在后台执行`, {
          description:
            "进展会出现在桌面卡片和 Dock 任务轨上；需要授权时会停在任务空间等你批准。",
        });
      });
    } else if (onOpenWorkbench) {
      if (files.length > 0) {
        onOpenWorkbench(effectivePrompt, selectedAgent?.id, files);
      } else {
        onOpenWorkbench(effectivePrompt, selectedAgent?.id);
      }
      toast.success("已在工作台准备好任务", {
        description: `确认后交给 ${agentName} 执行`,
      });
    } else {
      toast.error("工作台暂不可用，请稍后再试");
      return;
    }
    if (trimmed && basePrompt !== ATTACHMENT_FALLBACK_PROMPT) {
      setIntentHistory(recordIntentHistory(actor, trimmed));
    }
    setSkippedStepIds(new Set());
    setHistoryCursor(-1);
    historyDraftRef.current = "";
    if (voice.listening) voice.stop();
    setIntentInput("");
    clearAttachedFiles();
    if (mode === "pure") setMode("workspace");
  };

  const pinnedSuggestions = useMemo<IntentSuggestion[]>(
    () =>
      pinnedIntents.map((item) => ({
        label: item.label,
        prompt: item.prompt,
        icon: { icon: "checklist", tone: "violet" },
        badge: "已固定",
        source: "pinned",
        pinnedId: item.id,
      })),
    [pinnedIntents],
  );

  const activeSuggestions = useMemo(() => {
    const base =
      suggestions && suggestions.length > 0 ? suggestions : INTENT_EXAMPLES;
    const pinnedPrompts = new Set(pinnedSuggestions.map((item) => item.prompt));
    return [
      ...pinnedSuggestions,
      ...base.filter((item) => !pinnedPrompts.has(item.prompt)),
    ];
  }, [pinnedSuggestions, suggestions]);

  const visibleSuggestionLimit = pinnedSuggestions.length > 0 ? 4 : 3;

  const showProactiveWhisper = Boolean(
    proactiveWhisper && !(mode === "pure" && purePulseTask),
  );

  const dedupedSuggestions = useMemo(() => {
    const hasFailedPulse = Boolean(
      mode === "pure" &&
        purePulseTask &&
        FAILED_TASK_STATUSES.includes(purePulseTask.displayStatus),
    );
    const hasStorageWhisper = Boolean(
      showProactiveWhisper &&
        proactiveWhisper &&
        /磁盘|存储|清理/.test(
          `${proactiveWhisper.eyebrow}${proactiveWhisper.title}`,
        ),
    );
    return activeSuggestions.filter((item) => {
      if (item.source === "pinned") return true;
      const text = `${item.label}${item.prompt}`;
      if (hasFailedPulse && /失败|排查.*任务/.test(text)) return false;
      if (hasStorageWhisper && /磁盘|存储|清理/.test(text)) return false;
      return true;
    });
  }, [
    activeSuggestions,
    mode,
    proactiveWhisper,
    purePulseTask,
    showProactiveWhisper,
  ]);

  const matchingSlashCommands = useMemo(() => {
    const trimmed = intentInput.trim();
    if (!trimmed.startsWith("/")) return [];
    const needle = trimmed.toLowerCase();
    return SLASH_OFFICE_COMMANDS.filter((item) => {
      const haystack =
        `${item.command} ${item.label} ${item.hint}`.toLowerCase();
      return needle === "/" || haystack.includes(needle);
    });
  }, [intentInput]);

  const showTrackLabel = Boolean(
    intentInput.trim() ||
      instantAction ||
      automationBinding ||
      executionTrack.track !== "protocol",
  );

  const handleApplyExample = (example: IntentSuggestion) => {
    setIntentInput(example.prompt);
    setHistoryCursor(-1);
    inputRef.current?.focus();
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      // IME 选字时的回车不是提交。
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (e.altKey && instantAction) {
        if (executeInstantAction(instantAction)) return;
      }
      if (intentInput.trim().startsWith("/") && instantAction) {
        if (executeInstantAction(instantAction)) return;
      }
      handleSubmitIntent(e.shiftKey ? "draft" : "dispatch");
    } else if (e.key === "Tab" && !intentInput.trim()) {
      e.preventDefault();
      const first = dedupedSuggestions[0] ?? activeSuggestions[0];
      if (first) handleApplyExample(first);
    } else if (
      e.key === "ArrowUp" &&
      !e.shiftKey &&
      !e.altKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      intentHistory.length > 0
    ) {
      const selStart = e.currentTarget.selectionStart ?? 0;
      const selEnd = e.currentTarget.selectionEnd ?? 0;
      if (intentInput.trim() === "" || historyCursor >= 0 || (selStart === 0 && selEnd === 0)) {
        e.preventDefault();
        if (historyCursor === -1) {
          historyDraftRef.current = intentInput;
          setHistoryCursor(0);
          setIntentInput(intentHistory[0]!);
        } else if (historyCursor + 1 < intentHistory.length) {
          const nextIdx = historyCursor + 1;
          setHistoryCursor(nextIdx);
          setIntentInput(intentHistory[nextIdx]!);
        }
      }
    } else if (e.key === "ArrowDown" && historyCursor >= 0) {
      e.preventDefault();
      if (historyCursor === 0) {
        setHistoryCursor(-1);
        setIntentInput(historyDraftRef.current);
      } else {
        const nextIdx = historyCursor - 1;
        setHistoryCursor(nextIdx);
        setIntentInput(intentHistory[nextIdx]!);
      }
    }
  };

  return (
    <div
      className={cn(
        "relative flex size-full select-none flex-col overflow-hidden transition-colors duration-500",
        theme,
        theme !== "theme-white" && "dark",
        theme === "theme-white" && "bg-transparent text-foreground",
        theme !== "theme-white" && "bg-transparent text-foreground",
        className,
      )}
      onClick={handleBackdropClick}
      onDragEnter={handleSurfaceDragEnter}
      onDragOver={handleSurfaceDragOver}
      onDragLeave={handleSurfaceDragLeave}
      onDrop={handleSurfaceDrop}
      data-testid="intent-desktop-surface"
    >
      {/* 顶部桌面快捷控制条 (当顶层统一菜单栏已接管时自动隐藏，消除两道横栏冗余) */}
      {!hideTopControlBar && (
        <div className="z-40 flex items-center justify-between px-6 py-2.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleMode();
              }}
              className={cn(
                "group inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold shadow-sm backdrop-blur-md transition-all",
                theme === "theme-white"
                  ? "border-black/10 bg-card/70 text-foreground hover:bg-card"
                  : "border-border bg-card/10 text-foreground hover:bg-card/20",
              )}
              title="点击或按空格键在【意图纯净态】与【多窗口工作台】间无缝切换"
            >
              <span
                className={cn(
                  "size-2 rounded-full transition-transform group-hover:scale-125",
                  mode === "pure" ? "bg-core" : "bg-primary",
                )}
              />
              <span>{mode === "pure" ? "意图纯净态" : "多窗口工作台"}</span>
              <kbd className="rounded border border-black/10 bg-black/5 px-1 py-0.2 text-[9px] text-muted-foreground">
                Space
              </kbd>
            </button>
          </div>

          {/* 主题选择微组件 */}
          <div
            className={cn(
              "flex items-center rounded-lg border p-0.5 text-[12px] font-medium backdrop-blur-md",
              theme === "theme-white"
                ? "border-black/10 bg-black/5 text-muted-foreground"
                : "border-border bg-card/5 text-muted-foreground",
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => handleSelectTheme("theme-white")}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-0.5 transition-all",
                theme === "theme-white" && "bg-card text-foreground shadow-sm",
              )}
            >
              <SunIcon className="size-3" />
              <span>雪白</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectTheme("theme-glass")}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-0.5 transition-all",
                theme === "theme-glass" && "bg-core/20 text-core shadow-sm",
              )}
            >
              <DropletIcon className="size-3" />
              <span>神经玻璃</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectTheme("theme-dark")}
              className={cn(
                "flex items-center gap-1 rounded-md px-2 py-0.5 transition-all",
                theme === "theme-dark" &&
                  "bg-primary text-primary-foreground shadow-sm",
              )}
            >
              <MoonIcon className="size-3" />
              <span>石墨</span>
            </button>
          </div>
        </div>
      )}

      {/* 桌面主要视口区域 */}
      <div className="relative flex flex-1 flex-col items-center justify-center px-6 pb-20">
        {/* 中央意图核心 */}
        <div
          className={cn(
            "z-30 flex w-full max-w-2xl flex-col items-center text-center transition-all duration-300",
            mode === "workspace"
              ? backgroundSuppressed
                ? "pointer-events-none invisible absolute inset-x-4 top-6 mx-auto w-auto scale-[0.985] opacity-0"
                : "absolute inset-x-4 top-6 mx-auto w-auto pointer-events-auto"
              : "translate-y-0 scale-100 opacity-100",
          )}
          aria-hidden={backgroundSuppressed || undefined}
          onClick={(e) => e.stopPropagation()}
        >
          {/* 形态与办公快捷入口 */}
          <div className="order-last mt-2.5 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={toggleMode}
              className={cn(
                "group inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium backdrop-blur-xl transition-colors active:scale-[0.98]",
                theme === "theme-white"
                  ? "border-white/65 bg-white/52 text-foreground/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_4px_14px_rgba(12,28,52,0.10)] hover:bg-white/74"
                  : "border-white/16 bg-black/32 text-foreground/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-black/48",
              )}
              title={`点击在【极简意图态】与【多窗口工作台】间切换 (快捷键: ${modeShortcutLabel})`}
              aria-label="双态形态切换"
            >
              <span className="flex items-center gap-1.5 font-medium">
                <span
                  className={cn(
                    "size-1.5 rounded-full transition-colors",
                    mode === "pure" ? "bg-core" : "bg-primary",
                  )}
                />
                <span>
                  {mode === "pure"
                    ? activeCount > 0
                      ? `打开任务视图 · ${activeCount} 个进行中`
                      : "打开任务视图"
                    : "收起到纯净态"}
                </span>
              </span>
              <kbd className="font-mono text-[11px] opacity-75">
                {modeShortcutLabel}
              </kbd>
            </button>
            {mode === "pure" && onQuickOfficeLayout && (
              <button
                type="button"
                data-testid="pure-quick-coding-btn"
                onClick={() => onQuickOfficeLayout("coding")}
                title="一键开启工作台与 AI 浏览器双栏办公 (/coding)"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium backdrop-blur-xl transition-colors active:scale-[0.98]",
                  theme === "theme-white"
                    ? "border-white/65 bg-white/52 text-foreground/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_4px_14px_rgba(12,28,52,0.10)] hover:bg-white/74"
                    : "border-white/16 bg-black/32 text-foreground/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-black/48",
                )}
              >
                <Columns2Icon className="size-3.5 text-core" aria-hidden />
                <span>编程双栏</span>
              </button>
            )}
          </div>

          {mode === "pure" && purePulseTask && (
            <div
              data-testid="pure-live-pulse"
              data-desktop-interactive
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "mb-3 inline-flex max-w-full flex-wrap items-center justify-center gap-2 rounded-full border px-3.5 py-1.5 text-xs backdrop-blur-2xl transition-all",
                theme === "theme-white"
                  ? "border-white/75 bg-white/72 text-foreground shadow-[0_8px_24px_-8px_rgba(12,28,52,0.18)]"
                  : "border-white/16 bg-card/76 text-foreground shadow-[0_12px_28px_-10px_rgba(0,0,0,0.55)]",
              )}
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  purePulseTask.displayStatus === "waiting_approval"
                    ? "bg-warning animate-pulse"
                    : FAILED_TASK_STATUSES.includes(purePulseTask.displayStatus)
                      ? "bg-breach"
                      : "bg-core animate-pulse",
                )}
              />
              <span className="max-w-[20rem] truncate font-medium">
                {purePulseTask.displayStatus === "waiting_approval"
                  ? `需要授权 · ${purePulseTask.title}`
                  : FAILED_TASK_STATUSES.includes(purePulseTask.displayStatus)
                    ? `需要处理 · ${purePulseTask.title}`
                    : `${agentLabel(purePulseTask.agentId)} 进行中 · ${purePulseTask.title}`}
              </span>
              {purePulseTask.displayStatus === "waiting_approval" ? (
                <div className="flex shrink-0 items-center gap-1">
                  {onRequestApprovalDecision &&
                    purePulseTask.approval?.required !== false &&
                    !purePulseTask.leaseHealth?.recoveryNeeded && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onRequestApprovalDecision(purePulseTask, true)
                          }
                          className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                        >
                          批准
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onRequestApprovalDecision(purePulseTask, false)
                          }
                          className="rounded-full border border-breach/35 bg-breach/10 px-2.5 py-0.5 text-[11px] font-semibold text-breach transition-colors hover:bg-breach/20"
                        >
                          拒绝
                        </button>
                      </>
                    )}
                  {onOpenTaskSpace && (
                    <button
                      type="button"
                      onClick={() => onOpenTaskSpace(purePulseTask.id)}
                      className="rounded-full border border-warning/35 bg-warning/15 px-2.5 py-0.5 text-[11px] font-semibold text-warning transition-colors hover:bg-warning/25"
                    >
                      查看
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (purePulseTask.threadId && onOpenTask) {
                      onOpenTask(purePulseTask);
                    } else if (onOpenTaskSpace) {
                      onOpenTaskSpace(purePulseTask.id);
                    } else {
                      setMode("workspace");
                    }
                  }}
                  className="rounded-full bg-core/15 px-2.5 py-0.5 text-[11px] font-semibold text-core transition-colors hover:bg-core/25"
                >
                  查看
                </button>
              )}
            </div>
          )}

          {mode === "pure" &&
            !purePulseTask &&
            ephemeralReadyTask &&
            onOpenEphemeralResult && (
              <div
                data-testid="pure-ephemeral-ready-pill"
                data-desktop-interactive
                className={cn(
                  "mb-3 flex max-w-full flex-wrap items-center justify-center gap-2 rounded-full border px-3 py-1.5 text-xs backdrop-blur-xl",
                  theme === "theme-white"
                    ? "border-white/75 bg-white/72 text-foreground shadow-[0_8px_24px_-8px_rgba(12,28,52,0.16)]"
                    : "border-white/16 bg-card/72 text-foreground shadow-[0_12px_28px_-10px_rgba(0,0,0,0.45)]",
                )}
              >
                <span className="size-2 shrink-0 rounded-full bg-emerald-400" />
                <SparklesIcon className="size-3.5 shrink-0 text-core" aria-hidden />
                <span className="max-w-[260px] truncate font-medium">
                  {`结果已就绪 · ${ephemeralReadyTask.title || taskHeadline(ephemeralReadyTask)}`}
                </span>
                <button
                  type="button"
                  data-testid="pure-ephemeral-open-btn"
                  onClick={() => onOpenEphemeralResult(ephemeralReadyTask)}
                  className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  展开微界面
                </button>
                {onDismissEphemeralResult && (
                  <button
                    type="button"
                    data-testid="pure-ephemeral-dismiss-btn"
                    onClick={() => onDismissEphemeralResult(ephemeralReadyTask.id)}
                    aria-label="阅后即散"
                    title="阅后即散"
                    className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground dark:hover:bg-white/12"
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                )}
              </div>
            )}

          {mode === "pure" && (
            <>
              <p
                data-testid="desktop-moment-eyebrow"
                title={desktopMoment.hint}
                className={cn(
                  "mb-2 inline-flex items-center rounded-full border px-3 py-0.5 text-[11px] font-medium tracking-wide backdrop-blur-md",
                  theme === "theme-white"
                    ? "border-white/65 bg-white/48 text-foreground/85 shadow-[0_2px_10px_rgba(12,28,52,0.08)]"
                    : "border-white/15 bg-black/28 text-white/85 shadow-[0_2px_10px_rgba(0,0,0,0.35)]",
                )}
              >
                {desktopMoment.eyebrow}
              </p>
              <h1
                className={cn(
                  "text-2xl font-semibold tracking-tight text-foreground sm:text-[32px]",
                  theme === "theme-white"
                    ? "drop-shadow-[0_2px_14px_rgba(255,255,255,0.72)]"
                    : "drop-shadow-[0_4px_20px_rgba(0,0,0,0.55)]",
                )}
              >
                今天想完成什么？
              </h1>
            </>
          )}

          {/* 意图输入卡片 */}
          <div
            data-intent-composer
            data-desktop-interactive
            className={cn(
              "group/composer mt-6 w-full rounded-[22px] border p-4 backdrop-blur-2xl transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:-translate-y-0.5 focus-within:ring-2 focus-within:ring-core/30",
              mode === "workspace" && "mt-0",
              theme === "theme-white"
                ? "border-white/75 bg-white/74 text-foreground shadow-[inset_0_1px_1px_rgba(255,255,255,0.95),inset_0_-1px_0_rgba(0,0,0,0.06),0_24px_54px_-16px_rgba(12,28,52,0.22)] focus-within:border-white focus-within:bg-white/84"
                : "border-white/16 bg-card/78 text-foreground shadow-[inset_0_1px_1px_rgba(255,255,255,0.18),0_26px_60px_-14px_rgba(0,0,0,0.62)] focus-within:border-white/28 focus-within:bg-card/88",
              isDragOver &&
                "border-core/65 ring-2 ring-core/60 bg-core/[0.08] scale-[1.01]",
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              data-testid="intent-file-input"
              className="sr-only"
              tabIndex={-1}
              onChange={handleFileInputChange}
            />

            {automationBinding && boundTargetLabel && (
              <div
                data-testid="desktop-automation-target-pill"
                className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-3 py-1.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2 text-cyan-800 dark:text-cyan-200">
                  {automationBinding.kind === "work-computer" ? (
                    <LaptopIcon className="size-3.5 shrink-0" aria-hidden />
                  ) : automationBinding.target.kind === "browser_tab" ? (
                    <GlobeIcon className="size-3.5 shrink-0" aria-hidden />
                  ) : (
                    <MonitorIcon className="size-3.5 shrink-0" aria-hidden />
                  )}
                  <span className="truncate font-medium">
                    操控目标：{boundTargetLabel}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {onOpenOperatorPip && (
                    <button
                      type="button"
                      onClick={onOpenOperatorPip}
                      className="inline-flex items-center gap-1 rounded-md bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-800 transition-colors hover:bg-cyan-500/25 dark:text-cyan-100"
                    >
                      <PictureInPicture2Icon className="size-3" />
                      实况画面
                    </button>
                  )}
                  {onAutomationBindingChange && (
                    <button
                      type="button"
                      onClick={() => onAutomationBindingChange(null)}
                      aria-label="解除绑定操控目标"
                      className="rounded-md p-0.5 text-cyan-700/80 transition-colors hover:bg-black/10 hover:text-cyan-950 dark:text-cyan-200/80 dark:hover:bg-white/10 dark:hover:text-white"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <SparklesIcon className="size-5 shrink-0 text-core" />
              <input
                ref={inputRef}
                data-testid="desktop-intent-input"
                type="text"
                value={intentInput}
                onChange={(e) => {
                  setHistoryCursor(-1);
                  setIntentInput(e.target.value);
                }}
                onKeyDown={handleInputKeyDown}
                onPaste={handleInputPaste}
                placeholder={`输入意图，告诉 ${selectedAgent?.name ?? "Echo"} 你想完成什么…`}
                aria-label="输入意图"
                className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none placeholder:text-muted-foreground"
              />
              {intentInput.trim().length >= 2 && !instantAction && (
                <button
                  type="button"
                  data-testid="intent-pin-button"
                  onClick={handleTogglePinCurrent}
                  aria-label={
                    isCurrentPromptPinned ? "取消固定常用工作流" : "固定为常用工作流胶囊"
                  }
                  aria-pressed={isCurrentPromptPinned}
                  title={
                    isCurrentPromptPinned ? "从起步栏取消固定" : "固定到意图框下方以便一键复跑"
                  }
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-xl transition-colors",
                    isCurrentPromptPinned
                      ? "bg-core/15 text-core"
                      : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                  )}
                >
                  <PinIcon className="size-3.5" aria-hidden />
                </button>
              )}
              {onDispatchIntent && onOpenWorkbench && canSubmitIntent && (
                <button
                  type="button"
                  onClick={() => handleSubmitIntent("draft")}
                  className="shrink-0 rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
                  title="先在工作台里修改，再自己发送 (Shift+Enter)"
                >
                  在工作台中编辑
                </button>
              )}
              <button
                type="button"
                data-testid="intent-attach-button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="添加文件或图片附件"
                title="添加文件或图片附件（支持拖拽投喂）"
                className="flex size-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
              >
                <PaperclipIcon className="size-4" />
              </button>
              <button
                type="button"
                data-testid="intent-voice-button"
                onClick={() => {
                  lastVoiceErrorRef.current = null;
                  voice.toggle();
                }}
                aria-label={voice.listening ? "停止语音听写" : "开始语音听写"}
                aria-pressed={voice.listening}
                title={voice.listening ? "停止语音听写" : "开始语音听写"}
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-xl transition-all duration-200",
                  voice.listening
                    ? "animate-pulse bg-emerald-500/15 text-emerald-500 ring-1 ring-cyan-400/50"
                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                )}
              >
                <MicIcon className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => handleSubmitIntent()}
                disabled={!canSubmitIntent}
                className={cn(
                  "flex size-8 shrink-0 items-center justify-center rounded-xl transition-all duration-200",
                  canSubmitIntent
                    ? "bg-primary text-primary-foreground shadow-md shadow-black/20 hover:scale-105 active:scale-95"
                    : "cursor-not-allowed bg-foreground/10 text-muted-foreground opacity-40",
                )}
                aria-label="提交意图"
                title={
                  !canSubmitIntent
                    ? "请输入意图内容或添加附件"
                    : onDispatchIntent
                      ? "交给 Agent 开始执行 (Enter)"
                      : "在工作台中继续 (Enter)"
                }
              >
                <ArrowRightIcon className="size-4" />
              </button>
            </div>

            {matchingSlashCommands.length > 0 && (
              <div
                data-testid="intent-slash-commands"
                className="mt-2.5 flex flex-wrap items-center gap-1.5"
                aria-label="快捷办公指令"
              >
                <span className="text-[11px] font-medium text-muted-foreground">
                  办公指令
                </span>
                {matchingSlashCommands.map((item) => (
                  <button
                    key={item.command}
                    type="button"
                    data-testid={`slash-cmd-${item.command.slice(1)}`}
                    onClick={() => executeInstantAction(item.action)}
                    title={`${item.action.label}（回车直达）`}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs transition-colors",
                      theme === "theme-white"
                        ? "border-black/10 bg-black/[0.04] text-foreground hover:bg-core/12 hover:border-core/35"
                        : "border-white/14 bg-white/[0.06] text-foreground hover:bg-cyan-400/15 hover:border-cyan-400/35",
                    )}
                  >
                    <kbd className="font-mono text-[11px] font-semibold text-core">
                      {item.command}
                    </kbd>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            )}

            {instantAction && (
              <div
                data-testid="intent-instant-action"
                className={cn(
                  "mt-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-all",
                  theme === "theme-white"
                    ? "border-amber-400/45 bg-amber-50/75 text-foreground"
                    : "border-amber-300/30 bg-amber-400/12 text-foreground",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-300">
                    <ZapIcon className="size-3" aria-hidden />
                    <span>瞬时直达 · 本地直连</span>
                  </span>
                  <EchoAppIcon
                    icon={instantAction.icon}
                    variant="square"
                    className="size-5 shrink-0"
                  />
                  <span className="truncate font-semibold">
                    {instantAction.label}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!executeInstantAction(instantAction)) {
                      handleSubmitIntent("dispatch");
                    }
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98]"
                >
                  <span>立即执行</span>
                  <kbd className="font-mono text-[10px] opacity-80">
                    {instantAction.hint}
                  </kbd>
                </button>
              </div>
            )}

            {urlIntentActions.length > 0 && (
              <div
                data-testid="intent-url-actions"
                className="mt-2.5 flex flex-wrap items-center gap-1.5"
                aria-label="网页链接快捷动作"
              >
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                  <GlobeIcon className="size-3 text-core" aria-hidden />
                  <span>链接快捷意图</span>
                </span>
                {urlIntentActions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => handleSubmitIntent("dispatch", action.prompt)}
                    title={action.prompt}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-all hover:-translate-y-0.5",
                      theme === "theme-white"
                        ? "border-core/35 bg-core/10 text-foreground hover:bg-core/18"
                        : "border-cyan-300/30 bg-cyan-400/12 text-cyan-100 hover:bg-cyan-400/22",
                    )}
                  >
                    <span>{action.label}</span>
                    <ArrowRightIcon
                      className="size-3 opacity-75"
                      aria-hidden
                    />
                  </button>
                ))}
              </div>
            )}

            {isDragOver && (
              <div className="mt-2.5 flex items-center justify-center gap-2 rounded-xl border border-dashed border-core/50 bg-core/10 px-3 py-2 text-xs font-medium text-core">
                <PaperclipIcon className="size-3.5 shrink-0" aria-hidden />
                <span>松手附加到当前意图并自动生成执行建议</span>
              </div>
            )}

            {voice.listening && (
              <div
                role="status"
                aria-live="polite"
                className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-left text-xs text-emerald-600 dark:text-emerald-300"
              >
                <span className="size-2 shrink-0 animate-ping rounded-full bg-cyan-400" />
                <span className="truncate font-medium">
                  {voice.interimTranscript || "正在聆听…"}
                </span>
              </div>
            )}

            {attachedItems.length > 0 && (
              <div
                className="mt-2.5 flex flex-col gap-2"
                aria-label="已添加的附件"
              >
                <div className="flex flex-wrap items-center gap-2">
                  {attachedItems.map((item) => (
                    <div
                      key={item.id}
                      className="inline-flex max-w-[16rem] items-center gap-2 rounded-xl border border-border bg-black/[0.04] py-1 pl-1.5 pr-2 text-left text-xs text-foreground dark:bg-white/[0.06]"
                    >
                      {item.previewUrl ? (
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="size-6 shrink-0 rounded-md object-cover"
                        />
                      ) : (
                        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-foreground/8 text-muted-foreground">
                          <FileTextIcon className="size-3.5" aria-hidden />
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {item.file.name}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {formatAttachmentSize(item.file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeAttachedFile(item.id)}
                        aria-label={`移除附件 ${item.file.name}`}
                        className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground dark:hover:bg-white/15"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
                {fileIntentActions.length > 0 && (
                  <div
                    data-testid="intent-file-actions"
                    className="flex flex-wrap items-center gap-1.5"
                    aria-label="免打字文件意图建议"
                  >
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                      <SparklesIcon className="size-3 text-core" aria-hidden />
                      <span>猜你想做</span>
                    </span>
                    {fileIntentActions.map((action) => (
                      <button
                        key={action.id}
                        type="button"
                        onClick={() =>
                          handleSubmitIntent("dispatch", action.prompt)
                        }
                        title={action.prompt}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-all hover:-translate-y-0.5",
                          theme === "theme-white"
                            ? "border-core/35 bg-core/10 text-foreground hover:bg-core/18"
                            : "border-cyan-300/30 bg-cyan-400/12 text-cyan-100 hover:bg-cyan-400/22",
                        )}
                      >
                        <span>{action.label}</span>
                        <ArrowRightIcon
                          className="size-3 opacity-75"
                          aria-hidden
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showPlanPreview && planPreview && (
              <div
                data-testid="intent-plan-preview"
                className={cn(
                  "mt-2.5 rounded-xl border px-3 py-2 text-left text-xs",
                  theme === "theme-white"
                    ? "border-black/8 bg-black/[0.03] text-foreground"
                    : "border-white/12 bg-white/[0.05] text-foreground",
                )}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-core">
                    <ListChecksIcon className="size-3.5" aria-hidden />
                    <span>
                      执行步骤预览（
                      {planPreview.filter((s) => !skippedStepIds.has(s.id)).length}
                      /{planPreview.length} 步 · 点击可跳过或保留）
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSubmitIntent("dispatch")}
                      className="rounded-md bg-core/15 px-2 py-0.5 text-[11px] font-semibold text-core transition-colors hover:bg-core/25"
                    >
                      按此步骤执行
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedPlanSignature(planSignature)}
                      className="rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                    >
                      收起
                    </button>
                  </div>
                </div>
                <ol className="flex flex-wrap items-center gap-1.5">
                  {planPreview.map((step, index) => {
                    const skipped = skippedStepIds.has(step.id);
                    return (
                      <li key={step.id}>
                        <button
                          type="button"
                          aria-pressed={!skipped}
                          onClick={() => togglePlanStep(step.id)}
                          title={
                            skipped
                              ? `点击重新包含步骤：${step.title}`
                              : `点击跳过步骤：${step.title}`
                          }
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-all",
                            skipped
                              ? "border-dashed border-black/15 bg-black/[0.02] text-muted-foreground opacity-55 line-through dark:border-white/15"
                              : "border-black/8 bg-white/65 text-foreground hover:border-core/45 dark:border-white/12 dark:bg-black/25",
                          )}
                        >
                          <span className="font-mono text-[10px] font-semibold text-core">
                            {skipped ? "已跳过" : `${index + 1}.`}
                          </span>
                          <span>{step.title}</span>
                          <span className="rounded bg-black/5 px-1 py-0.2 text-[10px] text-muted-foreground dark:bg-white/10">
                            {step.capability}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            {/* 底栏：Agent 选择、执行路由、记忆与守卫、权限门控 */}
            <div className="relative mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
              <div
                className="relative flex flex-wrap items-center gap-2"
                ref={agentMenuRef}
              >
                <button
                  type="button"
                  data-testid="agent-selector-trigger"
                  onClick={() => setIsAgentMenuOpen((v) => !v)}
                  className={cn(
                    "group inline-flex cursor-pointer select-none items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-foreground/85 transition-colors hover:bg-black/[0.05] hover:text-foreground active:scale-95 dark:hover:bg-white/[0.08]",
                    isAgentMenuOpen && "bg-core/10 text-core",
                  )}
                  aria-label={`选择 Agent：${selectedAgent?.name ?? "默认 Agent"}`}
                  aria-haspopup="menu"
                  aria-expanded={isAgentMenuOpen}
                >
                  <AgentMenuAvatar
                    agent={selectedAgent}
                    sizeClassName="size-4"
                    iconClassName="size-3.5"
                  />
                  <span className="font-semibold">
                    {selectedAgent?.name ?? "默认 Agent"}
                  </span>
                  <ChevronDownIcon
                    className={cn(
                      "size-3 text-muted-foreground transition-transform duration-200",
                      isAgentMenuOpen && "rotate-180 text-core",
                    )}
                  />
                </button>

                {isAgentMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Agent 选择菜单"
                    className={cn(
                      "absolute left-0 z-50 max-h-[380px] w-80 overflow-y-auto rounded-2xl border p-1.5 text-left backdrop-blur-xl",
                      // The composer docks to the top of the screen in the
                      // workspace mode, so the menu opens downward there.
                      mode === "workspace"
                        ? "top-full mt-2"
                        : "bottom-full mb-2",
                      "border-border bg-card/95 text-foreground shadow-[var(--echo-shadow-raised)]",
                    )}
                  >
                    {agents.length === 0 ? (
                      <p className="px-3 py-2.5 text-xs leading-5 text-muted-foreground">
                        暂时读不到 Agent 名册，任务会交给工作台的默认 Agent。
                      </p>
                    ) : (
                      agents.map((agent) => {
                        const checked = agent.id === selectedAgent?.id;
                        return (
                          <button
                            key={agent.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={checked}
                            onClick={() => {
                              setSelectedAgentId(agent.id);
                              setIsAgentMenuOpen(false);
                              inputRef.current?.focus();
                            }}
                            className={cn(
                              "flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors",
                              checked
                                ? "bg-core/10 text-core"
                                : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
                            )}
                          >
                            <AgentMenuAvatar
                              agent={agent}
                              sizeClassName="mt-0.5 size-7"
                              iconClassName="mt-0.5 size-4 shrink-0"
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] font-semibold">
                                {agent.name}
                              </span>
                              {agent.description && (
                                <span className="mt-0.5 line-clamp-2 text-[12px] leading-4 text-muted-foreground">
                                  {agent.description}
                                </span>
                              )}
                            </span>
                            {checked && (
                              <CheckIcon className="mt-1 size-3.5 shrink-0" />
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}

                <span
                  aria-hidden
                  className="h-3 w-px bg-black/10 dark:bg-white/12"
                />

                {onAutomationBindingChange && (
                  <>
                    <DesktopAutomationTargetPicker
                      value={automationBinding}
                      onChange={onAutomationBindingChange}
                      onAttachAppshot={(file, target) => {
                        appendAttachedFiles([file]);
                        if (target) {
                          onAutomationBindingChange({ kind: "target", target });
                        }
                      }}
                      onOpenLivePip={onOpenOperatorPip}
                      onOpenComputerConsole={onOpenComputerConsole}
                      onOpenBrowser={onOpenBrowser}
                      onOpenAutomationSetup={onOpenAutomationSetup}
                      placementMode={mode}
                    />
                    <span
                      aria-hidden
                      className="h-3 w-px bg-black/10 dark:bg-white/12"
                    />
                  </>
                )}

                <span
                  data-testid="intent-execution-track"
                  title={
                    instantAction ? instantAction.label : executionTrack.detail
                  }
                  className={cn(
                    "inline-flex items-center gap-1.5 text-[11px] font-normal",
                    instantAction
                      ? "text-amber-600 dark:text-amber-300"
                      : automationBinding?.kind === "work-computer" ||
                          (automationBinding?.kind === "target" &&
                            automationBinding.target.kind === "desktop_window")
                        ? "text-cyan-600 dark:text-cyan-300"
                        : automationBinding?.kind === "target"
                          ? "text-warning"
                          : executionTrack.track === "sandbox-web"
                            ? "text-warning"
                            : executionTrack.track === "device-gui"
                              ? "text-cyan-600 dark:text-cyan-300"
                              : "text-foreground/72 dark:text-white/75",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      instantAction
                        ? "bg-amber-400"
                        : automationBinding?.kind === "work-computer" ||
                            (automationBinding?.kind === "target" &&
                              automationBinding.target.kind ===
                                "desktop_window")
                          ? "bg-cyan-400"
                          : automationBinding?.kind === "target"
                            ? "bg-warning"
                            : executionTrack.track === "sandbox-web"
                              ? "bg-warning"
                              : executionTrack.track === "device-gui"
                                ? "bg-cyan-400"
                                : "bg-core/80",
                    )}
                  />
                  <span
                    className={cn(
                      "inline-block overflow-hidden whitespace-nowrap transition-all duration-200",
                      showTrackLabel
                        ? "max-w-[220px] opacity-100"
                        : "max-w-0 opacity-0 group-focus-within/composer:max-w-[220px] group-focus-within/composer:opacity-100",
                    )}
                  >
                    {instantAction
                      ? "本地直连 · 零延迟"
                      : automationBinding?.kind === "work-computer"
                        ? "Echo 隔离电脑 · 独占窗口"
                        : automationBinding?.kind === "target" &&
                            automationBinding.target.kind === "browser_tab"
                          ? "浏览器中继 · 实时操控"
                          : automationBinding?.kind === "target"
                            ? "桌面 UIA · 窗口绑定"
                            : executionTrack.label}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-1">
                {onOpenMemorySentinel && (
                  <button
                    type="button"
                    data-testid="open-memory-sentinel"
                    onClick={onOpenMemorySentinel}
                    aria-label="记忆与守卫"
                    className="inline-flex size-7 items-center justify-center rounded-lg text-foreground/72 transition-colors hover:bg-black/[0.05] hover:text-foreground dark:text-white/75 dark:hover:bg-white/[0.08]"
                    title="记忆与守卫 · 管理个人/家庭双层白盒记忆、Sentinel 污点守卫与代理符号凭证"
                  >
                    <BrainCircuitIcon className="size-3.5" aria-hidden />
                    <span className="sr-only">记忆与守卫</span>
                  </button>
                )}

                {onDispatchIntent && (
                  <PermissionIndicator
                    compact
                    mode={normalizePermissionMode(
                      settings.context.permission_mode,
                    )}
                    onModeChange={(permission_mode) =>
                      setSettings("context", { permission_mode })
                    }
                  />
                )}
              </div>
            </div>
          </div>

          <div
            className="mt-3 flex flex-wrap items-center justify-center gap-2"
            aria-label="起步示例"
          >
            {dedupedSuggestions
              .slice(0, visibleSuggestionLimit)
              .map((example) => (
              <div
                key={example.pinnedId ?? example.ambientId ?? example.label}
                className={cn(
                  "inline-flex items-center overflow-hidden rounded-full border backdrop-blur-xl transition-all",
                  example.source === "pinned"
                    ? theme === "theme-white"
                      ? "border-violet-400/50 bg-white/66 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_4px_14px_rgba(109,40,217,0.12)]"
                      : "border-violet-300/35 bg-violet-400/[0.14] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
                    : example.source === "ambient"
                      ? theme === "theme-white"
                        ? "border-core/40 bg-white/62 text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_4px_14px_rgba(37,99,235,0.12)]"
                        : "border-cyan-300/30 bg-cyan-400/[0.12] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
                      : theme === "theme-white"
                        ? "border-white/65 bg-white/50 text-foreground/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_4px_14px_rgba(12,28,52,0.10)]"
                        : "border-white/14 bg-white/[0.08] text-foreground/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]",
                )}
              >
                <button
                  type="button"
                  onClick={() => handleApplyExample(example)}
                  title={`${example.prompt}（点击填入意图框）`}
                  className="inline-flex items-center gap-1.5 py-1 pl-2.5 pr-2 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <span aria-hidden="true" className="flex shrink-0 items-center">
                    <EchoAppIcon
                      icon={example.icon.icon}
                      variant="square"
                      className="size-4"
                    />
                  </span>
                  <span>{example.label}</span>
                  {example.badge && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "rounded-full px-1.5 py-0.2 text-[10px] font-semibold",
                        example.source === "pinned"
                          ? "bg-violet-500/15 text-violet-700 dark:text-violet-200"
                          : "bg-core/15 text-core",
                      )}
                    >
                      {example.badge}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onAcceptSuggestion?.(example);
                    handleSubmitIntent("dispatch", example.prompt);
                  }}
                  aria-label={`立即执行 ${example.label}`}
                  title={`直接交给 Agent 执行：${example.label}`}
                  className="inline-flex items-center border-l border-black/10 px-2 py-1 text-[11px] font-semibold text-core transition-colors hover:bg-core/15 dark:border-white/14"
                >
                  <ZapIcon className="size-3" aria-hidden />
                </button>
                {example.source === "pinned" && example.pinnedId && (
                  <button
                    type="button"
                    onClick={() => {
                      setPinnedIntents(
                        removePinnedIntent(actor, example.pinnedId!),
                      );
                      toast.info("已取消固定工作流胶囊");
                    }}
                    aria-label={`取消固定 ${example.label}`}
                    title="移除该固定工作流"
                    className="inline-flex items-center border-l border-black/10 px-1.5 py-1 text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:border-white/14 dark:hover:bg-white/10"
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                )}
                {example.source === "ambient" && onDismissSuggestion && (
                  <button
                    type="button"
                    onClick={() => onDismissSuggestion(example)}
                    aria-label={`忽略建议 ${example.label}`}
                    title="暂时忽略这条主动提案"
                    className="inline-flex items-center border-l border-black/10 px-1.5 py-1 text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:border-white/14 dark:hover:bg-white/10"
                  >
                    <XIcon className="size-3" aria-hidden />
                  </button>
                )}
              </div>
            ))}
          </div>

          {showProactiveWhisper && proactiveWhisper && (
            <ProactiveAmbientWhisper
              whisper={proactiveWhisper}
              theme={theme}
              refreshing={proactiveInsightsRefreshing}
              onExecute={(whisper) => {
                if (onExecuteProactiveWhisper) {
                  onExecuteProactiveWhisper(whisper);
                } else {
                  handleSubmitIntent("dispatch", whisper.preparedPrompt);
                }
              }}
              onEdit={(whisper) => {
                setIntentInput(whisper.preparedPrompt);
                setHistoryCursor(-1);
                inputRef.current?.focus();
              }}
              onDismiss={(whisper) => onDismissProactiveWhisper?.(whisper)}
              onRefreshInsights={onRefreshProactiveInsights}
            />
          )}

          {incomingHandoffs && incomingHandoffs.length > 0 && (
            <div
              data-testid="desktop-tv-handoff-banner"
              data-desktop-interactive
              className={cn(
                "mt-3 flex w-full flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-4 py-2.5 text-left text-xs backdrop-blur-xl",
                theme === "theme-white"
                  ? "border-white/75 bg-white/72 text-foreground shadow-[0_12px_28px_-10px_rgba(12,28,52,0.18)]"
                  : "border-white/16 bg-card/78 text-foreground shadow-[0_14px_32px_-10px_rgba(0,0,0,0.5)]",
              )}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <TvIcon className="size-4 shrink-0 text-core" aria-hidden />
                <span className="truncate font-medium">
                  {`来自客厅大屏的接力：${incomingHandoffs[0]!.title}`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onAcceptHandoff?.(incomingHandoffs[0]!)}
                  className="rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  继续处理
                </button>
                <button
                  type="button"
                  onClick={() => onDismissHandoff?.(incomingHandoffs[0]!.id)}
                  className="rounded-lg border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                >
                  忽略
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 任务卡片：只呈现真实任务 */}
        <div
          className={cn(
            "pointer-events-none absolute inset-x-5 bottom-28 top-[clamp(14rem,27vh,19rem)] z-20 mx-auto flex max-w-[1120px] flex-col items-center gap-4 overflow-y-auto px-4 pb-6 transition-all duration-500",
            (mode === "pure" || backgroundSuppressed) &&
              "invisible translate-y-6 opacity-0",
          )}
          aria-hidden={mode === "pure" || backgroundSuppressed || undefined}
        >
          {visibleCards.length > 0 && (
            <div className="grid w-full gap-4 lg:grid-cols-2">
              {visibleCards.map((task) => {
                const status = taskStatusView(task);
                const progress = taskProgress(task);
                const headline = taskHeadline(task);
                const showHeadline = Boolean(
                  headline && headline.trim() !== task.title.trim(),
                );
                const sentinel = analyzeTaskSentinel(task);
                const artifacts = task.resultArtifacts ?? [];
                const cardPos = cardPositions[task.id] || { x: 0, y: 0 };
                const isDragging = activeDraggingCard === task.id;
                const updated = task.updatedAt ?? task.startedAt;
                return (
                  <article
                    key={task.id}
                    data-task-card="true"
                    aria-label={task.title}
                    className={cn(
                      "pointer-events-auto flex min-w-0 flex-col overflow-hidden rounded-[22px] border shadow-2xl backdrop-blur-2xl transition-shadow",
                      isDragging &&
                        "shadow-[0_30px_70px_rgba(0,0,0,0.5)] ring-2 ring-core/30",
                      theme === "theme-white"
                        ? "border-border bg-card/85 text-foreground shadow-[var(--echo-shadow-window)]"
                        : "border-border bg-card/90 text-foreground shadow-black/60",
                    )}
                    style={{
                      transform: `translate3d(${cardPos.x}px, ${cardPos.y}px, 0)`,
                      zIndex: isDragging ? 50 : 30,
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div
                      onPointerDown={(e) => handleCardDragStart(e, task.id)}
                      className="flex h-11 cursor-grab select-none items-center justify-between gap-2 px-5 pt-2 active:cursor-grabbing"
                      title="按住拖动可移动卡片"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <BotIcon
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                        <span className="truncate text-[13px] font-semibold text-muted-foreground">
                          {agentLabel(task.agentId)}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {sentinel.level === "tainted" && (
                          <span
                            title={sentinel.reason}
                            className="inline-flex items-center gap-1 rounded-full border border-breach/35 bg-breach/10 px-2 py-0.5 text-[11px] font-semibold text-breach"
                          >
                            <ShieldAlertIcon
                              className="size-3 shrink-0"
                              aria-hidden
                            />
                            Sentinel 污点守卫
                          </span>
                        )}
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-semibold",
                            TONE_CHIP[status.tone],
                          )}
                        >
                          {status.label}
                          {status.tone === "active" && progress != null
                            ? ` ${progress}%`
                            : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => handlePinToPip(task)}
                          className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
                          title="钉到右下角画中画"
                          aria-label="钉在画中画"
                        >
                          <PictureInPicture2Icon className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleHideTask(task)}
                          className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
                          title="从桌面隐藏（不影响任务本身）"
                          aria-label="从桌面隐藏"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-1 flex-col gap-3 px-5 pb-4 pt-1">
                      <h3 className="line-clamp-2 text-[16px] font-semibold leading-snug tracking-tight">
                        {task.title}
                      </h3>
                      {showHeadline && (
                        <p className="line-clamp-2 text-sm leading-6 text-muted-foreground">
                          {headline}
                        </p>
                      )}
                      {status.tone === "active" && (
                        <div
                          className="h-1 w-full overflow-hidden rounded-full bg-black/5 "
                          role="progressbar"
                          aria-label="任务进度"
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={progress ?? undefined}
                        >
                          <div
                            className={cn(
                              "h-full rounded-full bg-primary transition-all duration-500",
                              progress == null && "w-1/3 animate-pulse",
                            )}
                            style={
                              progress == null
                                ? undefined
                                : { width: `${progress}%` }
                            }
                          />
                        </div>
                      )}
                      {task.displayStatus === "waiting_approval" && (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-[13px]">
                          <ShieldAlertIcon className="size-4 shrink-0 text-warning" />
                          <span className="min-w-0 flex-1 text-warning">
                            {approvalText(task)}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {onRequestApprovalDecision &&
                              task.approval?.required !== false &&
                              !task.leaseHealth?.recoveryNeeded && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onRequestApprovalDecision(task, true)
                                    }
                                    className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                                  >
                                    批准
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onRequestApprovalDecision(task, false)
                                    }
                                    className="shrink-0 rounded-lg border border-breach/35 bg-breach/10 px-2.5 py-1 text-xs font-semibold text-breach transition-colors hover:bg-breach/20"
                                  >
                                    拒绝
                                  </button>
                                </>
                              )}
                            {onOpenTaskSpace && (
                              <button
                                type="button"
                                onClick={() => onOpenTaskSpace(task.id)}
                                className={cn(
                                  "shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                                  onRequestApprovalDecision &&
                                    task.approval?.required !== false &&
                                    !task.leaseHealth?.recoveryNeeded
                                    ? "border border-warning/35 bg-warning/15 text-warning hover:bg-warning/25"
                                    : "bg-warning text-primary-foreground hover:bg-warning",
                                )}
                              >
                                去处理
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      {artifacts.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {artifacts.slice(0, 3).map((artifact) => (
                            <button
                              key={artifact.resourceId}
                              type="button"
                              onClick={() =>
                                openTask(task, artifact.resourceId)
                              }
                              className="inline-flex max-w-[14rem] items-center gap-1.5 truncate rounded-lg bg-black/[0.04] px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-black/[0.08] hover:text-foreground dark:bg-white/[0.06]"
                              title={`打开产物：${artifact.relativePath}`}
                            >
                              <FileTextIcon className="size-3.5 shrink-0" />
                              <span className="truncate">{artifact.name}</span>
                            </button>
                          ))}
                          {artifacts.length > 3 && (
                            <span className="px-1 py-1 text-xs text-muted-foreground">
                              +{artifacts.length - 3}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <footer className="flex items-center justify-between gap-3 border-t border-black/5 px-5 py-3 text-xs ">
                      <span className="min-w-0 truncate text-muted-foreground">
                        {updated
                          ? `更新于 ${formatTimeAgo(updated, "zh-CN")}`
                          : ""}
                        {task.modelName ? ` · ${task.modelName}` : ""}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        {task.threadId && onHandoffTaskToTV && (
                          <button
                            type="button"
                            data-testid="handoff-task-to-tv"
                            onClick={() => onHandoffTaskToTV(task)}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                            title="授权并将此任务接力投送到客厅 TV 大屏继续"
                          >
                            <TvIcon className="size-3.5 shrink-0" aria-hidden />
                            投送到客厅
                          </button>
                        )}
                        {onOpenTaskSpace && (
                          <button
                            type="button"
                            onClick={() => onOpenTaskSpace(task.id)}
                            className="rounded-lg px-2 py-1 text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground"
                          >
                            查看详情
                          </button>
                        )}
                        {onOpenEphemeralResult && parseEphemeralResult(task) && (
                          <button
                            type="button"
                            data-testid="open-ephemeral-result"
                            onClick={() => onOpenEphemeralResult(task)}
                            className="inline-flex items-center gap-1 rounded-lg border border-core/35 bg-core/10 px-2.5 py-1 text-[11px] font-semibold text-core transition-colors hover:bg-core/20"
                          >
                            <SparklesIcon className="size-3" aria-hidden />
                            微界面
                          </button>
                        )}
                        {task.threadId && onOpenTask && (
                          <button
                            type="button"
                            onClick={() => openTask(task)}
                            className="rounded-lg bg-primary px-3 py-1 font-semibold text-primary-foreground shadow-sm shadow-black/20 transition-colors hover:bg-primary"
                          >
                            打开 →
                          </button>
                        )}
                      </div>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}

          {overflowCount > 0 && onOpenTaskSpace && (
            <button
              type="button"
              onClick={() => onOpenTaskSpace()}
              className="pointer-events-auto rounded-full bg-card/70 px-4 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur-md transition-colors hover:bg-card hover:text-foreground"
            >
              还有 {overflowCount} 个任务 · 打开任务空间 →
            </button>
          )}

          {tasks !== undefined &&
            visibleCards.length === 0 &&
            (tasksAvailable ? (
              <div
                data-testid="desktop-task-empty"
                className={cn(
                  "pointer-events-auto mt-1 flex max-w-fit items-center gap-2.5 rounded-full border px-4 py-2 text-xs backdrop-blur-xl",
                  theme === "theme-white"
                    ? "border-white/65 bg-white/55 text-foreground/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_8px_22px_-8px_rgba(0,0,0,0.12)]"
                    : "border-white/14 bg-card/45 text-muted-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_10px_24px_-8px_rgba(0,0,0,0.4)]",
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <ListChecksIcon
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span className="font-medium">
                  现在没有需要你关注的任务
                </span>
                {onOpenTaskSpace && (
                  <>
                    <span aria-hidden className="h-3 w-px bg-foreground/15" />
                    <button
                      type="button"
                      onClick={() => onOpenTaskSpace()}
                      className="font-medium text-core transition-colors hover:underline"
                    >
                      查看全部任务
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div
                data-testid="desktop-task-empty"
                className={cn(
                  "pointer-events-auto mt-2 flex max-w-fit flex-wrap items-center justify-center gap-2.5 rounded-full border px-4 py-2 text-xs backdrop-blur-xl",
                  theme === "theme-white"
                    ? "border-border bg-card/70 text-foreground"
                    : "border-border bg-card/60 text-foreground",
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <ListChecksIcon
                  className="size-3.5 shrink-0 text-warning"
                  aria-hidden
                />
                <span className="font-semibold">任务服务暂时不可用</span>
                <span className="text-muted-foreground">
                  稍后会自动重试；已有任务不会丢失。
                </span>
              </div>
            ))}
        </div>

        {/* 画中画：盯住一个真实任务；需要审批时引导到任务空间处理 */}
        {pipTask && (
          <AgentPipMonitor
            demo={false}
            initialCollapsed
            visible={mode === "workspace" && pipDismissedId !== pipTask.id}
            task={pipTask}
            onOpenPhoneMirror={onOpenPhoneMirror}
            onClose={() => {
              setPipDismissedId(pipTask.id);
              if (pinnedTaskId === pipTask.id) setPinnedTaskId(null);
            }}
            onExpandToWindow={() => {
              if (watchedTask) openTask(watchedTask);
            }}
            onReviewApproval={
              onOpenTaskSpace ? () => onOpenTaskSpace(pipTask.id) : undefined
            }
          />
        )}

        {/* 既有子节点（支持承载系统级窗口或扩展小组件） */}
        {children && (
          <div
            className={cn(
              "pointer-events-none absolute inset-0 z-10 transition-all duration-500",
              mode === "pure"
                ? "scale-95 opacity-0 pointer-events-none"
                : "scale-100 opacity-100 pointer-events-none [&>*]:pointer-events-auto",
            )}
          >
            {children}
          </div>
        )}
      </div>

      {isDragOver && (
        <div
          data-testid="desktop-spatial-drop-overlay"
          className={cn(
            "pointer-events-none absolute inset-4 z-50 flex flex-col items-center justify-center gap-3 rounded-[28px] border-2 border-dashed backdrop-blur-md transition-all duration-200",
            theme === "theme-white"
              ? "border-core/60 bg-white/55 text-foreground shadow-[inset_0_0_40px_rgba(37,99,235,0.12)]"
              : "border-cyan-300/65 bg-[#061826]/68 text-white shadow-[inset_0_0_54px_rgba(34,211,238,0.18)]",
          )}
        >
          <div className="flex size-14 items-center justify-center rounded-2xl bg-core/20 text-core shadow-lg ring-1 ring-core/40">
            <PaperclipIcon className="size-6" aria-hidden />
          </div>
          <p className="text-base font-semibold tracking-tight">
            松手投喂文件或图片给 Echo
          </p>
          <p className="text-xs opacity-80">
            桌面任意角落皆可接住文件 · 自动识别意图动作
          </p>
        </div>
      )}
    </div>
  );
}
