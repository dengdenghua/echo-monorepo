import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
  failureDetail,
  untypedApi,
  type ApiFailure,
} from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";

import type {
  FactCreateRequest,
  FactPatchRequest,
  MemoryBenchmarkResult,
  MemoryConfig,
  MemoryConfigPatch,
  MemoryConsolidateResult,
  MemoryEngineStatus,
  MemoryAssetList,
  MemoryAssetQuery,
  MemoryAssetTrace,
  MemoryData,
  MemorySearchResult,
} from "./types";
import { looseBody } from "@/core/api/response";
import {
  isMemoryAssetList,
  isMemoryAssetTrace,
  isMemoryConfig,
  isMemoryData,
} from "./guards";

/** Keep this module's historical ``"<label>: <statusText>"`` wording. */
function failed(label: string) {
  return (failure: ApiFailure): string => `${label}: ${failure.statusText}`;
}

/** The body's ``detail`` when present, else ``"<label>: <statusText>"``. */
function detailOr(label: string) {
  return (failure: ApiFailure): string => {
    const detail = failureDetail(failure);
    return detail === undefined || detail === null
      ? `${label}: ${failure.statusText}`
      : String(detail);
  };
}

export async function listMemoryAssets(
  query: MemoryAssetQuery = {},
): Promise<MemoryAssetList> {
  // Empty strings mean "no filter" and are dropped like ``undefined``; the
  // caller's key order is kept.
  const params = Object.fromEntries(
    Object.entries(query).filter(
      ([, value]) => value !== undefined && value !== "",
    ),
  ) as MemoryAssetQuery;
  return looseBody(
    await apiGet("/api/memory/assets", {
      query: params,
      errorMessage: failed("Failed to list memory assets"),
    }),
    isMemoryAssetList,
  );
}

export async function getMemoryAssetTrace(
  assetId: string,
): Promise<MemoryAssetTrace> {
  return looseBody(
    await apiGet("/api/memory/assets/{asset_id}/trace", {
      path: { asset_id: assetId },
      errorMessage: failed("Failed to load memory trace"),
    }),
    isMemoryAssetTrace,
  );
}

export async function getMemory(): Promise<MemoryData> {
  return looseBody(
    await apiGet("/api/memory", {
      errorMessage: failed("Failed to get memory"),
    }),
    isMemoryData,
  );
}

export const loadMemory = getMemory;

export async function searchMemory(
  query: string,
  limit = 20,
): Promise<MemorySearchResult[]> {
  return (await apiGet("/api/memory/search", {
    query: { q: query, limit },
    errorMessage: failed("Failed to search memory"),
  })) as MemorySearchResult[];
}

export async function reloadMemory(): Promise<MemoryData> {
  return looseBody(
    await apiPost("/api/memory/reload", {
      errorMessage: failed("Failed to reload memory"),
    }),
    isMemoryData,
  );
}

export async function clearMemory(): Promise<MemoryData> {
  return looseBody(
    await apiDelete("/api/memory", {
      errorMessage: failed("Failed to clear memory"),
    }),
    isMemoryData,
  );
}

export async function createFact(
  request: FactCreateRequest,
): Promise<MemoryData> {
  return looseBody(
    await apiPost("/api/memory/facts", {
      body: request,
      errorMessage: detailOr("Failed to create fact"),
    }),
    isMemoryData,
  );
}

export const createMemoryFact = createFact;

export async function deleteFact(factId: string): Promise<MemoryData> {
  return looseBody(
    await apiDelete("/api/memory/facts/{fact_id}", {
      path: { fact_id: factId },
      errorMessage: failed("Failed to delete fact"),
    }),
    isMemoryData,
  );
}

export const deleteMemoryFact = deleteFact;

export async function updateFact(
  factId: string,
  request: FactPatchRequest,
): Promise<MemoryData> {
  return looseBody(
    await apiPatch("/api/memory/facts/{fact_id}", {
      path: { fact_id: factId },
      body: request,
      errorMessage: detailOr("Failed to update fact"),
    }),
    isMemoryData,
  );
}

export const updateMemoryFact = updateFact;

export async function getMemoryConfig(): Promise<MemoryConfig> {
  return looseBody(
    await apiGet("/api/memory/config", {
      errorMessage: failed("Failed to get memory config"),
    }),
    isMemoryConfig,
  );
}

export async function updateMemoryConfig(
  patch: MemoryConfigPatch,
): Promise<MemoryConfig> {
  return looseBody(
    await apiPut("/api/memory/config", {
      body: patch,
      errorMessage: failed("Failed to update memory config"),
    }),
    isMemoryConfig,
  );
}

export async function exportMemory(): Promise<MemoryData> {
  return looseBody(
    await apiGet("/api/memory/export", {
      errorMessage: failed("Failed to export memory"),
    }),
    isMemoryData,
  );
}

export async function importMemory(data: MemoryData): Promise<MemoryData> {
  return looseBody(
    await apiPost("/api/memory/import", {
      body: data,
      errorMessage: failed("Failed to import memory"),
    }),
    isMemoryData,
  );
}

export async function togglePinMemoryFact(
  factId: string,
  pinned: boolean,
): Promise<MemoryData> {
  return untypedApi.post<MemoryData>(
    `/api/memory/facts/${encodeURIComponent(factId)}/pin`,
    {
      body: { pinned },
      baseUrl: getBackendBaseURL(),
      reason: "Pin or unpin L0 iron-rule memory fact",
    },
  );
}

export async function consolidateMemory(): Promise<MemoryConsolidateResult> {
  return untypedApi.post<MemoryConsolidateResult>(
    "/api/memory/consolidate",
    {
      body: {},
      baseUrl: getBackendBaseURL(),
      reason: "Run Echo Memory V2 conflict consolidation and bucket distill",
    },
  );
}

export async function runMemoryBenchmark(): Promise<MemoryBenchmarkResult> {
  return untypedApi.post<MemoryBenchmarkResult>(
    "/api/memory/benchmark/run",
    {
      body: {},
      baseUrl: getBackendBaseURL(),
      reason: "Run Echo Memory V2 Before/After benchmark evaluation",
    },
  );
}

export async function getMemoryStatus(): Promise<MemoryEngineStatus> {
  return untypedApi.get<MemoryEngineStatus>("/api/memory/status", {
    baseUrl: getBackendBaseURL(),
    reason: "Load Echo Memory V2.5 retrieval, vector cache, and SQLite KG status",
  });
}
