import { isBackgroundResumeMessageId, isBackgroundResumePrompt } from "@/core/threads/background-resume";
import { ComposerModelControl } from "./ComposerModelControl";
import { getLocalSettings } from "@/core/settings/local";
import { ConnectionStatusBanner, StreamingSendActions } from "./StreamingSendActions";
import { queueFollowup } from "@/core/threads/task-interaction";
import {
  BookOpenIcon,
  FlagIcon,
  TargetIcon,
  ListTodoIcon,
  Loader2Icon,
  Maximize2Icon,
  Minimize2Icon,
  MonitorIcon,
  PuzzleIcon,
  ArrowUpIcon,
  MapIcon,
  PaperclipIcon,
  SquareIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { useMentionAutocomplete } from "../mention-autocomplete";

import { swallow } from "@/core/utils/log";
import { currentActorId } from "@/core/auth/api";
import {
  consumeComposerImageEntries,
  rememberLastComposerTarget,
} from "@/core/composer-image-inbox";
import { useI18n } from "@/core/i18n/hooks";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";
import { workbenchUxCopy } from "@/core/i18n/locales/workbench-ux";
import { useModels } from "@/core/models/hooks";
import { usePlugins } from "@/core/plugins/hooks";
import { useSkills } from "@/core/skills/hooks";
import { type PickerModel } from "../model-picker";
import { PreviewRefreshIndicator } from "../preview-refresh-indicator";
import { tryLocalSlash } from "../local-slash-dispatch";
import { useSlashTypeahead } from "../use-slash-typeahead";
import { PermissionIndicator } from "../permission-indicator";
import { cn } from "@/lib/utils";
import { useEvent } from "@/core/events/event-bus";
import { normalizePermissionMode } from "@/core/permissions";
import { captureComputerAppshot } from "@/core/computer/api";
import type { ResearchMaterial } from "@/core/research/api";
import { uploadFiles, useAttachmentUploads } from "@/core/uploads";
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

import type { ChatInputBoxProps } from "../chat-input-box";
import {
  appendReferencedFiles,
  dataUrlToFile,
  fileBasename,
  imageFileKey,
  pendingFileKey,
  uploadFileKey,
  type ComposerImageInjectionDetail,
  type PendingContextFile,
  type WorkspaceFileInjectionDetail,
} from "./helpers";
import { MentionPicker } from "./MentionPicker";
import { FileAttachment } from "./FileAttachment";
import { ComposerToolsMenu } from "./ComposerToolsMenu";
import {
  PastedTextClips,
  createPastedTextClip,
  formatPastedClipsForSubmit,
  shouldCollapsePastedText,
  type PastedTextClip,
} from "./PastedTextClips";
import { ResearchSourcePicker } from "./ResearchSourcePicker";
import { useComposerDraft } from "./useComposerDraft";
import { useComposerDragDrop } from "./useComposerDragDrop";
import { useComposerHistory } from "./useComposerHistory";
import { useDeepResearchComposer } from "./useDeepResearchComposer";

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
  executionEngine = "echo", executionEngineReady, onExecutionEngineChange,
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
  const uxCopy = workbenchUxCopy(locale);
  const { models } = useModels();
  const submitLockRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const { composerThreadScopeRef, draft, setDraft, quoteText, setQuoteText } = useComposerDraft({
    threadId,
    draftStorageKey,
    defaultValue,
    textareaRef,
  });
  const { recordHistory, resetHistoryCursor, handleHistoryKeyDown } =
    useComposerHistory(draftStorageKey);
  const [pastedClips, setPastedClips] = useState<PastedTextClip[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
    if (document.activeElement?.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return;
    textareaRef.current?.focus();
  }, [autoFocus]);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [skillSearch, setSkillSearch] = useState("");
  const [editorExpanded, setEditorExpanded] = useState(false);
  // Images attached to the next message via paste / drop / file-picker.
  // Stored separately from research materials so they ride the
  // multimodal `images` channel into sendMessage rather than going
  // through the artifact-upload pipeline used by research files.
  const [pendingImages, setPendingImages] = useState<File[]>([]);
  const [pendingImagePreviews, setPendingImagePreviews] = useState<
    Record<string, string>
  >({});
  const pendingImagePreviewsRef = useRef(pendingImagePreviews);
  pendingImagePreviewsRef.current = pendingImagePreviews;
  const [pendingImageSources, setPendingImageSources] = useState<
    Record<string, string>
  >({});
  const [pendingFiles, setPendingFiles] = useState<PendingContextFile[]>([]);
  const [capturingAppshot, setCapturingAppshot] = useState(false);
  const contextFileInputRef = useRef<HTMLInputElement | null>(null);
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
  // Attachments upload the moment they land in the composer, not at send.
  // The ref lets the removal handlers reach the API without taking it as a
  // dependency — they run inside `setState` updaters.
  const attachmentUploads = useAttachmentUploads(threadId);
  const attachmentUploadsRef = useRef(attachmentUploads);
  attachmentUploadsRef.current = attachmentUploads;
  const resetAttachmentUploads = attachmentUploads.reset;

  const clearPendingImagePreviews = useCallback(() => {
    const previews = pendingImagePreviewsRef.current;
    pendingImagePreviewsRef.current = {};
    for (const url of Object.values(previews)) URL.revokeObjectURL(url);
    setPendingImagePreviews({});
    setPendingImageSources({});
  }, []);

  useLayoutEffect(() => {
    // Attachments and research context are intentionally per-thread. The
    // composer instance is reused across navigation, so clear them explicitly
    // instead of letting the next thread inherit the previous one's state.
    submitLockRef.current = false;
    setPendingImages([]);
    clearPendingImagePreviews();
    setPendingFiles([]);
    setPastedClips([]);
    resetResearchState();
    setCapturingAppshot(false);
    setEditorExpanded(false);
    resetAttachmentUploads();
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (contextFileInputRef.current) contextFileInputRef.current.value = "";
    if (imageInputRef.current) imageInputRef.current.value = "";
  }, [clearPendingImagePreviews, resetAttachmentUploads, resetResearchState, threadId]);

  const parsedComposerDraft = parseComposerDraft(draft);
  useEffect(() => { onDraftChange?.(draft); }, [draft, onDraftChange]);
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
  const setVisibleDraft = useCallback((body: string) => {
    setDraft((current) => {
      const parsed = parseComposerDraft(current);
      return serializeComposerDraft({ ...parsed, body });
    });
  }, []);

  useEvent("composer:insert-mention", ({ text, submit }) => {
    let next = "";
    setDraft((cur) => {
      const p = parseComposerDraft(cur);
      next = p.body?.trimEnd() ? `${p.body.trimEnd()} ${text} ` : `${text} `;
      return serializeComposerDraft({ ...p, body: next });
    });
    window.setTimeout(() => {
      if (submit && next.trim()) {
        onSubmit?.({ text: next.trim() });
        return;
      }
      textareaRef.current?.focus();
      const len = textareaRef.current?.value.length ?? 0;
      textareaRef.current?.setSelectionRange(len, len);
    }, 10);
  });

  const cardDrafts = useRef(new Map<string, { threadId: string; original: string; recovery: string }>());
  useEffect(() => { cardDrafts.current.clear(); }, [threadId]);
  useEvent("composer:request-settled", ({ threadId: target, clientMessageId, result }) => {
    const saved = cardDrafts.current.get(clientMessageId);
    cardDrafts.current.delete(clientMessageId);
    if (result === "confirmed" && saved && target === threadId && saved.threadId === threadId) {
      setDraft((current) => current === saved.recovery ? saved.original : current);
    }
  });
  useEvent("composer:submit-request", (request) => {
    if (request.threadId !== threadId) return;
    // Retain the existing draft and attachments. A card action submits only
    // its own text and keeps it recoverable until a server receipt arrives.
    const original = draft;
    const parsed = parseComposerDraft(original);
    const recovery = serializeComposerDraft({ ...parsed, body: parsed.body.trimEnd().endsWith(request.text) ? parsed.body : [parsed.body, request.text].filter(Boolean).join("\n\n") });
    cardDrafts.current.set(request.clientMessageId, { threadId: request.threadId, original, recovery });
    setDraft(recovery);
    if (disabled || !readyForMutations || !onSubmit) {
      request.onResult("failed");
      return;
    }
    try {
      if (onSubmit({ text: request.text, clientMessageId: request.clientMessageId }) === false) request.onResult("failed");
    } catch {
      request.onResult("failed");
    }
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
  const submissionBlocked = !readyForMutations;
  const [connectionWaitVisible, setConnectionWaitVisible] = useState(false);
  useEffect(() => {
    setConnectionWaitVisible(false);
    if (!submissionBlocked) return;
    const timer = setTimeout(() => setConnectionWaitVisible(true), 600);
    return () => clearTimeout(timer);
  }, [submissionBlocked, draftStorageKey]);
  const showConnectionStatus = submissionBlocked && (
    connectionWaitVisible ||
    connectionPhase === "reconnecting" ||
    connectionPhase === "recovery_error"
  );
  const connectionBlockedLabel =
    connectionPhase === "recovery_error"
      ? t.chatInputBox.connectionRecoveryFailed
      : connectionPhase === "reconnecting"
        ? t.chatInputBox.restoringConnection
        : connectionPhase === "resuming"
          ? t.chatInputBox.syncingConversation
          : t.chatInputBox.connectingConversation;
  const sendLabel = t.chatInputBox.send;
  const stopLabel = t.chatInputBox.stop;
  const activeStopLabel = isStopping ? t.chatInputBox.stopping : stopLabel;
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

  useEffect(() => {
    const handler = (
      event: CustomEvent<{
        threadId?: string | null;
        topic?: string | null;
        text?: string | null;
      }>,
    ) => {
      const detail = event.detail;
      if (detail?.threadId && threadId && detail.threadId !== threadId) {
        return;
      }
      const nextDraft = (detail?.topic ?? detail?.text ?? "").trim();
      if (!nextDraft) return;
      setDraft(nextDraft);
      if (!allowAgentModes) {
        setTimeout(() => textareaRef.current?.focus(), 0);
        return;
      }
      setResearchConfigOpen(true);
      onModeChange?.("deep");
      setTimeout(() => textareaRef.current?.focus(), 0);
    };
    window.addEventListener(
      "echo:start-deep-research",
      handler as EventListener,
    );
    return () => {
      window.removeEventListener(
        "echo:start-deep-research",
        handler as EventListener,
      );
    };
  }, [allowAgentModes, onModeChange, threadId]);

  // A failed send hands the text back (the draft was cleared
  // optimistically on submit). Restore only when the box is still
  // empty — if the user already started retyping, theirs wins.
  useEffect(() => {
    const handler = (
      event: CustomEvent<{
        threadId?: string | null;
        text?: string | null;
        clientMessageId?: string | null;
      }>,
    ) => {
      const detail = event.detail;
      if (detail?.threadId && threadId && detail.threadId !== threadId) {
        return;
      }
      const lostText = detail?.text ?? "";
      if (
        !lostText ||
        isBackgroundResumeMessageId(detail?.clientMessageId) ||
        isBackgroundResumePrompt(lostText)
      ) return;
      setDraft((current) => (current.trim() ? current : lostText));
      setTimeout(() => textareaRef.current?.focus(), 0);
    };
    window.addEventListener("echo:send-failed", handler as EventListener);
    return () => {
      window.removeEventListener(
        "echo:send-failed",
        handler as EventListener,
      );
    };
  }, [threadId]);

  const addPendingWorkspaceFile = useCallback(
    (detail: WorkspaceFileInjectionDetail) => {
      const rawPath = detail.path?.trim();
      if (!rawPath) return;
      const normalizedWorkDir =
        detail.workDir?.trim() || workDir?.trim() || null;
      const nextFile: PendingContextFile = {
        id: pendingFileKey(rawPath, normalizedWorkDir),
        name: fileBasename(rawPath),
        path: rawPath,
        workDir: normalizedWorkDir,
        sourceLabel: detail.sourceLabel?.trim() || null,
      };
      setPendingFiles((current) => {
        if (current.some((file) => file.id === nextFile.id)) return current;
        return [...current, nextFile];
      });
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    },
    [workDir],
  );

  useEffect(() => {
    const handler = (event: CustomEvent<WorkspaceFileInjectionDetail>) => {
      const detail = event.detail;
      if (detail?.threadId && threadId && detail.threadId !== threadId) {
        return;
      }
      addPendingWorkspaceFile(detail ?? {});
    };
    window.addEventListener("echo:open-file", handler as EventListener);
    return () => {
      window.removeEventListener("echo:open-file", handler as EventListener);
    };
  }, [addPendingWorkspaceFile, threadId]);

  const handleSubmit = useCallback(async () => {
    const threadScope = composerThreadScopeRef.current;
    const rawDraft = draft.trim();
    const parsedInput = parseComposerDraft(rawDraft);
    const bodyWithClips = formatPastedClipsForSubmit(parsedInput.body, pastedClips);
    let text = serializeComposerDraft({ ...parsedInput, body: bodyWithClips });
    const sendableText = bodyWithClips.trim();
    const hasImages = pendingImages.length > 0;
    const hasFiles = pendingFiles.length > 0;
    if (
      (!sendableText && !hasImages && !hasFiles) ||
      submissionBlocked ||
      isBusy ||
      (status === "streaming" && !isGroupConversation && (hasImages || hasFiles))
    ) {
      return;
    }
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    const releaseSubmitLock = () => {
      window.setTimeout(() => {
        if (composerThreadScopeRef.current === threadScope) {
          submitLockRef.current = false;
        }
      }, 250);
    };
    // Fast path: client-side slash commands (mode/model/permission/
    // compact/settings) resolve locally with no LLM round-trip.
    // Falls through for anything not handled here.
    if (
      pastedClips.length === 0 &&
      tryLocalSlash(text, {
        onModeChange: onModeChange ? (mode) => onModeChange(mode) : undefined,
        // The shared server-side model profile owns its model namespace.
        onModelChange: modelProfileControl ? undefined : applyNativeModelChange,
        onPermissionModeChange,
        onCompact: onCompressContext
          ? () => {
              void onCompressContext();
            }
          : undefined,
        onSwitchPanel,
      })
    ) {
      setDraft("");
      setEditorExpanded(false);
      releaseSubmitLock();
      return;
    }
    if (quoteText) {
      const parsed = parseComposerDraft(text);
      const quoted = quoteText.split(/\r?\n/).map((line) => `> ${line}`).join("\n");
      text = serializeComposerDraft({ ...parsed, body: `${parsed.body}\n\n${quoted}` });
    }
    if (isDeepResearchMode) {
      const localFileMaterials = pendingFiles
        .filter((file) => !file.file)
        .map((file) => ({
          kind: "file" as const,
          title: file.name,
          path: file.path,
          notes: file.workDir ? `workspace: ${file.workDir}` : undefined,
        }));
      const pendingBrowserFiles = pendingFiles
        .map((file) => file.file)
        .filter((file): file is File => file instanceof File);
      let uploadedFileMaterials: Partial<ResearchMaterial>[] = [];
      if (pendingBrowserFiles.length > 0) {
        if (!threadId) {
          setMaterialError(t.chatInputBox.startThreadBeforeUpload);
          releaseSubmitLock();
          return;
        }
        setUploadingMaterials(true);
        setMaterialError(null);
        try {
          const result = await uploadFiles(threadId, pendingBrowserFiles);
          if (composerThreadScopeRef.current !== threadScope) return;
          uploadedFileMaterials = result.files.map((file) => ({
            kind: "file" as const,
            title: file.filename,
            path: file.path,
            notes: `uploaded file · ${file.size} bytes`,
          }));
        } catch (err) {
          if (composerThreadScopeRef.current !== threadScope) return;
          swallow(err);
          setMaterialError(t.chatInputBox.uploadFailed);
          releaseSubmitLock();
          return;
        } finally {
          if (composerThreadScopeRef.current === threadScope) {
            setUploadingMaterials(false);
          }
        }
      }
      if (composerThreadScopeRef.current !== threadScope) return;
      let result: void | boolean;
      try {
        result = await onDeepResearch(
          appendReferencedFiles(text, pendingFiles),
          {
            urls: parsedResearchUrls,
            materials: [
              ...researchMaterials
                .filter((item) => item.enabled)
                .map((item) => item.material),
              ...localFileMaterials,
              ...uploadedFileMaterials,
            ],
            sourceKinds: researchSources,
            maxSearches,
          },
        );
      } finally {
        releaseSubmitLock();
      }
      if (composerThreadScopeRef.current !== threadScope) return;
      if (result !== false) {
        recordHistory(bodyWithClips);
        setQuoteText("");
        setPastedClips([]);
        setDraft(
          activeLongTaskMode
            ? serializeComposerDraft({
                mode: activeLongTaskMode,
                refs: [],
                body: "",
              })
            : "",
        );
        setPendingFiles([]);
        setEditorExpanded(false);
      }
      return;
    }
    const browserUploadFiles = pendingFiles
      .map((file) => file.file)
      .filter((file): file is File => file instanceof File);
    const completedUploads = attachmentUploads.completed();
    let accepted: void | boolean;
    try {
      accepted = onSubmit?.({
        text: appendReferencedFiles(text, pendingFiles),
        images: pendingImages.length > 0 ? pendingImages : undefined,
        files: browserUploadFiles.length > 0 ? browserUploadFiles : undefined,
        // Already on the server — the send path matches these by filename and
        // skips re-uploading the same bytes.
        uploaded: completedUploads.length > 0 ? completedUploads : undefined,
      });
    } finally {
      releaseSubmitLock();
    }
    // The page performs the same readiness check at the mutation boundary.
    // If transport readiness changed between render and click, keep every
    // part of the draft instead of optimistically clearing an unsent message.
    if (accepted === false) return;
    recordHistory(bodyWithClips);
    setQuoteText("");
    setPastedClips([]);
    setDraft(
      activeLongTaskMode
        ? serializeComposerDraft({
            mode: activeLongTaskMode,
            refs: [],
            body: "",
          })
        : "",
    );
    setEditorExpanded(false);
    attachmentUploads.reset();
    if (pendingFiles.length > 0) {
      setPendingFiles([]);
      if (contextFileInputRef.current) contextFileInputRef.current.value = "";
    }
    if (pendingImages.length > 0) {
      setPendingImages([]);
      clearPendingImagePreviews();
    }
  }, [
    draft,
    quoteText,
    setQuoteText,
    submissionBlocked,
    isBusy,
    status,
    isDeepResearchMode,
    onDeepResearch,
    onSubmit,
    onSwitchPanel,
    parsedResearchUrls,
    researchMaterials,
    researchSources,
    maxSearches,
    onModeChange,
    applyNativeModelChange,
    modelProfileControl,
    onPermissionModeChange,
    onCompressContext,
    pendingImages,
    pendingFiles,
    attachmentUploads,
    clearPendingImagePreviews,
    composerThreadScopeRef,
    pastedClips,
    recordHistory,
    setDraft,
    setMaterialError,
    setUploadingMaterials,
    t,
    threadId,
    activeLongTaskMode,
    isGroupConversation,
  ]);

  const insertCommandModeMarker = useCallback((mode: ComposerCommandMode) => {
    setDraft((current) => setComposerDraftMode(current, mode));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

  const acceptProjectIntent = useCallback(() => {
    setDismissedProjectIntent(projectIntent);
    setDraft((current) => setComposerDraftMode(current, "project"));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, [projectIntent]);

  const dismissProjectIntent = useCallback(() => {
    setDismissedProjectIntent(projectIntent);
  }, [projectIntent]);

  const clearLongTaskMode = useCallback(() => {
    setDraft((current) => setComposerDraftMode(current, undefined));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

  const insertCapabilityRef = useCallback((ref: ComposerCapabilityRef) => {
    setDraft((current) => addComposerCapabilityRef(current, ref));
    setToolsMenuOpen(false);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

  const insertBrowserSurface = useCallback(() => {
    insertCapabilityRef({ type: "surface", id: "browser" });
  }, [insertCapabilityRef]);

  const insertChromeSurface = useCallback(() => {
    insertCapabilityRef({ type: "surface", id: "chrome" });
  }, [insertCapabilityRef]);

  const removeCapabilityRef = useCallback((ref: ComposerCapabilityRef) => {
    setDraft((current) => removeComposerCapabilityRef(current, ref));
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }, []);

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

  // ── Image attachments (paste / drop / picker) ─────────────────
  // The composer accepts images via three paths and feeds them all
  // through the same `pendingImages` slot which rides into onSubmit.
  // Previews are stored as object URLs so we can revoke them on
  // cleanup; previews are keyed by `name|size` so the UI keeps
  // referential stability across renders.
  const addPendingImages = useCallback(
    (
      files: File[] | FileList | null | undefined,
      options?: { sourceLabel?: string | null },
    ) => {
      if (!files) return;
      const arr = Array.from(files).filter((file) =>
        file.type.toLowerCase().startsWith("image/"),
      );
      if (arr.length === 0) return;
      const sourceLabel = options?.sourceLabel?.trim() || composerActionsCopy(locale).imageAttachment;
      // Being in the composer *is* being uploaded: start the transfer now so
      // the chip can show real progress and send can wait on it.
      attachmentUploads.start(
        arr.map((file) => ({ key: uploadFileKey(file), file })),
      );
      setPendingImages((current) => {
        const known = new Set(current.map((file) => imageFileKey(file)));
        const next = [...current];
        for (const file of arr) {
          const key = imageFileKey(file);
          if (!known.has(key)) {
            next.push(file);
            known.add(key);
          }
        }
        return next;
      });
      setPendingImagePreviews((current) => {
        const next = { ...current };
        for (const file of arr) {
          const key = imageFileKey(file);
          if (!next[key]) next[key] = URL.createObjectURL(file);
        }
        pendingImagePreviewsRef.current = next;
        return next;
      });
      setPendingImageSources((current) => {
        const next = { ...current };
        for (const file of arr) {
          const key = imageFileKey(file);
          if (!next[key]) next[key] = sourceLabel;
        }
        return next;
      });
    },
    [attachmentUploads, locale],
  );
  const removePendingImage = useCallback((index: number) => {
    setPendingImages((current) => {
      const removed = current[index];
      if (!removed) return current;
      const key = imageFileKey(removed);
      attachmentUploadsRef.current?.remove(uploadFileKey(removed));
      setPendingImagePreviews((prev) => {
        const url = prev[key];
        if (url) URL.revokeObjectURL(url);
        const { [key]: _omit, ...rest } = prev;
        pendingImagePreviewsRef.current = rest;
        return rest;
      });
      setPendingImageSources((prev) => {
        const { [key]: _omit, ...rest } = prev;
        return rest;
      });
      return current.filter((_, i) => i !== index);
    });
  }, []);

  const addPendingUploadFiles = useCallback(
    (files: File[] | FileList | null | undefined) => {
      if (!files) return;
      const arr = Array.from(files);
      if (arr.length === 0) return;
      attachmentUploads.start(
        arr.map((file) => ({ key: uploadFileKey(file), file })),
      );
      setPendingFiles((current) => {
        const known = new Set(current.map((file) => file.id));
        const next = [...current];
        for (const file of arr) {
          const id = uploadFileKey(file);
          if (known.has(id)) continue;
          next.push({
            id,
            name: file.name || "upload.bin",
            path: file.name || "upload.bin",
            sourceLabel: "Upload",
            file,
          });
          known.add(id);
        }
        return next;
      });
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    },
    [attachmentUploads],
  );

  const addCurrentWindowAppshot = useCallback(async () => {
    if (capturingAppshot) return;
    const threadScope = composerThreadScopeRef.current;
    setCapturingAppshot(true);
    try {
      const appshot = await captureComputerAppshot({
        controlSessionId: `thread:${threadId || "new"}`,
      });
      if (composerThreadScopeRef.current !== threadScope) return;
      const title =
        appshot.target.app_name || appshot.target.title || "Current window";
      const safeTitle = title.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 72);
      const screenshot = await dataUrlToFile(
        appshot.screenshot.data_url || "",
        `Appshot-${safeTitle || "window"}.png`,
      );
      if (composerThreadScopeRef.current !== threadScope) return;
      if (!screenshot) throw new Error("Screenshot data is unavailable");
      const semantic = new File(
        [
          JSON.stringify(
            {
              schema: appshot.schema,
              snapshot_id: appshot.snapshot_id,
              created_at: appshot.created_at,
              target: appshot.target,
              accessibility: appshot.accessibility,
            },
            null,
            2,
          ),
        ],
        `Appshot-${safeTitle || "window"}.json`,
        { type: "application/json" },
      );
      addPendingImages([screenshot], {
        sourceLabel: t.chatInputBox.appshotSource,
      });
      addPendingUploadFiles([semantic]);
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    } catch (error) {
      if (composerThreadScopeRef.current !== threadScope) return;
      swallow(error);
      toast.error(
        error instanceof Error && error.message
          ? `${t.chatInputBox.appshotFailed}：${error.message}`
          : t.chatInputBox.appshotFailed,
      );
    } finally {
      if (composerThreadScopeRef.current === threadScope) {
        setCapturingAppshot(false);
      }
    }
  }, [
    addPendingImages,
    addPendingUploadFiles,
    capturingAppshot,
    t.chatInputBox.appshotFailed,
    t.chatInputBox.appshotSource,
    threadId,
  ]);

  const removePendingFile = useCallback((id: string) => {
    // Context files picked from the workspace have no upload entry; the hook
    // ignores unknown keys, so this is safe for both kinds of chip.
    attachmentUploadsRef.current?.remove(id);
    setPendingFiles((current) => current.filter((file) => file.id !== id));
  }, []);

  useEffect(() => {
    // Free any leftover object URLs when the component unmounts.
    return () => {
      for (const url of Object.values(pendingImagePreviewsRef.current)) {
        URL.revokeObjectURL(url);
      }
      pendingImagePreviewsRef.current = {};
    };
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash || "";
    if (!hash.startsWith("#/workspace/realtime/")) return;
    rememberLastComposerTarget(hash);
  }, [threadId]);
  useEffect(() => {
    let cancelled = false;
    const threadScope = composerThreadScopeRef.current;
    const queued = consumeComposerImageEntries(threadId);
    if (queued.length === 0) return () => undefined;
    void Promise.all(
      queued.map(async (entry) => ({
        file: await dataUrlToFile(entry.dataUrl, entry.filename),
        sourceLabel: entry.sourceLabel?.trim() || composerActionsCopy(locale).browserScreenshot,
      })),
    ).then((entries) => {
      if (cancelled || composerThreadScopeRef.current !== threadScope) {
        return;
      }
      const files = entries
        .map((entry) => entry.file)
        .filter((file): file is File => file instanceof File);
      if (files.length === 0) return;
      addPendingImages(files, {
        sourceLabel:
          entries.find((entry) => entry.file instanceof File)?.sourceLabel ||
          composerActionsCopy(locale).browserScreenshot,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [addPendingImages, locale, threadId]);
  // Same recovery path for failed image-only sends: if the turn never
  // started, hand the images back to the composer so the user doesn't
  // have to paste or pick the screenshot again. We also expose the
  // same lane for future host/browser-injected screenshots.
  useEffect(() => {
    const handler = (event: CustomEvent<ComposerImageInjectionDetail>) => {
      const detail = event.detail;
      if (detail?.threadId && threadId && detail.threadId !== threadId) {
        return;
      }
      const images = Array.isArray(detail?.images)
        ? detail.images.filter((file) => file instanceof File)
        : [];
      const contextText =
        event.type === "echo:inject-composer-images"
          ? detail?.text?.trim() || ""
          : "";
      if (images.length > 0) {
        addPendingImages(images, {
          sourceLabel: detail?.sourceLabel?.trim() || composerActionsCopy(locale).browserScreenshot,
        });
      }
      if (contextText) {
        setDraft((current) =>
          current.trim() ? `${current.trim()}\n\n${contextText}` : contextText,
        );
      }
      if (images.length === 0 && !contextText) return;
      setTimeout(() => textareaRef.current?.focus(), 0);
    };
    window.addEventListener("echo:send-failed", handler as EventListener);
    window.addEventListener(
      "echo:inject-composer-images",
      handler as EventListener,
    );
    return () => {
      window.removeEventListener(
        "echo:send-failed",
        handler as EventListener,
      );
      window.removeEventListener(
        "echo:inject-composer-images",
        handler as EventListener,
      );
    };
  }, [addPendingImages, locale, threadId]);
  const { isDragOver, dragHandlers } = useComposerDragDrop({
    disabled: Boolean(disabled),
    onDropImages: (files) => addPendingImages(files),
    onDropFiles: (files) => addPendingUploadFiles(files),
  });
  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const items = event.clipboardData?.items;
      const pasted: File[] = [];
      if (items) {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item && item.kind === "file") {
            const file = item.getAsFile();
            if (file) {
              pasted.push(file);
            }
          }
        }
      }
      if (pasted.length > 0) {
        const imageFiles = pasted.filter((file) =>
          file.type.toLowerCase().startsWith("image/"),
        );
        const otherFiles = pasted.filter(
          (file) => !file.type.toLowerCase().startsWith("image/"),
        );
        event.preventDefault();
        if (imageFiles.length > 0) addPendingImages(imageFiles);
        if (otherFiles.length > 0) addPendingUploadFiles(otherFiles);
        return;
      }
      const plain = event.clipboardData?.getData("text/plain") ?? "";
      if (shouldCollapsePastedText(plain)) {
        event.preventDefault();
        resetHistoryCursor();
        setPastedClips((current) => [...current, createPastedTextClip(plain)]);
      }
    },
    [addPendingImages, addPendingUploadFiles, resetHistoryCursor],
  );
  const handleSelectFiles = useCallback(
    (files: FileList | null | undefined) => {
      if (!files || files.length === 0) return;
      const selected = Array.from(files);
      const imageFiles = selected.filter((file) =>
        file.type.toLowerCase().startsWith("image/"),
      );
      const otherFiles = selected.filter(
        (file) => !file.type.toLowerCase().startsWith("image/"),
      );
      if (imageFiles.length > 0) addPendingImages(imageFiles);
      if (otherFiles.length > 0) addPendingUploadFiles(otherFiles);
    },
    [addPendingImages, addPendingUploadFiles],
  );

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
        isDragOver && "border-primary/60 bg-primary/[0.03] ring-2 ring-primary/20",
        className,
      )}
    >
      {isDragOver ? (
        <div
          data-testid="composer-drop-overlay"
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/50 bg-background/85 backdrop-blur-xs"
        >
          <span className="rounded-lg bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">
            {locale.startsWith("zh") ? "松手添加到本轮对话" : "Drop files or images to attach"}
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
          setPastedClips((current) => current.filter((clip) => clip.id !== id));
          window.setTimeout(() => textareaRef.current?.focus(), 0);
        }}
        onRemoveClip={(id) =>
          setPastedClips((current) => current.filter((clip) => clip.id !== id))
        }
      />
      <div className="flex min-w-0 items-start">
      {composerRefs.length > 0 ? (
        <div
          data-testid="composer-capability-rail"
          className="flex max-w-[45%] shrink-0 items-center gap-1.5 overflow-x-auto pl-3 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {composerRefs.map((ref) => {
            const key = `${ref.type}:${ref.id}`;
            const isPlugin = ref.type === "plugin";
            const isSkill = ref.type === "skill";
            const label = isPlugin
              ? (pluginNameById.get(ref.id) ?? ref.id)
              : isSkill
                ? ref.id
                : ref.id === "chrome"
                  ? "Chrome"
                  : "Browser";
            return (
              <span
                key={key}
                data-testid={`composer-capability-${ref.type}-${ref.id}`}
                className="inline-flex h-6 max-w-48 shrink-0 items-center gap-1 rounded-md bg-core/10 px-1.5 text-xs font-semibold text-core"
              >
                {isPlugin ? (
                  <PuzzleIcon className="size-3.5" />
                ) : isSkill ? (
                  <BookOpenIcon className="size-3.5" />
                ) : (
                  <MonitorIcon className="size-3.5" />
                )}
                <span className="truncate">{label}</span>
                <button
                  type="button"
                  className="-mr-0.5 grid size-4 shrink-0 place-items-center rounded-sm opacity-60 transition-opacity hover:bg-current/10 hover:opacity-100"
                  aria-label={t.chatInputBox.removeCapability(label)}
                  onClick={() => removeCapabilityRef(ref)}
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}
      <div className="composer-editor relative min-w-0 flex-1">
        {activeComposerMode ? (
          <span
            data-testid="composer-command-prefix"
            className="pointer-events-none absolute left-3 top-2.5 z-10 inline-flex items-center gap-1 text-sm font-bold leading-snug text-core"
          >
            {activeComposerMode === "project" ? (
              <FlagIcon className="size-4" />
            ) : activeComposerMode === "goal" ? (
              <TargetIcon className="size-4" aria-hidden="true" />
            ) : activeComposerMode === "plan" ? (
              <MapIcon className="size-4" />
            ) : (
              <ListTodoIcon className="size-4" />
            )}
            {activeComposerMode === "project"
              ? "Milestone"
              : activeComposerMode === "goal"
                ? "Goal"
                : activeComposerMode === "plan"
                  ? "Plan"
                  : "Spec"}
          </span>
        ) : null}
        {showExpandToggle ? (
          <button
            type="button"
            data-testid="composer-expand-toggle"
            aria-pressed={editorExpanded}
            aria-label={editorExpanded ? uxCopy.collapseEditor : uxCopy.expandEditor}
            title={editorExpanded ? uxCopy.collapseEditor : uxCopy.expandEditor}
            onClick={() => {
              setEditorExpanded((prev) => !prev);
              window.setTimeout(() => textareaRef.current?.focus(), 0);
            }}
            className="absolute top-2 right-2 z-10 flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {editorExpanded ? (
              <Minimize2Icon className="size-3.5" aria-hidden="true" />
            ) : (
              <Maximize2Icon className="size-3.5" aria-hidden="true" />
            )}
          </button>
        ) : null}
        <textarea
          data-testid="chat-composer-input"
          ref={textareaRef}
          disabled={Boolean(disabled)}
          placeholder={composerRefs.length > 0 ? "" : (placeholder ?? t.inputBox.placeholder)}
          aria-label={placeholder ?? t.inputBox.placeholder}
          value={visibleDraft}
          onChange={(e) => {
            resetHistoryCursor();
            setVisibleDraft(e.target.value);
          }}
          onKeyDown={onKeyDown}
          onPaste={handlePaste}
          rows={1}
          className={cn(
            "min-h-14 w-full resize-none overflow-y-auto bg-transparent pb-2 pt-3 text-ui-body leading-relaxed outline-none [field-sizing:content] placeholder:text-muted-foreground disabled:opacity-60",
            editorExpanded ? "min-h-48 max-h-[45vh]" : "max-h-56",
            activeComposerMode === "project"
              ? "pl-[7.5rem]"
              : activeComposerMode
                ? "pl-[5.25rem]"
                : composerRefs.length > 0
                  ? "pl-1.5"
                  : "pl-3",
            showExpandToggle ? "pr-9" : "pr-3",
          )}
        />
      </div>
      </div>
      {quoteText && (
        <div data-testid="composer-quote" className="mx-3 mb-2 flex min-w-0 items-center gap-2 border-l-2 border-muted-foreground/20 pl-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate" title={quoteText}>{quoteText}</span>
          <button type="button" data-testid="composer-remove-quote" aria-label={t.conversation.removeQuote}
            onClick={() => setQuoteText("")}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <XIcon className="size-3" />
          </button>
        </div>
      )}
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
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void handleUploadMaterials(event.target.files)}
      />
      <input
        ref={contextFileInputRef}
        data-testid="chat-device-file-input"
        type="file"
        multiple
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          handleSelectFiles(event.target.files);
          if (contextFileInputRef.current) {
            contextFileInputRef.current.value = "";
          }
        }}
      />
      <input
        ref={imageInputRef}
        data-testid="chat-image-input"
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          addPendingImages(event.target.files);
          if (imageInputRef.current) imageInputRef.current.value = "";
        }}
      />
      <div className="composer-footer flex min-h-10 flex-wrap items-center justify-between gap-1 px-2 pb-2 pt-1 sm:gap-2">
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-0.5">
          <ComposerToolsMenu
            open={toolsMenuOpen}
            onOpenChange={(open) => {
              setToolsMenuOpen(open);
              if (!open) setSkillSearch("");
            }}
            disabled={isBusy || status === "streaming"}
            toolsMenuTitle={toolsMenuTitle}
            toolsMenuLabel={toolsMenuLabel}
            automationTarget={automationTarget}
            onAutomationTargetChange={onAutomationTargetChange}
            capturingAppshot={capturingAppshot}
            onAddCurrentWindowAppshot={() => void addCurrentWindowAppshot()}
            onTriggerUploadImages={() => imageInputRef.current?.click()}
            onTriggerUploadDeviceFiles={() => contextFileInputRef.current?.click()}
            workDir={workDir}
            workspaceLabel={workspaceLabel}
            threadId={threadId}
            onSelectWorkspaceFile={addPendingWorkspaceFile}
            onInsertCommandMode={insertCommandModeMarker}
            onInsertBrowserSurface={insertBrowserSurface}
            onInsertChromeSurface={insertChromeSurface}
            pluginsLoading={pluginsLoading}
            pluginsError={pluginsError}
            enabledPlugins={enabledPlugins}
            skillsLoading={skillsLoading}
            skillsError={skillsError}
            enabledSkills={enabledSkills}
            skillSearch={skillSearch}
            onSkillSearchChange={setSkillSearch}
            onInsertCapabilityRef={insertCapabilityRef}
            onOpenHubCatalog={openHubCatalog}
            isGroupConversation={isGroupConversation}
            projectCapabilityEnabled={projectCapabilityEnabled}
            onProjectCapabilityAction={onProjectCapabilityAction}
            groupTaskStrategy={groupTaskStrategy}
            onClearGroupTaskStrategy={() => onGroupTaskStrategyChange?.("auto")}
            canUseDeepResearch={canUseDeepResearch}
            onToggleResearchConfig={() => setResearchConfigOpen((open) => !open)}
          />
          <div className="composer-footer__secondary contents">
            <button
              type="button"
              data-testid="composer-quick-attach"
              disabled={Boolean(disabled) || (status === "streaming" && !isGroupConversation)}
              onClick={() => contextFileInputRef.current?.click()}
              title={locale.startsWith("zh") ? "上传文件或图片" : "Attach files or images"}
              aria-label={locale.startsWith("zh") ? "上传文件或图片" : "Attach files or images"}
              className="flex size-[42px] shrink-0 items-center justify-center rounded-lg text-muted-foreground opacity-70 outline-none transition-all duration-150 hover:bg-muted/60 hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-40 sm:size-7"
            >
              <PaperclipIcon className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="composer-footer__secondary contents">
            <PreviewRefreshIndicator />
          </div>
          {(!isGroupConversation || resolvedPermissionMode !== "default") && (
            <div className="composer-footer__secondary contents">
              <span
                className="mx-0.5 h-3.5 w-px shrink-0 bg-border/60"
                aria-hidden="true"
              />
              <PermissionIndicator
                mode={resolvedPermissionMode}
                activeTask={status === "streaming" || status === "submitted"}
                onModeChange={(nextMode) => onPermissionModeChange?.(nextMode)}
                disabled={disabled || status === "streaming"}
                compact
              />
            </div>
          )}
          {activeLongTaskMode ? (
            <button
              type="button"
              data-testid="composer-long-task-indicator"
              onClick={clearLongTaskMode}
              className="flex size-[42px] shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/35 sm:size-8"
              title={
                activeLongTaskMode === "goal"
                  ? composerActionsCopy(locale).goalModeExit
                  : composerActionsCopy(locale).milestoneModeExit
              }
              aria-label={
                activeLongTaskMode === "goal"
                  ? composerActionsCopy(locale).goalModeExit
                  : composerActionsCopy(locale).milestoneModeExit
              }
            >
              {activeLongTaskMode === "goal" ? (
                <TargetIcon className="size-4" aria-hidden="true" />
              ) : (
                <FlagIcon className="size-4" />
              )}
            </button>
          ) : null}
        </div>
        <div className="ml-auto flex min-w-0 shrink-0 items-center justify-end gap-1">
          {responseModeControl ? (
            <div className="composer-footer__response contents">
              {responseModeControl}
            </div>
          ) : null}
          <div
            data-testid="composer-runtime-controls"
            // Engine and model read as one segmented control: two "自动"s side by side looked like duplicates.
            className={cn("flex min-w-0 max-w-[min(66vw,26rem)] items-center", executionEngineControl && "rounded-lg")}
          >
            {executionEngineControl}
            {executionEngineControl ? (
              <span
                className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70"
                aria-hidden="true"
              />
            ) : null}
            <ComposerModelControl key={threadId} onExecutionEngineChange={onExecutionEngineChange}
              executionEngine={executionEngine} executionEngineReady={executionEngineReady} modelProfileControl={modelProfileControl}
              models={pickerModels} disabled={disabled || status === "streaming"}
              modelName={modelName} selectedValue={selectedModel?.name} onModelChange={onModelChange}
              onModelSwitchNotice={onModelSwitchNotice} onNativeModelChange={applyNativeModelChange}
              reasoningEffort={reasoningEffort} onReasoningEffortChange={onReasoningEffortChange}
            />
          </div>
          {status === "streaming" && hasDraftPayload ? (
            <>
              <StreamingSendActions group={isGroupConversation} busy={isBusy}
                blocked={submissionBlocked} blockedLabel={connectionBlockedLabel}
                hasAttachments={pendingImages.length > 0 || pendingFiles.length > 0}
                onSubmit={() => { void handleSubmit(); }}
                onQueueLater={() => {
                  const parsed = parseComposerDraft(draft.trim());
                  const bodyWithClips = formatPastedClipsForSubmit(parsed.body, pastedClips);
                  const quoted = quoteText.split(/\r?\n/).map(line => `> ${line}`).join("\n");
                  const text = serializeComposerDraft({ ...parsed, body: quoteText ? `${bodyWithClips}\n\n${quoted}` : bodyWithClips });
                  if (queueFollowup(threadId, text)) {
                    recordHistory(bodyWithClips);
                    setVisibleDraft("");
                    setPastedClips([]);
                    setQuoteText("");
                  }
                }} />
              <button
                type="button"
                onClick={onStop}
                disabled={isStopping}
                aria-busy={isStopping}
                className="flex size-[42px] items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground transition-all duration-base hover:border-destructive/25 hover:bg-destructive/10 hover:text-destructive active:scale-95 disabled:cursor-wait disabled:opacity-70 sm:size-8"
                title={activeStopLabel}
                aria-label={activeStopLabel}
              >
                {isStopping ? (
                  <Loader2Icon
                    className="size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <SquareIcon
                    className="size-3"
                    fill="currentColor"
                    aria-hidden="true"
                  />
                )}
              </button>
            </>
          ) : status === "streaming" ? (
            <button
              type="button"
              onClick={onStop}
              disabled={isStopping}
              aria-busy={isStopping}
              className="flex size-[42px] items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground transition-all duration-base hover:border-destructive/25 hover:bg-destructive/10 hover:text-destructive active:scale-95 disabled:cursor-wait disabled:opacity-70 sm:size-8"
              title={activeStopLabel}
              aria-label={activeStopLabel}
            >
              {isStopping ? (
                <Loader2Icon
                  className="size-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <SquareIcon
                  className="size-3"
                  fill="currentColor"
                  aria-hidden="true"
                />
              )}
            </button>
          ) : onResume && !hasDraftPayload && pendingImages.length === 0 && pendingFiles.length === 0 ? (
            <button
              type="button"
              data-testid="chat-resume-button"
              onClick={onResume}
              disabled={isBusy || submissionBlocked || isStopping}
              className="flex h-[42px] items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition-all duration-base hover:bg-foreground/90 active:scale-95 disabled:opacity-50 sm:h-8 sm:px-2.5"
              title={composerActionsCopy(locale).resumeHint}
            ><PlayIcon className="size-3" fill="currentColor" aria-hidden="true" />{composerActionsCopy(locale).resume}</button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              data-testid="chat-send-button"
              disabled={
                (!hasDraftPayload &&
                  pendingImages.length === 0 &&
                  pendingFiles.length === 0) ||
                isBusy ||
                submissionBlocked
              }
              className={cn(
                "flex size-[42px] items-center justify-center rounded-lg transition-all duration-base sm:size-8",
                isDeepResearchMode
                  ? "bg-primary text-primary-foreground hover:bg-primary/90 active:scale-95"
                  : "bg-foreground text-background hover:bg-foreground/90 active:scale-95",
                "disabled:bg-transparent disabled:text-muted-foreground disabled:cursor-not-allowed disabled:hover:bg-muted/60 disabled:hover:text-muted-foreground",
              )}
              // A disabled send button should say why it is disabled.
              title={
                attachmentUploads.isUploading
                  ? t.uploads.waitingForUpload
                  : attachmentUploads.hasFailed
                    ? t.uploads.uploadFailed
                    : submissionBlocked
                      ? connectionBlockedLabel
                      : sendLabel
              }
              aria-label={sendLabel}
              aria-busy={isPending}
            >
              {isPending ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <ArrowUpIcon className="size-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
    </>
  );
}
