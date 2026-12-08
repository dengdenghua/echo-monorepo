import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { toast } from "sonner";

import { captureComputerAppshot } from "@/core/computer/api";
import {
  consumeComposerImageEntries,
  rememberLastComposerTarget,
} from "@/core/composer-image-inbox";
import { useI18n } from "@/core/i18n/hooks";
import { composerActionsCopy } from "@/core/i18n/locales/composer-actions";
import { useAttachmentUploads } from "@/core/uploads";
import { swallow } from "@/core/utils/log";
import {
  createPastedTextClip,
  shouldCollapsePastedText,
  type PastedTextClip,
} from "./PastedTextClips";
import {
  dataUrlToFile,
  fileBasename,
  imageFileKey,
  pendingFileKey,
  uploadFileKey,
  type ComposerImageInjectionDetail,
  type PendingContextFile,
  type WorkspaceFileInjectionDetail,
} from "./helpers";
import type { ComposerThreadScope } from "./useComposerDraft";

export interface UseComposerAttachmentsParams {
  threadId: string | undefined;
  workDir: string | undefined;
  composerThreadScopeRef: RefObject<ComposerThreadScope>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  contextFileInputRef: RefObject<HTMLInputElement | null>;
  imageInputRef: RefObject<HTMLInputElement | null>;
  setDraft: Dispatch<SetStateAction<string>>;
  setPastedClips: Dispatch<SetStateAction<PastedTextClip[]>>;
  resetHistoryCursor: () => void;
  resetResearchState: () => void;
  setEditorExpanded: Dispatch<SetStateAction<boolean>>;
  submitLockRef: RefObject<boolean>;
}

/**
 * Owns pending image/file attachments, immediate pre-send uploads,
 * desktop window appshots, clipboard paste, and cross-surface image/file
 * injection listeners for ChatComposer.
 */
export function useComposerAttachments({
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
}: UseComposerAttachmentsParams) {
  const { t, locale } = useI18n();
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
  }, [
    clearPendingImagePreviews,
    contextFileInputRef,
    fileInputRef,
    imageInputRef,
    resetAttachmentUploads,
    resetResearchState,
    setEditorExpanded,
    setPastedClips,
    submitLockRef,
    threadId,
  ]);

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
    [textareaRef, workDir],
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
      const sourceLabel =
        options?.sourceLabel?.trim() ||
        composerActionsCopy(locale).imageAttachment;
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
    [attachmentUploads, textareaRef],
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
    composerThreadScopeRef,
    t.chatInputBox.appshotFailed,
    t.chatInputBox.appshotSource,
    textareaRef,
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
        sourceLabel:
          entry.sourceLabel?.trim() ||
          composerActionsCopy(locale).browserScreenshot,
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
  }, [addPendingImages, composerThreadScopeRef, locale, threadId]);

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
          sourceLabel:
            detail?.sourceLabel?.trim() ||
            composerActionsCopy(locale).browserScreenshot,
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
  }, [addPendingImages, locale, setDraft, textareaRef, threadId]);

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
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
    [addPendingImages, addPendingUploadFiles, resetHistoryCursor, setPastedClips],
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

  return {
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
  };
}
