import { FlagIcon } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { currentActorId, currentActorScope } from "@/core/auth/api";
import { useI18n } from "@/core/i18n/hooks";
import { workspaceInteractionsCopy } from "@/core/i18n/locales/workspace-interactions";
import { useModels } from "@/core/models/hooks";
import { normalizePermissionMode } from "@/core/permissions";
import { usePlugins } from "@/core/plugins/hooks";
import { getLocalSettings } from "@/core/settings/local";
import { useSkills } from "@/core/skills/hooks";
import {
  addComposerCapabilityRef,
  parseComposerDraft,
  removeComposerCapabilityRef,
  serializeComposerDraft,
  setComposerDraftMode,
  type ComposerCapabilityRef,
  type ComposerCommandMode,
} from "@/core/threads/composer-capability-refs";
import { detectProjectIntent } from "@/core/threads/project-intent";
import { cn } from "@/lib/utils";
import type { ChatInputBoxProps } from "../chat-input-box";
import { useMentionAutocomplete } from "../mention-autocomplete";
import { type PickerModel } from "../model-picker";
import { useSlashTypeahead } from "../use-slash-typeahead";
import { ChatCopilotStrip } from "./ChatCopilotStrip";
import { ComposerEditorSection } from "./ComposerEditorSection";
import { ComposerFooter } from "./ComposerFooter";
import { FileAttachment } from "./FileAttachment";
import { MentionPicker } from "./MentionPicker";
import { PastedTextClips, type PastedTextClip } from "./PastedTextClips";
import { ResearchSourcePicker } from "./ResearchSourcePicker";
import { ConnectionStatusBanner } from "./StreamingSendActions";
import { fileBasename } from "./helpers";
import { useComposerAttachments } from "./useComposerAttachments";
import { useComposerDraft } from "./useComposerDraft";
import { useComposerDragDrop } from "./useComposerDragDrop";
import { useComposerEvents } from "./useComposerEvents";
import { useComposerHistory } from "./useComposerHistory";
import { registerHeadingEditor } from "@/core/messages/heading-editor";
import { useComposerComputerPlan } from "./useComposerComputerPlan";
import { useComposerSubmit } from "./useComposerSubmit";
import { useDeepResearchComposer } from "./useDeepResearchComposer";

const FileComparisonDialog = lazy(() => import("./FileComparisonDialog"));

/**
 * The main chat composer card: textarea + file attachments + deep-research
 * picker + footer (tools menu, model picker, send/stop). Owns all the
 * draft / image / file / research state. The status strip (workdir/mode
 * selectors) is rendered separately by the parent.
 */
export function ChatComposer({
  status,
  disabled,
  readyForMutations = true,
  connectionPhase = "ready",
  onRetryConnection,
  modelName,
  mode = "react",
  threadId,
  draftStorageKey = threadId,
  mentionMembers,
  responseModeControl,
  automationTarget,
  onAutomationTargetChange,
  isGroupConversation = false,
  groupTaskStrategy = "auto",
  onGroupTaskStrategyChange,
  projectCapabilityEnabled = false,
  projectAgentMode = "develop",
  onProjectCapabilityAction,
  onSwitchPanel,
  workDir,
  placeholder,
  autoFocus,
  defaultValue = "",
  onCompressContext,
  allowAgentModes = false,
  permissionMode,
  reasoningEffort,
  modelProfileControl = false,
  executionEngine = "echo",
  executionEngineReady,
  onExecutionEngineChange,
  executionEngineControl,
  onPermissionModeChange,
  onReasoningEffortChange,
  onModelChange,
  onModelSwitchNotice,
  onModeChange,
  onDeepResearch,
  onSubmit,
  onDraftChange,
  onStop,
  onResume,
  isStopping = false,
  isUploading = false,
  className,
}: ChatInputBoxProps) {
  const { t, locale } = useI18n();
  const { models } = useModels();
  const submitLockRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const { composerThreadScopeRef, draft, setDraft, quoteText, setQuoteText } =
    useComposerDraft({
      threadId,
      draftStorageKey,
      defaultValue,
      textareaRef,
    });
  const { recordHistory, resetHistoryCursor, handleHistoryKeyDown } =
    useComposerHistory(draftStorageKey);
  const [pastedClips, setPastedClips] = useState<PastedTextClip[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const contextFileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    researchUrlText,
    setResearchUrlText,
    researchTextTitle,
    setResearchTextTitle,
    researchTextBody,
    setResearchTextBody,
    researchNote,
    setResearchNote,
    researchMaterials,
    researchSources,
    maxSearches,
    setMaxSearches,
    uploadingMaterials,
    setUploadingMaterials,
    materialError,
    setMaterialError,
    researchConfigOpen,
    setResearchConfigOpen,
    parsedResearchUrls,
    addUrlMaterial,
    addTextMaterial,
    handleUploadMaterials,
    toggleMaterial,
    removeMaterial,
    toggleResearchSource,
    resetResearchState,
  } = useDeepResearchComposer({
    threadId,
    composerThreadScopeRef,
    fileInputRef,
    startThreadBeforeUploadLabel: t.chatInputBox.startThreadBeforeUpload,
    uploadFailedLabel: t.chatInputBox.uploadFailed,
  });

  useLayoutEffect(() => {
    if (!autoFocus) return;
    // Lazy conversation loading must not dismiss an application menu that
    // the user already opened while waiting for the composer.
    if (
      document.activeElement?.closest(
        '[role="dialog"], [role="menu"], [role="listbox"]',
      )
    )
      return;
    textareaRef.current?.focus();
  }, [autoFocus]);

  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const comparisonScope = JSON.stringify([currentActorScope(), threadId]);
  const [comparisonOwner, setComparisonOwner] = useState<string | null>(null);
  useLayoutEffect(() => setComparisonOwner(null), [comparisonScope]);
  const compareFiles =
    threadId && threadId !== "new" && !isGroupConversation &&
    !projectCapabilityEnabled && !draftStorageKey?.startsWith("team:") && !disabled
      ? () => setComparisonOwner(comparisonScope)
      : undefined;
  const [skillSearch, setSkillSearch] = useState("");
  const [editorExpanded, setEditorExpanded] = useState(false);

  const {
    plugins,
    isLoading: pluginsLoading,
    error: pluginsError,
  } = usePlugins({ enabled: toolsMenuOpen });
  const {
    skills,
    isLoading: skillsLoading,
    error: skillsError,
  } = useSkills({ enabled: toolsMenuOpen });

  const {
    pendingImages,
    setPendingImages,
    pendingImagePreviews,
    pendingImageSources,
    pendingFiles,
    setPendingFiles,
    capturingAppshot,
    attachmentUploads,
    clearPendingImagePreviews,
    addPendingWorkspaceFile,
    addPendingImages,
    removePendingImage,
    addPendingUploadFiles,
    addCurrentWindowAppshot,
    removePendingFile,
    handlePaste,
    handleSelectFiles,
  } = useComposerAttachments({
    threadId,
    workDir,
    composerThreadScopeRef,
    textareaRef,
    fileInputRef,
    contextFileInputRef,
    imageInputRef,
    setDraft,
    setPastedClips,
    resetHistoryCursor,
    resetResearchState,
    setEditorExpanded,
    submitLockRef,
  });

  const parsedComposerDraft = parseComposerDraft(draft);
  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);
  const activeComposerMode = parsedComposerDraft.mode;
  const activeLongTaskMode =
    activeComposerMode === "goal" || activeComposerMode === "project"
      ? activeComposerMode
      : undefined;
  const composerRefs = parsedComposerDraft.refs;
  const visibleDraft = parsedComposerDraft.body;
  const projectIntent = useMemo(() => detectProjectIntent(draft), [draft]);
  const [dismissedProjectIntent, setDismissedProjectIntent] = useState<
    string | null
  >(null);
  const showProjectIntentSuggestion =
    activeComposerMode !== "project" &&
    projectIntent !== null &&
    projectIntent !== dismissedProjectIntent;
  const setVisibleDraft = useCallback(
    (body: string) => {
      setDraft((current) => {
        const parsed = parseComposerDraft(current);
        return serializeComposerDraft({ ...parsed, body });
      });
    },
    [setDraft],
  );

  useComposerEvents({
    threadId,
    draft,
    setDraft,
    textareaRef,
    disabled,
    readyForMutations,
    allowAgentModes,
    onModeChange,
    onSubmit,
    setResearchConfigOpen,
  });

  // Slash-command typeahead · shared hook (see use-slash-typeahead).
  // Returns the picker JSX + a keydown handler that we call FIRST in
  // our own onKeyDown so navigation keys (↑↓/Tab/Enter/Esc) are
  // consumed before the composer's default Enter-to-submit fires.
  const { picker: slashPicker, handleKeyDown: handleSlashKeyDown, slashOpen } =
    useSlashTypeahead({
      draft: visibleDraft,
      setDraft: setVisibleDraft,
      focusTextarea: () => textareaRef.current?.focus(),
    });

  const {
    isOpen: mentionOpen,
    items: mentionItems,
    selectedIndex: mentionSelectedIndex,
    isLoading: isLoadingMention,
    mentionQuery,
    handleKeyDown: handleMentionKeyDown,
    selectItem: selectMentionItem,
  } = useMentionAutocomplete({
    locale,
    value: visibleDraft,
    onChange: setVisibleDraft,
    workDir,
    threadId,
    actor: currentActorId(),
    members: mentionMembers,
  });

  const pickerModels: PickerModel[] = useMemo(
    () =>
      models.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        display_name: m.display_name || m.name || m.id,
        source_display_name: m.source_display_name,
        description: m.description,
        entry_id: m.entry_id,
        selection_id: m.selection_id,
        model: m.model,
        provider: m.provider,
        reasoning_efforts: m.reasoning_efforts,
        context_window: m.context_window,
        supports_thinking: m.supports_thinking,
        supports_vision: m.supports_vision,
        supports_tool_use: m.supports_tool_use,
        is_free: m.is_free,
        supports_reasoning_effort: m.supports_reasoning_effort,
        // The picker folds a ``::1m`` row into its base model, which it can
        // only detect from context_profile. Dropping the field here made the
        // long-context variant render as a second, identically-labelled row.
        context_profile: m.context_profile,
      })),
    [models],
  );
  const selectedModel =
    pickerModels.find(
      (m) =>
        m.selection_id === modelName ||
        m.entry_id === modelName ||
        m.name === modelName ||
        m.model === modelName,
    ) ??
    (modelName
      ? { name: modelName, display_name: modelName }
      : pickerModels[0]);
  const applyNativeModelChange = useCallback(
    (name: string) => {
      onModelChange?.(name);
      const model = pickerModels.find((candidate) =>
        [
          candidate.selection_id,
          candidate.entry_id,
          candidate.name,
          candidate.model,
          candidate.id,
        ].includes(name),
      );
      onModelSwitchNotice?.(model?.display_name || model?.name || name);
    },
    [onModelChange, onModelSwitchNotice, pickerModels],
  );
  const resolvedPermissionMode = normalizePermissionMode(permissionMode);
  const canUseDeepResearch =
    allowAgentModes && mode === "deep" && !!onDeepResearch;
  const isDeepResearchMode = canUseDeepResearch && researchConfigOpen;
  // Attachments have to land before the message can go: sending mid-transfer
  // is what produced a picture the model never received. A failed attachment
  // blocks too — silently dropping it is worse than making the user decide.
  const isPending =
    isStopping ||
    uploadingMaterials ||
    isUploading ||
    attachmentUploads.isUploading;
  const isBusy = disabled || isPending || attachmentUploads.hasFailed;
  const computerPlan = useComposerComputerPlan({
    enabled:
      executionEngine === "echo" &&
      allowAgentModes &&
      projectAgentMode === "develop" &&
      (mode === "react" || mode === "code") &&
      !isGroupConversation &&
      !draftStorageKey?.startsWith("team:") &&
      !isBusy &&
      status !== "streaming" &&
      !activeComposerMode &&
      !automationTarget &&
      !composerRefs.length &&
      !pendingImages.length &&
      !pendingFiles.length &&
      !pastedClips.length &&
      !quoteText,
    scope: JSON.stringify([comparisonScope, draftStorageKey]),
    draft,
    setDraft,
    textareaRef,
  });
  const canEditHeadings =
    !!computerPlan.open &&
    !computerPlan.content &&
    readyForMutations &&
    executionEngineReady !== false &&
    !draft &&
    !editorExpanded;
  useLayoutEffect(() => {
    if (!threadId || threadId === "new") return;
    return registerHeadingEditor(threadId, (text) => {
      const target = textareaRef.current;
      const scope = composerThreadScopeRef.current;
      if (
        submitLockRef.current ||
        !target?.isConnected ||
        scope.threadId !== threadId ||
        scope.actorScope !== currentActorScope()
      )
        return false;
      if (target.value !== "") return "draft";
      if (executionEngine !== "echo") return "engine";
      if (!canEditHeadings || target.disabled || target.readOnly) return false;
      resetHistoryCursor();
      setDraft((previous) => (previous === "" ? text : previous));
      target.focus();
      return true;
    });
  }, [
    threadId,
    executionEngine,
    canEditHeadings,
    composerThreadScopeRef,
    setDraft,
    resetHistoryCursor,
  ]);
  const submissionBlocked = !readyForMutations;
  const [connectionWaitVisible, setConnectionWaitVisible] = useState(false);
  useEffect(() => {
    setConnectionWaitVisible(false);
    if (!submissionBlocked) return;
    const timer = setTimeout(() => setConnectionWaitVisible(true), 600);
    return () => clearTimeout(timer);
  }, [submissionBlocked, draftStorageKey]);
  const showConnectionStatus =
    submissionBlocked &&
    (connectionWaitVisible ||
      connectionPhase === "reconnecting" ||
      connectionPhase === "recovery_error");
  const connectionBlockedLabel =
    connectionPhase === "recovery_error"
      ? t.chatInputBox.connectionRecoveryFailed
      : connectionPhase === "reconnecting"
        ? t.chatInputBox.restoringConnection
        : connectionPhase === "resuming"
          ? t.chatInputBox.syncingConversation
          : t.chatInputBox.connectingConversation;
  const sendableDraftText = visibleDraft.trim();
  const hasDraftPayload = Boolean(sendableDraftText || pastedClips.length > 0);
  const enabledPlugins = useMemo(
    () =>
      plugins
        .filter((plugin) => plugin.enabled)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [plugins],
  );
  const pluginNameById = useMemo(
    () => new Map(plugins.map((plugin) => [plugin.id, plugin.name])),
    [plugins],
  );
  const enabledSkills = useMemo(() => {
    const needle = skillSearch.trim().toLowerCase();
    return skills
      .filter((skill) => skill.enabled)
      .filter(
        (skill) =>
          !needle ||
          skill.name.toLowerCase().includes(needle) ||
          skill.description.toLowerCase().includes(needle),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [skillSearch, skills]);
  const hasBoundWorkDir = Boolean(workDir?.trim());
  const workspaceLabel = workDir?.trim() ? fileBasename(workDir.trim()) : "";
  const toolsMenuLabel = isGroupConversation
    ? t.chatInputBox.groupTaskAddContent
    : t.chatInputBox.composerInsertions;
  const toolsMenuTitle = automationTarget?.title?.trim()
    ? `${toolsMenuLabel} · ${automationTarget.title.trim()}`
    : toolsMenuLabel;

  useEffect(() => {
    if (!isGroupConversation) return;
    const contextChanged =
      (groupTaskStrategy === "build" && hasBoundWorkDir) ||
      (groupTaskStrategy === "develop" && !hasBoundWorkDir);
    if (contextChanged) onGroupTaskStrategyChange?.("auto");
  }, [
    groupTaskStrategy,
    hasBoundWorkDir,
    isGroupConversation,
    onGroupTaskStrategyChange,
  ]);

  useEffect(() => {
    if (!canUseDeepResearch) setResearchConfigOpen(false);
  }, [canUseDeepResearch, setResearchConfigOpen]);

  const { handleSubmit, handleQueueFollowup } = useComposerSubmit({
    composerThreadScopeRef,
    submitLockRef,
    contextFileInputRef,
    draft,
    setDraft,
    setVisibleDraft,
    quoteText,
    setQuoteText,
    pastedClips,
    setPastedClips,
    pendingImages,
    setPendingImages,
    pendingFiles,
    setPendingFiles,
    clearPendingImagePreviews,
    attachmentUploads,
    submissionBlocked,
    isBusy,
    status,
    isGroupConversation,
    isDeepResearchMode,
    threadId,
    activeLongTaskMode,
    parsedResearchUrls,
    researchMaterials,
    researchSources,
    maxSearches,
    setUploadingMaterials,
    setMaterialError,
    setEditorExpanded,
    recordHistory,
    onModeChange,
    modelProfileControl,
    applyNativeModelChange,
    onPermissionModeChange,
    onCompressContext,
    onSwitchPanel,
    onDeepResearch,
    onSubmit,
    startThreadBeforeUploadLabel: t.chatInputBox.startThreadBeforeUpload,
    uploadFailedLabel: t.chatInputBox.uploadFailed,
  });

  const insertCommandModeMarker = useCallback(
    (nextMode: ComposerCommandMode) => {
      setDraft((current) => setComposerDraftMode(current, nextMode));
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    },
    [setDraft],
  );

  const acceptProjectIntent = useCallback(() => {
    setDismissedProjectIntent(projectIntent);
    setDraft((current) => setComposerDraftMode(current, "project"));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, [projectIntent, setDraft]);

  const dismissProjectIntent = useCallback(() => {
    setDismissedProjectIntent(projectIntent);
  }, [projectIntent]);

  const clearLongTaskMode = useCallback(() => {
    setDraft((current) => setComposerDraftMode(current, undefined));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, [setDraft]);

  const insertCapabilityRef = useCallback(
    (ref: ComposerCapabilityRef) => {
      setDraft((current) => addComposerCapabilityRef(current, ref));
      setToolsMenuOpen(false);
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    },
    [setDraft],
  );

  const insertBrowserSurface = useCallback(() => {
    insertCapabilityRef({ type: "surface", id: "browser" });
  }, [insertCapabilityRef]);

  const insertChromeSurface = useCallback(() => {
    insertCapabilityRef({ type: "surface", id: "chrome" });
  }, [insertCapabilityRef]);

  const insertComputerSurface = useCallback(() => {
    insertCapabilityRef({ type: "surface", id: "computer" });
  }, [insertCapabilityRef]);

  const insertGuideSurface = useCallback(() => {
    insertCapabilityRef({ type: "surface", id: "guide" });
  }, [insertCapabilityRef]);

  const activeDesktopSurface = useMemo<"computer" | "guide" | null>(() => {
    const found = composerRefs.find(
      (ref) =>
        ref.type === "surface" &&
        (ref.id === "computer" || ref.id === "guide"),
    );
    return found?.type === "surface" &&
      (found.id === "computer" || found.id === "guide")
      ? found.id
      : null;
  }, [composerRefs]);

  const removeCapabilityRef = useCallback(
    (ref: ComposerCapabilityRef) => {
      setDraft((current) => removeComposerCapabilityRef(current, ref));
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    },
    [setDraft],
  );

  const selectDesktopSurface = useCallback(
    (next: "computer" | "guide" | null) => {
      if (next === null) {
        if (activeDesktopSurface) {
          removeCapabilityRef({ type: "surface", id: activeDesktopSurface });
        }
        return;
      }
      insertCapabilityRef({ type: "surface", id: next });
    },
    [activeDesktopSurface, insertCapabilityRef, removeCapabilityRef],
  );

  const toggleDesktopCopilotMode = useCallback(() => {
    if (!activeDesktopSurface) selectDesktopSurface("guide");
    else if (activeDesktopSurface === "guide") selectDesktopSurface("computer");
    else selectDesktopSurface(null);
  }, [activeDesktopSurface, selectDesktopSurface]);

  const showExpandToggle =
    editorExpanded || visibleDraft.length > 140 || visibleDraft.includes("\n");

  const openHubCatalog = useCallback(
    (tab: "plugins" | "skills", view?: "installed" | "all") => {
      const params = new URLSearchParams({ surface: "chat", tab });
      if (view) params.set("view", view);
      window.location.hash = `#/workspace/agents?${params.toString()}`;
      setToolsMenuOpen(false);
    },
    [],
  );

  const { isDragOver, dragHandlers } = useComposerDragDrop({
    disabled: Boolean(disabled),
    onDropImages: (files) => addPendingImages(files),
    onDropFiles: (files) => addPendingUploadFiles(files),
  });

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // IME owns candidate navigation and confirmation, including when a
      // slash/mention menu is open. Some IMEs expose only keyCode 229.
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
      if (e.key === "Backspace" && visibleDraft.length === 0) {
        const lastRef = composerRefs[composerRefs.length - 1];
        if (lastRef) {
          e.preventDefault();
          setDraft((current) => removeComposerCapabilityRef(current, lastRef));
          return;
        }
        if (!activeComposerMode) return;
        e.preventDefault();
        setDraft((current) => setComposerDraftMode(current, undefined));
        return;
      }
      if (handleSlashKeyDown(e)) return;
      if (mentionOpen) {
        handleMentionKeyDown(e);
        if (e.defaultPrevented) return;
      }
      if (!mentionOpen) {
        handleMentionKeyDown(e);
      }
      if (
        handleHistoryKeyDown(
          e,
          textareaRef.current,
          visibleDraft,
          setVisibleDraft,
          slashOpen || mentionOpen,
        )
      ) {
        return;
      }
      if (
        e.key === "Enter" &&
        (getLocalSettings().display.send_shortcut !== "modifier_enter" ||
          e.ctrlKey ||
          e.metaKey) &&
        !e.shiftKey &&
        !e.nativeEvent.isComposing &&
        !e.defaultPrevented
      ) {
        e.preventDefault();
        void handleSubmit();
      }
    },
    [
      activeComposerMode,
      composerRefs,
      handleHistoryKeyDown,
      handleSubmit,
      handleSlashKeyDown,
      mentionOpen,
      setDraft,
      setVisibleDraft,
      slashOpen,
      handleMentionKeyDown,
      visibleDraft,
    ],
  );

  return (
    <>
      {computerPlan.content}
      {showProjectIntentSuggestion ? (
        <div
          data-testid="project-intent-suggestion"
          className="flex items-center gap-2 px-1 pb-1 text-xs text-muted-foreground"
        >
          <FlagIcon
            className="size-3.5 shrink-0 text-core"
            aria-hidden="true"
          />
          <span className="truncate">
            {t.modeIntent.suggestSwitch("Project OS")}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-testid="project-intent-accept"
              onClick={acceptProjectIntent}
              className="rounded-md px-2 py-0.5 font-medium text-primary transition-colors hover:bg-primary/10"
            >
              {t.modeIntent.switch}
            </button>
            <button
              type="button"
              data-testid="project-intent-ignore"
              onClick={dismissProjectIntent}
              className="rounded-md px-2 py-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {t.modeIntent.ignore}
            </button>
          </span>
        </div>
      ) : null}
      <div
        data-testid="chat-composer"
        {...dragHandlers}
        className={cn(
          "group relative",
          "rounded-2xl border border-border/75 bg-card/95 backdrop-blur-md shadow-[0_1px_4px_rgba(15,23,42,0.04)]",
          "transition-[background-color,border-color,box-shadow] duration-base ease-out",
          "hover:border-border-default",
          "focus-within:border-border-strong/70 focus-within:bg-card focus-within:ring-1 focus-within:ring-border-strong/20 focus-within:shadow-[0_4px_16px_-6px_rgba(0,0,0,0.08)]",
          isDragOver &&
            "border-primary/60 bg-primary/[0.03] ring-2 ring-primary/20",
          className,
        )}
      >
        {isDragOver ? (
          <div
            data-testid="composer-drop-overlay"
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/50 bg-background/85 backdrop-blur-xs"
          >
            <span className="rounded-lg bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">
              {workspaceInteractionsCopy(locale).dropFiles}
            </span>
          </div>
        ) : null}
        {showConnectionStatus ? (
          <ConnectionStatusBanner
            connectionPhase={connectionPhase}
            connectionBlockedLabel={connectionBlockedLabel}
            onRetryConnection={onRetryConnection}
          />
        ) : null}
        <div className="relative">
          {slashPicker}
          <MentionPicker
            isOpen={mentionOpen}
            items={mentionItems}
            selectedIndex={mentionSelectedIndex}
            isLoading={isLoadingMention}
            mentionQuery={mentionQuery}
            onSelect={selectMentionItem}
          />
        </div>
        <ChatCopilotStrip
          activeSurface={activeDesktopSurface}
          isStreaming={status === "streaming"}
          onSelectSurface={selectDesktopSurface}
          onVoiceDraft={(text) => {
            resetHistoryCursor();
            setVisibleDraft(
              visibleDraft.trim() ? `${visibleDraft.trimEnd()} ${text}` : text,
            );
            window.setTimeout(() => textareaRef.current?.focus(), 0);
          }}
        />
        <FileAttachment
          pendingFiles={pendingFiles}
          pendingImages={pendingImages}
          pendingImagePreviews={pendingImagePreviews}
          pendingImageSources={pendingImageSources}
          onRemoveFile={removePendingFile}
          onRemoveImage={removePendingImage}
          isUploading={isUploading}
          uploads={attachmentUploads.uploads}
          onRetryUpload={attachmentUploads.retry}
          t={t}
        />
        <PastedTextClips
          clips={pastedClips}
          onUpdateClip={(id, nextText) =>
            setPastedClips((current) =>
              current.map((clip) =>
                clip.id === id
                  ? {
                      ...clip,
                      text: nextText,
                      lineCount: nextText.split(/\r?\n/).length,
                      charCount: nextText.length,
                    }
                  : clip,
              ),
            )
          }
          onInlineClip={(id) => {
            const target = pastedClips.find((clip) => clip.id === id);
            if (!target) return;
            resetHistoryCursor();
            setVisibleDraft(
              visibleDraft.trim()
                ? `${visibleDraft.trimEnd()}\n\n${target.text}`
                : target.text,
            );
            setPastedClips((current) =>
              current.filter((clip) => clip.id !== id),
            );
            window.setTimeout(() => textareaRef.current?.focus(), 0);
          }}
          onRemoveClip={(id) =>
            setPastedClips((current) =>
              current.filter((clip) => clip.id !== id),
            )
          }
        />
        <ComposerEditorSection
          composerRefs={composerRefs}
          pluginNameById={pluginNameById}
          onRemoveCapabilityRef={removeCapabilityRef}
          activeComposerMode={activeComposerMode}
          showExpandToggle={showExpandToggle}
          editorExpanded={editorExpanded}
          setEditorExpanded={setEditorExpanded}
          textareaRef={textareaRef}
          disabled={disabled}
          placeholder={placeholder}
          visibleDraft={visibleDraft}
          onChangeVisibleDraft={(next) => {
            resetHistoryCursor();
            setVisibleDraft(next);
          }}
          onKeyDown={onKeyDown}
          onPaste={handlePaste}
          quoteText={quoteText}
          onClearQuote={() => setQuoteText("")}
        />
        {isDeepResearchMode && researchConfigOpen && (
          <ResearchSourcePicker
            researchUrlText={researchUrlText}
            setResearchUrlText={setResearchUrlText}
            researchTextTitle={researchTextTitle}
            setResearchTextTitle={setResearchTextTitle}
            researchTextBody={researchTextBody}
            setResearchTextBody={setResearchTextBody}
            researchNote={researchNote}
            setResearchNote={setResearchNote}
            researchMaterials={researchMaterials}
            researchSources={researchSources}
            maxSearches={maxSearches}
            setMaxSearches={setMaxSearches}
            uploadingMaterials={uploadingMaterials}
            materialError={materialError}
            setResearchConfigOpen={setResearchConfigOpen}
            isBusy={isBusy}
            status={status}
            t={t}
            fileInputRef={fileInputRef}
            addUrlMaterial={addUrlMaterial}
            addTextMaterial={addTextMaterial}
            toggleMaterial={toggleMaterial}
            removeMaterial={removeMaterial}
            toggleResearchSource={toggleResearchSource}
          />
        )}
        {threadId && compareFiles && comparisonOwner === comparisonScope && (
          <Suspense fallback={null}>
            <FileComparisonDialog
              key={comparisonScope}
              threadId={threadId}
              isDraft={draftStorageKey === "__new__"}
              onClose={() => setComparisonOwner(null)}
            />
          </Suspense>
        )}
        <ComposerFooter
          onCompareFiles={compareFiles}
          onComputerPlan={computerPlan.open}
          fileInputRef={fileInputRef}
          contextFileInputRef={contextFileInputRef}
          imageInputRef={imageInputRef}
          handleUploadMaterials={handleUploadMaterials}
          handleSelectFiles={handleSelectFiles}
          addPendingImages={addPendingImages}
          toolsMenuOpen={toolsMenuOpen}
          setToolsMenuOpen={setToolsMenuOpen}
          setSkillSearch={setSkillSearch}
          isBusy={isBusy}
          isPending={isPending}
          status={status}
          disabled={disabled}
          toolsMenuTitle={toolsMenuTitle}
          toolsMenuLabel={toolsMenuLabel}
          automationTarget={automationTarget}
          onAutomationTargetChange={onAutomationTargetChange}
          capturingAppshot={capturingAppshot}
          addCurrentWindowAppshot={addCurrentWindowAppshot}
          workDir={workDir}
          workspaceLabel={workspaceLabel}
          threadId={threadId}
          addPendingWorkspaceFile={addPendingWorkspaceFile}
          insertCommandModeMarker={insertCommandModeMarker}
          insertBrowserSurface={insertBrowserSurface}
          insertChromeSurface={insertChromeSurface}
          insertComputerSurface={insertComputerSurface}
          insertGuideSurface={insertGuideSurface}
          activeDesktopSurface={activeDesktopSurface}
          onToggleDesktopCopilotMode={toggleDesktopCopilotMode}
          pluginsLoading={pluginsLoading}
          pluginsError={pluginsError}
          enabledPlugins={enabledPlugins}
          skillsLoading={skillsLoading}
          skillsError={skillsError}
          enabledSkills={enabledSkills}
          skillSearch={skillSearch}
          insertCapabilityRef={insertCapabilityRef}
          openHubCatalog={openHubCatalog}
          isGroupConversation={isGroupConversation}
          projectCapabilityEnabled={projectCapabilityEnabled}
          onProjectCapabilityAction={onProjectCapabilityAction}
          groupTaskStrategy={groupTaskStrategy}
          onGroupTaskStrategyChange={onGroupTaskStrategyChange}
          canUseDeepResearch={canUseDeepResearch}
          setResearchConfigOpen={setResearchConfigOpen}
          resolvedPermissionMode={resolvedPermissionMode}
          onPermissionModeChange={onPermissionModeChange}
          activeLongTaskMode={activeLongTaskMode}
          clearLongTaskMode={clearLongTaskMode}
          responseModeControl={responseModeControl}
          executionEngineControl={executionEngineControl}
          executionEngine={executionEngine}
          executionEngineReady={executionEngineReady}
          onExecutionEngineChange={onExecutionEngineChange}
          modelProfileControl={modelProfileControl}
          pickerModels={pickerModels}
          modelName={modelName}
          selectedModelName={selectedModel?.name}
          onModelChange={onModelChange}
          onModelSwitchNotice={onModelSwitchNotice}
          applyNativeModelChange={applyNativeModelChange}
          reasoningEffort={reasoningEffort}
          onReasoningEffortChange={onReasoningEffortChange}
          hasDraftPayload={hasDraftPayload}
          submissionBlocked={submissionBlocked}
          connectionBlockedLabel={connectionBlockedLabel}
          pendingImages={pendingImages}
          pendingFiles={pendingFiles}
          onSubmit={() => {
            void handleSubmit();
          }}
          onQueueLater={handleQueueFollowup}
          onStop={onStop}
          onResume={onResume}
          isStopping={isStopping}
          isDeepResearchMode={isDeepResearchMode}
          uploadsBusy={attachmentUploads.isUploading}
          uploadsFailed={attachmentUploads.hasFailed}
        />
      </div>
    </>
  );
}
