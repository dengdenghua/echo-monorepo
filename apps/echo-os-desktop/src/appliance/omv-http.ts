import { authHeader } from "@/appliance/auth";

export async function readJson<T>(url: string, fallback: string): Promise<T> {
  const response = await fetch(url, { headers: authHeader() });
  if (!response.ok) {
    const detail = await response
      .json()
      .then((body) => body?.detail)
      .catch(() => null);
    if (response.status === 401) throw new Error("登录已失效，请重新登录");
    if (response.status === 404) throw new Error(fallback);
    throw new Error(detail || fallback);
  }
  return (await response.json()) as T;
}

export async function postJson<T>(
  url: string,
  body: unknown,
  fallback: string,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      ...authHeader(),
      ...extraHeaders,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response
      .json()
      .then((value) => value?.detail)
      .catch(() => null);
    if (response.status === 401) throw new Error("登录已失效，请重新登录");
    if (response.status === 404) throw new Error(fallback);
    if (response.status === 409)
      throw new Error(detail || "配置已变化，请重新预览");
    throw new Error(detail || fallback);
  }
  return (await response.json()) as T;
}
