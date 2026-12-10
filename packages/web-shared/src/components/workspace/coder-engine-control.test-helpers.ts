import { vi, type Mock } from "vitest";

export const systemProfile = {
  mode: "follow_system",
  effective_model: "gpt-5.6",
  system_model: "gpt-5.6",
  reasoning_effort: "high",
  compatible: true,
  compatibility_reason: null,
  provider: "openai-compatible",
};

export const accountProfile = {
  ...systemProfile,
  mode: "chatgpt",
  effective_model: "gpt-5.6-codex",
  provider: "openai",
};

export const models = {
  source: "codex",
  models: [
    {
      id: "gpt-5.6-codex",
      display_name: "GPT-5.6 Codex",
      reasoning_efforts: ["medium", "high", "xhigh"],
      default_reasoning_effort: "high",
      hidden: false,
      is_default: true,
      input_modalities: ["text", "image"],
    },
  ],
};

export function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

export function urlOf(input: RequestInfo | URL) {
  return typeof input === "string" ? input : input.toString();
}

export function setupCoderEngineFetchBeforeEach(fetchMock: Mock) {
  localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    if (url.includes("/model-profile")) return jsonResponse(systemProfile);
    if (url.includes("/account")) {
      return jsonResponse({
        account: null,
        requires_openai_auth: false,
        login_pending: false,
        login_id: null,
        login_error: null,
      });
    }
    if (url.includes("/models")) return jsonResponse(models);
    return jsonResponse({});
  });
  vi.stubGlobal("fetch", fetchMock);
}

export function cleanupCoderEngineAfterEach() {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "echo");
}
