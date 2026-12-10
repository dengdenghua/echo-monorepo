import { fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";
import type {
  PhotoIndexJob,
  PhotoIndexPlan,
  PhotoLibrary,
  PhotoReadiness,
  PhotoStatus,
} from "@/appliance/photos";
export const library: PhotoLibrary = {
  schema: "echo.photos.library.v1",
  total: 2,
  offset: 0,
  limit: 500,
  scanTruncated: false,
  unsafeLinksSkipped: 0,
  items: [
    {
      path: "旅行/海边.jpg",
      name: "海边.jpg",
      size: 2048,
      mtime: 1_787_900_000,
      fileType: "jpg",
      width: 2400,
      height: 1600,
      capturedAt: "2026:08:28 12:00:00",
      location: null,
      indexed: true,
    },
    {
      path: "家庭/晚餐.png",
      name: "晚餐.png",
      size: 1024,
      mtime: 1_787_800_000,
      fileType: "png",
      width: null,
      height: null,
      capturedAt: null,
      location: null,
      indexed: false,
    },
  ],
};

export const status: PhotoStatus = {
  schema: "echo.photos.status.v1",
  library: {
    imageCount: 2,
    scanTruncated: false,
    unsafeLinksSkipped: 0,
  },
  index: {
    backendAvailable: true,
    canManage: true,
    databaseExists: true,
    maxFiles: 4000,
    indexed: 1,
    faces: 3,
    duplicateGroups: 0,
    blurry: 1,
  },
  job: {
    state: "idle",
    jobId: null,
    planId: null,
    includeFaces: false,
    startedAt: null,
    completedAt: null,
    result: null,
    error: null,
  },
};

export const readiness: PhotoReadiness = {
  schema: "echo.photos.readiness.v1",
  browseAvailable: true,
  previewAvailable: true,
  semantic: {
    available: true,
    state: "dependencies-ready",
    missingDependencies: [],
    modelsLoaded: false,
  },
  faces: {
    available: false,
    state: "unavailable",
    missingDependencies: ["insightface"],
    modelsLoaded: false,
  },
  modelDownloadMayBeRequired: true,
};

export function initialFetch(
  extra?: (
    url: string,
    init?: RequestInit,
  ) => Response | Promise<Response> | null,
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const response = extra?.(url, init);
    if (response) return response;
    if (url.includes("/library?"))
      return new Response(JSON.stringify(library), { status: 200 });
    if (url.endsWith("/status"))
      return new Response(JSON.stringify(status), { status: 200 });
    return new Response(null, { status: 404 });
  });
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export function json(value: unknown) {
  return new Response(JSON.stringify(value), { status: 200 });
}

export function searchResult(item: PhotoLibrary["items"][number]) {
  return json({
    schema: "echo.photos.search.v1",
    query: item.name,
    mode: "semantic",
    total: 1,
    items: [item],
  });
}

export function submitQuery(value: string) {
  const input = screen.getByRole("textbox", { name: "搜索照片" });
  fireEvent.change(input, { target: { value } });
  fireEvent.submit(input.closest("form")!);
}

export function indexPolling() {
  let tick: (() => void) | undefined;
  const setInterval = window.setInterval.bind(window);
  vi.spyOn(window, "setInterval").mockImplementation(((
    handler: TimerHandler,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (delay === 2_000) {
      tick = handler as () => void;
      return 1_000_000;
    }
    return setInterval(handler, delay, ...args);
  }) as unknown as typeof globalThis.setInterval);
  return () => tick?.();
}

export function indexJob(
  state: PhotoIndexJob["state"],
  jobId = "current",
): PhotoIndexJob {
  return { ...status.job, state, jobId };
}

export const pendingIndexPlan: PhotoIndexPlan = {
  schema: "echo.photos.index-plan.v1",
  planId: "b".repeat(64),
  operation: "build",
  libraryFingerprint: "c".repeat(64),
  imageCount: 2,
  unsafeLinks: 0,
  scanTruncated: false,
  maxFiles: 4000,
  includeFaces: false,
  ready: true,
  blockers: [],
  warnings: [],
  requiresApproval: true,
  approvalAction: "photos.index.build",
  approvalTarget: "b".repeat(64),
  changes: [],
};

export const cleanupPlan: PhotoIndexPlan = {
  ...pendingIndexPlan,
  cleanupOnly: true,
  imageCount: 0,
  scanErrors: 0,
  includeFaces: false,
  changes: [
    { field: "indexedPhotos", before: 2, after: 0 },
    { field: "faceRecords", before: 4, after: 0 },
    { field: "derivedRecords", before: 9, after: 0 },
  ],
};

export function emptyIndexedStatus(job: PhotoIndexJob = status.job): PhotoStatus {
  return {
    ...status,
    library: { ...status.library, imageCount: 0, scanErrors: 0 },
    index: {
      ...status.index,
      indexed: 2,
      faces: 4,
      cleanupAvailable: true,
      backendAvailable: false,
      readiness: {
        ...readiness,
        semantic: {
          ...readiness.semantic,
          available: false,
          state: "unavailable",
          missingDependencies: ["onnxruntime"],
        },
        modelDownloadMayBeRequired: false,
      },
    },
    job,
  };
}

export function emptyIndexFetch(extra?: Parameters<typeof initialFetch>[0]) {
  return initialFetch((url, init) => {
    const reply = extra?.(url, init);
    if (reply) return reply;
    if (url.endsWith("/status")) return json(emptyIndexedStatus());
    if (url.includes("/library?"))
      return json({ ...library, total: 0, items: [] });
    if (url.endsWith("/plans/index")) return json(cleanupPlan);
    return null;
  });
}
