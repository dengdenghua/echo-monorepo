/**
 * Smoke tests for the unified "模型配置" panel on the model
 * settings page. After the list refactor, each custom-model row
 * carries an open-ended ``models`` array (index 0 = picker default,
 * index -1 = strongest slot for Auto mode). These tests exercise
 * the new shape — they use the edit form because it has the most
 * surface area (rows render the same data, but the inputs there
 * are editable and let us assert the "+ Add / × remove" controls).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/harness";
import {
  getLocalSettings,
  getThreadModelName,
  saveLocalSettings,
  saveThreadModelName,
} from "@/core/settings/local";

import ModelSettingsPage, {
  customModelMatchesSelection,
  customModelPreferredSelection,
} from "./model-settings-page";
import {
  jsonOk,
  mockModelSettingsFetch as mockModelSettingsFetchBase,
  setupModelSettingsBeforeEach,
} from "./model-settings-page.test-helpers";

vi.mock("@/components/workspace/model-cookbook", () => ({
  ModelCookbook: () => null,
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: { user_id: "actor-a", actor_id: "actor-a", username: "Alice" },
  }),
  useOptionalAuth: () => ({
    user: { user_id: "actor-a", actor_id: "actor-a", username: "Alice" },
  }),
}));

const fetchMock = vi.fn();

function mockModelSettingsFetch(opts: {
  models: unknown[];
  catalog?: unknown[];
  diagnostics?: unknown[];
  profileCatalog?: unknown[];
}) {
  mockModelSettingsFetchBase(fetchMock, opts);
}

beforeEach(() => setupModelSettingsBeforeEach(fetchMock));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ModelSettingsPage · everyday model selection", () => {
  it("has no official models section and never asks for the official catalog", async () => {
    fetchMock.mockImplementation(async () =>
      jsonOk({ models: [], default: "" }),
    );
    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await screen.findAllByText(/模型/);
    expect(screen.queryByText("官方模型")).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes("/api/oct/openai/v1/models"),
      ),
    ).toBe(false);
  });
  it("persists the exact model route without changing connections or a conversation override", async () => {
    const user = userEvent.setup();
    const settings = getLocalSettings();
    saveLocalSettings({
      ...settings,
      context: { ...settings.context, model_name: "selection-a" },
    });
    saveThreadModelName("existing-chat", "conversation-model");
    mockModelSettingsFetch({
      models: [
        {
          id: "service-a",
          name: "service-a",
          models: ["shared"],
          selection_ids: ["selection-a"],
        },
        {
          id: "service-b",
          name: "service-b",
          models: ["shared"],
          selection_ids: ["selection-b"],
        },
      ],
      catalog: [
        {
          name: "shared",
          model: "shared",
          entry_id: "service-a",
          selection_id: "selection-a",
          display_name: "Shared A",
        },
        {
          name: "shared",
          model: "shared",
          entry_id: "service-b",
          selection_id: "selection-b",
          display_name: "Shared B",
        },
      ],
    });
    const view = renderWithProviders(<ModelSettingsPage />, {
      locale: "zh-CN",
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^对话默认模型/ }),
      ).toHaveTextContent("Shared A"),
    );
    await user.click(screen.getByRole("button", { name: /^对话默认模型/ }));
    expect(
      within(screen.getByTestId("model-picker-menu")).queryByRole("button", {
        name: "添加模型",
        exact: true,
      }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /^Shared B/ }),
    );
    expect(getLocalSettings().context.model_name).toBe("selection-b");
    expect(getThreadModelName("existing-chat")).toBe("conversation-model");
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method && init.method !== "GET",
      ),
    ).toBe(false);
    view.unmount();
    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^对话默认模型/ }),
      ).toHaveTextContent("Shared B"),
    );
    await user.click(screen.getByRole("button", { name: /^对话默认模型/ }));
    await user.click(screen.getByRole("button", { name: /^自动/ }));
    expect(getLocalSettings().context.model_name).toBe("auto");
    expect(
      screen.getByRole("button", { name: /^对话默认模型/ }),
    ).toHaveTextContent("自动");
  });

  it("loads optional services on demand and keeps model sharing out of model settings", async () => {
    const user = userEvent.setup();
    const initialFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/model-profile"))
        return jsonOk({
          mode: "follow_system",
          effective_model: "configured-model",
          compatible: true,
        });
      if (url.includes("/account"))
        return jsonOk({
          account: null,
          requires_openai_auth: false,
          login_pending: false,
        });
      return initialFetch(input);
    });
    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await screen.findByRole("list");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "我的模型" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "账号与本地" })).toBeInTheDocument();
    const initialUrls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(
      initialUrls.some((url) =>
        /\/coder\/|compat-diagnostics|openai-compat-profiles|\/storage\/start|local-models\/scan/.test(
          url,
        ),
      ),
    ).toBe(false);
    expect(screen.queryByText("个人共享")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "账号与本地" }));
    expect(screen.queryByText("个人共享")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("未登录")).toBeInTheDocument();
    });
    await user.click(screen.getByText("Codex 授权"));
    expect(
      await screen.findByRole("button", { name: "登录 ChatGPT" }),
    ).toBeVisible();
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method && init.method !== "GET",
      ),
    ).toBe(false);
    expect(
      screen.queryByRole("button", { name: /跟随系统模型/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("OpenAI API Key")).not.toBeInTheDocument();
  });

  it("shows active account engine summary instead of zero-model count when default runs on CodeBuddy", async () => {
    const user = userEvent.setup();
    const settings = getLocalSettings();
    saveLocalSettings({
      ...settings,
      context: { ...settings.context, model_name: "codebuddy/hy4free" },
    });
    mockModelSettingsFetch({ models: [] });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    expect(
      await screen.findByText(
        "当前由 CodeBuddy 提供默认模型 · 未添加自定义 API",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/0 个连接/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "前往账号与本地" }));
    expect(
      screen.getByRole("tab", { name: "账号与本地" }),
    ).toHaveAttribute("aria-selected", "true");
  });
});

describe("ModelSettingsPage · optional local vision service", () => {
  it("does not request models when echo-storage is not installed", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/local-brain/storage/start")) {
        return jsonOk({
          ok: false,
          status: "not_found",
          base_url: "/api/storage",
          auth_token: null,
        });
      }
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

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes("/api/local-brain/storage/start"),
      ),
    ).toBe(false);
    await user.click(screen.getByRole("tab", { name: "账号与本地" }));
    await user.click(screen.getByText("本地图片理解", { selector: "div" }));

    expect(
      await screen.findByText(/本地图片理解服务尚未安装/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重新检查" })).toBeEnabled();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes("/api/storage/v1/models"),
      ),
    ).toBe(false);
  });
});

describe("custom model selection identity", () => {
  const model = {
    id: "provider-entry",
    name: "provider-alias",
    models: ["provider-model-fast", "provider-model-strong"],
    selection_ids: [
      "selection-provider-fast-default",
      "selection-provider-fast-1m",
    ],
  };

  it("recognizes entry ids, aliases, and concrete upstream model ids", () => {
    expect(customModelMatchesSelection(model, "provider-entry")).toBe(true);
    expect(customModelMatchesSelection(model, "provider-alias")).toBe(true);
    expect(customModelMatchesSelection(model, "provider-model-fast")).toBe(
      true,
    );
    expect(
      customModelMatchesSelection(model, "selection-provider-fast-1m"),
    ).toBe(true);
    expect(customModelMatchesSelection(model, "unrelated-model")).toBe(false);
  });

  it("prefers the exact default row selection and falls back for old catalogs", () => {
    expect(customModelPreferredSelection(model)).toBe(
      "selection-provider-fast-default",
    );
    expect(
      customModelPreferredSelection({
        id: "legacy-entry",
        name: "legacy-alias",
        models: ["legacy-model"],
      }),
    ).toBe("legacy-model");
    expect(
      customModelPreferredSelection({
        id: "empty-entry",
        name: "empty-alias",
        models: [],
      }),
    ).toBe("empty-entry");
  });
});

describe("ModelSettingsPage · custom-model list rendering", () => {
  it("renders a primary model summary and expandable multi-slot details", async () => {
    const user = userEvent.setup();
    mockModelSettingsFetch({
      models: [
        {
          id: "openai-prod",
          name: "openai-prod",
          display_name: "My OpenAI",
          models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1"],
          provider: "openai",
          base_url: "https://api.openai.com/v1",
          has_api_key: true,
          supports_thinking: false,
          supports_vision: false,
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await waitFor(() => {
      expect(screen.getByText("My OpenAI")).toBeInTheDocument();
    });

    expect(screen.getByText("3 个模型")).toBeInTheDocument();
    expect(screen.getAllByText("gpt-4o-mini").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("1 个连接 · 3 个模型")).toBeInTheDocument();
    expect(screen.getByText(/新对话默认使用/)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "已连接的服务", level: 3 }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "添加模型" })).toHaveLength(1);

    await user.click(screen.getByText("+2 个备选"));
    expect(screen.getByText("gpt-4o")).toBeVisible();
    expect(screen.getByText("gpt-4.1")).toBeVisible();
    expect(screen.getByText("选择器默认")).toBeVisible();
    expect(screen.getByText("备用")).toBeVisible();
    expect(screen.getByText("高性能档")).toBeVisible();
  });

  it("does not repeat an entry name and omits single-model technical badges", async () => {
    mockModelSettingsFetch({
      models: [
        {
          id: "same-name-entry",
          name: "Same Name",
          display_name: "Same Name",
          models: ["upstream-model"],
          provider: "openai",
          base_url: "https://api.openai.com/v1",
          has_api_key: true,
          supports_thinking: false,
          supports_vision: false,
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await waitFor(() => {
      expect(screen.getByText("Same Name")).toBeInTheDocument();
    });

    expect(screen.getAllByText("Same Name")).toHaveLength(1);
    expect(screen.getByText("upstream-model")).toBeInTheDocument();
    expect(screen.queryByText("默认 · 高性能")).not.toBeInTheDocument();
    expect(screen.queryByText("1 个模型")).not.toBeInTheDocument();
  });

  it("opens an editor dialog for the selected connection", async () => {
    const user = userEvent.setup();
    mockModelSettingsFetch({
      models: [
        {
          id: "first-entry",
          name: "first-entry",
          display_name: "First connection",
          models: ["first-model"],
          provider: "openai",
          base_url: "https://first.example.test/v1",
          has_api_key: true,
        },
        {
          id: "second-entry",
          name: "second-entry",
          display_name: "Second connection",
          models: ["second-model"],
          provider: "openai",
          base_url: "https://second.example.test/v1",
          has_api_key: true,
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await user.click(
      await screen.findByRole("button", { name: "编辑: First connection" }),
    );

    const dialog1 = await screen.findByRole("dialog");
    expect(
      within(dialog1).getByLabelText("显示名称"),
    ).toHaveValue("First connection");
    expect(within(dialog1).getByLabelText("模型列表 1")).toHaveValue(
      "first-model",
    );
    await user.click(within(dialog1).getByRole("button", { name: "取消" }));

    await user.click(
      screen.getByRole("button", { name: "编辑: Second connection" }),
    );
    const dialog2 = await screen.findByRole("dialog");
    expect(
      within(dialog2).getByLabelText("显示名称"),
    ).toHaveValue("Second connection");
  });

  it("allows changing and saving a connection display name", async () => {
    const user = userEvent.setup();
    mockModelSettingsFetch({
      models: [
        {
          id: "display-name-entry",
          name: "display-name-entry",
          display_name: "Old display name",
          models: ["upstream-model"],
          provider: "openai",
          base_url: "https://api.example.test/v1",
          has_api_key: true,
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await screen.findByText("Old display name");
    await user.click(
      screen.getByRole("button", { name: "编辑: Old display name" }),
    );

    const displayName = await screen.findByLabelText("显示名称");
    await user.clear(displayName);
    await user.type(displayName, "New display name");
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const url = typeof input === "string" ? input : input.toString();
          if (
            !url.includes("/api/config/custom-models/display-name-entry") ||
            (init as RequestInit | undefined)?.method !== "PUT"
          ) {
            return false;
          }
          const body = JSON.parse(String((init as RequestInit).body));
          return body.display_name === "New display name";
        }),
      ).toBe(true);
    });
  });

  it("filters the default-effort dropdown to the model's capability set", async () => {
    const user = userEvent.setup();
    mockModelSettingsFetch({
      models: [
        {
          id: "deepseek-entry",
          name: "deepseek-entry",
          display_name: "DeepSeek Entry",
          models: ["deepseek-v4-pro"],
          provider: "openai",
          base_url: "https://api.deepseek.com/v1",
          has_api_key: true,
          supports_thinking: true,
          reasoning_efforts: ["off", "high", "xhigh"],
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await screen.findByText("DeepSeek Entry");
    await user.click(
      screen.getByRole("button", { name: "编辑: DeepSeek Entry" }),
    );

    await user.click(await screen.findByText("高级选项"));

    // DeepSeek only distinguishes off/high/max on the wire — the dropdown
    // should offer 跟随 / 关闭 / 高 / 最高 / 不注入, not 低/中.
    const select = await screen.findByLabelText("默认推理等级");
    const options = Array.from(select.querySelectorAll("option")).map(
      (o) => o.textContent,
    );
    expect(options).toEqual([
      "跟随内置默认",
      "关闭",
      "高",
      "最高",
      "不注入默认",
    ]);
  });

  it("hides the default-effort dropdown when the model has no tiers", async () => {
    const user = userEvent.setup();
    mockModelSettingsFetch({
      models: [
        {
          id: "minimax-entry",
          name: "minimax-entry",
          display_name: "MiniMax Entry",
          models: ["minimax-m2"],
          provider: "openai",
          base_url: "https://api.minimaxi.com/v1",
          has_api_key: true,
          supports_thinking: true,
          reasoning_efforts: [],
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await screen.findByText("MiniMax Entry");
    await user.click(
      screen.getByRole("button", { name: "编辑: MiniMax Entry" }),
    );

    await user.click(await screen.findByText("高级选项"));
    await screen.findByLabelText("基础 URL");
    expect(screen.queryByLabelText("默认推理等级")).not.toBeInTheDocument();
  });

  it("renders OpenAI-compatible diagnostics for a strict domestic provider", async () => {
    const user = userEvent.setup();
    mockModelSettingsFetch({
      models: [
        {
          id: "kimi-code",
          name: "kimi-code",
          display_name: "Kimi Code",
          models: ["kimi-k2.7-code"],
          provider: "openai",
          base_url: "https://api.kimi.com/coding/v1",
          has_api_key: true,
          supports_thinking: false,
          supports_vision: false,
        },
      ],
      diagnostics: [
        {
          id: "kimi-code",
          provider: "openai",
          applicable: true,
          has_api_key: true,
          default_header_names: ["User-Agent"],
          upstreams: [
            {
              model: "kimi-k2.7-code",
              profile: "kimi_coding",
              profile_display_name: "Kimi Coding",
              compat_score: 82,
              normalization_hints: [
                "drop_sampling_parameters",
                "retry_without_tool_choice",
              ],
              compatibility_notes: [
                "coding endpoint rejects sampling knobs",
                "drops OpenAI reasoning/thinking extensions",
              ],
              normalization: {
                removed_fields: [
                  "parallel_tool_calls",
                  "reasoning_effort",
                  "temperature",
                  "tool_choice",
                ],
                added_fields: [],
                changed_fields: ["tools"],
              },
              fallback_retries: [
                { reason: "strict_tool_schema", removed_fields: [] },
                {
                  reason: "combined_compatibility_fallback",
                  removed_fields: [],
                },
              ],
            },
          ],
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await waitFor(() => {
      expect(screen.getByText("Kimi Code")).toBeInTheDocument();
    });

    expect(screen.queryByText(/Echo Mix/)).not.toBeInTheDocument();
    expect(screen.queryByText("兼容诊断")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "网关与兼容诊断" }));

    await waitFor(() => {
      expect(screen.getByText("兼容诊断")).toBeVisible();
    });
    expect(screen.getByText("Kimi Coding")).toBeInTheDocument();
    expect(screen.getByText("2 个 fallback")).toBeInTheDocument();
    expect(screen.getByText("兼容分 82")).toBeInTheDocument();
    expect(screen.getByText("请求头: User-Agent")).toBeInTheDocument();
    expect(screen.getByText(/drop_sampling_parameters/)).toBeInTheDocument();
    expect(screen.getByText(/coding endpoint rejects/)).toBeInTheDocument();
    expect(screen.getByText(/parallel_tool_calls/)).toBeInTheDocument();
    expect(
      screen.getByText(/combined_compatibility_fallback/),
    ).toBeInTheDocument();
  });

});
