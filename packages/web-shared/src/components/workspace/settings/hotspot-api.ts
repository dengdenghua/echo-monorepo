import { failureDetail, untypedApi, type HttpMethod } from "@/core/api/request";

type ApiFailureArg = Parameters<typeof failureDetail>[0];

const METHOD_MAP: Record<string, HttpMethod> = {
  get: "get",
  post: "post",
  put: "put",
  patch: "patch",
  delete: "delete",
};

function resolveMethod(method: string): HttpMethod {
  return METHOD_MAP[method.toLowerCase()] ?? "get";
}

function resolveErrorMessage(failure: ApiFailureArg, fallback: string): string {
  const detail = failureDetail(failure);
  return typeof detail === "string" && detail.trim() ? detail : fallback;
}

export async function hotspotAdminRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const httpMethod = resolveMethod(method);
  return untypedApi[httpMethod]<T>(`/api/a2a/hotspot/${path}`, {
    reason: "Codex hotspot management",
    body,
    errorMessage: (failure) => resolveErrorMessage(failure, "热点操作失败"),
  });
}

export async function hotspotConnectRequest<T>(
  path: string,
  body?: unknown,
  method = "POST",
): Promise<T> {
  const httpMethod = resolveMethod(method);
  return untypedApi[httpMethod]<T>(path, {
    reason: "Echo model hotspot connection",
    body,
    errorMessage: (failure) => resolveErrorMessage(failure, "热点连接失败"),
  });
}

export async function teamGatewayRequest<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const httpMethod = resolveMethod(method);
  return untypedApi[httpMethod]<T>(path, {
    reason: "Team gateway settings API",
    body,
    errorMessage: (failure) =>
      resolveErrorMessage(failure, "请求失败，请检查输入和网关状态"),
  });
}
