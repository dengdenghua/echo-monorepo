// Browser session API, its payload types and the screenshot helpers behind
// the agent browser preview (browser-preview-panel.tsx).
import {
  apiFetch,
  apiGet,
  apiPost,
  EchoAPIError,
  failureDetail,
  type ApiFailure,
} from "@/core/api/request";
import type { EchoBrowserSessionIdentity } from "@/core/browser/api";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BrowserSession {
  session_id: string;
  project_id?: string;
  profile_id?: string;
  profile_dir?: string;
  automation_mode?: string;
  uses_system_mouse?: boolean;
  desktop_lease_required?: boolean;
  is_launched: boolean;
  created_at: number;
  last_activity: number;
  action_count: number;
  headless?: boolean;
  viewport_width?: number;
  viewport_height?: number;
  mode?: string;
  runtime?: string;
  has_page?: boolean;
  healthy?: boolean;
  current_url?: string;
  current_title?: string;
  launch_error?: string;
}

export interface ActionLogEntry {
  action: string;
  detail: string;
  status?: string;
  error?: string;
  metadata?: Record<string, unknown>;
  timestamp: number;
}

export interface PageInfo {
  url: string;
  title: string;
}

export async function dataUrlToFile(
  dataUrl: string,
  filename: string,
  fallbackMime = "image/png",
): Promise<File> {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma === -1) {
    throw new Error("Invalid data URL");
  }
  const meta = dataUrl.slice(5, comma);
  const encoded = dataUrl.slice(comma + 1);
  const isBase64 = /(?:^|;)base64$/i.test(meta);
  const rawMime = meta.split(";")[0]?.trim();
  const mime = rawMime || fallbackMime;
  let bytes: Uint8Array<ArrayBuffer>;
  if (isBase64) {
    const binary = atob(encoded);
    const buffer = new ArrayBuffer(binary.length);
    bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
  } else {
    const textBytes = new TextEncoder().encode(decodeURIComponent(encoded));
    const buffer = new ArrayBuffer(textBytes.byteLength);
    bytes = new Uint8Array(buffer);
    bytes.set(textBytes);
  }
  return new File([bytes], filename, { type: mime });
}

export async function renderAnnotatedScreenshot(
  screenshot: string,
  points: Array<{ x: number; y: number }>,
  note: string,
): Promise<string> {
  if (typeof document === "undefined" || !screenshot) return screenshot;
  const image = new Image();
  image.src = `data:image/png;base64,${screenshot}`;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Failed to render annotation"));
  });
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) return `data:image/png;base64,${screenshot}`;
  context.drawImage(image, 0, 0);
  const radius = Math.max(18, Math.round(canvas.width / 80));
  context.font = `600 ${Math.max(16, radius * 0.85)}px sans-serif`;
  points.forEach((point, index) => {
    context.beginPath();
    context.arc(point.x, point.y, radius, 0, Math.PI * 2);
    context.fillStyle = "rgba(8, 120, 138, 0.18)"; // ECHO Snow core: exported image, theme-independent
    context.fill();
    context.lineWidth = Math.max(3, Math.round(radius / 6));
    context.strokeStyle = "#08788a";
    context.stroke();
    context.fillStyle = "#08788a";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(String(index + 1), point.x, point.y);
  });
  if (note.trim()) {
    const padding = Math.max(12, Math.round(canvas.width / 120));
    const maxWidth = canvas.width - padding * 2;
    const metrics = context.measureText(note.trim());
    const boxWidth = Math.min(
      maxWidth,
      Math.max(180, metrics.width + padding * 2),
    );
    const boxHeight = Math.max(34, radius * 1.8);
    context.fillStyle = "rgba(255, 255, 255, 0.94)";
    context.strokeStyle = "rgba(8, 120, 138, 0.45)";
    context.lineWidth = 2;
    context.beginPath();
    context.roundRect(padding, padding, boxWidth, boxHeight, 8);
    context.fill();
    context.stroke();
    context.fillStyle = "#111317"; // ECHO Snow ink
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillText(
      note.trim().slice(0, 160),
      padding * 1.5,
      padding + boxHeight / 2,
    );
  }
  return canvas.toDataURL("image/png");
}

export interface BrowserSessionHealth {
  schema: "echo.browser_session_health.v1";
  exists: boolean;
  healthy: boolean;
  score: number;
  issues: string[];
  session: BrowserSession;
  recent_actions: ActionLogEntry[];
  replay_ready: boolean;
  stale_seconds?: number;
}

export interface BrowserSemanticSnapshot {
  role?: string;
  name?: string;
  url?: string;
  text?: string;
  truncated?: boolean;
  nodes?: Array<{
    tag: string;
    role: string;
    name: string;
    text: string;
    selector: string;
  }>;
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

function detailOr(fallback: string): (failure: ApiFailure) => string {
  return (failure) => {
    const detail = failureDetail(failure);
    return typeof detail === "string" && detail ? detail : fallback;
  };
}

export const browserApi = {
  sessionStatus(
    sessionId: string,
  ): Promise<{ exists: boolean; session: BrowserSession }> {
    return apiGet("/api/browser/session/status", {
      query: { session_id: sessionId },
      errorMessage: detailOr("Failed to get browser session status"),
    }) as Promise<{ exists: boolean; session: BrowserSession }>;
  },

  ensure(
    identity: EchoBrowserSessionIdentity,
  ): Promise<{ status: string; session: BrowserSession }> {
    return apiPost("/api/browser/session/ensure", {
      body: {
        session_id: identity.sessionId,
        project_id: identity.projectId,
        profile_id: identity.profileId,
        headless: true,
      },
      errorMessage: detailOr("Failed to start browser session"),
    }) as Promise<{ status: string; session: BrowserSession }>;
  },

  setViewport(
    identity: EchoBrowserSessionIdentity,
    width: number,
    height: number,
  ): Promise<{ ok: boolean; session: BrowserSession }> {
    return apiPost("/api/browser/session/viewport", {
      body: {
        session_id: identity.sessionId,
        project_id: identity.projectId,
        profile_id: identity.profileId,
        width,
        height,
        headless: true,
      },
      errorMessage: detailOr("Failed to update browser viewport"),
    }) as Promise<{ ok: boolean; session: BrowserSession }>;
  },

  async reset(identity: EchoBrowserSessionIdentity): Promise<void> {
    try {
      await apiFetch("post", "/api/browser/session/reset", {
        body: {
          session_id: identity.sessionId,
          project_id: identity.projectId,
          profile_id: identity.profileId,
        },
      });
    } catch (error) {
      if (!(error instanceof EchoAPIError)) throw error;
    }
  },

  navigate(
    identity: EchoBrowserSessionIdentity,
    url: string,
  ): Promise<PageInfo> {
    return apiPost("/api/browser/navigate", {
      body: {
        session_id: identity.sessionId,
        project_id: identity.projectId,
        profile_id: identity.profileId,
        url,
      },
      errorMessage: () => "Navigation failed",
    }) as Promise<PageInfo>;
  },

  action(
    identity: EchoBrowserSessionIdentity,
    action: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    return apiPost("/api/browser/action", {
      body: {
        session_id: identity.sessionId,
        project_id: identity.projectId,
        profile_id: identity.profileId,
        action,
        ...params,
      },
      errorMessage: () => "Action failed",
    }) as Promise<Record<string, unknown>>;
  },

  async semanticSnapshot(
    identity: EchoBrowserSessionIdentity,
  ): Promise<BrowserSemanticSnapshot> {
    const data = (await apiPost("/api/browser/action", {
      body: {
        session_id: identity.sessionId,
        project_id: identity.projectId,
        profile_id: identity.profileId,
        action: "aria",
      },
      errorMessage: () => "Semantic snapshot failed",
    })) as { nodes?: BrowserSemanticSnapshot };
    return data.nodes ?? {};
  },

  queueReplayCase(sessionId: string): Promise<{ ok: boolean }> {
    return apiPost("/api/browser/session/replay-case/queue", {
      body: {
        session_id: sessionId,
        reason: "agent preview handoff",
        priority: "normal",
      },
      errorMessage: detailOr("Failed to queue replay case"),
    }) as Promise<{ ok: boolean }>;
  },

  screenshotBase64(
    sessionId: string,
  ): Promise<{ base64: string; width: number; height: number }> {
    return apiGet("/api/browser/screenshot/base64", {
      query: { session_id: sessionId },
      errorMessage: () => "Screenshot failed",
    }) as Promise<{ base64: string; width: number; height: number }>;
  },

  pageInfo(sessionId: string): Promise<PageInfo> {
    return apiGet("/api/browser/page-info", {
      query: { session_id: sessionId },
      errorMessage: () => "Failed to get page info",
    }) as Promise<PageInfo>;
  },

  actionLog(
    sessionId: string,
    limit = 50,
  ): Promise<{ actions: ActionLogEntry[] }> {
    return apiGet("/api/browser/action-log", {
      query: { session_id: sessionId, limit },
    }).catch(() => ({ actions: [] })) as Promise<{ actions: ActionLogEntry[] }>;
  },

  sessionHealth(sessionId: string): Promise<BrowserSessionHealth | null> {
    return apiGet("/api/browser/session/health", {
      query: { session_id: sessionId },
    }).catch(() => null) as Promise<BrowserSessionHealth | null>;
  },
};
