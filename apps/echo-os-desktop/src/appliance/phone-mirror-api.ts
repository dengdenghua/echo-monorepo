import { authHeader } from "./auth";

export type PhoneFrame = {
  jpeg: string;
  width: number;
  height: number;
  capturedAt: number;
};
export type ExchangeFile = { name: string; size: number };
export type TransferAttempt = { attemptId: string; expectedSha256?: string };
export const CHUNK_BYTES = 12 * 1024;
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export async function phoneRequest<T>(
  id: string,
  operation: "frame" | "control" | "files" | "cast" | "transfers",
  args: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(
    `/api/appliance/device-link/devices/${encodeURIComponent(id)}/mirror/${operation}`,
    {
      method: "POST",
      headers: { ...authHeader(), "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal,
    },
  );
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      typeof result?.detail === "string"
        ? result.detail
        : `连接失败 (${response.status})`,
    );
  if (!result || typeof result !== "object") throw new Error("设备响应不完整");
  return result as T;
}

export async function sha256(data: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!globalThis.crypto?.subtle)
    throw new Error("文件校验需要 HTTPS 或本机 localhost 连接");
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function uploadPhoneFile(
  id: string,
  file: File,
  progress: (bytes: number) => void,
  signal: AbortSignal,
  transferId?: string,
  attempt?: TransferAttempt,
): Promise<void> {
  const request = <T>(
    target: string,
    operation: "files",
    args: Record<string, unknown>,
    abort?: AbortSignal,
  ) =>
    phoneRequest<T>(
      target,
      operation,
      {
        ...args,
        ...(transferId ? { _transferId: transferId } : {}),
        ...(attempt ? { _transferAttempt: attempt.attemptId } : {}),
      },
      abort,
    );
  if (file.size > MAX_FILE_BYTES) throw new Error("单文件上限为 100 MiB");
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const hash = await sha256(data);
  signal.throwIfAborted();
  if (attempt?.expectedSha256 && hash !== attempt.expectedSha256)
    throw new Error("文件内容不一致，请重新选择原文件");
  const upload = await request<{ id: string; offset: number }>(
    id,
    "files",
    { operation: "begin", name: file.name, size: file.size, sha256: hash },
    signal,
  );
  let offset = upload.offset;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > data.length)
    throw new Error("设备续传位置无效");
  progress(offset);
  while (offset < data.length) {
    signal.throwIfAborted();
    const chunk = data.subarray(offset, offset + CHUNK_BYTES);
    const result = await request<{ offset: number }>(
      id,
      "files",
      {
        operation: "chunk",
        id: upload.id,
        offset,
        data: btoa(String.fromCharCode(...chunk)),
      },
      signal,
    );
    if (result.offset !== offset + chunk.length)
      throw new Error("设备确认的传输位置不一致");
    offset = result.offset;
    progress(offset);
  }
  const result = await request<ExchangeFile>(
    id,
    "files",
    { operation: "complete", id: upload.id },
    signal,
  );
  if (result.name !== file.name || result.size !== file.size)
    throw new Error("设备未确认文件完成");
}

export async function downloadPhoneFile(
  id: string,
  file: ExchangeFile,
  progress: (bytes: number) => void,
  signal: AbortSignal,
  transferId?: string,
  attempt?: TransferAttempt,
): Promise<Blob> {
  const request = <T>(
    target: string,
    operation: "files",
    args: Record<string, unknown>,
    abort?: AbortSignal,
  ) =>
    phoneRequest<T>(
      target,
      operation,
      {
        ...args,
        ...(transferId ? { _transferId: transferId } : {}),
        ...(attempt ? { _transferAttempt: attempt.attemptId } : {}),
      },
      abort,
    );
  const info = await request<ExchangeFile & { sha256: string }>(
    id,
    "files",
    { operation: "stat", name: file.name },
    signal,
  );
  if (
    !Number.isSafeInteger(info.size) ||
    info.size < 0 ||
    info.size > MAX_FILE_BYTES
  )
    throw new Error("文件大小无效或超过 100 MiB");
  const bytes = new Uint8Array(info.size);
  if (attempt?.expectedSha256 && info.sha256 !== attempt.expectedSha256)
    throw new Error("手机文件内容已改变，请从文件列表重新下载");
  let offset = 0;
  while (offset < bytes.length) {
    const result = await request<{ data: string }>(
      id,
      "files",
      { operation: "read", name: file.name, offset },
      signal,
    );
    const chunk = Uint8Array.from(atob(result.data), (char) =>
      char.charCodeAt(0),
    );
    if (
      !chunk.length ||
      chunk.length > CHUNK_BYTES ||
      offset + chunk.length > bytes.length
    )
      throw new Error("文件块不完整");
    bytes.set(chunk, offset);
    offset += chunk.length;
    progress(offset);
  }
  if ((await sha256(bytes)) !== info.sha256)
    throw new Error("文件校验失败，请重试");
  signal.throwIfAborted();
  return new Blob([bytes], { type: "application/octet-stream" });
}

function findSequence(
  buf: Uint8Array,
  first: number,
  second: number,
  from = 0,
): number {
  for (let i = from; i < buf.length - 1; i++) {
    if (buf[i] === first && buf[i + 1] === second) return i;
  }
  return -1;
}

/**
 * Connect to `/devices/:id/mirror/stream` MJPEG live stream and emit JPEG object URLs
 * as each frame arrives (high-FPS continuous push without per-frame HTTP round-trip).
 */
export async function streamPhoneFrames(
  id: string,
  opts: { fps?: number; quality?: number; maxWidth?: number },
  signal: AbortSignal,
  onFrame: (blobUrl: string) => void,
): Promise<void> {
  const params = new URLSearchParams();
  if (opts.fps) params.set("fps", String(opts.fps));
  if (opts.quality) params.set("quality", String(opts.quality));
  if (opts.maxWidth) params.set("max_width", String(opts.maxWidth));
  const response = await fetch(
    `/api/appliance/device-link/devices/${encodeURIComponent(id)}/mirror/stream?${params.toString()}`,
    { headers: authHeader(), signal },
  );
  if (!response.ok || !response.body) {
    throw new Error(`视频流连接失败 (${response.status})`);
  }
  const reader = response.body.getReader();
  let buffer = new Uint8Array(0);
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      const merged = new Uint8Array(buffer.length + value.length);
      merged.set(buffer);
      merged.set(value, buffer.length);
      buffer = merged;

      while (true) {
        const soi = findSequence(buffer, 0xff, 0xd8);
        if (soi < 0) {
          if (buffer.length > 512_000) buffer = buffer.slice(-1024);
          break;
        }
        const eoi = findSequence(buffer, 0xff, 0xd9, soi + 2);
        if (eoi < 0) {
          if (soi > 0) buffer = buffer.slice(soi);
          break;
        }
        const frameBytes = buffer.slice(soi, eoi + 2);
        buffer = buffer.slice(eoi + 2);
        const url = URL.createObjectURL(
          new Blob([frameBytes], { type: "image/jpeg" }),
        );
        onFrame(url);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
