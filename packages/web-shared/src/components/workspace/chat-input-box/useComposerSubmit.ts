import {
  useCallback,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import type { ResearchMaterial, ResearchSourceKind } from "@/core/research/api";
import {
  parseComposerDraft,
  serializeComposerDraft,
  type ComposerCommandMode,
} from "@/core/threads/composer-capability-refs";
import { queueFollowup } from "@/core/threads/task-interaction";
import { uploadFiles, type useAttachmentUploads } from "@/core/uploads";
import { swallow } from "@/core/utils/log";
import type { ChatInputBoxProps } from "../chat-input-box";
import { tryLocalSlash } from "../local-slash-dispatch";
import {
  formatPastedClipsForSubmit,
  type PastedTextClip,
} from "./PastedTextClips";
import {
  appendReferencedFiles,
  type ComposerResearchMaterial,
  type PendingContextFile,
} from "./helpers";
import type { ComposerThreadScope } from "./useComposerDraft";

export interface UseComposerSubmitParams {
  composerThreadScopeRef: RefObject<ComposerThreadScope>;
  submitLockRef: RefObject<boolean>;
  contextFileInputRef: RefObject<HTMLInputElement | null>;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  setVisibleDraft: (body: string) => void;
  quoteText: string;
  setQuoteText: (text: string) => void;
  pastedClips: PastedTextClip[];
  setPastedClips: Dispatch<SetStateAction<PastedTextClip[]>>;
  pendingImages: File[];
  setPendingImages: Dispatch<SetStateAction<File[]>>;
  pendingFiles: PendingContextFile[];
  setPendingFiles: Dispatch<SetStateAction<PendingContextFile[]>>;
  clearPendingImagePreviews: () => void;
  attachmentUploads: ReturnType<typeof useAttachmentUploads>;
  submissionBlocked: boolean;
  isBusy: boolean;
  status: ChatInputBoxProps["status"];
  isGroupConversation: boolean;
  isDeepResearchMode: boolean;
  threadId: string | undefined;
  activeLongTaskMode: Extract<ComposerCommandMode, "goal" | "project"> | undefined;
  parsedResearchUrls: string[];
  researchMaterials: ComposerResearchMaterial[];
  researchSources: ResearchSourceKind[];
  maxSearches: number;
  setUploadingMaterials: Dispatch<SetStateAction<boolean>>;
  setMaterialError: Dispatch<SetStateAction<string | null>>;
  setEditorExpanded: Dispatch<SetStateAction<boolean>>;
  recordHistory: (text: string) => void;
  onModeChange: ChatInputBoxProps["onModeChange"];
  modelProfileControl: boolean;
  applyNativeModelChange: (name: string) => void;
  onPermissionModeChange: ChatInputBoxProps["onPermissionModeChange"];
  onCompressContext: ChatInputBoxProps["onCompressContext"];
  onSwitchPanel: ChatInputBoxProps["onSwitchPanel"];
  onDeepResearch: ChatInputBoxProps["onDeepResearch"];
  onSubmit: ChatInputBoxProps["onSubmit"];
  startThreadBeforeUploadLabel: string;
  uploadFailedLabel: string;
}

/**
 * Encapsulates composer submission (local slash commands, deep-research
 * material uploads, standard sends, and streaming follow-up queueing).
 */
export function useComposerSubmit({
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
  startThreadBeforeUploadLabel,
  uploadFailedLabel,
}: UseComposerSubmitParams) {
  const handleSubmit = useCallback(async () => {
    const threadScope = composerThreadScopeRef.current;
    const rawDraft = draft.trim();
    const parsedInput = parseComposerDraft(rawDraft);
    const bodyWithClips = formatPastedClipsForSubmit(
      parsedInput.body,
      pastedClips,
    );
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
      const quoted = quoteText
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n");
      text = serializeComposerDraft({
        ...parsed,
        body: `${parsed.body}\n\n${quoted}`,
      });
    }
    if (isDeepResearchMode && onDeepResearch) {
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
          setMaterialError(startThreadBeforeUploadLabel);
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
          setMaterialError(uploadFailedLabel);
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
    setPendingImages,
    pendingFiles,
    setPendingFiles,
    attachmentUploads,
    clearPendingImagePreviews,
    composerThreadScopeRef,
    contextFileInputRef,
    pastedClips,
    setPastedClips,
    recordHistory,
    setDraft,
    setEditorExpanded,
    setMaterialError,
    setUploadingMaterials,
    startThreadBeforeUploadLabel,
    submitLockRef,
    threadId,
    activeLongTaskMode,
    isGroupConversation,
    uploadFailedLabel,
  ]);

  const handleQueueFollowup = useCallback(() => {
    const parsed = parseComposerDraft(draft.trim());
    const bodyWithClips = formatPastedClipsForSubmit(parsed.body, pastedClips);
    const quoted = quoteText
      .split(/\r?\n/)
      .map((line) => `> ${line}`)
      .join("\n");
    const text = serializeComposerDraft({
      ...parsed,
      body: quoteText ? `${bodyWithClips}\n\n${quoted}` : bodyWithClips,
    });
    if (queueFollowup(threadId, text)) {
      recordHistory(bodyWithClips);
      setVisibleDraft("");
      setPastedClips([]);
      setQuoteText("");
    }
  }, [
    draft,
    pastedClips,
    quoteText,
    recordHistory,
    setPastedClips,
    setQuoteText,
    setVisibleDraft,
    threadId,
  ]);

  return { handleSubmit, handleQueueFollowup };
}
