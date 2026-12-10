import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import {
  accountProfile,
  cleanupCoderEngineAfterEach,
  jsonResponse,
  models,
  setupCoderEngineFetchBeforeEach,
  systemProfile,
  urlOf,
} from "./coder-engine-control.test-helpers";
import { CoderEngineControl } from "./coder-engine-control";
import { CoderEngineSettings } from "./coder-engine-settings";

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: { user_id: "actor-a", actor_id: "actor-a", username: "Alice" },
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => setupCoderEngineFetchBeforeEach(fetchMock));
afterEach(() => cleanupCoderEngineAfterEach());

describe("CoderEngineControl", () => {
  it("lists custom models and never an official one in the left tab", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CoderEngineControl
        systemModels={[
          { name: "official/qwen", entry_id: "official", display_name: "极速" },
          { name: "custom", entry_id: "my-api", display_name: "我的 API" },
        ]}
      />,
      { locale: "zh-CN" },
    );
    await user.click(await screen.findByTestId("coder-engine-trigger"));
    expect(
      screen.getByRole("button", { name: "我的 API", exact: true }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "极速", exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Codex", exact: true }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "添加自定义模型", exact: true }),
    ).toBeVisible();
  });
  it("keeps OpenCode models out of custom API and hides the empty custom tab", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <CoderEngineControl
        systemModels={[{ name: "big-pickle", entry_id: "opencode-zen" }]}
      />,
      { locale: "zh-CN" },
    );
    await user.click(await screen.findByTestId("coder-engine-trigger"));
    expect(
      screen.queryByRole("button", { name: "自定义 API" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "系统模型", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("button", { name: "big-pickle", exact: true }),
    ).not.toBeInTheDocument();
  });
  it("offers recovery when no API models are configured without changing the source", async () => {
    const user = userEvent.setup();
    renderWithProviders(<CoderEngineControl systemModels={[]} />, {
      locale: "zh-CN",
    });
    await user.click(await screen.findByTestId("coder-engine-trigger"));
    expect(
      await screen.findByText("暂无可用模型，请在下方添加自定义模型。"),
    ).toBeVisible();
    expect(
      screen.queryByText("当前是编排模型，请在下方选择实际模型"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "添加自定义模型" }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Codex", exact: true }),
    );
    expect(
      screen.queryByText("暂无可用模型，请在下方添加自定义模型。"),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method === "PUT" || init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("keeps authorization separate without a duplicate API entry", async () => {
    renderWithProviders(<CoderEngineSettings authorizationOnly />, {
      locale: "zh-CN",
    });
    expect(
      await screen.findByRole("button", { name: "登录 ChatGPT" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /跟随系统模型/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("模型来源")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("OpenAI API Key")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "添加 API 连接" }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method === "PUT" || init?.method === "POST",
      ),
    ).toBe(false);
  });

  it("finishes a recovered authorization without switching the model source", async () => {
    let reads = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) return jsonResponse(systemProfile);
      if (url.includes("/account")) {
        reads += 1;
        return jsonResponse(
          reads === 1
            ? { account: null, login_pending: true, login_id: "pending-auth" }
            : {
                account: { type: "chatgpt", email: "test@example.test" },
                login_pending: false,
              },
        );
      }
      return jsonResponse({});
    });
    renderWithProviders(<CoderEngineSettings authorizationOnly />, {
      locale: "zh-CN",
    });
    expect(await screen.findByText("Codex 账号已连接")).toBeVisible();
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          urlOf(input).includes("/model-profile") &&
          init?.method &&
          init.method !== "GET",
      ),
    ).toBe(false);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("uses localized Coder settings copy for Japanese and Korean", async () => {
    const user = userEvent.setup();
    const japanese = renderWithProviders(<CoderEngineSettings />, {
      locale: "ja-JP",
    });
    expect(await screen.findByText("Coderエンジン")).toBeVisible();
    await screen.findByText("モデルのソース");
    await user.click(
      screen.getByRole("button", { name: /ChatGPT \/ Codexを使用/ }),
    );
    expect(
      screen.getByRole("button", { name: "ChatGPTにログイン" }),
    ).toBeVisible();
    japanese.unmount();

    renderWithProviders(<CoderEngineSettings />, { locale: "ko-KR" });
    expect(await screen.findByText("Coder 엔진")).toBeVisible();
    await screen.findByText("모델 출처");
    await user.click(
      screen.getByRole("button", { name: /ChatGPT \/ Codex 사용/ }),
    );
    expect(
      screen.getByRole("button", { name: "ChatGPT로 로그인" }),
    ).toBeVisible();
  });

  it("lets the Echo kernel switch between system and ChatGPT subscription models without mutating the Codex profile", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onEffectiveModelChange = vi.fn();
    const onReasoningEffortChange = vi.fn();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) return jsonResponse(systemProfile);
      if (url.includes("/account")) {
        return jsonResponse({
          account: { type: "chatgpt", email: null, plan_type: "plus" },
          requires_openai_auth: true,
          login_pending: false,
        });
      }
      if (url.includes("/models")) return jsonResponse(models);
      return jsonResponse({});
    });

    renderWithProviders(
      <CoderEngineControl
        executionEngine="echo"
        value="echo-custom-model:v1:deepseek-selection"
        onChange={onChange}
        onEffectiveModelChange={onEffectiveModelChange}
        reasoningEffort="high"
        onReasoningEffortChange={onReasoningEffortChange}
        systemModels={[
          { name: "big-pickle", entry_id: "opencode-zen", is_free: true },
          {
            name: "deepseek",
            display_name: "DeepSeek",
            source_display_name: "OpenCode Zen",
            entry_id: "deepseek-endpoint",
            selection_id: "echo-custom-model:v1:deepseek-selection",
            model: "deepseek-chat",
            is_free: true,
            reasoning_efforts: ["low", "high"],
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(await screen.findByTestId("coder-engine-trigger")).toHaveAttribute(
      "aria-label",
      "OpenCode Zen · DeepSeek",
    );
    expect(
      within(screen.getByTestId("coder-engine-trigger")).getByText("DeepSeek"),
    ).toHaveClass("text-core");
    fireEvent.pointerDown(screen.getByTestId("coder-engine-trigger"), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByTestId("coder-engine-trigger"));
    expect(await screen.findByRole("menu")).toHaveClass("w-72");
    expect(screen.getByRole("button", { name: "DeepSeek" })).toHaveTextContent(
      "DeepSeek",
    );
    expect(
      within(screen.getByRole("button", { name: "DeepSeek" })).getByText(
        "DeepSeek",
      ),
    ).toHaveClass("text-core");
    expect(
      screen.queryByRole("button", { name: /自动.*按任务智能选择/ }),
    ).not.toBeInTheDocument();
    await user.click(await screen.findByText("Codex", { selector: "button" }));
    await user.click(
      await screen.findByRole("button", { name: "GPT-5.6 Codex" }),
    );

    expect(onChange).toHaveBeenCalledWith("chatgpt/gpt-5.6-codex");
    expect(onEffectiveModelChange).toHaveBeenCalledWith("gpt-5.6-codex");
    expect(
      screen.queryByRole("radiogroup", { name: "上下文长度" }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          urlOf(input as RequestInfo | URL).includes("/model-profile") &&
          (init as RequestInit | undefined)?.method === "PUT",
      ),
    ).toBe(false);

    await user.click(screen.getByText("系统模型"));
    await user.click(screen.getByRole("button", { name: "DeepSeek" }));
    expect(onChange).toHaveBeenLastCalledWith(
      "echo-custom-model:v1:deepseek-selection",
    );
    expect(onEffectiveModelChange).toHaveBeenLastCalledWith("DeepSeek");
    await user.click(screen.getByRole("button", { name: "高" }));
    expect(onReasoningEffortChange).toHaveBeenCalledWith("high");
  });

  it("offers both system and Codex model domains with system reasoning controls", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (url.includes("/model-profile") && init?.method === "PUT") {
          const body = JSON.parse(String(init.body));
          return jsonResponse({
            ...systemProfile,
            selected_model: body.model || null,
            effective_model: body.model || systemProfile.system_model,
            model_source: body.model ? "role" : "system",
            reasoning_effort: body.reasoning_effort || null,
          });
        }
        if (url.includes("/model-profile")) return jsonResponse(systemProfile);
        if (url.includes("/account")) {
          return jsonResponse({
            account: null,
            requires_openai_auth: false,
            login_pending: false,
          });
        }
        return jsonResponse(models);
      },
    );
    renderWithProviders(
      <CoderEngineControl
        systemModels={[
          {
            name: "mix",
            display_name: "mix",
            model: "echo-mix",
          },
          {
            name: "deepseek",
            display_name: "DeepSeek",
            entry_id: "deepseek-endpoint",
            model: "deepseek-chat",
            context_window: 256_000,
            reasoning_efforts: ["low", "high"],
          },
          {
            name: "deepseek::1m",
            display_name: "DeepSeek",
            entry_id: "deepseek-endpoint",
            model: "deepseek-chat",
            context_window: 1_000_000,
            context_profile: "1m",
            reasoning_efforts: ["low", "high"],
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(await screen.findByText("gpt-5.6")).toBeInTheDocument();
    expect(screen.getByTestId("coder-engine-trigger")).toHaveAttribute(
      "aria-label",
      "系统 · gpt-5.6",
    );
    await user.hover(screen.getByTestId("coder-engine-trigger"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "系统 · gpt-5.6",
    );
    await user.unhover(screen.getByTestId("coder-engine-trigger"));
    fireEvent.pointerDown(screen.getByTestId("coder-engine-trigger"), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByTestId("coder-engine-trigger"));

    expect(await screen.findByText("系统模型")).toBeInTheDocument();
    expect(
      screen.getByText("Codex", { selector: "button" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "mix" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "big-pickle" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText("DeepSeek")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "DeepSeek" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/model-profile"),
        expect.objectContaining({
          method: "PUT",
          body: expect.stringContaining('"model":"deepseek-endpoint"'),
        }),
      ),
    );
    const context = await screen.findByRole("radiogroup", {
      name: "上下文长度",
    });
    expect(
      within(context).getByRole("radio", { name: "标准 · 256K" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(within(context).getByRole("radio", { name: "Max · 1M" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([, init]) =>
          String((init as RequestInit | undefined)?.body).includes(
            '"model":"deepseek::1m"',
          ),
        ),
      ).toBe(true),
    );
    expect(await screen.findByRole("button", { name: "高" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "高" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([, init]) =>
          String((init as RequestInit | undefined)?.body).includes(
            '"reasoning_effort":"high"',
          ),
        ),
      ).toBe(true),
    );
  });

  it("explains that the system orchestrator cannot run Coder work directly", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) {
        return jsonResponse({
          ...systemProfile,
          effective_model: "echo-mix",
          system_model: "echo-mix",
          compatible: false,
        });
      }
      if (url.includes("/account")) {
        return jsonResponse({
          account: null,
          requires_openai_auth: false,
          login_pending: false,
        });
      }
      return jsonResponse(models);
    });
    renderWithProviders(
      <CoderEngineControl
        systemModels={[
          { name: "mix", display_name: "mix", model: "echo-mix" },
          {
            name: "deepseek",
            display_name: "DeepSeek",
            model: "deepseek-chat",
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.pointerDown(await screen.findByTestId("coder-engine-trigger"), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByTestId("coder-engine-trigger"));

    expect(
      screen.queryByText("当前是编排模型，请在下方选择实际模型"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "mix" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "DeepSeek" })).toBeVisible();
  });

  it.each([true, false])(
    "keeps the confirmed model until saving succeeds (success=%s)",
    async (success) => {
      const user = userEvent.setup();
      const onEffectiveModelChange = vi.fn();
      let finishSave:
        | ((response: ReturnType<typeof jsonResponse>) => void)
        | undefined;
      const pendingSave = new Promise<ReturnType<typeof jsonResponse>>(
        (resolve) => {
          finishSave = resolve;
        },
      );
      fetchMock.mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = urlOf(input);
          if (url.includes("/model-profile") && init?.method === "PUT") {
            return pendingSave;
          }
          if (url.includes("/model-profile"))
            return jsonResponse(systemProfile);
          if (url.includes("/account")) {
            return jsonResponse({
              account: { type: "chatgpt", email: null, plan_type: "plus" },
              requires_openai_auth: true,
              login_pending: false,
            });
          }
          if (url.includes("/models")) return jsonResponse(models);
          return jsonResponse({});
        },
      );
      const view = renderWithProviders(
        <CoderEngineControl onEffectiveModelChange={onEffectiveModelChange} />,
        { locale: "zh-CN" },
      );

      await screen.findByText("gpt-5.6");
      fireEvent.pointerDown(screen.getByTestId("coder-engine-trigger"), {
        button: 0,
        ctrlKey: false,
      });
      fireEvent.click(screen.getByTestId("coder-engine-trigger"));
      await user.click(
        await screen.findByText("Codex", { selector: "button" }),
      );
      await user.click(
        await screen.findByRole("button", { name: "GPT-5.6 Codex" }),
      );

      expect(screen.getByTestId("coder-engine-trigger")).toHaveTextContent(
        "gpt-5.6",
      );
      expect(screen.getByTestId("coder-engine-trigger")).not.toHaveTextContent(
        "gpt-5.6-codex",
      );
      expect(onEffectiveModelChange).not.toHaveBeenCalled();
      expect(view.container.querySelector(".animate-spin")).toBeNull();

      finishSave?.(
        success
          ? jsonResponse(accountProfile)
          : jsonResponse({ detail: "Save failed" }, 503),
      );
      if (!success) {
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Save failed",
        );
        expect(
          screen.getByTestId("coder-engine-trigger"),
        ).not.toHaveTextContent("gpt-5.6-codex");
        expect(onEffectiveModelChange).not.toHaveBeenCalled();
        return;
      }
      await waitFor(() =>
        expect(screen.getByTestId("coder-engine-trigger")).toHaveTextContent(
          "gpt-5.6-codex",
        ),
      );
      expect(onEffectiveModelChange).toHaveBeenCalledWith("gpt-5.6-codex");
    },
  );

  it("hides reasoning when the model has no supported options", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("/model-profile")) {
        return jsonResponse({
          ...systemProfile,
          selected_model: "deepseek",
          effective_model: "deepseek",
          model_source: "role",
        });
      }
      if (url.includes("/account")) {
        return jsonResponse({ account: null, login_pending: false });
      }
      return jsonResponse(models);
    });

    renderWithProviders(
      <CoderEngineControl
        systemModels={[
          {
            name: "deepseek",
            display_name: "DeepSeek",
            reasoning_efforts: [],
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    fireEvent.pointerDown(await screen.findByTestId("coder-engine-trigger"), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByTestId("coder-engine-trigger"));

    expect(screen.queryByText("推理等级")).not.toBeInTheDocument();
  });
});

