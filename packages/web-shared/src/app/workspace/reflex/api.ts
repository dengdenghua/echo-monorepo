import { untypedApi, type HttpMethod } from "@/core/api/request";

const METHOD_MAP: Record<string, HttpMethod> = {
  get: "get",
  post: "post",
  put: "put",
  patch: "patch",
  delete: "delete",
};

const CANONICAL_HEADERS: Record<string, string> = {
  authorization: "Authorization",
  "content-type": "Content-Type",
  "x-csrf-token": "X-CSRF-Token",
};

export async function reflexFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const method = METHOD_MAP[(init?.method ?? "GET").toLowerCase()] ?? "get";
  const headers: Record<string, string> = {};
  if (init?.headers) {
    new Headers(init.headers).forEach((value, name) => {
      headers[CANONICAL_HEADERS[name] ?? name] = value;
    });
  }
  let body: unknown = init?.body ?? undefined;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      // Keep non-JSON raw string payload intact.
    }
  }
  return untypedApi[method]<T>(path, {
    reason: "Reflex and evolution monitoring API",
    headers,
    body,
    signal: init?.signal,
    errorMessage: (f) => `Reflex API ${path} failed: ${f.status} ${f.statusText}`,
  });
}
