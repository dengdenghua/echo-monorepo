import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import { readDesktopExecutionEngine } from "./intent-desktop-composer-extras";
import { formatAutomationBindingLabel, type DesktopAutomationBinding } from "./desktop-automation-target-picker";
import type { ContextGraphNode } from "./context-graph";
import {
  extractIntentUrl,
  inferFileIntentActions,
  inferIntentPlanPreview,
  inferUrlIntentActions,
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
import { buildCompareEphemeralTask } from "./intent-desktop-ephemeral";
import {
  ATTACHMENT_FALLBACK_PROMPT,
  INTENT_EXAMPLES,
  type AttachedComposerFile,
  type DesktopAgentOption,
  type DesktopMode,
  type DesktopTheme,
  type IntentSuggestion,
} from "./intent/intent-surface-helpers";
import type { ProactiveWhisper } from "./proactive-ambient-engine";
import { FAILED_TASK_STATUSES, type EchoTaskProjection } from "./task-space";

interface UseIntentComposerStateOptions {
  actor: string;
  mode: DesktopMode;
  setMode: (nextOrFn: DesktopMode | ((prev: DesktopMode) => DesktopMode)) => void;
  intentInput: string;
  setIntentInput: Dispatch<SetStateAction<string>>;
  inputRef: RefObject<HTMLInputElement | null>;
  attachedItems: readonly AttachedComposerFile[];
  clearAttachedFiles: () => void;
  selectedAgent: DesktopAgentOption | null;
  automationBinding: DesktopAutomationBinding;
  suggestions?: readonly IntentSuggestion[];
  proactiveWhisper: ProactiveWhisper | null;
  purePulseTask: EchoTaskProjection | null;
  ephemeralReadyTask: EchoTaskProjection | null;
  contextNodes: readonly ContextGraphNode[];
  executionTrackType: string;
  voiceListening: boolean;
  voiceStop: () => void;
  handleSelectTheme: (theme: DesktopTheme) => void;
  setRegionPointerOpen: (open: boolean) => void;
  onDispatchIntent?: (
    prompt: string,
    agentId?: string,
    files?: File[],
    engine?: import("@/core/realtime/execution-policy").ExecutionEnginePreference,
  ) => Promise<boolean>;
  onOpenWorkbench?: (prompt?: string, agentId?: string, files?: File[]) => void;
  onExecuteInstantAction?: (action: InstantDesktopAction) => boolean | void;
  onOpenEphemeralResult?: (task: EchoTaskProjection) => void;
  onOpenLocalEphemeral?: (task: EchoTaskProjection) => void;
  onQuickOfficeLayout?: (preset: "coding" | "research" | "focus") => void;
}

export function useIntentComposerState({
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
  executionTrackType,
  voiceListening,
  voiceStop,
  handleSelectTheme,
  setRegionPointerOpen,
  onDispatchIntent,
  onOpenWorkbench,
  onExecuteInstantAction,
  onOpenEphemeralResult,
  onOpenLocalEphemeral,
  onQuickOfficeLayout,
}: UseIntentComposerStateOptions) {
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

  const handleRemovePinned = useCallback(
    (pinnedId: string) => {
      setPinnedIntents(removePinnedIntent(actor, pinnedId));
      toast.info("已取消固定工作流胶囊");
    },
    [actor],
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
          onOpenLocalEphemeral(buildCompareEphemeralTask(contextNodes[0]));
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
    [
      contextNodes,
      ephemeralReadyTask,
      handleSelectTheme,
      onExecuteInstantAction,
      onOpenEphemeralResult,
      onOpenLocalEphemeral,
      onQuickOfficeLayout,
      setMode,
      setRegionPointerOpen,
    ],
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
      const selectedEngine = readDesktopExecutionEngine();
      const toastId =
        typeof toast.loading === "function"
          ? toast.loading(`正在提交给 ${agentName}…`)
          : undefined;
      const dispatchPromise =
        files.length > 0
          ? selectedEngine !== "auto"
            ? onDispatchIntent(
                effectivePrompt,
                selectedAgent?.id,
                files,
                selectedEngine,
              )
            : onDispatchIntent(effectivePrompt, selectedAgent?.id, files)
          : selectedEngine !== "auto"
            ? onDispatchIntent(
                effectivePrompt,
                selectedAgent?.id,
                undefined,
                selectedEngine,
              )
            : onDispatchIntent(effectivePrompt, selectedAgent?.id);
      void dispatchPromise
        .then((accepted) => {
          if (!accepted) {
            if (toastId !== undefined && typeof toast.dismiss === "function") {
              toast.dismiss(toastId);
            }
            return;
          }
          toast.success(`已交给 ${agentName}，在后台执行`, {
            ...(toastId !== undefined ? { id: toastId } : {}),
            description:
              "进展会出现在桌面卡片和 Dock 任务轨上；需要授权时会停在任务空间等你批准。",
          });
        })
        .catch(() => {
          toast.error(`提交给 ${agentName} 失败，请稍后重试`, {
            ...(toastId !== undefined ? { id: toastId } : {}),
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
    if (voiceListening) voiceStop();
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
      executionTrackType !== "protocol",
  );

  const handleApplyExample = (example: IntentSuggestion) => {
    setIntentInput(example.prompt);
    setHistoryCursor(-1);
    inputRef.current?.focus();
  };

  const handleEditPrompt = (prompt: string) => {
    setIntentInput(prompt);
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
      if (
        intentInput.trim() === "" ||
        historyCursor >= 0 ||
        (selStart === 0 && selEnd === 0)
      ) {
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

  return {
    resetHistoryCursor: () => setHistoryCursor(-1),
    canSubmitIntent,
    fileIntentActions,
    instantAction,
    urlIntentActions,
    boundTargetLabel,
    planSignature,
    planPreview,
    showPlanPreview,
    dismissPlanPreview: () => setDismissedPlanSignature(planSignature),
    skippedStepIds,
    togglePlanStep,
    isCurrentPromptPinned,
    handleTogglePinCurrent,
    handleRemovePinned,
    executeInstantAction,
    handleSubmitIntent,
    visibleSuggestionLimit,
    showProactiveWhisper,
    dedupedSuggestions,
    matchingSlashCommands,
    showTrackLabel,
    handleApplyExample,
    handleEditPrompt,
    handleInputKeyDown,
  };
}
