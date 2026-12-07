import {
  promptInputFilePartToFile,
  uploadFiles,
  type PromptInputMessage,
  type UploadedFileInfo,
} from "@/core/uploads";

const MAX_INLINE_DATA_URL_CHARS = 16_384;
const MAX_TOTAL_INLINE_DATA_URL_CHARS = 24_576;
const MAX_PRE_THREAD_INLINE_DATA_URL_CHARS = 32_768;
const MAX_WS_EXTRACTED_TEXT_PER_FILE_CHARS = 1_200;
const MAX_WS_EXTRACTED_TEXT_TOTAL_CHARS = 3_600;

function clipExtractedTextForWs(
  value: unknown,
  remainingChars: number,
): { text: string | null; used: number } {
  if (typeof value !== "string") return { text: value == null ? null : String(value), used: 0 };
  const trimmed = value.trim();
  if (!trimmed) return { text: null, used: 0 };
  if (remainingChars <= 0) return { text: null, used: 0 };
  const cap = Math.min(MAX_WS_EXTRACTED_TEXT_PER_FILE_CHARS, remainingChars);
  const clipped = trimmed.length > cap ? trimmed.slice(0, cap) : trimmed;
  return { text: clipped, used: clipped.length };
}

/** Exported for tests: the attach-time-upload reuse path is worth pinning. */
export async function uploadPromptInputFiles(
  threadId: string,
  fileParts: PromptInputMessage["files"],
): Promise<Record<string, unknown>[]> {
  if (fileParts.length === 0) return [];
  const sourceFiles = await Promise.all(
    fileParts.map((part) => promptInputFilePartToFile(part)),
  );
  const files = sourceFiles.filter((file): file is File => file instanceof File);
  if (files.length === 0) return fallbackFileAttachments(fileParts);
  // The composer now uploads on attach, so by send time the bytes are usually
  // already on the server. Re-posting them would double the wait and mint a
  // second artifact for the same picture.
  const preUploaded = fileParts
    .map((part) => part.uploaded)
    .filter((info): info is UploadedFileInfo => !!info);
  const reuseUploads = preUploaded.length === fileParts.length;
  const result =
    reuseUploads
      ? { files: preUploaded }
      : await uploadFiles(threadId, files);

  // Hosted upload gives us a server-side path/URL, which keeps turn/start
  // frames comfortably below the 64 KiB WebSocket ceiling. Only tiny images
  // inline a data URL; larger uploaded images are resolved server-side from
  // their confined upload path.
  const attachmentFiles = reuseUploads ? sourceFiles : files;
  let remainingExtractedChars = MAX_WS_EXTRACTED_TEXT_TOTAL_CHARS;
  let remainingInlineDataUrlChars = MAX_TOTAL_INLINE_DATA_URL_CHARS;
  const enriched: Record<string, unknown>[] = [];
  for (let index = 0; index < result.files.length; index++) {
    const uploaded = result.files[index]!;
    const clipped = clipExtractedTextForWs(
      uploaded.extracted_text,
      remainingExtractedChars,
    );
    remainingExtractedChars -= clipped.used;
    const base = uploadedFileToAttachment({
      ...uploaded,
      extracted_text: clipped.text,
    });
    const file = attachmentFiles[index];
    if (!file || !isImageMime(file.type)) {
      enriched.push(base);
      continue;
    }
    const withMime = { ...base, mediaType: file.type };
    if (
      !uploaded.path ||
      file.size <= 12_288
    ) {
      const dataUrl = await readFileAsDataUrl(file).catch(() => null);
      if (
        dataUrl &&
        dataUrl.length <= MAX_INLINE_DATA_URL_CHARS &&
        dataUrl.length <= remainingInlineDataUrlChars
      ) {
        remainingInlineDataUrlChars -= dataUrl.length;
        enriched.push({ ...withMime, data_url: dataUrl });
        continue;
      }
    }
    enriched.push(withMime);
  }
  return enriched;
}

function uploadedFileToAttachment(
  file: UploadedFileInfo,
): Record<string, unknown> {
  return {
    filename: file.filename,
    size: file.size,
    path: file.path,
    virtual_path: file.virtual_path,
    artifact_url: file.artifact_url,
    extension: file.extension,
    modified: file.modified,
    extracted_text: file.extracted_text ?? null,
  };
}

function fallbackFileAttachments(
  fileParts: PromptInputMessage["files"],
): Record<string, unknown>[] {
  return fileParts.map((part) => ({
    filename: part.filename,
    mediaType: part.mediaType,
    url: part.url,
  }));
}

/**
 * Variant of fallbackFileAttachments used when the runtime hasn't
 * created the thread yet. We can't upload to the artifact store, but
 * we CAN base64-encode any image attachments inline so the model sees
 * them on the very first turn.
 */
export async function fallbackFileAttachmentsAsync(
  fileParts: PromptInputMessage["files"],
): Promise<Record<string, unknown>[]> {
  let remainingInlineChars = MAX_PRE_THREAD_INLINE_DATA_URL_CHARS;
  const results: Record<string, unknown>[] = [];
  for (const part of fileParts) {
    const base: Record<string, unknown> = {
      filename: part.filename,
      mediaType: part.mediaType,
      url: part.url,
    };
    if (!isImageMime(part.mediaType)) {
      results.push(base);
      continue;
    }
    const file = await promptInputFilePartToFile(part);
    if (!(file instanceof File)) {
      results.push(base);
      continue;
    }
    const dataUrl = await readFileAsDataUrl(file).catch(() => null);
    if (dataUrl && dataUrl.length <= remainingInlineChars) {
      remainingInlineChars -= dataUrl.length;
      results.push({ ...base, data_url: dataUrl });
    } else {
      results.push(base);
    }
  }
  return results;
}

function isImageMime(mediaType: string | undefined | null): boolean {
  return (
    typeof mediaType === "string" &&
    mediaType.toLowerCase().startsWith("image/")
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === "string") resolve(result);
      else reject(new Error("FileReader returned non-string"));
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(file);
  });
}

export async function extractImageFiles(
  fileParts: PromptInputMessage["files"],
): Promise<File[]> {
  const recovered = await Promise.all(
    fileParts.map((part) => promptInputFilePartToFile(part)),
  );
  return recovered.filter(
    (file): file is File =>
      file instanceof File && isImageMime(file.type || "image/*"),
  );
}
