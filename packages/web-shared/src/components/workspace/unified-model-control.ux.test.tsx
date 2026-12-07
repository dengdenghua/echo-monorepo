import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { useState } from "react";

import type * as RequestModule from "@/core/api/request";
import type * as CoderApiModule from "@/core/coder/api";
import type * as EnginesApiModule from "@/core/engines/api";
import { consumeModelSetup } from "@/core/models/setup";
import { renderWithProviders } from "@/test/harness";

import { CodexContextBudget } from "./codex-context-budget";
import { UnifiedModelControl } from "./unified-model-control";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  antigravityModels: vi.fn(),
  account: vi.fn(),
  profile: vi.fn(),
  models: vi.fn(),
  save: vi.fn(),
  engines: vi.fn(),
  engineAction: vi.fn(),
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: null, isLoading: false }),
}));

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof RequestModule>()),
  apiGet: api.get,
}));

vi.mock("@/core/agents/antigravity-status", () => ({
  fetchAntigravityModels: api.antigravityModels,
}));

vi.mock("@/core/coder/api", async (original) => ({
  ...(await original<typeof CoderApiModule>()),
  getCoderAccount: api.account,
  getCoderModelProfile: api.profile,
  getCoderModels: api.models,
  updateCoderModelProfile: api.save,
}));

vi.mock("@/core/engines/api", async (original) => ({
  ...(await original<typeof EnginesApiModule>()),
  useEngines: () => ({ data: api.engines() }),
  useEngineAction: () => ({ mutate: api.engineAction, isPending: false }),
}));

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  api.get.mockResolvedValue({
    models: ["hy4std"],
    controls: { effort: true, autocompact: true },
    model_capabilities: {
      hy4std: {
        context_window: 960000,
        reasoning_efforts: ["low", "medium", "high"],
        default_reasoning_effort: "high",
      },
    },
  });
  api.antigravityModels.mockResolvedValue({
    models: ["gemini-4-neon", "gemini-3.8-flash"],
    controls: { effort: true, autocompact: false },
    model_capabilities: {
      "gemini-4-neon": {
        display_name: "Gemini 4 Neon",
        context_window: 512000,
        context_source: "engine_input",
        reasoning_efforts: ["low", "medium", "high", "xhigh"],
        default_reasoning_effort: "medium",
      },
    },
  });
  api.account.mockResolvedValue({ account: { type: "chatgpt" } });
  api.profile.mockResolvedValue({
    source: "codex_account",
    selected_model: "gpt-test",
    effective_model: "gpt-test",
    reasoning_effort: "medium",
  });
  api.models.mockResolvedValue({
    models: [
      {
        id: "gpt-test",
        display_name: "GPT test",
        context_window: 400000,
        reasoning_efforts: ["medium", "high"],
        default_reasoning_effort: "medium",
      },
    ],
  });
  api.save.mockResolvedValue({
    source: "codex_account",
    selected_model: "gpt-test",
    effective_model: "gpt-test",
  });
  api.engines.mockReturnValue({ engines: [] });
});

it("shows engine label, free styling, unready dot, and 1-click inline effort cycling on the trigger", async () => {
  const onEffortChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      engine="echo"
      engineReady={false}
      value="hy4-free"
      reasoningEffort="medium"
      onReasoningEffortChange={onEffortChange}
      models={[
        {
          name: "hy4-free",
          display_name: "hy4-free",
          entry_id: "hy4-free",
          is_free: true,
          reasoning_efforts: ["low", "medium", "high"],
        },
      ]}
      onEngineChange={vi.fn()}
    />,
    { locale: "zh-CN" },
  );

  const trigger = screen.getByTestId("unified-model-trigger");
  expect(trigger).toHaveTextContent("Echo");
  expect(trigger).toHaveTextContent("hy4-free");
  expect(screen.getByTestId("unified-engine-unready-dot")).toBeInTheDocument();
  expect(within(trigger).getByText("hy4-free")).toHaveClass("text-core");

  const effortBtn = screen.getByTestId("unified-effort-quick-toggle");
  expect(effortBtn).toHaveTextContent("中");
  await user.click(effortBtn);
  expect(onEffortChange).toHaveBeenCalledWith("high");
  expect(screen.queryByTestId("model-picker-menu")).toBeNull();
});

it("keeps exact accessible names on engine tabs while hiding All/全部", async () => {
  const user = userEvent.setup();
  renderWithProviders(
    <UnifiedModelControl engine="echo" models={[]} onEngineChange={vi.fn()} />,
    { locale: "zh-CN" },
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  for (const name of ["CodeBuddy", "AGY", "DSH", "ACP", "Codex"]) {
    expect(
      screen.getByRole("button", { name, exact: true }),
    ).toBeInTheDocument();
  }
  expect(screen.queryByRole("button", { name: "OpenCode", exact: true })).toBeNull();
  expect(screen.queryByRole("button", { name: "Echo", exact: true })).toBeNull();
  expect(screen.queryByRole("button", { name: "Gemini", exact: true })).toBeNull();
  expect(screen.queryByRole("button", { name: /^(All|全部)$/ })).toBeNull();
});

it("searches models across all engines and selects top match with Enter", async () => {
  const onEngineChange = vi.fn();
  const onChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      engine="echo"
      models={[{ name: "echo-custom", display_name: "Echo Custom" }]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
    { locale: "zh-CN" },
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  const search = await screen.findByRole("searchbox");
  await user.type(search, "4-neon");

  const agyRow = await screen.findByRole("button", {
    name: "Gemini 4 Neon",
    exact: true,
  });
  expect(agyRow).toHaveTextContent("AGY");

  await user.keyboard("{Enter}");
  await waitFor(() =>
    expect(onEngineChange).toHaveBeenCalledWith("antigravity"),
  );
  expect(onChange).toHaveBeenCalledWith("antigravity/gemini-4-neon");
});

it("shows Codex signed-out trigger, decluttered empty state, preserved Recent models, and deep-link CTA", async () => {
  const user = userEvent.setup();
  const { unmount } = renderWithProviders(
    <UnifiedModelControl
      engine="echo"
      models={[]}
      onEngineChange={vi.fn()}
      onChange={vi.fn()}
    />,
    { locale: "zh-CN" },
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "AGY", exact: true }));
  await user.click(await screen.findByText("Gemini 4 Neon"));
  unmount();

  api.account.mockResolvedValue({ account: null });
  api.profile.mockResolvedValue({
    source: "codex_account",
    selected_model: null,
    effective_model: null,
  });
  api.models.mockResolvedValue({ models: [] });

  renderWithProviders(
    <UnifiedModelControl
      engine="codex"
      value="codebuddy/hy4flash-free"
      models={[]}
      onEngineChange={vi.fn()}
      onChange={vi.fn()}
    />,
    { locale: "zh-CN" },
  );

  const trigger = screen.getByTestId("unified-model-trigger");
  await waitFor(() => expect(trigger).toHaveTextContent("未登录"));
  expect(trigger).toHaveTextContent("Codex");
  expect(trigger).not.toHaveTextContent("hy4flash-free");
  expect(screen.getByTestId("unified-engine-unready-dot")).toBeInTheDocument();

  await user.click(trigger);
  expect(
    await screen.findByText(
      /Codex 尚未连接账号，登录 ChatGPT 或配置 API Key 后即可使用/,
    ),
  ).toBeInTheDocument();

  const connectBtn = screen.getByRole("button", { name: "前往连接 / 登录" });
  expect(connectBtn).toHaveClass("bg-primary");
  expect(screen.queryByRole("radiogroup", { name: "自动压缩预算" })).toBeNull();
  expect(screen.queryByRole("button", { name: "管理模型与账号" })).toBeNull();
  expect(screen.getByText("最近使用")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Gemini 4 Neon/ }),
  ).toBeInTheDocument();

  const receivedDetails: unknown[] = [];
  const listener = (event: Event) => {
    if (event instanceof CustomEvent) receivedDetails.push(event.detail);
  };
  window.addEventListener("echo:open-settings", listener);
  try {
    await user.click(connectBtn);
  } finally {
    window.removeEventListener("echo:open-settings", listener);
  }
  expect(receivedDetails).toContainEqual({ tab: "models" });
  expect(consumeModelSetup()).toBe("codex");
});

it("renders an inline clickable update bar when the active engine has an update", async () => {
  const user = userEvent.setup();
  api.account.mockResolvedValue({ account: null });
  api.profile.mockResolvedValue({
    source: "codex_account",
    selected_model: null,
    effective_model: null,
  });
  api.models.mockResolvedValue({ models: [] });
  api.engines.mockReturnValue({
    engines: [
      {
        id: "codex",
        installed: true,
        state: "ready",
        update_available: true,
        latest_version: "0.172.0",
      },
    ],
  });

  renderWithProviders(
    <UnifiedModelControl engine="codex" models={[]} onEngineChange={vi.fn()} />,
    { locale: "zh-CN" },
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByText("有新版本 v0.172.0")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "立即更新" }));
  expect(api.engineAction).toHaveBeenCalledWith(
    { id: "codex", action: "update" },
    expect.any(Object),
  );
});

it("persists recent cross-engine selections without duplicating rows", async () => {
  const user = userEvent.setup();
  function Harness() {
    const [engine, setEngine] = useState<
      "echo" | "codex" | "opencode" | "codebuddy" | "antigravity"
    >("codebuddy");
    const [value, setValue] = useState("codebuddy/hy4std");
    return (
      <UnifiedModelControl
        engine={engine}
        value={value}
        models={[]}
        onEngineChange={setEngine}
        onChange={setValue}
      />
    );
  }

  renderWithProviders(<Harness />, { locale: "zh-CN" });

  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "AGY", exact: true }));
  await user.click(await screen.findByText("Gemini 4 Neon"));

  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(
    screen.getByRole("button", { name: "CodeBuddy", exact: true }),
  );
  await user.click(await screen.findByText("hy4std"));

  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "AGY", exact: true }));
  expect(await screen.findByText("最近使用")).toBeInTheDocument();
  expect(screen.getAllByText("hy4std")).toHaveLength(1);
});

it("renders 1-click install CTA for uninstalled engines and connect/refresh CTAs for unconfigured tabs", async () => {
  api.engines.mockReturnValue({
    engines: [
      {
        id: "antigravity",
        supported: true,
        state: "not_installed",
        download_size: 42_000_000,
      },
    ],
  });
  api.antigravityModels.mockResolvedValue({ models: [] });

  const openedSettings = vi.fn();
  window.addEventListener("echo:open-settings", openedSettings);
  try {
    const user = userEvent.setup();
    renderWithProviders(
      <UnifiedModelControl engine="echo" models={[]} onEngineChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    await user.click(screen.getByTestId("unified-model-trigger"));
    await user.click(
      screen.getByRole("button", { name: "AGY", exact: true }),
    );

    const installBtn = await screen.findByRole("button", {
      name: /一键安装（约 42 MB）/,
    });
    await user.click(installBtn);
    expect(api.engineAction).toHaveBeenCalledWith(
      { id: "antigravity", action: "install" },
      expect.any(Object),
    );

    const refreshBtn = screen.getByRole("button", { name: "刷新状态" });
    await user.click(refreshBtn);
    expect(api.antigravityModels).toHaveBeenCalled();

    const connectBtn = screen.getByRole("button", { name: "前往连接 / 登录" });
    await user.click(connectBtn);
    expect(openedSettings).toHaveBeenCalled();
  } finally {
    window.removeEventListener("echo:open-settings", openedSettings);
  }
});

it("renders segmented radiogroup for CodexContextBudget without raw select in both locales", async () => {
  const user = userEvent.setup();
  const view = renderWithProviders(<CodexContextBudget model="gpt-test" />, {
    locale: "zh-CN",
  });

  expect(document.querySelector("select")).toBeNull();
  const groupZh = screen.getByRole("radiogroup", { name: "自动压缩预算" });
  await user.click(within(groupZh).getByRole("radio", { name: "300K" }));
  expect(within(groupZh).getByRole("radio", { name: "300K" })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  view.unmount();
  renderWithProviders(<CodexContextBudget model="gpt-test" />, {
    locale: "en-US",
  });
  expect(
    screen.getByRole("radiogroup", { name: "Auto-compact budget" }),
  ).toBeInTheDocument();
});

it("navigates to HUB applications when clicking the ACP empty-state CTA without opening Settings", async () => {
  api.get.mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp/status") {
      return {
        available: false,
        reason: "no custom acp engines configured",
        engines: [],
        models: [],
        model_capabilities: {},
        ready_count: 0,
        total_count: 0,
      };
    }
    return { models: [], controls: { effort: false, autocompact: false }, model_capabilities: {} };
  });

  const openedSettings = vi.fn();
  window.addEventListener("echo:open-settings", openedSettings);
  try {
    const user = userEvent.setup();
    renderWithProviders(
      <UnifiedModelControl engine="acp" models={[]} onEngineChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    await user.click(screen.getByTestId("unified-model-trigger"));
    await user.click(screen.getByRole("button", { name: "ACP", exact: true }));

    const hubBtn = await screen.findByRole("button", { name: "前往 HUB 配置" });
    await user.click(hubBtn);

    expect(window.location.hash).toBe(
      "#/workspace/agents?surface=chat&tab=applications",
    );
    expect(openedSettings).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("echo:open-settings", openedSettings);
    window.location.hash = "";
  }
});

it("hides uninstalled secondary engine tabs when they expose no models", async () => {
  api.get.mockImplementation(async (path: string) => {
    if (path === "/api/config/dsh/models" || path === "/api/engines/acp/status") {
      return {
        available: false,
        engines: [],
        models: [],
        controls: { effort: false, autocompact: false },
        model_capabilities: {},
      };
    }
    return {
      models: ["hy4std"],
      controls: { effort: true, autocompact: true },
      model_capabilities: {},
    };
  });

  const user = userEvent.setup();
  renderWithProviders(
    <UnifiedModelControl engine="echo" models={[]} onEngineChange={vi.fn()} />,
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  for (const name of ["CodeBuddy", "AGY", "Codex"]) {
    expect(screen.getByRole("button", { name, exact: true })).toBeInTheDocument();
  }
  for (const hidden of ["DSH", "ACP", "OpenCode"]) {
    expect(screen.queryByRole("button", { name: hidden, exact: true })).toBeNull();
  }
});
