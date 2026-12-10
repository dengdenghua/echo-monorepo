import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { UnifiedModelControl } from "./unified-model-control";
import { useState } from "react";
import { routeNativeModels, routedModel } from "./unified-model-catalog";
import type * as RequestModule from "@/core/api/request";
import type * as CoderApiModule from "@/core/coder/api";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  antigravityModels: vi.fn(),
  dshModels: vi.fn(),
  account: vi.fn(),
  profile: vi.fn(),
  models: vi.fn(),
  save: vi.fn(),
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
vi.mock("@/core/agents/dsh-status", () => ({
  fetchDshModels: api.dshModels,
}));
vi.mock("@/core/coder/api", async (original) => ({
  ...(await original<typeof CoderApiModule>()),
  getCoderAccount: api.account,
  getCoderModelProfile: api.profile,
  getCoderModels: api.models,
  updateCoderModelProfile: api.save,
}));
beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ models: ["hy3"] });
  api.antigravityModels.mockResolvedValue({
    models: ["gemini-4-neon", "gemini-4-carbon"],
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
  api.dshModels.mockResolvedValue({
    models: ["deepseek-chat", "deepseek-reasoner"],
    controls: { effort: true, autocompact: false },
    model_capabilities: {
      "deepseek-reasoner": {
        display_name: "DeepSeek Reasoner",
        context_window: 128000,
        context_source: "engine_input",
        reasoning_efforts: ["low", "medium", "high"],
        default_reasoning_effort: "medium",
      },
    },
  });
  api.account.mockResolvedValue({ account: { type: "chatgpt" } });
  api.profile.mockResolvedValue({
    source: "codex_account",
    selected_model: "gpt-test",
    effective_model: "gpt-test",
  });
  api.models.mockResolvedValue({
    models: [
      { id: "gpt-test", display_name: "GPT test", reasoning_efforts: [] },
    ],
  });
  api.save.mockResolvedValue({
    source: "codex_account",
    selected_model: "gpt-test",
    effective_model: "gpt-test",
  });
});

it("routes the same upstream ID by its source and preserves endpoint identities", () => {
  const native = routeNativeModels([
    { name: "same", entry_id: "mine", selection_id: "mine::1m" },
    { name: "same", entry_id: "opencode-zen" },
  ]);
  const official = routedModel(
    "codebuddy",
    "codebuddy/same",
    { name: "same" },
    "CodeBuddy",
  );
  expect(native.map((row) => [row.executionEngine, row.wireModel])).toEqual([
    ["echo", "mine::1m"],
    ["opencode", "opencode-zen"],
  ]);
  expect(
    new Set([...native, official].map((row) => row.selection_id)).size,
  ).toBe(3);
});

it("selects an official model and binds CodeBuddy without touching the Codex profile", async () => {
  const onEngineChange = vi.fn(),
    onChange = vi.fn();
  const user = userEvent.setup();
  renderWithProviders(
    <UnifiedModelControl
      engine="echo"
      models={[]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
  );
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(screen.queryByRole("button", { name: /^(All|全部)$/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Echo", exact: true })).toBeNull();
  for (const name of ["CodeBuddy", "AGY", "DSH", "ACP", "Codex"]) {
    expect(screen.getByRole("button", { name, exact: true })).toBeInTheDocument();
  }
  expect(screen.queryByRole("button", { name: "OpenCode", exact: true })).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "CodeBuddy", exact: true }),
  );
  await user.click(await screen.findByText("hy3"));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith("codebuddy/hy3"));
  expect(onEngineChange).toHaveBeenCalledWith("codebuddy");
  expect(api.save).not.toHaveBeenCalled();
});

it("publishes a Codex switch only after its server profile is saved", async () => {
  const onEngineChange = vi.fn(),
    onChange = vi.fn();
  const user = userEvent.setup();
  api.save.mockRejectedValueOnce(new Error("save failed"));
  renderWithProviders(
    <UnifiedModelControl
      engine="codebuddy"
      value="codebuddy/hy3"
      models={[]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
  );
  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "Codex", exact: true }));
  await user.click(await screen.findByText("GPT test"));
  await waitFor(() =>
    expect(api.save).toHaveBeenCalledWith({
      source: "codex_account",
      model: "gpt-test",
    }),
  );
  expect(onEngineChange).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "Codex", exact: true }));
  await user.click(await screen.findByText("GPT test"));
  await waitFor(() => expect(onEngineChange).toHaveBeenCalledWith("codex"));
  expect(onChange).toHaveBeenCalledWith("gpt-test");
});

it("describes an empty official catalog without calling it a custom-model list", async () => {
  api.get.mockResolvedValue({ models: [] });
  const user = userEvent.setup();
  renderWithProviders(
    <UnifiedModelControl engine="echo" models={[]} onEngineChange={vi.fn()} />,
  );
  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(
    screen.getByRole("button", { name: "CodeBuddy", exact: true }),
  );
  expect(
    await screen.findByText(
      /Could not load CodeBuddy official models|未能读取 CodeBuddy 官方模型/,
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/No custom models|没有自定义模型/),
  ).not.toBeInTheDocument();
});

it("keeps the Codex empty state in loading until its catalog arrives", async () => {
  api.models.mockReturnValue(new Promise(() => {}));
  const user = userEvent.setup();
  renderWithProviders(<UnifiedModelControl engine="codex" models={[]} onEngineChange={vi.fn()} />);
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByText(/Loading models|正在读取模型/)).toBeInTheDocument();
  expect(screen.queryByText(/No models available|暂无可选模型/)).toBeNull();
});

it("does not leak another source's loading indicator into the current tab", async () => {
  api.get.mockReturnValue(new Promise(() => {}));
  const user = userEvent.setup();
  renderWithProviders(<UnifiedModelControl engine="codex" models={[]} onEngineChange={vi.fn()} />);
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByRole("button", {name:/^GPT test/})).toBeInTheDocument();
  expect(screen.queryByText(/Loading models|正在读取模型/)).toBeNull();
  await user.click(screen.getByRole("button", {name:"CodeBuddy", exact:true}));
  expect(screen.getAllByText(/Loading models|正在读取模型/)).toHaveLength(1);
});

it("keeps an unrelated source failure out of a usable Codex tab", async () => {
  api.get.mockRejectedValue(new Error("CodeBuddy unavailable"));
  const user = userEvent.setup();
  renderWithProviders(<UnifiedModelControl engine="codex" models={[]} onEngineChange={vi.fn()} />);
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByRole("button", {name:/^GPT test/})).toBeInTheDocument();
  expect(screen.queryByText(/Some model sources are unavailable|部分模型来源暂不可用/)).toBeNull();
  await user.click(screen.getByRole("button", {name:"CodeBuddy", exact:true}));
  expect(await screen.findByText(/Some model sources are unavailable|部分模型来源暂不可用/)).toBeInTheDocument();
});


it("saves CodeBuddy effort and compaction budget without writing the Codex profile", async () => {
  localStorage.clear();
  api.get.mockResolvedValue({ models: ["hy4std"], model_capabilities: {hy4std: {context_window: 960000, reasoning_efforts: ["high"]}}, controls: { effort: true, autocompact: true } });
  const user = userEvent.setup();
  renderWithProviders(<UnifiedModelControl engine="codebuddy" value="codebuddy/hy4std" models={[]} onEngineChange={vi.fn()} />, { locale: "zh-CN" });
  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(await screen.findByRole("radio", { name: "高", exact: true }));
  await user.click(
    within(screen.getByRole("radiogroup", { name: "自动压缩预算" })).getByRole(
      "radio",
      { name: "300K" },
    ),
  );
  const saved = JSON.parse(localStorage.getItem("echo:codebuddy-controls:local:codebuddy/hy4std")!);
  expect(saved).toEqual({ effort: "high", autocompact: 300000 });
  expect(api.save).not.toHaveBeenCalled();
});

it("matches model-specific context and efforts, clearing unsupported saved values across switches", async () => {
  localStorage.clear();
  localStorage.setItem("echo:codebuddy-controls:local:codebuddy/hy4std", JSON.stringify({effort:"max",autocompact:1000000}));
  api.get.mockResolvedValue({models:["hy4std","step-5-preview"], controls:{effort:true,autocompact:true}, model_capabilities:{
    hy4std:{context_window:960000,reasoning_efforts:["high"],default_reasoning_effort:"high"},
    "step-5-preview":{context_window:1000000,reasoning_efforts:["low","medium","high"]},
  }});
  function Harness() {
    const [model,setModel]=useState("codebuddy/hy4std");
    return <UnifiedModelControl engine="codebuddy" value={model} onChange={setModel} models={[]} onEngineChange={()=>{}} />;
  }
  const user=userEvent.setup();
  const view=renderWithProviders(<Harness/>,{locale:"zh-CN"});
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByText("960K（输入上限）")).toBeInTheDocument();
  expect(screen.queryByRole("radio",{name:"低",exact:true})).toBeNull();
  await waitFor(()=>expect(JSON.parse(localStorage.getItem("echo:codebuddy-controls:local:codebuddy/hy4std")!)).toEqual({effort:"high"}));
  await user.click(screen.getByText("step-5-preview"));
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByText("1M（输入上限）")).toBeInTheDocument();
  await user.click(screen.getByRole("radio",{name:"低",exact:true}));
  await user.click(screen.getByText("hy4std"));
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByText("960K（输入上限）")).toBeInTheDocument();
  expect(screen.queryByRole("radio",{name:"低",exact:true})).toBeNull();
  view.unmount();
  renderWithProviders(<Harness/>,{locale:"zh-CN"});
  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(await screen.findByRole("radio",{name:"高",exact:true})).toHaveAttribute("aria-checked","true");
});

it("selects Antigravity CLI models from the AGY tab and shows its empty copy when unavailable", async () => {
  const onEngineChange = vi.fn();
  const onChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      engine="echo"
      models={[]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
  );
  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "AGY", exact: true }));
  await user.click(await screen.findByText("Gemini 4 Neon"));
  await waitFor(() =>
    expect(onEngineChange).toHaveBeenCalledWith("antigravity"),
  );
  expect(onChange).toHaveBeenCalledWith("antigravity/gemini-4-neon");

  api.antigravityModels.mockResolvedValueOnce({ models: [] });
  const freshUser = userEvent.setup();
  renderWithProviders(
    <UnifiedModelControl
      engine="echo"
      models={[]}
      onEngineChange={vi.fn()}
    />,
  );
  const triggers = screen.getAllByTestId("unified-model-trigger");
  await freshUser.click(triggers[triggers.length - 1]!);
  const agyTabs = screen.getAllByRole("button", {
    name: "AGY",
    exact: true,
  });
  await freshUser.click(agyTabs[agyTabs.length - 1]!);
  expect(
    await screen.findByText(/Could not load Antigravity CLI \(agy\) models/),
  ).toBeInTheDocument();
});

it("selects DeepSeek Harness (DSH) models from the DSH tab and shows its empty copy when unavailable", async () => {
  const onEngineChange = vi.fn();
  const onChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      engine="echo"
      models={[]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
  );
  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "DSH", exact: true }));
  await user.click(await screen.findByText("DeepSeek Reasoner"));
  await waitFor(() => expect(onEngineChange).toHaveBeenCalledWith("dsh"));
  expect(onChange).toHaveBeenCalledWith("dsh/deepseek-reasoner");

  api.dshModels.mockResolvedValueOnce({ models: [] });
  const freshUser = userEvent.setup();
  renderWithProviders(
    <UnifiedModelControl
      engine="dsh"
      models={[]}
      onEngineChange={vi.fn()}
    />,
  );
  const triggers = screen.getAllByTestId("unified-model-trigger");
  await freshUser.click(triggers[triggers.length - 1]!);
  const dshTabs = screen.getAllByRole("button", { name: "DSH", exact: true });
  await freshUser.click(dshTabs[dshTabs.length - 1]!);
  expect(
    await screen.findByText(/Could not load DeepSeek Harness \(dsh\) models/),
  ).toBeInTheDocument();
});

it("routes custom ACP sub-models and reasoning efforts under the ACP tab", async () => {
  const { routeCustomAcpModels } = await import("./unified-model-catalog");
  const routed = routeCustomAcpModels(
    {
      models: ["claude-acp", "claude-acp:sonnet-4"],
      model_capabilities: {
        "claude-acp:sonnet-4": {
          display_name: "Claude ACP · sonnet-4",
          reasoning_efforts: ["low", "medium", "high"],
          supports_reasoning_effort: true,
        },
      },
    },
    "Custom ACP",
    "ACP Auto",
  );
  const sub = routed.find((item) => item.wireModel === "acp/claude-acp:sonnet-4");
  expect(sub).toBeDefined();
  expect(sub?.display_name).toBe("Claude ACP · sonnet-4");
  expect(sub?.reasoning_efforts).toEqual(["low", "medium", "high"]);
  expect(sub?.supports_reasoning_effort).toBe(true);
});

it("shows the Echo native engine tab in the composer picker when includeCustomTab is enabled", async () => {
  const onEngineChange = vi.fn();
  const onChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      includeCustomTab
      engine="codebuddy"
      models={[
        {
          name: "deepseek-chat",
          display_name: "DeepSeek Chat",
          entry_id: "deepseek-official",
        },
      ]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  const echoTab = screen.getByRole("button", { name: "Echo", exact: true });
  expect(echoTab.querySelector("svg circle")).toHaveAttribute("fill", "var(--echo-core)");

  await user.click(echoTab);
  await user.click(await screen.findByText("DeepSeek Chat"));
  expect(onEngineChange).toHaveBeenCalledWith("echo");
  expect(onChange).toHaveBeenCalledWith("deepseek-official");
});

it("keeps the Echo native tab selectable with includeCustomTab even when no custom models exist", async () => {
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      includeCustomTab
      engine="echo"
      models={[]}
      onEngineChange={vi.fn()}
    />,
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  expect(screen.getByRole("button", { name: "Echo", exact: true })).toBeInTheDocument();
});

it("offers Echo custom-key models inside Codex (follow_system) when ChatGPT is signed out", async () => {
  localStorage.clear();
  api.account.mockResolvedValue({ account: null });
  api.profile.mockResolvedValue({ source: "follow_system" });
  api.save.mockResolvedValue({
    source: "follow_system",
    selected_model: "deepseek-official",
    effective_model: "deepseek-official",
  });
  const onEngineChange = vi.fn();
  const onChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      includeCustomTab
      engine="echo"
      models={[
        {
          name: "deepseek-chat",
          display_name: "DeepSeek Chat",
          entry_id: "deepseek-official",
        },
      ]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "Codex", exact: true }));
  await user.click(await screen.findByText("DeepSeek Chat"));

  await waitFor(() =>
    expect(api.save).toHaveBeenCalledWith({
      source: "follow_system",
      model: "deepseek-official",
    }),
  );
  expect(onEngineChange).toHaveBeenCalledWith("codex");
  expect(onChange).toHaveBeenCalledWith("deepseek-official");
});

it("offers Echo custom-key models inside OpenCode when Zen/Go is absent", async () => {
  const onEngineChange = vi.fn();
  const onChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      includeCustomTab
      engine="echo"
      models={[
        {
          name: "gemini-4-carbon",
          display_name: "Gemini 4 Carbon",
          entry_id: "gemini-google",
        },
      ]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  await user.click(screen.getByRole("button", { name: "OpenCode", exact: true }));
  await user.click(await screen.findByText("Gemini 4 Carbon"));

  expect(onEngineChange).toHaveBeenCalledWith("opencode");
  expect(onChange).toHaveBeenCalledWith("gemini-google");
});

it("provides 1-click custom key switching or fallback setup CTA in empty external engine tabs", async () => {
  api.antigravityModels.mockResolvedValue({ models: [] });
  const onEngineChange = vi.fn();
  const onChange = vi.fn();
  const user = userEvent.setup();

  renderWithProviders(
    <UnifiedModelControl
      includeCustomTab
      engine="antigravity"
      models={[
        {
          name: "gemini-4-carbon",
          display_name: "Gemini 4 Carbon",
          entry_id: "gemini-google",
        },
      ]}
      onEngineChange={onEngineChange}
      onChange={onChange}
    />,
    { locale: "zh-CN" },
  );

  await user.click(screen.getByTestId("unified-model-trigger"));
  const quickSwitchBtn = await screen.findByRole("button", {
    name: /改用自定义 Key（Echo · Gemini 4 Carbon）/,
  });
  await user.click(quickSwitchBtn);
  await waitFor(() => expect(onEngineChange).toHaveBeenCalledWith("echo"));
  expect(onChange).toHaveBeenCalledWith("gemini-google");

  const openedSettings = vi.fn();
  window.addEventListener("echo:open-settings", openedSettings);
  try {
    const freshUser = userEvent.setup();
    renderWithProviders(
      <UnifiedModelControl
        includeCustomTab
        engine="antigravity"
        models={[]}
        onEngineChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );
    const triggers = screen.getAllByTestId("unified-model-trigger");
    await freshUser.click(triggers[triggers.length - 1]!);
    const fallbackBtn = await screen.findByRole("button", {
      name: "无会员？添加自定义 API Key",
    });
    await freshUser.click(fallbackBtn);
    expect(openedSettings).toHaveBeenCalled();
  } finally {
    window.removeEventListener("echo:open-settings", openedSettings);
  }
});
