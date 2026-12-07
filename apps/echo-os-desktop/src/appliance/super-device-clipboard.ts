import { useCallback, useEffect, useState } from "react";
import { authHeader } from "@/appliance/auth";

export type CrossDeviceClipboardItem = {
  id: string;
  text: string;
  kind: "url" | "text" | "otp" | "image" | "file" | string;
  otpCode?: string;
  blobId?: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  blobUrl?: string;
  sourceDevice: string;
  sourcePlatform: string;
  updatedAt: number;
};

export type CrossDeviceClipboardState = {
  schema: "echo.clipboard.v1";
  latest: CrossDeviceClipboardItem | null;
  items: CrossDeviceClipboardItem[];
};

async function clipboardError(response: Response, fallback: string) {
  const detail = await response
    .json()
    .then((body) => body?.detail)
    .catch(() => null);
  return new Error(typeof detail === "string" ? detail : fallback);
}

export async function fetchCrossDeviceClipboard(
  signal?: AbortSignal,
): Promise<CrossDeviceClipboardState> {
  const response = await fetch("/api/appliance/device-link/clipboard", {
    headers: authHeader(),
    signal,
  });
  if (!response.ok) {
    throw await clipboardError(response, "无法读取跨端剪贴板");
  }
  return (await response.json()) as CrossDeviceClipboardState;
}

export async function pushCrossDeviceClipboard(
  text: string,
  sourceDevice = "ECHO OS",
  sourcePlatform = "desktop",
  options?: { kind?: "url" | "text" | "otp"; otpCode?: string },
): Promise<CrossDeviceClipboardState> {
  const response = await fetch("/api/appliance/device-link/clipboard", {
    method: "POST",
    headers: { ...authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      sourceDevice,
      sourcePlatform,
      ...(options?.kind ? { kind: options.kind } : {}),
      ...(options?.otpCode ? { otpCode: options.otpCode } : {}),
    }),
  });
  if (!response.ok) {
    throw await clipboardError(response, "同步跨端剪贴板失败");
  }
  return (await response.json()) as CrossDeviceClipboardState;
}

export async function removeCrossDeviceClipboardItem(
  entryId: string,
): Promise<CrossDeviceClipboardState> {
  const response = await fetch(
    `/api/appliance/device-link/clipboard/${encodeURIComponent(entryId)}`,
    {
      method: "DELETE",
      headers: authHeader(),
    },
  );
  if (!response.ok) {
    throw await clipboardError(response, "移除跨端暂存项失败");
  }
  return (await response.json()) as CrossDeviceClipboardState;
}

export async function clearCrossDeviceClipboard(): Promise<CrossDeviceClipboardState> {
  const response = await fetch("/api/appliance/device-link/clipboard", {
    method: "DELETE",
    headers: authHeader(),
  });
  if (!response.ok) {
    throw await clipboardError(response, "清空跨端剪贴板失败");
  }
  return (await response.json()) as CrossDeviceClipboardState;
}

export async function uploadCrossDeviceClipboardFile(
  file: File,
  sourceDevice = "ECHO OS",
  sourcePlatform = "desktop",
  note = "",
): Promise<CrossDeviceClipboardState> {
  const form = new FormData();
  form.append("file", file);
  form.append("sourceDevice", sourceDevice);
  form.append("sourcePlatform", sourcePlatform);
  if (note.trim()) form.append("note", note.trim());
  const response = await fetch("/api/appliance/device-link/clipboard/file", {
    method: "POST",
    headers: authHeader(),
    body: form,
  });
  if (!response.ok) {
    throw await clipboardError(response, "上传文件到超级中转站失败");
  }
  return (await response.json()) as CrossDeviceClipboardState;
}

function isClipboardState(value: unknown): value is CrossDeviceClipboardState {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    (value as CrossDeviceClipboardState).schema === "echo.clipboard.v1" &&
    Array.isArray((value as CrossDeviceClipboardState).items)
  );
}

export function subscribeCrossDeviceClipboard(
  onSnapshot: (state: CrossDeviceClipboardState) => void,
  onError?: (error: Error) => void,
): () => void {
  const controller = new AbortController();
  let reconnectTimer = 0;
  let retryDelayMs = 1200;

  const connect = async () => {
    while (!controller.signal.aborted) {
      try {
        const response = await fetch("/api/appliance/device-link/clipboard/events", {
          headers: { ...authHeader(), Accept: "text/event-stream" },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          throw new Error(`clipboard SSE HTTP ${response.status}`);
        }
        retryDelayMs = 1200;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "message";
        let dataLines: string[] = [];

        const flush = () => {
          if (!dataLines.length) {
            currentEvent = "message";
            return;
          }
          const raw = dataLines.join("\n");
          dataLines = [];
          try {
            const parsed: unknown = JSON.parse(raw);
            if (currentEvent === "ready") {
              const snap = (parsed as { snapshot?: unknown })?.snapshot;
              if (isClipboardState(snap)) onSnapshot(snap);
            } else if (isClipboardState(parsed)) {
              onSnapshot(parsed);
            }
          } catch {
            // Ignore malformed keepalive or partial chunk.
          }
          currentEvent = "message";
        };

        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (line === "") {
              flush();
            } else if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        onError?.(
          failure instanceof Error ? failure : new Error("剪贴板 SSE 连接中断"),
        );
      }
      if (controller.signal.aborted) return;
      await new Promise<void>((resolve) => {
        reconnectTimer = window.setTimeout(resolve, retryDelayMs);
      });
      retryDelayMs = Math.min(8000, Math.round(retryDelayMs * 1.6));
    }
  };

  void connect();
  return () => {
    controller.abort();
    window.clearTimeout(reconnectTimer);
  };
}

export function useCrossDeviceClipboard(active: boolean) {
  const [state, setState] = useState<CrossDeviceClipboardState>({
    schema: "echo.clipboard.v1",
    latest: null,
    items: [],
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const next = await fetchCrossDeviceClipboard(signal);
      if (!signal?.aborted) {
        setState(next);
        setError("");
      }
    } catch (failure) {
      if (!signal?.aborted) {
        setError(
          failure instanceof Error ? failure.message : "跨端剪贴板读取失败",
        );
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    void refresh(abort.signal);
    const unsubscribe = subscribeCrossDeviceClipboard(
      (next) => {
        if (!abort.signal.aborted) {
          setState(next);
          setError("");
        }
      },
      () => {
        // Fallback poll picks up updates while SSE reconnects.
      },
    );
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(abort.signal);
    }, 15000);
    return () => {
      abort.abort();
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [active, refresh]);

  const push = useCallback(
    async (
      text: string,
      sourceDevice = "ECHO OS",
      sourcePlatform = "desktop",
      options?: { kind?: "url" | "text" | "otp"; otpCode?: string },
    ) => {
      const next = await pushCrossDeviceClipboard(
        text,
        sourceDevice,
        sourcePlatform,
        options,
      );
      setState(next);
      setError("");
      return next;
    },
    [],
  );

  const uploadFile = useCallback(
    async (
      file: File,
      sourceDevice = "ECHO OS",
      sourcePlatform = "desktop",
      note = "",
    ) => {
      const next = await uploadCrossDeviceClipboardFile(
        file,
        sourceDevice,
        sourcePlatform,
        note,
      );
      setState(next);
      setError("");
      return next;
    },
    [],
  );

  const remove = useCallback(async (entryId: string) => {
    const next = await removeCrossDeviceClipboardItem(entryId);
    setState(next);
    setError("");
    return next;
  }, []);

  const clear = useCallback(async () => {
    const next = await clearCrossDeviceClipboard();
    setState(next);
    setError("");
    return next;
  }, []);

  return { state, loading, error, refresh, push, uploadFile, remove, clear };
}
