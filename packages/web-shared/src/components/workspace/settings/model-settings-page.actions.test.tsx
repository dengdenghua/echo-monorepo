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

import ModelSettingsPage from "./model-settings-page";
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

describe("ModelSettingsPage · custom-model list rendering", () => {
  it("renders the built-in OpenAI-compatible provider matrix inside diagnostics dialog", async () => {
    const user = userEvent.setup();
    mockModelSettingsFetch({
      models: [],
      profileCatalog: [
        {
          id: "kimi_coding",
          provider: "openai",
          applicable: true,
          built_in: true,
          has_api_key: false,
          sample_base_url: "https://api.kimi.com/coding/v1",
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
              normalization: {
                removed_fields: ["temperature", "thinking"],
              },
              fallback_retries: [
                { reason: "rename_max_tokens" },
                { reason: "combined_compatibility_fallback" },
              ],
            },
          ],
        },
        {
          id: "qwen",
          provider: "openai",
          applicable: true,
          built_in: true,
          has_api_key: false,
          upstreams: [
            {
              model: "qwen-plus",
              profile: "qwen",
              profile_display_name: "Alibaba Cloud Qwen / DashScope",
              compat_score: 90,
              normalization_hints: ["retry_max_tokens_as_completion_tokens"],
              normalization: { removed_fields: [] },
              fallback_retries: [{ reason: "rename_max_tokens" }],
            },
          ],
        },
      ],
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    expect(screen.queryByText(/Echo Mix/)).not.toBeInTheDocument();
    expect(screen.queryByText("OpenAI 兼容配置矩阵")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "网关与兼容诊断" }));
    expect(await screen.findByDisplayValue("同源代理")).toBeInTheDocument();
    expect(await screen.findByText("OpenAI 兼容配置矩阵")).toBeVisible();
    expect(await screen.findByText("2 个配置")).toBeInTheDocument();
    expect(await screen.findByText(/无需配置 API Key/)).toBeInTheDocument();
    expect(await screen.findByText("Kimi Coding")).toBeInTheDocument();
    expect(await screen.findByText("kimi-k2.7-code")).toBeInTheDocument();
    expect(
      await screen.findByText(/drop_sampling_parameters/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Alibaba Cloud Qwen / DashScope"),
    ).toBeInTheDocument();
    expect(await screen.findByText("qwen-plus")).toBeInTheDocument();
    expect(
      (await screen.findAllByText(/rename_max_tokens/)).length,
    ).toBeGreaterThan(0);
    expect(await screen.findByText("兼容分 82")).toBeInTheDocument();
    expect(await screen.findByText("2 次回退")).toBeInTheDocument();
    expect((await screen.findAllByText(/归一化：/)).length).toBeGreaterThan(1);
    expect(await screen.findByText(/移除：/)).toBeInTheDocument();
    expect((await screen.findAllByText(/重试：/)).length).toBeGreaterThan(1);
  });

  it("renders a clean single-model entry without redundant slot chrome", async () => {
    mockModelSettingsFetch({
      models: [
        {
          id: "single",
          name: "single",
          display_name: "Single",
          models: ["gpt-4o-mini"],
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
      expect(screen.getByText("Single")).toBeInTheDocument();
    });

    expect(screen.getByText("gpt-4o-mini")).toBeInTheDocument();
    expect(screen.queryByText("1 个模型")).not.toBeInTheDocument();
    expect(screen.queryByText("默认 · 高性能")).not.toBeInTheDocument();
  });

  it("deletes a custom model after confirmation and refreshes the list", async () => {
    const user = userEvent.setup();
    let models: unknown[] = [
      {
        id: "disposable",
        name: "disposable",
        display_name: "Disposable",
        models: ["gpt-4o-mini"],
        provider: "openai",
        base_url: "https://api.openai.com/v1",
        has_api_key: true,
        supports_thinking: false,
        supports_vision: false,
      },
    ];
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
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
        if (
          url.includes("/api/config/custom-models/disposable") &&
          init?.method === "DELETE"
        ) {
          models = [];
          return jsonOk({ ok: true, removed: true });
        }
        if (url.includes("/api/config/custom-models")) {
          return jsonOk({ models });
        }
        return jsonOk({ default: "", models: [] });
      },
    );

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await waitFor(() => {
      expect(screen.getByText("Disposable")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "删除: Disposable" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const url = typeof input === "string" ? input : input.toString();
          return (
            url.includes("/api/config/custom-models/disposable") &&
            (init as RequestInit | undefined)?.method === "DELETE"
          );
        }),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByText("Disposable")).not.toBeInTheDocument();
    });
  });

  it("deletes by stable id when the display name and alias differ", async () => {
    const user = userEvent.setup();
    let models: unknown[] = [
      {
        id: "kimi-k3",
        name: "Kimi K3",
        display_name: "Kimi K3 (火山 Agent Plan)",
        models: ["kimi-k3-upstream"],
        provider: "openai",
        base_url: "https://ark.example.test/v1",
        has_api_key: true,
      },
    ];
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/config/custom-models/compat-diagnostics")) {
          return jsonOk({ diagnostics: [] });
        }
        if (url.includes("/api/config/openai-compat-profiles")) {
          return jsonOk({ diagnostics: [] });
        }
        if (
          url.includes("/api/config/custom-models/kimi-k3") &&
          init?.method === "DELETE"
        ) {
          models = [];
          return jsonOk({ ok: true, removed: true });
        }
        if (url.includes("/api/config/custom-models")) {
          return jsonOk({ models });
        }
        return jsonOk({ default: "", models: [] });
      },
    );

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await screen.findByText("Kimi K3 (火山 Agent Plan)");
    await user.click(
      screen.getByRole("button", {
        name: "删除: Kimi K3 (火山 Agent Plan)",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "删除模型" });
    expect(
      within(dialog).getByText("模型“Kimi K3 (火山 Agent Plan)”将被永久删除。"),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input, init]) => {
          const url = typeof input === "string" ? input : input.toString();
          return (
            url.endsWith("/api/config/custom-models/kimi-k3") &&
            (init as RequestInit | undefined)?.method === "DELETE"
          );
        }),
      ).toBe(true);
      expect(
        screen.queryByText("Kimi K3 (火山 Agent Plan)"),
      ).not.toBeInTheDocument();
    });
  });

  it("keeps a failed deletion recoverable and leaves the model visible", async () => {
    const user = userEvent.setup();
    const models = [
      {
        id: "protected",
        name: "protected",
        display_name: "Protected",
        models: ["protected-model"],
        provider: "openai",
        base_url: "https://api.example.test/v1",
        has_api_key: true,
      },
    ];
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/config/custom-models/compat-diagnostics")) {
          return jsonOk({ diagnostics: [] });
        }
        if (url.includes("/api/config/openai-compat-profiles")) {
          return jsonOk({ diagnostics: [] });
        }
        if (
          url.includes("/api/config/custom-models/protected") &&
          init?.method === "DELETE"
        ) {
          return {
            ok: false,
            status: 409,
            json: async () => ({ detail: "模型正在使用，请稍后重试" }),
          };
        }
        if (url.includes("/api/config/custom-models")) {
          return jsonOk({ models });
        }
        return jsonOk({ default: "", models: [] });
      },
    );

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    await screen.findByText("Protected");
    await user.click(screen.getByRole("button", { name: "删除: Protected" }));
    const dialog = await screen.findByRole("dialog", { name: "删除模型" });
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "删除" }),
      ).toBeEnabled(),
    );
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("Protected")).toBeInTheDocument();
  });

  it("switches the default and clears stale thread overrides when the default is a concrete model id", async () => {
    const user = userEvent.setup();
    saveLocalSettings({
      ...getLocalSettings(),
      context: {
        ...getLocalSettings().context,
        model_name: "gpt-4o-mini",
      },
    });
    saveThreadModelName("legacy-thread", "gpt-4o-mini");
    let models: unknown[] = [
      {
        id: "disposable",
        name: "disposable",
        display_name: "Disposable",
        models: ["gpt-4o-mini"],
        provider: "openai",
        base_url: "https://api.openai.com/v1",
        has_api_key: true,
      },
      {
        id: "backup",
        name: "backup",
        display_name: "Backup",
        models: ["gpt-4.1-mini"],
        provider: "openai",
        base_url: "https://api.openai.com/v1",
        has_api_key: true,
      },
    ];
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/config/custom-models/compat-diagnostics")) {
          return jsonOk({ diagnostics: [] });
        }
        if (url.includes("/api/config/openai-compat-profiles")) {
          return jsonOk({ diagnostics: [] });
        }
        if (
          url.includes("/api/config/custom-models/disposable") &&
          init?.method === "DELETE"
        ) {
          models = models.filter(
            (model) => (model as { name?: string }).name !== "disposable",
          );
          return jsonOk({ ok: true, removed: true });
        }
        if (url.includes("/api/config/custom-models")) {
          return jsonOk({ models });
        }
        return jsonOk({ default: "", models: [] });
      },
    );

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    expect((await screen.findAllByText("Disposable")).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText("系统默认")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "删除: Disposable" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        "这是当前默认模型。删除后将自动切换到“Backup”。",
      ),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "删除" }));

    await waitFor(() => {
      expect(getLocalSettings().context.model_name).toBe("gpt-4.1-mini");
      expect(getThreadModelName("legacy-thread")).toBeUndefined();
      expect(screen.queryByText("Disposable")).not.toBeInTheDocument();
    });
  });

  it("distinguishes a load failure from an empty list and retries in place", async () => {
    const user = userEvent.setup();
    let listCalls = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/config/custom-models/compat-diagnostics")) {
        return jsonOk({ diagnostics: [] });
      }
      if (url.includes("/api/config/openai-compat-profiles")) {
        return jsonOk({ diagnostics: [] });
      }
      if (url.includes("/api/config/custom-models")) {
        listCalls += 1;
        if (listCalls === 1) {
          return {
            ok: false,
            status: 503,
            json: async () => ({ detail: "offline" }),
          };
        }
        return jsonOk({
          models:
            listCalls >= 2
              ? [
                  {
                    id: "recovered",
                    name: "recovered",
                    display_name: "Recovered model",
                    models: ["recovered-model"],
                  },
                ]
              : [],
        });
      }
      return jsonOk({ default: "", models: [] });
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });
    const errorState = await screen.findByRole("alert");
    expect(screen.queryByText("暂无自定义模型")).not.toBeInTheDocument();
    await user.click(
      within(errorState).getByRole("button", { name: "重新加载" }),
    );

    expect(await screen.findByText("Recovered model")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("ModelSettingsPage · add-model dialog · streamlined form", () => {
  it("keeps the quick flow to 3 fields for presets, shows Base URL for Custom, and supports fallback slots in Advanced", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await user.click(await screen.findByRole("button", { name: "添加模型" }));

    const dialog = await screen.findByRole("dialog", { name: "接入 API 模型" });
    expect(within(dialog).getByLabelText("模型列表 1")).toBeVisible();
    expect(
      within(dialog).getByText(/默认地址：https:\/\/api\.openai\.com\/v1/),
    ).toBeVisible();
    expect(within(dialog).queryByLabelText(/基础 URL/)).not.toBeInTheDocument();

    const apiKeyInput = within(dialog).getByPlaceholderText("请输入 API Key");
    expect(apiKeyInput).toHaveValue("");
    expect(apiKeyInput).toHaveAttribute("type", "password");
    expect(apiKeyInput).toHaveAttribute("autocomplete", "new-password");
    expect(apiKeyInput).toHaveAttribute("data-1p-ignore", "true");
    const providerSelect = within(dialog).getByLabelText(/提供方/, {
      selector: "select",
    });
    await waitFor(() => expect(providerSelect).toHaveFocus());

    await user.selectOptions(providerSelect, "custom");
    expect(within(dialog).getByLabelText(/基础 URL/)).toBeVisible();
    await user.selectOptions(providerSelect, "openai");
    expect(within(dialog).queryByLabelText(/基础 URL/)).not.toBeInTheDocument();

    expect(
      within(dialog).queryByPlaceholderText("例如：我的模型"),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).queryByRole("switch", { name: "思考" }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "显示 API Key" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "测试连接" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getAllByRole("button", { name: "取消" }),
    ).toHaveLength(1);
    const addForm = apiKeyInput.closest("form");
    expect(addForm).not.toBeNull();
    expect(
      within(addForm as HTMLFormElement).getByRole("status"),
    ).toHaveTextContent("尚未测试连接");

    await user.click(within(dialog).getByText("高级选项"));
    expect(within(dialog).getByLabelText("基础 URL")).toBeVisible();
    expect(within(dialog).getByLabelText("自定义 HTTP 头（可选）")).toBeVisible();
    expect(within(dialog).getByPlaceholderText("例如：我的模型")).toHaveValue(
      "",
    );
    expect(
      within(dialog).getByRole("switch", { name: "思考" }),
    ).not.toBeChecked();
    expect(
      within(dialog).getByRole("switch", { name: "视觉" }),
    ).not.toBeChecked();

    await user.type(apiKeyInput, "draft-only-test-key");
    await user.type(
      within(dialog).getByPlaceholderText("例如：我的模型"),
      "My connection",
    );
    await user.click(within(dialog).getByText("高级选项"));
    await user.click(within(dialog).getByText("高级选项"));
    expect(apiKeyInput).toHaveValue("draft-only-test-key");
    expect(within(dialog).getByPlaceholderText("例如：我的模型")).toHaveValue(
      "My connection",
    );

    expect(
      within(dialog).getByRole("button", { name: /添加模型 ID/ }),
    ).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole("button", { name: /添加模型 ID/ }),
    );
    expect(
      within(dialog).getAllByRole("button", { name: "删除该模型 ID" }),
    ).toHaveLength(1);

    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(
        screen.queryByPlaceholderText("请输入 API Key"),
      ).not.toBeInTheDocument(),
    );
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => init?.method && init.method !== "GET",
      ),
    ).toBe(false);
  });
});

describe("ModelSettingsPage · local-model one-click import", () => {
  it("renders the scan button on the Accounts & local tab, runs the scan, and shows discovered services", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/config/local-models/scan")) {
        return jsonOk({
          services: [
            {
              provider: "openai",
              base_url: "http://127.0.0.1:11434/v1",
              probe_path: "/v1/models",
              models: ["qwen2.5:7b", "llama3.1:8b"],
              status: "ok",
            },
          ],
        });
      }
      return jsonOk({ default: "", models: [] });
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await user.click(await screen.findByRole("tab", { name: "账号与本地" }));
    expect(screen.getByText("本地模型")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "扫描本地服务" }));

    await waitFor(() => {
      expect(screen.getByText("http://127.0.0.1:11434/v1")).toBeInTheDocument();
    });
    const importButtons = screen.getAllByRole("button", { name: "一键导入" });
    expect(importButtons.length).toBe(1);
  });

  it("shows the empty-state hint when the scan returns no services", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/config/local-models/scan")) {
        return jsonOk({ services: [] });
      }
      return jsonOk({ default: "", models: [] });
    });

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    await user.click(await screen.findByRole("tab", { name: "账号与本地" }));
    await user.click(screen.getByRole("button", { name: "扫描本地服务" }));

    await waitFor(() => {
      expect(
        screen.getByText(/请先启动 Ollama \/ LM Studio/),
      ).toBeInTheDocument();
    });
  });
});
