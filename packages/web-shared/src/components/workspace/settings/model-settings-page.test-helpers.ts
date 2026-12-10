import { vi, type Mock } from "vitest";

export function jsonOk(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

export function setupModelSettingsBeforeEach(fetchMock: Mock) {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  // The default model name is loaded from a /api/config call on mount.
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/config/custom-models/compat-diagnostics")) {
      return jsonOk({
        schema: "echo.openai_compat_diagnostics.v1",
        diagnostics: [],
      });
    }
    if (url.includes("/api/config/openai-compat-profiles")) {
      return jsonOk({
        schema: "echo.openai_compat_profile_catalog.v1",
        diagnostics: [],
      });
    }
    return jsonOk({ default: "", models: [] });
  });
}

export function mockModelSettingsFetch(
  fetchMock: Mock,
  {
    models,
    catalog = [],
    diagnostics = [],
    profileCatalog = [],
  }: {
    models: unknown[];
    catalog?: unknown[];
    diagnostics?: unknown[];
    profileCatalog?: unknown[];
  },
) {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("/api/config/custom-models/compat-diagnostics")) {
      return jsonOk({
        schema: "echo.openai_compat_diagnostics.v1",
        diagnostics,
      });
    }
    if (url.includes("/api/config/openai-compat-profiles")) {
      return jsonOk({
        schema: "echo.openai_compat_profile_catalog.v1",
        diagnostics: profileCatalog,
      });
    }
    // Saving an entry is gated on a passing connection test, so the probe
    // endpoint must be stubbed ahead of the generic custom-models branch
    // (which would otherwise swallow it and answer without `ok`).
    if (url.includes("/api/config/custom-models/test")) {
      return jsonOk({ ok: true, latency_ms: 12, model: "upstream-model" });
    }
    if (url.includes("/api/config/custom-models")) {
      return jsonOk({ models });
    }
    if (url.includes("/api/llm-models")) return jsonOk({ models: catalog });
    return jsonOk({ default: "", models: [] });
  });
}
