import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { CoderEngineSettings } from "./coder-engine-settings";

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: { user_id: "actor-a", actor_id: "actor-a", username: "Alice" },
  }),
}));

const fetchMock = vi.fn();

const systemProfile = {
  mode: "follow_system",
  effective_model: "gpt-5.6",
  system_model: "gpt-5.6",
  reasoning_effort: "high",
  compatible: true,
  compatibility_reason: null,
  provider: "openai-compatible",
};

const models = {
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

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function urlOf(input: RequestInfo | URL) {
  return typeof input === "string" ? input : input.toString();
}

beforeEach(() => {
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
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "echo");
});

it("keeps account authorization available when model profile fails", async () => {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    if (url.includes("/model-profile"))
      return jsonResponse({ detail: "unavailable" }, 503);
    if (url.includes("/account"))
      return jsonResponse({
        account: { type: "chatgpt", email: "test@example.com" },
        requires_openai_auth: false,
      });
    if (url.includes("/models")) return jsonResponse(models);
    return jsonResponse({});
  });
  renderWithProviders(<CoderEngineSettings authorizationOnly />, {
    locale: "zh-CN",
  });
  expect(await screen.findByText(/test@example.com/)).toBeVisible();
  expect(screen.getByRole("button", { name: /切换账号/ })).toBeVisible();
});

it("keeps sign-in controls available when account transport fails", async () => {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = urlOf(input);
    if (url.includes("/account"))
      return jsonResponse({ detail: "transport closed" }, 503);
    if (url.includes("/model-profile")) return jsonResponse(systemProfile);
    return jsonResponse({});
  });
  renderWithProviders(<CoderEngineSettings authorizationOnly />, {
    locale: "zh-CN",
  });
  expect(await screen.findByText(/Codex 连接暂时不可用/)).toBeVisible();
  expect(screen.queryByText("账号已连接")).not.toBeInTheDocument();
  expect(
    screen
      .getAllByRole("button")
      .some((b) => /登录/.test(b.textContent || "")),
  ).toBe(true);
});
