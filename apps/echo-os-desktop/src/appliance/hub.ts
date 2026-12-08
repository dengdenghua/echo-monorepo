import { approvalHeader } from "@/appliance/approval";
import { authHeader } from "@/appliance/auth";

import type {
  HubAppDetailResponse,
  HubCatalogResponse,
  HubControlOperation,
  HubControlPlan,
  HubInstallPlan,
  HubInstallResult,
  HubOperation,
  HubOperationsResponse,
  HubUninstallPlan,
  HubUninstallResult,
  HubUpdatePlan,
  HubUpdateResult,
} from "./hub-types";
import {
  isHubAppRuntime,
  isHubDiagnostics,
  isHubOperation,
  isHubResourcePreflight,
  isRecord,
} from "./hub-validators";

export * from "./hub-types";

async function hubError(response: Response, fallback: string): Promise<Error> {
  const detail = await response
    .json()
    .then((body) => body?.detail)
    .catch(() => null);
  if (typeof detail === "string" && detail.trim()) return new Error(detail);
  if (detail && typeof detail === "object") {
    const message = detail.message;
    if (typeof message === "string" && message.trim())
      return new Error(message);
  }
  if (response.status === 401) return new Error("管理员会话已过期，请重新登录");
  return new Error(fallback);
}

export async function fetchHubCatalog(): Promise<HubCatalogResponse> {
  const response = await fetch("/api/appliance/hub/catalog", {
    headers: authHeader(),
  });
  if (!response.ok) throw await hubError(response, "ECHO Hub 暂时无法连接");
  return (await response.json()) as HubCatalogResponse;
}

export async function fetchHubAppDetail(
  appId: string,
): Promise<HubAppDetailResponse> {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(appId)) {
    throw new Error("应用标识无效");
  }
  const response = await fetch(
    `/api/appliance/hub/apps/${encodeURIComponent(appId)}`,
    { headers: authHeader() },
  );
  if (!response.ok) throw await hubError(response, "无法读取应用详情");
  const body: unknown = await response.json().catch(() => null);
  if (
    !isRecord(body) ||
    body.schema !== "echo.hub.app-detail.v1" ||
    typeof body.catalogDigest !== "string" ||
    !/^[0-9a-f]{64}$/.test(body.catalogDigest) ||
    typeof body.architecture !== "string" ||
    !/^[0-9A-Za-z_-]{1,32}$/.test(body.architecture) ||
    !isRecord(body.runtime) ||
    typeof body.runtime.available !== "boolean" ||
    !(
      body.runtime.error === null ||
      (typeof body.runtime.error === "string" &&
        body.runtime.error.length <= 512 &&
        !/[\u0000-\u001f\u007f]/.test(body.runtime.error))
    ) ||
    !isRecord(body.app) ||
    body.app.id !== appId ||
    !isHubAppRuntime(body.appRuntime) ||
    !isHubDiagnostics(body.diagnostics) ||
    !isHubResourcePreflight(body.resourcePreflight)
  ) {
    throw new Error("应用详情数据无效，请刷新后重试");
  }
  return body as HubAppDetailResponse;
}

export async function createHubInstallPlan(
  appId: string,
): Promise<HubInstallPlan> {
  const response = await fetch("/api/appliance/hub/plans/install", {
    method: "POST",
    headers: { ...authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ appId }),
  });
  if (!response.ok) throw await hubError(response, "无法生成安全安装计划");
  return (await response.json()) as HubInstallPlan;
}

export async function applyHubInstall(
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubInstallResult> {
  const response = await fetch("/api/appliance/hub/plans/install/apply", {
    method: "POST",
    headers: {
      ...authHeader(),
      ...approvalHeader(approvalToken),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ appId, planId }),
  });
  if (!response.ok) {
    throw await hubError(response, "应用安装失败，设备状态没有被改变");
  }
  return (await response.json()) as HubInstallResult;
}

export async function createHubUpdatePlan(
  appId: string,
): Promise<HubUpdatePlan> {
  const response = await fetch("/api/appliance/hub/plans/update", {
    method: "POST",
    headers: { ...authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ appId }),
  });
  if (!response.ok) throw await hubError(response, "无法生成安全更新计划");
  return (await response.json()) as HubUpdatePlan;
}

export async function applyHubUpdate(
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubUpdateResult> {
  const response = await fetch("/api/appliance/hub/plans/update/apply", {
    method: "POST",
    headers: {
      ...authHeader(),
      ...approvalHeader(approvalToken),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ appId, planId }),
  });
  if (!response.ok) {
    throw await hubError(response, "应用更新失败，旧版本已恢复");
  }
  return (await response.json()) as HubUpdateResult;
}

export async function createHubUninstallPlan(
  appId: string,
): Promise<HubUninstallPlan> {
  const response = await fetch("/api/appliance/hub/plans/uninstall", {
    method: "POST",
    headers: { ...authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ appId }),
  });
  if (!response.ok) throw await hubError(response, "无法生成安全卸载计划");
  return (await response.json()) as HubUninstallPlan;
}

export async function createHubControlPlan(
  operation: HubControlOperation,
  appId: string,
): Promise<HubControlPlan> {
  const response = await fetch(`/api/appliance/hub/plans/${operation}`, {
    method: "POST",
    headers: { ...authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify({ appId }),
  });
  if (!response.ok) {
    throw await hubError(response, "无法生成安全运行计划");
  }
  const body: unknown = await response.json().catch(() => null);
  if (
    !isRecord(body) ||
    body.schema !== `echo.hub.${operation}-plan.v1` ||
    body.operation !== operation ||
    typeof body.planId !== "string" ||
    !/^[0-9a-f]{64}$/.test(body.planId) ||
    typeof body.ready !== "boolean" ||
    !Array.isArray(body.blockers)
  ) {
    throw new Error("安全运行计划数据无效");
  }
  return body as HubControlPlan;
}

export async function applyHubUninstall(
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubUninstallResult> {
  const response = await fetch("/api/appliance/hub/plans/uninstall/apply", {
    method: "POST",
    headers: {
      ...authHeader(),
      ...approvalHeader(approvalToken),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ appId, planId }),
  });
  if (!response.ok) {
    throw await hubError(response, "应用卸载失败，设备状态没有被改变");
  }
  return (await response.json()) as HubUninstallResult;
}

async function queueHubOperation(
  operation: "install" | "update" | "uninstall" | "start" | "stop" | "restart",
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubOperation> {
  const response = await fetch(`/api/appliance/hub/plans/${operation}/queue`, {
    method: "POST",
    headers: {
      ...authHeader(),
      ...approvalHeader(approvalToken),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ appId, planId }),
  });
  if (!response.ok) {
    throw await hubError(response, "无法创建后台应用任务");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!isHubOperation(body)) throw new Error("后台应用任务数据无效");
  return body;
}

export function queueHubInstall(
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubOperation> {
  return queueHubOperation("install", appId, planId, approvalToken);
}

export function queueHubUpdate(
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubOperation> {
  return queueHubOperation("update", appId, planId, approvalToken);
}

export function queueHubUninstall(
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubOperation> {
  return queueHubOperation("uninstall", appId, planId, approvalToken);
}

export function queueHubControl(
  operation: HubControlOperation,
  appId: string,
  planId: string,
  approvalToken: string,
): Promise<HubOperation> {
  return queueHubOperation(operation, appId, planId, approvalToken);
}

export async function fetchHubOperations(
  limit = 20,
): Promise<HubOperationsResponse> {
  const response = await fetch(
    `/api/appliance/hub/operations?limit=${encodeURIComponent(String(limit))}`,
    { headers: authHeader() },
  );
  if (!response.ok) throw await hubError(response, "无法读取后台应用任务");
  const body: unknown = await response.json().catch(() => null);
  if (
    !isRecord(body) ||
    body.schema !== "echo.hub.operations.v1" ||
    !Array.isArray(body.operations) ||
    !body.operations.every(isHubOperation) ||
    typeof body.total !== "number"
  ) {
    throw new Error("后台应用任务列表数据无效");
  }
  return body as HubOperationsResponse;
}

export async function claimHubOperationCredentials(
  operationId: string,
): Promise<Record<string, string>> {
  const response = await fetch(
    `/api/appliance/hub/operations/${encodeURIComponent(operationId)}/credentials/claim`,
    { method: "POST", headers: authHeader() },
  );
  if (!response.ok) throw await hubError(response, "无法领取应用初始凭据");
  const body: unknown = await response.json().catch(() => null);
  if (
    !isRecord(body) ||
    body.schema !== "echo.hub.operation-credentials.v1" ||
    body.operationId !== operationId ||
    !isRecord(body.credentials) ||
    !Object.values(body.credentials).every((value) => typeof value === "string")
  ) {
    throw new Error("应用初始凭据数据无效");
  }
  return body.credentials as Record<string, string>;
}
