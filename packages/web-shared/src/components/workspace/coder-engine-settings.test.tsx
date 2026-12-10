import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { CoderEngineSettings } from "./coder-engine-settings";
import {
  accountProfile,
  cleanupCoderEngineAfterEach,
  jsonResponse,
  models,
  setupCoderEngineFetchBeforeEach,
  systemProfile,
  urlOf,
} from "./coder-engine-control.test-helpers";

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: { user_id: "actor-a", actor_id: "actor-a", username: "Alice" },
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => setupCoderEngineFetchBeforeEach(fetchMock));
afterEach(() => cleanupCoderEngineAfterEach());

describe("CoderEngineSettings", () => {
  it("reuses system credentials and keeps independent account setup optional without changing the active source", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) return jsonResponse(systemProfile);
      if (url.includes("/account")) {
        return jsonResponse({
          account: null,
          login_pending: false,
          login_error: "Codex login did not complete",
        });
      }
      return jsonResponse({});
    });
    renderWithProviders(<CoderEngineSettings />, { locale: "zh-CN" });
    expect(await screen.findByText("系统连接")).toBeVisible();
    expect(
      screen.getByText(/复用系统模型连接的服务地址与 API Key/),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "登录 ChatGPT" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("OpenAI API Key")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("未连接")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /使用 ChatGPT \/ Codex/ }),
    );
    expect(screen.getByRole("button", { name: "登录 ChatGPT" })).toBeVisible();
    expect(screen.getByText(/当前仍使用系统模型连接/)).toBeVisible();
    expect(screen.getByText("系统连接")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /跟随系统模型/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByText("高级：使用独立 OpenAI Key"));
    expect(screen.getByText(/已在系统中配置 Key/)).toBeVisible();
    await user.type(screen.getByLabelText("OpenAI API Key"), "sk-unsent-draft");
    await user.click(screen.getByRole("button", { name: /跟随系统模型/ }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("OpenAI API Key")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /使用 ChatGPT \/ Codex/ }),
    );
    await user.click(screen.getByText("高级：使用独立 OpenAI Key"));
    expect(screen.getByLabelText("OpenAI API Key")).toHaveValue("");
    expect(
      fetchMock.mock.calls.some(([, init]) =>
        ["PUT", "POST"].includes(init?.method),
      ),
    ).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it("keeps system settings usable when the independent account service fails", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) return jsonResponse(systemProfile);
      if (url.includes("/account"))
        return jsonResponse({ detail: "Account service unavailable" }, 503);
      return jsonResponse({});
    });
    renderWithProviders(<CoderEngineSettings />, { locale: "zh-CN" });
    expect(await screen.findByText("已选模型 · gpt-5.6")).toBeVisible();
    expect(screen.getByRole("button", { name: /跟随系统模型/ })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("distinguishes a connected account from an unusable model and applies the chat default explicitly", async () => {
    const user = userEvent.setup();
    let profile = {
      ...systemProfile,
      selected_model: null as string | null,
      effective_model: null as string | null,
      system_model: "echo-ai",
      provider: "echo_responses_proxy",
      compatible: false,
      compatibility_reason:
        "System model is an orchestration alias; select an executable model or use a Codex account" as
          | string
          | null,
      execution_available: false,
      execution_unavailable_reason: "model_incompatible" as string | null,
    };
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (url.includes("/model-profile")) {
          if (init?.method === "PUT") {
            const body = JSON.parse(String(init.body));
            profile = {
              ...profile,
              mode: body.mode,
              selected_model: body.model,
              effective_model: body.model,
              compatible: true,
              compatibility_reason: null,
              execution_available: true,
              execution_unavailable_reason: null,
              provider: "codex_account",
            };
          }
          return jsonResponse(profile);
        }
        if (url.includes("/account"))
          return jsonResponse({
            account: { type: "chatgpt" },
            login_pending: false,
          });
        if (url.includes("/models")) return jsonResponse(models);
        return jsonResponse({});
      },
    );
    renderWithProviders(
      <CoderEngineSettings conversationDefaultModel="chatgpt/gpt-5.6-sol" />,
      { locale: "zh-CN" },
    );
    expect(await screen.findByText("系统连接")).toBeVisible();
    expect(screen.getByText("待选择可执行模型")).toBeVisible();
    expect(screen.getByText("暂不可执行")).toBeVisible();
    expect(screen.getByText(/后端默认值是自动路由入口/)).toBeVisible();
    expect(
      screen.queryByText(/当前通过 Codex 引擎运行/),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === "PUT"),
    ).toBe(false);
    await user.click(
      screen.getByRole("button", { name: "使用对话默认模型 · gpt-5.6-sol" }),
    );
    expect(await screen.findByText("已选模型 · gpt-5.6-sol")).toBeVisible();
    expect(screen.getByText("可由 Codex 引擎运行")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/model-profile"),
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ mode: "chatgpt", model: "gpt-5.6-sol" }),
      }),
    );
    expect(
      screen.queryByRole("button", { name: /使用对话默认模型/ }),
    ).not.toBeInTheDocument();
  });

  it("shows missing executable readiness even when the model is compatible and the account is connected", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile"))
        return jsonResponse({
          ...accountProfile,
          execution_available: false,
          execution_unavailable_reason: "executable_unavailable",
        });
      if (url.includes("/account"))
        return jsonResponse({
          account: { type: "chatgpt" },
          login_pending: false,
        });
      if (url.includes("/models")) return jsonResponse(models);
      return jsonResponse({});
    });
    renderWithProviders(<CoderEngineSettings />, { locale: "zh-CN" });
    expect(await screen.findByText("暂不可执行")).toBeVisible();
    expect(screen.getByText("账号已连接")).toBeVisible();
    expect(
      screen.getByText("未找到 Codex 程序，请检查本地安装。"),
    ).toBeVisible();
    expect(screen.queryByText("可由 Codex 引擎运行")).not.toBeInTheDocument();
  });

  it("does not apply a ChatGPT subscription default through an API key account", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) return jsonResponse(accountProfile);
      if (url.includes("/account"))
        return jsonResponse({
          account: { type: "apiKey" },
          login_pending: false,
        });
      if (url.includes("/models")) return jsonResponse(models);
      return jsonResponse({});
    });
    renderWithProviders(
      <CoderEngineSettings conversationDefaultModel="chatgpt/gpt-5.6-sol" />,
      { locale: "zh-CN" },
    );
    await screen.findByText("账号已连接");
    expect(
      screen.queryByRole("button", { name: /使用对话默认模型/ }),
    ).not.toBeInTheDocument();
  });

  it("starts and explicitly cancels a device-code login without persisting the auth URL", async () => {
    const user = userEvent.setup();
    let cancelled = false;
    const openExternal = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "echo", {
      configurable: true,
      value: { app: { openExternal } },
    });
    const storageWrite = vi.spyOn(Storage.prototype, "setItem");

    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (url.includes("/model-profile")) return jsonResponse(systemProfile);
        if (url.includes("/account")) {
          return jsonResponse({
            account: null,
            requires_openai_auth: false,
            login_pending: false,
            login_error: cancelled ? "Codex login did not complete" : null,
          });
        }
        if (url.endsWith("/login") && init?.method === "POST") {
          return jsonResponse({
            type: "chatgptDeviceCode",
            login_id: "device-login-1",
            verification_url: "https://auth.example.test/device?state=one-time",
            user_code: "ABCD-EFGH",
          });
        }
        if (url.endsWith("/device-login-1/cancel")) {
          cancelled = true;
          return jsonResponse({ cancelled: true });
        }
        return jsonResponse(models);
      },
    );

    renderWithProviders(<CoderEngineSettings />, { locale: "zh-CN" });
    await user.click(
      await screen.findByRole("button", { name: /使用 ChatGPT \/ Codex/ }),
    );
    await screen.findByRole("button", { name: "使用设备码" });
    await user.click(screen.getByRole("button", { name: "使用设备码" }));

    expect(await screen.findByText("ABCD-EFGH")).toBeInTheDocument();
    expect(openExternal).toHaveBeenCalledWith(
      "https://auth.example.test/device?state=one-time",
    );
    expect(storageWrite).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);

    await user.click(screen.getByRole("button", { name: "取消授权" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/device-login-1/cancel"),
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(await screen.findByText("已取消登录")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("preserves an unfinished browser login across unmount and rehydrates it", async () => {
    const user = userEvent.setup();
    let pending = false;
    Object.defineProperty(window, "echo", {
      configurable: true,
      value: { app: { openExternal: vi.fn().mockResolvedValue(undefined) } },
    });
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (url.includes("/model-profile")) return jsonResponse(systemProfile);
        if (url.includes("/account")) {
          return jsonResponse({
            account: null,
            requires_openai_auth: false,
            login_pending: pending,
            login_id: pending ? "browser-login-1" : null,
            login_error: null,
          });
        }
        if (url.endsWith("/login") && init?.method === "POST") {
          pending = true;
          return jsonResponse({
            type: "chatgpt",
            login_id: "browser-login-1",
            auth_url: "https://auth.example.test/oauth",
          });
        }
        if (url.endsWith("/browser-login-1/cancel")) {
          pending = false;
          return jsonResponse({ cancelled: true });
        }
        return jsonResponse({});
      },
    );

    const view = renderWithProviders(<CoderEngineSettings />, {
      locale: "en-US",
    });
    await user.click(
      await screen.findByRole("button", { name: /Use ChatGPT \/ Codex/ }),
    );
    await screen.findByRole("button", { name: "Sign in with ChatGPT" });
    await user.click(
      screen.getByRole("button", { name: "Sign in with ChatGPT" }),
    );
    await screen.findAllByText("Authorization pending");
    view.unmount();

    expect(
      fetchMock.mock.calls.some(([input, init]) => {
        const url = urlOf(input as RequestInfo | URL);
        return (
          url.endsWith("/browser-login-1/cancel") &&
          (init as RequestInit | undefined)?.method === "POST"
        );
      }),
    ).toBe(false);

    renderWithProviders(<CoderEngineSettings />, { locale: "en-US" });
    const cancel = await screen.findByRole("button", {
      name: "Cancel authorization",
    });
    expect(
      fetchMock.mock.calls.filter(([input, init]) => {
        const url = urlOf(input as RequestInfo | URL);
        return url.endsWith("/login") && init?.method === "POST";
      }),
    ).toHaveLength(1);
    await user.click(cancel);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/browser-login-1/cancel"),
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("submits an API key once, clears the input immediately, and switches to the Codex account source", async () => {
    const user = userEvent.setup();
    let connected = false;
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (url.includes("/account")) {
          return jsonResponse({
            account: connected
              ? { type: "apiKey", email: null, plan_type: null }
              : null,
            requires_openai_auth: false,
            login_pending: false,
          });
        }
        if (url.endsWith("/login") && init?.method === "POST") {
          connected = true;
          return jsonResponse({ type: "apiKey" });
        }
        if (url.includes("/model-profile") && init?.method === "PUT") {
          return jsonResponse(accountProfile);
        }
        if (url.includes("/model-profile")) return jsonResponse(systemProfile);
        if (url.includes("/models")) return jsonResponse(models);
        return jsonResponse({});
      },
    );
    const storageWrite = vi.spyOn(Storage.prototype, "setItem");

    renderWithProviders(<CoderEngineSettings />, { locale: "en-US" });
    await user.click(
      await screen.findByRole("button", { name: /Use ChatGPT \/ Codex/ }),
    );
    await user.click(screen.getByText("Advanced: separate OpenAI key"));
    const keyInput = screen.getByLabelText("OpenAI API key");
    await user.type(keyInput, "sk-only-in-request");
    await user.click(screen.getByRole("button", { name: "Connect API key" }));

    expect(keyInput).toHaveValue("");
    await waitFor(() => {
      const request = fetchMock.mock.calls.find(([input, init]) => {
        const url = urlOf(input as RequestInfo | URL);
        return (
          url.endsWith("/login") && (init as RequestInit)?.method === "POST"
        );
      });
      expect(request).toBeDefined();
      expect(JSON.parse(String((request?.[1] as RequestInit).body))).toEqual({
        type: "apiKey",
        api_key: "sk-only-in-request",
      });
    });
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const url = urlOf(input as RequestInfo | URL);
          const body = JSON.parse(
            String((init as RequestInit | undefined)?.body ?? "{}"),
          );
          return url.includes("/model-profile") && body.mode === "chatgpt";
        }),
      ).toBe(true);
    });
    expect(storageWrite).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("sk-only-in-request");
  });

  it("does not start a second login when the backend reports one already pending", async () => {
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = urlOf(input);
        if (url.includes("/model-profile")) return jsonResponse(systemProfile);
        if (url.includes("/account")) {
          return jsonResponse({
            account: null,
            requires_openai_auth: false,
            login_pending: true,
            login_id: "recovered-login-1",
            login_error: null,
          });
        }
        return jsonResponse({});
      },
    );

    renderWithProviders(<CoderEngineSettings />, { locale: "en-US" });

    expect(
      await screen.findByRole("button", { name: "Sign in with ChatGPT" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Use device code" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Connect API key" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Cancel authorization" }),
    ).toBeEnabled();

    fireEvent.click(
      screen.getByRole("button", { name: "Cancel authorization" }),
    );
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/recovered-login-1/cancel"),
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("leaves the pending state when App Server reports a failed login", async () => {
    let accountReads = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) return jsonResponse(systemProfile);
      if (url.includes("/account")) {
        accountReads += 1;
        return jsonResponse(
          accountReads === 1
            ? {
                account: null,
                requires_openai_auth: true,
                login_pending: true,
                login_id: "failed-login-1",
                login_error: null,
              }
            : {
                account: null,
                requires_openai_auth: true,
                login_pending: false,
                login_id: null,
                login_error: "Codex login did not complete",
              },
        );
      }
      return jsonResponse({});
    });

    renderWithProviders(<CoderEngineSettings />, { locale: "en-US" });

    expect(
      await screen.findByText("Codex login did not complete"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign in with ChatGPT" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Cancel authorization" }),
    ).not.toBeInTheDocument();
  });

  it("offers reasoning effort for the account default model", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) {
        return jsonResponse({
          ...accountProfile,
          effective_model: null,
          reasoning_effort: null,
        });
      }
      if (url.includes("/account")) {
        return jsonResponse({
          account: {
            type: "chatgpt",
            email: "a@example.test",
            plan_type: "plus",
          },
          requires_openai_auth: true,
          login_pending: false,
          login_id: null,
          login_error: null,
        });
      }
      if (url.includes("/models")) return jsonResponse(models);
      return jsonResponse({});
    });

    renderWithProviders(<CoderEngineSettings />, { locale: "en-US" });

    const effort = await screen.findByLabelText("Reasoning effort");
    await waitFor(() => expect(effort).toBeEnabled());
  });

  it("shows ChatGPT quota remainder, reset time, and account token totals", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (url.includes("/model-profile")) return jsonResponse(accountProfile);
        if (url.includes("/account")) {
          return jsonResponse({
            account: {
              type: "chatgpt",
              email: "a@example.test",
              plan_type: "plus",
            },
            requires_openai_auth: true,
            login_pending: false,
          });
        }
        if (url.includes("/models")) return jsonResponse(models);
        if (url.includes("/rate-limits")) {
          return jsonResponse({
            buckets: [
              {
                limit_id: "codex",
                limit_name: "Codex",
                primary: {
                  used_percent: 25,
                  remaining_percent: 75,
                  window_duration_mins: 15,
                  resets_at: 1_730_947_200,
                },
                secondary: null,
                plan_type: "plus",
                rate_limit_reached_type: null,
              },
            ],
            reset_credits_available: 2,
          });
        }
        if (url.includes("/usage")) {
          return jsonResponse({
            summary: {
              lifetime_tokens: 1_234_567,
              peak_daily_tokens: 45_678,
            },
            daily_usage_buckets: [],
          });
        }
        if (url.includes("/apps")) {
          if (init?.method === "PUT") {
            return jsonResponse({
              apps: [
                {
                  id: "google_drive",
                  name: "Google Drive",
                  description: "Search Drive files",
                  is_accessible: true,
                  is_enabled: false,
                  selected: true,
                },
              ],
            });
          }
          return jsonResponse({
            apps: [
              {
                id: "google_drive",
                name: "Google Drive",
                description: "Search Drive files",
                is_accessible: true,
                is_enabled: false,
                selected: false,
              },
            ],
          });
        }
        return jsonResponse({});
      },
    );

    renderWithProviders(<CoderEngineSettings />, { locale: "en-US" });

    const remaining = await screen.findByText("75% remaining");
    expect(remaining).not.toBeVisible();
    await user.click(
      screen.getByText("Connectors and usage", { selector: "summary" }),
    );
    expect(remaining).toBeVisible();
    expect(await screen.findByText("1,234,567")).toBeVisible();
    expect(screen.getByText("45,678")).toBeVisible();
    expect(screen.getByText("2")).toBeVisible();
    await user.click(
      await screen.findByRole("button", { name: /Google Drive/ }),
    );
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const url = urlOf(input as RequestInfo | URL);
          return (
            url.includes("/apps") &&
            (init as RequestInit | undefined)?.method === "PUT" &&
            String((init as RequestInit).body).includes("google_drive")
          );
        }),
      ).toBe(true),
    );
  });
});
