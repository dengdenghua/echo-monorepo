"use client";

import {
  lazy,
  Suspense,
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
  CheckIcon,
  ChevronDownIcon,
  Columns2Icon,
  CrosshairIcon,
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
  ShieldCheckIcon,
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
  resolveExecutionTrack,
  useVoiceDictation,
  type CrossScreenHandoff,
} from "@/core/ambient";
import { currentActorId } from "@/core/auth/api";
import { useLocalSettings } from "@/core/settings/hooks";
import { normalizePermissionMode } from "@/core/permissions";
import { PermissionIndicator } from "@/components/workspace/permission-indicator";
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
import type { PipTask } from "./agent-pip-monitor";
const AgentPipMonitor = lazy(() =>
  import("./agent-pip-monitor").then((m) => ({ default: m.AgentPipMonitor })),
);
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
} from "./task-presentation";
import type { ProactiveWhisper } from "./proactive-ambient-engine";
import { ProactiveAmbientWhisper } from "./proactive-ambient-whisper";
import {
  ATTACHMENT_FALLBACK_PROMPT,
  DEFAULT_AGENT_ID,
  DEFAULT_INTENT_SUGGESTIONS,
  DESKTOP_CARD_LIMIT,
  INTENT_EXAMPLES,
  formatAttachmentSize,
  getSafeInitialMode,
  getSafeInitialTheme,
  persistDesktopMode,
  readPersistedDesktopMode,
  revokePreviewUrl,
  roomForAgent,
  type AttachedComposerFile,
  type DesktopAgentOption,
  type DesktopMode,
  type DesktopTheme,
  type IntentSuggestion,
} from "./intent/intent-surface-helpers";
import { AgentMenuAvatar } from "./intent/intent-agent-avatar";
import { AmbientContextRack } from "./intent/ambient-context-rack";
import { ConcurrentOrchestrationStrip } from "./intent/concurrent-orchestration-strip";
import { IntentPureStatusBar } from "./intent/intent-pure-pulse-pill";
import { IntentTaskCard } from "./intent/intent-task-card";
import type { ScreenRegionCapture } from "./intent/screen-region-pointer";
const ScreenRegionPointerOverlay = lazy(() =>
  import("./intent/screen-region-pointer").then((m) => ({
    default: m.ScreenRegionPointerOverlay,
  })),
);
import type {
  ContextGraphNode,
  RecordContextNodeInput,
} from "./context-graph";
import { createLocalEphemeralTask } from "./ephemeral-result-parser";

export {
  DEFAULT_INTENT_SUGGESTIONS,
  persistDesktopMode,
  readPersistedDesktopMode,
  roomForAgent,
  type DesktopAgentOption,
  type DesktopMode,
  type DesktopTheme,
  type IntentSuggestion,
} from "./intent/intent-surface-helpers";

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
  ambientContextCards?: readonly ProactiveWhisper[];
  stagedHubCount?: number;
  onOpenSuperHub?: () => void;
  proactiveInsightsRefreshing?: boolean;
  onExecuteProactiveWhisper?: (whisper: ProactiveWhisper) => void;
  onDismissProactiveWhisper?: (whisper: ProactiveWhisper) => void;
  onRefreshProactiveInsights?: () => void;
  ephemeralReadyTask?: EchoTaskProjection | null;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
  onDismissEphemeralResult?: (taskId: string) => void;
  contextNodes?: readonly ContextGraphNode[];
  onDismissContextNode?: (nodeId: string) => void;
  onRecordContextNode?: (input: RecordContextNodeInput) => void;
  onStageRegionToSuperHub?: (capture: ScreenRegionCapture) => void;
  onOpenLocalEphemeral?: (task: EchoTaskProjection) => void;
  onOpenAutomationSetup?: () => void;
  /** 工作台模式有前景窗口或专注模式开启时，自动退隐背景浮层与任务卡片避免透底干扰。 */
  suppressBackgroundSurface?: boolean;
  /** 纯净态直达办公布局预设（编程双栏 / 调研双栏 / 极简专注）。 */
  onQuickOfficeLayout?: (preset: "coding" | "research" | "focus") => void;
  children?: ReactNode;
  className?: string;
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
  ambientContextCards = [],
  stagedHubCount = 0,
  onOpenSuperHub,
  proactiveInsightsRefreshing = false,
  onExecuteProactiveWhisper,
  onDismissProactiveWhisper,
  onRefreshProactiveInsights,
  ephemeralReadyTask = null,
  onOpenEphemeralResult,
  onDismissEphemeralResult,
  contextNodes = [],
  onDismissContextNode,
  onRecordContextNode,
  onStageRegionToSuperHub,
  onOpenLocalEphemeral,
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
    const handleCompanionTextDrop = (event: Event) => {
      const detail = (
        event as CustomEvent<{ text?: string; claimed?: boolean }>
      ).detail;
      const clean = detail?.text?.trim();
      if (!clean) return;
      detail.claimed = true;
      setIntentInput((prev) =>
        !prev.trim() ? clean : /\s$/.test(prev) ? `${prev}${clean}` : `${prev} ${clean}`,
      );
      inputRef.current?.focus();
      toast.success("已将拖入内容填入意图栏");
    };
    const handleCompanionQuickAction = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          action?: string;
          taskId?: string;
        }>
      ).detail;
      if (detail?.action === "open-task-space") {
        onOpenTaskSpace?.(detail.taskId);
        return;
      }
      if (detail?.action === "focus-intent") {
        inputRef.current?.focus();
      }
    };
    window.addEventListener(COMPANION_FILE_DROP_EVENT, handleCompanionDrop);
    window.addEventListener("echo:companion-text-drop", handleCompanionTextDrop);
    window.addEventListener(
      "echo:companion-quick-action",
      handleCompanionQuickAction,
    );
    return () => {
      window.removeEventListener(COMPANION_FILE_DROP_EVENT, handleCompanionDrop);
      window.removeEventListener(
        "echo:companion-text-drop",
        handleCompanionTextDrop,
      );
      window.removeEventListener(
        "echo:companion-quick-action",
        handleCompanionQuickAction,
      );
    };
  }, [appendAttachedFiles, onOpenTaskSpace]);

  const [regionPointerOpen, setRegionPointerOpen] = useState(false);
  const [duplexVoiceEnabled, setDuplexVoiceEnabled] = useState(false);
  const submitDispatchRef = useRef<(prompt: string) => void>(() => {});

  const voice = useVoiceDictation({
    duplex: duplexVoiceEnabled,
    onTranscript: (finalText) => {
      setIntentInput((prev) => {
        if (!prev.trim()) return finalText;
        return /\s$/.test(prev)
          ? `${prev}${finalText}`
          : `${prev} ${finalText}`;
      });
    },
    onUtteranceComplete: (finalUtterance) => {
      submitDispatchRef.current(finalUtterance);
    },
    onVoiceCommand: (command) => {
      if (command === "region_capture") {
        setRegionPointerOpen(true);
        return true;
      }
      if (command === "open_tasks" && onOpenTaskSpace) {
        onOpenTaskSpace();
        return true;
      }
      if (command === "open_superhub" && onOpenSuperHub) {
        onOpenSuperHub();
        return true;
      }
      return false;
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
      // Alt+S 切换屏幕区域圈选指代
      if (e.altKey && (e.key.toLowerCase() === "s" || e.code === "KeyS")) {
        e.preventDefault();
        setRegionPointerOpen((prev) => !prev);
        return;
      }
      // Alt+V 切换全双工/语音听写
      if (e.altKey && (e.key.toLowerCase() === "v" || e.code === "KeyV")) {
        e.preventDefault();
        lastVoiceErrorRef.current = null;
        voice.toggle();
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
  }, [backgroundSuppressed, mode, toggleMode, voice]);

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
      if (action.kind === "region-capture") {
        setRegionPointerOpen(true);
        setIntentInput("");
        return true;
      }
      if (action.kind === "open-ephemeral-compare") {
        if (ephemeralReadyTask && onOpenEphemeralResult) {
          onOpenEphemeralResult(ephemeralReadyTask);
          setIntentInput("");
          return true;
        }
        if (onOpenLocalEphemeral) {
          const topCtx = contextNodes[0];
          const localTask = createLocalEphemeralTask({
            title: topCtx ? `围绕「${topCtx.label}」生成即时决策台` : "AI-Native 即时方案决策台",
            summary: [
              "```echo-ui",
              JSON.stringify({
                kind: "decision",
                title: topCtx ? `${topCtx.label} · 处置建议` : "即时多方案交互决策台",
                intro: topCtx?.summary || "无需打开重型窗口，直接勾选并拍板下一步行动：",
                options: [
                  {
                    id: "opt-summarize",
                    title: "提炼要点并生成可追踪待办",
                    recommended: true,
                    risk: "low",
                    summary: "整理当前桌面上下文，生成结构化清单并保留撤回轨迹。",
                    actionLabel: "立即整理并执行",
                    actionPrompt: topCtx
                      ? `结合当前上下文「${topCtx.label}」提炼关键待办与执行建议`
                      : "帮我梳理今天最高优先级的 3 项待办并准备执行方案",
                  },
                  {
                    id: "opt-sandbox",
                    title: "深度核查并预演改动方案",
                    risk: "medium",
                    summary: "先分析潜在风险与关联影响，在审批门前列出完整方案。",
                    actionLabel: "先出预演方案",
                    actionPrompt: topCtx
                      ? `针对「${topCtx.label}」做深度风险检查并生成可确认的预演计划`
                      : "检查系统近期任务与文件变更，生成一份安全审计与整理预演方案",
                  },
                ],
                quickActions: [
                  {
                    id: "open-region",
                    label: "框选当前屏幕补充上下文",
                    prompt: "我需要补充屏幕区域截图信息后再进一步分析",
                  },
                ],
              }),
              "```",
            ].join("\n"),
          });
          onOpenLocalEphemeral(localTask);
          setIntentInput("");
          return true;
        }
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

  submitDispatchRef.current = (utterance: string) => {
    handleSubmitIntent("dispatch", utterance);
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
    const hasFailureWhisper = Boolean(
      showProactiveWhisper &&
        proactiveWhisper &&
        (proactiveWhisper.category === "recovery" ||
          /失败|故障|未能完成/.test(
            `${proactiveWhisper.eyebrow}${proactiveWhisper.title}`,
          )),
    );
    return activeSuggestions.filter((item) => {
      if (item.source === "pinned") return true;
      const text = `${item.label}${item.prompt}`;
      if ((hasFailedPulse || hasFailureWhisper) && /失败|排查.*任务/.test(text))
        return false;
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
      <div
        className={cn(
          "relative flex flex-1 flex-col items-center px-6",
          mode === "workspace"
            ? "justify-start overflow-y-auto pt-5 pb-28 md:pr-28 lg:pr-6"
            : "justify-center pb-20",
        )}
      >
        {/* 中央意图核心 */}
        <div
          className={cn(
            "z-30 flex w-full flex-col items-center text-center transition-all duration-200",
            mode === "workspace"
              ? backgroundSuppressed
                ? "pointer-events-none invisible absolute inset-x-4 top-6 mx-auto max-w-[680px] scale-[0.985] opacity-0"
                : "relative max-w-[680px] shrink-0"
              : "relative max-w-2xl translate-y-0 scale-100 opacity-100",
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
                "group inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium backdrop-blur-md transition-colors active:scale-[0.98]",
                theme === "theme-white"
                  ? "border-black/10 bg-white/44 text-foreground/82 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] hover:bg-white/68"
                  : "border-white/14 bg-white/[0.06] text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-white/[0.13]",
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
              <kbd className="font-mono text-[10.5px] opacity-70">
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
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium backdrop-blur-md transition-colors active:scale-[0.98]",
                  theme === "theme-white"
                    ? "border-black/10 bg-white/44 text-foreground/82 shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] hover:bg-white/68"
                    : "border-white/14 bg-white/[0.06] text-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:bg-white/[0.13]",
                )}
              >
                <Columns2Icon className="size-3.5 text-core" aria-hidden />
                <span>编程双栏</span>
              </button>
            )}
          </div>

          {mode === "pure" && (
            <>
              <div className="mb-2.5 w-full">
                <ConcurrentOrchestrationStrip
                  tasks={desktopTasks}
                  theme={theme}
                  stagedHubCount={stagedHubCount}
                  agentLabel={agentLabel}
                  onRequestApprovalDecision={onRequestApprovalDecision}
                  onOpenTask={openTask}
                  onOpenTaskSpace={onOpenTaskSpace}
                  onOpenSuperHub={onOpenSuperHub}
                />
              </div>
              <IntentPureStatusBar
                theme={theme}
                purePulseTask={purePulseTask}
                ephemeralReadyTask={ephemeralReadyTask}
                agentLabel={agentLabel}
                onRequestApprovalDecision={onRequestApprovalDecision}
                onOpenTask={onOpenTask}
                onOpenTaskSpace={onOpenTaskSpace}
                onExitPureMode={() => setMode("workspace")}
                onOpenEphemeralResult={onOpenEphemeralResult}
                onDismissEphemeralResult={onDismissEphemeralResult}
              />
            </>
          )}

          {mode === "pure" && (
            <>
              <p
                data-testid="desktop-moment-eyebrow"
                title={desktopMoment.hint}
                className={cn(
                  "mb-2.5 inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[11px] font-medium tracking-wide backdrop-blur-md",
                  theme === "theme-white"
                    ? "border-white/82 bg-white/64 text-foreground/88 shadow-[0_2px_10px_rgba(12,28,52,0.08)]"
                    : "border-white/16 bg-white/[0.08] text-white/88 shadow-[0_2px_10px_rgba(0,0,0,0.35)]",
                )}
              >
                <span aria-hidden className="size-1.5 rounded-full bg-core/90" />
                <span>{desktopMoment.eyebrow}</span>
              </p>
              <h1
                className={cn(
                  "text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[32px]",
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
              "group/composer echo-intent-composer-hero mt-6 w-full rounded-[22px] border p-4 backdrop-blur-2xl transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:-translate-y-0.5 focus-within:ring-2 focus-within:ring-core/30",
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
                data-testid="intent-region-capture-button"
                onClick={() => setRegionPointerOpen(true)}
                aria-label="圈选屏幕区域作为上下文"
                title="圈选屏幕区域并直接下达意图 (Alt+S)"
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2 text-xs font-medium transition-colors",
                  regionPointerOpen
                    ? "bg-core/15 text-core"
                    : "text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
                )}
              >
                <CrosshairIcon className="size-3.5" />
                <span className="hidden sm:inline">圈选</span>
              </button>
              {(onOpenLocalEphemeral ||
                (ephemeralReadyTask && onOpenEphemeralResult)) && (
                <button
                  type="button"
                  data-testid="intent-ephemeral-canvas-btn"
                  onClick={() =>
                    executeInstantAction({
                      kind: "open-ephemeral-compare",
                      label: "即时决策微界面",
                      icon: "checklist",
                      hint: "Enter",
                    })
                  }
                  aria-label="打开即时微界面"
                  title="即时生成交互决策微界面（随需生长、用完即消）"
                  className={cn(
                    "inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border px-2 text-xs font-medium transition-colors",
                    theme === "theme-white"
                      ? "border-black/10 bg-black/[0.03] text-foreground/80 hover:border-core/35 hover:bg-core/10 hover:text-core"
                      : "border-white/12 bg-white/[0.05] text-foreground/85 hover:border-cyan-400/35 hover:bg-cyan-400/12 hover:text-cyan-200",
                  )}
                >
                  <SparklesIcon className="size-3.5 text-core" />
                  <span className="hidden sm:inline">微界面</span>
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

            {(voice.listening || voice.speaking) && (
              <div
                role="status"
                aria-live="polite"
                data-testid="intent-voice-duplex-bar"
                className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-left text-xs text-emerald-700 dark:text-emerald-300"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="size-2 shrink-0 animate-ping rounded-full bg-cyan-400" />
                  <span className="truncate font-medium">
                    {voice.speaking
                      ? "正在语音播报（可随时开口打断）…"
                      : voice.interimTranscript ||
                        (voice.duplex ? "全双工聆听中（说完自动提交）…" : "正在聆听…")}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="intent-voice-duplex-toggle"
                    aria-pressed={duplexVoiceEnabled}
                    onClick={() => {
                      const next = !duplexVoiceEnabled;
                      setDuplexVoiceEnabled(next);
                      voice.setDuplex(next);
                    }}
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors",
                      duplexVoiceEnabled
                        ? "border-emerald-500/45 bg-emerald-500/20 text-emerald-700 dark:text-emerald-200"
                        : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    全双工
                  </button>
                  <button
                    type="button"
                    data-testid="intent-voice-interrupt-btn"
                    onClick={() => voice.interrupt()}
                    className="rounded-md border border-red-500/35 bg-red-500/10 px-2 py-0.5 text-[10px] font-semibold text-red-600 hover:bg-red-500/20 dark:text-red-300"
                  >
                    打断 / 停止
                  </button>
                </div>
              </div>
            )}

            {contextNodes.length > 0 && (
              <div
                data-testid="intent-context-graph-bar"
                className="mt-2 flex flex-wrap items-center gap-1.5"
                aria-label="实时上下文图谱节点"
              >
                <span className="text-[11px] font-medium text-muted-foreground">
                  实时上下文
                </span>
                {contextNodes.slice(0, 3).map((node) => (
                  <span
                    key={node.id}
                    className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-core/25 bg-core/8 py-0.5 pl-2 pr-1 text-[11px] text-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setIntentInput((prev) =>
                          prev.trim()
                            ? `${prev.trim()} @${node.label}`
                            : `结合「${node.label}」继续处理：`,
                        );
                        inputRef.current?.focus();
                      }}
                      title={node.summary || node.label}
                      className="truncate font-medium hover:text-core"
                    >
                      {node.label}
                    </button>
                    {onDismissContextNode && (
                      <button
                        type="button"
                        aria-label={`移除上下文 ${node.label}`}
                        onClick={() => onDismissContextNode(node.id)}
                        className="rounded-full p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                      >
                        <XIcon className="size-2.5" />
                      </button>
                    )}
                  </span>
                ))}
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
            <div className="relative mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2 opacity-80 transition-opacity duration-200 group-hover/composer:opacity-100 group-focus-within/composer:opacity-100 dark:border-white/[0.08]">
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
                      "inline-block max-w-[220px] truncate whitespace-nowrap transition-opacity duration-200",
                      showTrackLabel
                        ? "opacity-100"
                        : "opacity-80 group-focus-within/composer:opacity-100",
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
                    <ShieldCheckIcon className="size-3.5" aria-hidden />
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

          {!(mode === "pure" && purePulseTask) &&
            ambientContextCards.length > 0 && (
              <AmbientContextRack
                cards={ambientContextCards}
                theme={theme}
                onExecute={(card) => {
                  if (onExecuteProactiveWhisper) {
                    onExecuteProactiveWhisper(card);
                  } else {
                    handleSubmitIntent("dispatch", card.preparedPrompt);
                  }
                }}
                onEdit={(card) => {
                  setIntentInput(card.preparedPrompt);
                  setHistoryCursor(-1);
                  inputRef.current?.focus();
                }}
                onInspectTask={(taskId) => onOpenTaskSpace?.(taskId)}
                onDismiss={(card) => onDismissProactiveWhisper?.(card)}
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
            "w-full max-w-[780px] xl:max-w-[880px] flex-col items-center gap-3.5 px-1 pb-6",
            mode === "pure" || backgroundSuppressed
              ? "pointer-events-none invisible absolute inset-x-5 top-0 z-10 mx-auto flex translate-y-3 opacity-0 transition-opacity duration-75"
              : "pointer-events-none relative z-20 mt-4 flex shrink-0 transition-[opacity,transform] duration-200 ease-out",
          )}
          aria-hidden={mode === "pure" || backgroundSuppressed || undefined}
        >
          {mode === "workspace" && !backgroundSuppressed && (
            <div className="pointer-events-auto flex w-full justify-center">
              <ConcurrentOrchestrationStrip
                tasks={desktopTasks}
                theme={theme}
                stagedHubCount={stagedHubCount}
                agentLabel={agentLabel}
                onRequestApprovalDecision={onRequestApprovalDecision}
                onOpenTask={openTask}
                onOpenTaskSpace={onOpenTaskSpace}
                onOpenSuperHub={onOpenSuperHub}
              />
            </div>
          )}
          {visibleCards.length > 0 && (
            <div className="grid w-full gap-3.5 xl:grid-cols-2">
              {visibleCards.map((task) => (
                <IntentTaskCard
                  key={task.id}
                  task={task}
                  theme={theme}
                  cardPosition={cardPositions[task.id] || { x: 0, y: 0 }}
                  isDragging={activeDraggingCard === task.id}
                  agentLabel={agentLabel(task.agentId)}
                  onCardDragStart={handleCardDragStart}
                  onPinToPip={handlePinToPip}
                  onHideTask={handleHideTask}
                  onOpenTask={openTask}
                  onOpenTaskSpace={onOpenTaskSpace}
                  onRequestApprovalDecision={onRequestApprovalDecision}
                  onHandoffTaskToTV={onHandoffTaskToTV}
                  onOpenEphemeralResult={onOpenEphemeralResult}
                />
              ))}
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
                  "pointer-events-auto mt-1 flex max-w-fit items-center gap-2 rounded-full px-3.5 py-1 text-[11.5px] transition-opacity hover:opacity-100",
                  theme === "theme-white"
                    ? "border border-border/50 bg-white/60 px-4 py-1.5 text-foreground/85 opacity-90 shadow-[0_2px_10px_rgba(12,28,52,0.06)] backdrop-blur-md"
                    : "text-muted-foreground opacity-80",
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
          <Suspense fallback={null}>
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
          </Suspense>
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

      {regionPointerOpen && (
        <Suspense fallback={null}>
          <ScreenRegionPointerOverlay
            open={regionPointerOpen}
            onClose={() => setRegionPointerOpen(false)}
            onDispatchWithRegion={(cap, userPrompt) => {
              onRecordContextNode?.({
                kind: "region_capture",
                label: cap.appHint,
                source: "screen-region-pointer",
                summary: cap.textSnippet || userPrompt,
                appHint: cap.appHint,
                region: cap.rect,
              });
              const snippetPart = cap.textSnippet
                ? `（区域内容：${cap.textSnippet.slice(0, 180)}）`
                : "";
              handleSubmitIntent(
                "dispatch",
                `针对屏幕圈选区域「${cap.appHint}」${snippetPart}：${userPrompt}`,
              );
            }}
            onStageToSuperHub={(cap) => {
              onRecordContextNode?.({
                kind: "region_capture",
                label: cap.appHint,
                source: "screen-region-pointer",
                summary: cap.textSnippet || cap.appHint,
                appHint: cap.appHint,
                region: cap.rect,
              });
              onStageRegionToSuperHub?.(cap);
              toast.success(`已将「${cap.appHint}」圈选内容放入中转站`);
            }}
            onOpenEphemeralPreview={(cap) => {
              onRecordContextNode?.({
                kind: "region_capture",
                label: cap.appHint,
                source: "screen-region-pointer",
                summary: cap.textSnippet || cap.appHint,
                appHint: cap.appHint,
                region: cap.rect,
              });
              if (!onOpenLocalEphemeral) {
                handleSubmitIntent(
                  "dispatch",
                  `请提取并结构化解析「${cap.appHint}」的内容：${cap.textSnippet}`,
                );
                return;
              }
              onOpenLocalEphemeral(
                createLocalEphemeralTask({
                  title: `屏幕圈选瞬态拆解 · ${cap.appHint}`,
                  summary: [
                    "```echo-ui",
                    JSON.stringify({
                      kind: "decision",
                      title: `${cap.appHint} · 即时处理台`,
                      intro: cap.textSnippet || "已捕获屏幕坐标区域，可直接选择下一步行动：",
                      options: [
                        {
                          id: "reg-sum",
                          title: "提炼要点与异常项",
                          recommended: true,
                          risk: "low",
                          summary: "提取选中区域的关键数据并梳理结构化结论。",
                          actionLabel: "立即提炼要点",
                          actionPrompt: `请提取并分析屏幕区域「${cap.appHint}」（${cap.textSnippet}）的核心要点与异常项`,
                        },
                        {
                          id: "reg-todo",
                          title: "生成可执行待办与回复草稿",
                          risk: "low",
                          summary: "把当前关注区域直接转换成后续工作流与沟通草稿。",
                          actionLabel: "生成回复与待办",
                          actionPrompt: `围绕屏幕区域「${cap.appHint}」（${cap.textSnippet}），生成跟进待办清单与沟通回复草稿`,
                        },
                      ],
                    }),
                    "```",
                  ].join("\n"),
                }),
              );
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
