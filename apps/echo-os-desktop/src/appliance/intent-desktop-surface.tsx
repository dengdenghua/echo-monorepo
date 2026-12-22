"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { resolveExecutionTrack, useVoiceDictation } from "@/core/ambient";
import { currentActorId } from "@/core/auth/api";
import { useLocalSettings } from "@/core/settings/hooks";
import "@/styles/echo-glass-icons.css";
import "./intent-desktop.css";
import type { PipTask } from "./agent-pip-monitor";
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
import {
  DEFAULT_AGENT_ID,
  DESKTOP_CARD_LIMIT,
  getSafeInitialMode,
  getSafeInitialTheme,
  persistDesktopMode,
  readPersistedDesktopMode,
  roomForAgent,
  type DesktopMode,
  type DesktopTheme,
} from "./intent/intent-surface-helpers";
import type { IntentDesktopSurfaceProps } from "./intent-desktop-types";
import { useIntentComposerState } from "./intent-desktop-composer-state";
import {
  useCardDrag,
  useSurfaceAttachments,
  useSurfaceKeyboard,
} from "./intent-desktop-hooks";
import {
  IntentModeQuickBar,
  IntentPureHeader,
  IntentTopControlBar,
} from "./intent-desktop-header";
import { IntentDesktopComposer } from "./intent-desktop-composer";
import { IntentDesktopSuggestions } from "./intent-desktop-suggestions";
import { IntentDesktopTaskSection } from "./intent-desktop-task-section";
import {
  IntentDesktopOverlays,
  IntentPipOverlay,
} from "./intent-desktop-overlays";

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
export type { IntentDesktopSurfaceProps } from "./intent-desktop-types";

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
  // Let the first desktop paint and startup work finish before starting the
  // short reveal. Never delay input or replay it on a return from workspace.
  const [welcome, setWelcome] = useState<"pending" | "playing" | "done">(
    mode === "pure" ? "pending" : "done",
  );
  useEffect(() => {
    if (
      mode === "workspace" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      setWelcome("done");
      return;
    }
    if (welcome !== "pending") return;
    // One idle callback can still land between two long startup tasks.
    // Wait for two responsive frames, with a bound for low refresh rates.
    const start = performance.now();
    let previous = start;
    let readyFrames = 0;
    let frame: number;
    const reveal = (now: number) => {
      readyFrames = now - previous < 50 ? readyFrames + 1 : 0;
      if (readyFrames >= 2 || now - start >= 850) {
        setWelcome("playing");
        return;
      }
      previous = now;
      frame = window.requestAnimationFrame(reveal);
    };
    frame = window.requestAnimationFrame(reveal);
    return () => window.cancelAnimationFrame(frame);
  }, [mode, welcome]);
  const backgroundSuppressed =
    mode === "workspace" && suppressBackgroundSurface;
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
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [hiddenTaskIds, setHiddenTaskIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pinnedTaskId, setPinnedTaskId] = useState<string | null>(null);
  const [pipDismissedId, setPipDismissedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isAgentMenuOpen, setIsAgentMenuOpen] = useState(false);
  const agentMenuRef = useRef<HTMLDivElement>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setToolsOpen(false);
    setIsAgentMenuOpen(false);
  }, [actor, mode]);

  const {
    attachedItems,
    fileInputRef,
    isDragOver,
    appendAttachedFiles,
    removeAttachedFile,
    clearAttachedFiles,
    handleFileInputChange,
    handleSurfaceDragEnter,
    handleSurfaceDragOver,
    handleSurfaceDragLeave,
    handleSurfaceDrop,
    handleInputPaste,
  } = useSurfaceAttachments({
    inputRef,
    setIntentInput,
    onOpenTaskSpace,
  });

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

  const { cardPositions, activeDraggingCard, handleCardDragStart } =
    useCardDrag();

  // ---- 真实数据 ----
  const agentById = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents],
  );
  const defaultAgent =
    agentById.get(DEFAULT_AGENT_ID) ?? agentById.get("echo") ?? agents[0] ?? null;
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
        ? "已收起窗口，进入简洁桌面"
        : "已恢复多窗口工作台",
      { duration: 1600 },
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
    if (
      backgroundSuppressed ||
      (typeof document !== "undefined" &&
        document.documentElement.dataset.echoFocusMode === "true")
    ) {
      return;
    }
    if (
      typeof document !== "undefined" &&
      document.querySelector(
        '[data-testid="skydive-mini-pill"], [data-slot="popover-content"][data-state="open"], [data-slot="dropdown-menu-content"][data-state="open"]',
      )
    ) {
      return;
    }
    if (
      target.closest(
        "button, a, input, select, textarea, [role='button'], [role='tab'], [role='dialog'], [data-desktop-interactive], [data-task-card]",
      )
    ) {
      return;
    }
    toggleMode();
  };

  const handleVoiceShortcut = useCallback(() => {
    lastVoiceErrorRef.current = null;
    voice.toggle();
  }, [voice]);

  useSurfaceKeyboard({
    backgroundSuppressed,
    inputRef,
    mode,
    toggleMode,
    setRegionPointerOpen,
    onVoiceShortcut: handleVoiceShortcut,
  });

  const composer = useIntentComposerState({
    actor,
    mode,
    setMode,
    intentInput,
    setIntentInput,
    inputRef,
    attachedItems,
    clearAttachedFiles,
    selectedAgent,
    automationBinding,
    suggestions,
    proactiveWhisper,
    purePulseTask,
    ephemeralReadyTask,
    contextNodes,
    executionTrackType: executionTrack.track,
    voiceListening: voice.listening,
    voiceStop: voice.stop,
    handleSelectTheme,
    setRegionPointerOpen,
    onDispatchIntent,
    onOpenWorkbench,
    onExecuteInstantAction,
    onOpenEphemeralResult,
    onOpenLocalEphemeral,
    onQuickOfficeLayout,
  });

  submitDispatchRef.current = (utterance: string) => {
    composer.handleSubmitIntent("dispatch", utterance);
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
        <IntentTopControlBar
          mode={mode}
          theme={theme}
          onToggleMode={toggleMode}
          onSelectTheme={handleSelectTheme}
        />
      )}

      {/* 桌面主要视口区域 */}
      <div
        className={cn(
          "relative flex min-h-0 flex-1 flex-col items-center px-6",
          mode === "workspace"
            ? "justify-start overflow-y-auto pt-5 pb-32 [@media(max-height:760px)]:pt-2.5 md:pr-28 lg:pr-6"
            : "intent-canvas min-h-0 overflow-y-auto",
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
              : "intent-stage relative my-auto shrink-0",
          )}
          data-welcome={welcome === "done" ? undefined : welcome}
          aria-hidden={backgroundSuppressed || undefined}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(event) => {
            if (
              event.key !== "Escape" ||
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              !toolsOpen ||
              regionPointerOpen ||
              event.currentTarget.querySelector(
                '[role="menu"], [role="dialog"]',
              ) ||
              !event.currentTarget.contains(event.target as Node)
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            setToolsOpen(false);
            toolsTrigger.current?.focus();
          }}
        >
          {mode === "pure" && (
            <IntentPureHeader
              theme={theme}
              desktopTasks={desktopTasks}
              purePulseTask={purePulseTask}
              ephemeralReadyTask={ephemeralReadyTask}
              stagedHubCount={stagedHubCount}
              activeCount={activeCount}
              agentLabel={agentLabel}
              onRequestApprovalDecision={onRequestApprovalDecision}
              onOpenTask={openTask}
              onOpenTaskSpace={onOpenTaskSpace}
              onOpenSuperHub={onOpenSuperHub}
              onExitPureMode={() => setMode("workspace")}
              onOpenEphemeralResult={onOpenEphemeralResult}
              onDismissEphemeralResult={onDismissEphemeralResult}
            />
          )}

          <IntentDesktopComposer
            mode={mode}
            theme={theme}
            toolsOpen={toolsOpen}
            toolsTrigger={toolsTrigger}
            onToggleTools={() => setToolsOpen((open) => !open)}
            isDragOver={isDragOver}
            fileInputRef={fileInputRef}
            inputRef={inputRef}
            agentMenuRef={agentMenuRef}
            onFileInputChange={handleFileInputChange}
            automationBinding={automationBinding}
            boundTargetLabel={composer.boundTargetLabel}
            onAutomationBindingChange={onAutomationBindingChange}
            onOpenOperatorPip={onOpenOperatorPip}
            onOpenComputerConsole={onOpenComputerConsole}
            onOpenBrowser={onOpenBrowser}
            onOpenAutomationSetup={onOpenAutomationSetup}
            intentInput={intentInput}
            onIntentInputChange={(next) => {
              composer.resetHistoryCursor();
              setIntentInput(next);
            }}
            onInputKeyDown={composer.handleInputKeyDown}
            onInputPaste={handleInputPaste}
            selectedAgent={selectedAgent}
            hasCustomAgent={selectedAgent !== defaultAgent}
            agents={agents}
            isAgentMenuOpen={isAgentMenuOpen}
            setIsAgentMenuOpen={setIsAgentMenuOpen}
            onSelectAgent={setSelectedAgentId}
            instantAction={composer.instantAction}
            isCurrentPromptPinned={composer.isCurrentPromptPinned}
            onTogglePinCurrent={composer.handleTogglePinCurrent}
            canDispatchIntent={Boolean(onDispatchIntent)}
            canOpenWorkbench={Boolean(onOpenWorkbench)}
            canSubmitIntent={composer.canSubmitIntent}
            onSubmitIntent={composer.handleSubmitIntent}
            regionPointerOpen={regionPointerOpen}
            onOpenRegionPointer={() => setRegionPointerOpen(true)}
            canOpenEphemeralCanvas={Boolean(
              onOpenLocalEphemeral ||
              (ephemeralReadyTask && onOpenEphemeralResult),
            )}
            onOpenEphemeralCanvas={() =>
              composer.executeInstantAction({
                kind: "open-ephemeral-compare",
                label: "即时决策微界面",
                icon: "checklist",
                hint: "Enter",
              })
            }
            voice={voice}
            onVoiceButtonClick={handleVoiceShortcut}
            duplexVoiceEnabled={duplexVoiceEnabled}
            setDuplexVoiceEnabled={setDuplexVoiceEnabled}
            matchingSlashCommands={composer.matchingSlashCommands}
            onExecuteInstantAction={composer.executeInstantAction}
            urlIntentActions={composer.urlIntentActions}
            contextNodes={contextNodes}
            onDismissContextNode={onDismissContextNode}
            attachedItems={attachedItems}
            onRemoveAttachedFile={removeAttachedFile}
            onAttachAppshot={appendAttachedFiles}
            fileIntentActions={composer.fileIntentActions}
            showPlanPreview={composer.showPlanPreview}
            planPreview={composer.planPreview}
            skippedStepIds={composer.skippedStepIds}
            onTogglePlanStep={composer.togglePlanStep}
            onDismissPlanPreview={composer.dismissPlanPreview}
            executionTrack={executionTrack}
            showTrackLabel={composer.showTrackLabel}
            onOpenMemorySentinel={onOpenMemorySentinel}
            permissionMode={
              typeof settings.context.permission_mode === "string"
                ? settings.context.permission_mode
                : undefined
            }
            onPermissionModeChange={(permission_mode) =>
              setSettings("context", { permission_mode })
            }
          />

          <IntentDesktopSuggestions
            key={actor}
            mode={mode}
            theme={theme}
            dedupedSuggestions={composer.dedupedSuggestions}
            visibleSuggestionLimit={composer.visibleSuggestionLimit}
            onApplyExample={composer.handleApplyExample}
            onDispatchExample={(example) => {
              onAcceptSuggestion?.(example);
              composer.handleSubmitIntent("dispatch", example.prompt);
            }}
            onRemovePinnedIntent={composer.handleRemovePinned}
            onDismissSuggestion={onDismissSuggestion}
            showProactiveWhisper={composer.showProactiveWhisper}
            proactiveWhisper={proactiveWhisper}
            proactiveInsightsRefreshing={proactiveInsightsRefreshing}
            onExecuteWhisper={(whisper) => {
              if (onExecuteProactiveWhisper) {
                onExecuteProactiveWhisper(whisper);
              } else {
                composer.handleSubmitIntent("dispatch", whisper.preparedPrompt);
              }
            }}
            onEditWhisper={(whisper) =>
              composer.handleEditPrompt(whisper.preparedPrompt)
            }
            onDismissWhisper={(whisper) => onDismissProactiveWhisper?.(whisper)}
            onRefreshProactiveInsights={onRefreshProactiveInsights}
            hasPurePulseTask={Boolean(purePulseTask)}
            ambientContextCards={ambientContextCards}
            onInspectTask={(taskId) => onOpenTaskSpace?.(taskId)}
            incomingHandoffs={incomingHandoffs}
            onAcceptHandoff={onAcceptHandoff}
            onDismissHandoff={onDismissHandoff}
          />
          {(mode === "workspace" || toolsOpen || activeCount > 0) && (
            <IntentModeQuickBar
              mode={mode}
              theme={theme}
              activeCount={activeCount}
              modeShortcutLabel={modeShortcutLabel}
              onToggleMode={toggleMode}
              onQuickOfficeLayout={onQuickOfficeLayout}
            />
          )}
        </div>

        <IntentDesktopTaskSection
          mode={mode}
          backgroundSuppressed={backgroundSuppressed}
          theme={theme}
          desktopTasks={desktopTasks}
          visibleCards={visibleCards}
          overflowCount={overflowCount}
          tasksDefined={tasks !== undefined}
          tasksAvailable={tasksAvailable}
          stagedHubCount={stagedHubCount}
          cardPositions={cardPositions}
          activeDraggingCard={activeDraggingCard}
          agentLabel={agentLabel}
          onCardDragStart={handleCardDragStart}
          onPinToPip={handlePinToPip}
          onHideTask={handleHideTask}
          onOpenTask={openTask}
          onOpenTaskSpace={onOpenTaskSpace}
          onRequestApprovalDecision={onRequestApprovalDecision}
          onHandoffTaskToTV={onHandoffTaskToTV}
          onOpenEphemeralResult={onOpenEphemeralResult}
          onOpenSuperHub={onOpenSuperHub}
        />

        <IntentPipOverlay
          pipTask={pipTask}
          visible={mode === "workspace" && pipDismissedId !== pipTask?.id}
          watchedTask={watchedTask}
          onOpenPhoneMirror={onOpenPhoneMirror}
          onClose={(taskId) => {
            setPipDismissedId(taskId);
            if (pinnedTaskId === taskId) setPinnedTaskId(null);
          }}
          onOpenTask={openTask}
          onOpenTaskSpace={onOpenTaskSpace}
        />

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

      <IntentDesktopOverlays
        theme={theme}
        isDragOver={isDragOver}
        regionPointerOpen={regionPointerOpen}
        onCloseRegionPointer={() => setRegionPointerOpen(false)}
        onRecordContextNode={onRecordContextNode}
        onStageRegionToSuperHub={onStageRegionToSuperHub}
        onOpenLocalEphemeral={onOpenLocalEphemeral}
        onDispatchPrompt={(prompt) =>
          composer.handleSubmitIntent("dispatch", prompt)
        }
      />
    </div>
  );
}
