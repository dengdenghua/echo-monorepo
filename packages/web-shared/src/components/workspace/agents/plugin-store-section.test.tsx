import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HubPluginInfo } from "@/core/plugins/types";
import { renderWithProviders } from "@/test/harness";

import { PluginStoreSection } from "./plugin-store-section";

const api = vi.hoisted(() => ({
  hubListPlugins: vi.fn(),
  hubChangeLifecycle: vi.fn(),
  hubGetPluginConfig: vi.fn(),
  hubUpdatePluginConfig: vi.fn(),
  hubTestEchoMedia: vi.fn(),
}));
vi.mock("@/core/plugins/api", () => api);

function plugin(overrides: Partial<HubPluginInfo> = {}): HubPluginInfo {
  return {
    id: "clip_studio",
    name: "AI 剪辑工坊",
    version: "0.7.0",
    description: "manifest description",
    author: "Echo",
    capabilities: [],
    loaded: false,
    installed: false,
    started: false,
    enabled: false,
    optional: true,
    dir: "",
    dependencies: [],
    state: "uninstalled",
    ...overrides,
  };
}

describe("PluginStoreSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists only on-demand plugins and installs one live", async () => {
    const user = userEvent.setup();
    let clip = plugin();
    api.hubListPlugins.mockImplementation(async () => [
      clip,
      plugin({
        id: "computer_control",
        name: "电脑控制",
        optional: false,
        installed: true,
        enabled: true,
        loaded: true,
      }),
    ]);
    api.hubChangeLifecycle.mockImplementation(async () => {
      clip = { ...clip, installed: true, enabled: true, loaded: true };
    });

    renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });

    const row = await screen.findByTestId("optional-plugin-clip_studio");
    expect(within(row).getByText("未安装")).toBeVisible();
    expect(
      screen.queryByTestId("optional-plugin-computer_control"),
    ).not.toBeInTheDocument();

    await user.click(
      within(row).getByRole("button", { name: "安装AI 剪辑工坊" }),
    );
    expect(api.hubChangeLifecycle).toHaveBeenCalledWith(
      "clip_studio",
      "install",
    );
    await waitFor(() =>
      expect(within(row).getByText("已安装 · v0.7.0")).toBeVisible(),
    );
  });

  it("uninstalls through the manage menu and keeps the row installable", async () => {
    const user = userEvent.setup();
    let github = plugin({
      id: "github",
      name: "github",
      version: "0.1.0",
      installed: true,
      enabled: true,
      loaded: true,
    });
    api.hubListPlugins.mockImplementation(async () => [github]);
    api.hubChangeLifecycle.mockImplementation(async () => {
      github = { ...github, installed: false, enabled: false, loaded: false };
    });

    renderWithProviders(<PluginStoreSection />, { locale: "en-US" });

    await user.click(
      await screen.findByRole("button", { name: "Manage GitHub" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Uninstall (keep data)" }),
    );
    expect(api.hubChangeLifecycle).toHaveBeenCalledWith("github", "uninstall");
    expect(
      await screen.findByRole("button", { name: "Install GitHub" }),
    ).toBeVisible();
  });

  it("renders nothing when the backend has no on-demand plugins", async () => {
    api.hubListPlugins.mockResolvedValue([
      plugin({ id: "computer_control", optional: false, installed: true }),
    ]);
    renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });
    await waitFor(() => expect(api.hubListPlugins).toHaveBeenCalled());
    expect(screen.queryByTestId("plugin-store")).not.toBeInTheDocument();
  });

  it("filters on-demand plugins by searchQuery and hides when none match", async () => {
    api.hubListPlugins.mockResolvedValue([
      plugin({ id: "clip_studio", name: "AI 剪辑工坊" }),
      plugin({ id: "github", name: "github" }),
    ]);

    const { rerender } = renderWithProviders(
      <PluginStoreSection searchQuery="剪辑" />,
      { locale: "zh-CN" },
    );

    expect(
      await screen.findByTestId("optional-plugin-clip_studio"),
    ).toBeVisible();
    expect(
      screen.queryByTestId("optional-plugin-github"),
    ).not.toBeInTheDocument();

    rerender(<PluginStoreSection searchQuery="nomatch-plugin-xyz" />);
    await waitFor(() =>
      expect(screen.queryByTestId("plugin-store")).not.toBeInTheDocument(),
    );
  });

  it("sorts installed plugins first, supports installedOnly, and opens the detail dialog", async () => {
    const user = userEvent.setup();
    api.hubListPlugins.mockResolvedValue([
      plugin({ id: "github", name: "GitHub", installed: false }),
      plugin({
        id: "clip_studio",
        name: "AI 剪辑工坊",
        installed: true,
        enabled: true,
        loaded: true,
        capabilities: [
          {
            type: "skill",
            name: "video-cut",
            description: "Cut multi-track videos",
          },
        ],
      }),
    ]);

    const view = renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });
    const rows = await screen.findAllByTestId(/^optional-plugin-/);
    expect(rows.map((el) => el.getAttribute("data-testid"))).toEqual([
      "optional-plugin-clip_studio",
      "optional-plugin-github",
    ]);

    await user.click(
      screen.getByRole("button", { name: "查看AI 剪辑工坊详情" }),
    );
    const dialog = await screen.findByTestId("hub-asset-detail-dialog");
    expect(within(dialog).getByText("video-cut")).toBeVisible();
    expect(within(dialog).getByText("Cut multi-track videos")).toBeVisible();
    await user.click(within(dialog).getAllByRole("button", { name: "关闭" })[0]!);
    view.unmount();

    renderWithProviders(<PluginStoreSection installedOnly />, {
      locale: "zh-CN",
    });
    expect(
      await screen.findByTestId("optional-plugin-clip_studio"),
    ).toBeVisible();
    expect(
      screen.queryByTestId("optional-plugin-github"),
    ).not.toBeInTheDocument();
  });

  it("excludes bundled application plugins such as knowledge_storage from the Plugins list by default", async () => {
    api.hubListPlugins.mockResolvedValue([
      plugin({
        id: "knowledge_storage",
        name: "知识库",
        display_name: "知识库",
        optional: true,
        installed: false,
      }),
      plugin({ id: "clip_studio", name: "AI 剪辑工坊", optional: true }),
    ]);

    renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });

    expect(
      await screen.findByTestId("optional-plugin-clip_studio"),
    ).toBeVisible();
    expect(
      screen.queryByTestId("optional-plugin-knowledge_storage"),
    ).not.toBeInTheDocument();
  });

  it("hides uninstalled retired plugins like project_wiki while keeping installed ones manageable", async () => {
    api.hubListPlugins.mockResolvedValueOnce([
      plugin({ id: "project_wiki", name: "project_wiki", optional: true, installed: false }),
      plugin({ id: "clip_studio", name: "AI 剪辑工坊", optional: true }),
    ]);

    const view = renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });
    expect(
      await screen.findByTestId("optional-plugin-clip_studio"),
    ).toBeVisible();
    expect(
      screen.queryByTestId("optional-plugin-project_wiki"),
    ).not.toBeInTheDocument();
    view.unmount();

    api.hubListPlugins.mockResolvedValueOnce([
      plugin({
        id: "project_wiki",
        name: "project_wiki",
        optional: true,
        installed: true,
        enabled: true,
        loaded: true,
      }),
    ]);
    renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });
    expect(
      await screen.findByTestId("optional-plugin-project_wiki"),
    ).toBeVisible();
  });

  it("renders echo_media plugin with inline image/video settings inside the detail dialog", async () => {
    const user = userEvent.setup();
    api.hubListPlugins.mockResolvedValue([
      plugin({
        id: "echo_media",
        name: "Echo 视觉创作",
        display_name: "Echo 视觉创作",
        version: "0.1.0",
        installed: true,
        enabled: true,
        loaded: true,
        capabilities: [
          {
            type: "skill",
            name: "generate_image",
            description: "文生图 / 图生图",
          },
          {
            type: "skill",
            name: "generate_video",
            description: "文生视频 / 图生视频（异步任务）",
          },
        ],
      }),
    ]);
    api.hubGetPluginConfig.mockResolvedValue({
      provider: "echo_gateway",
      base_url: "https://media.example.com/v1",
      image_model: "seedream-5",
      video_model: "seedance-1.5",
      api_key_configured: true,
      api_key_hint: "sk-…1234",
      image_available: true,
      video_available: true,
      detected_env_providers: [],
      oct_account: {
        linked: true,
        email: "creator@echo.ai",
        token_invalid: false,
        surplus_credits: 420,
      },
      presets: {
        echo_gateway: {
          image: ["doubao-seedream-5.0-lite", "agnes-image-2.5-flash"],
          video: ["doubao-seedance-1.5-pro"],
        },
      },
    });
    api.hubTestEchoMedia.mockResolvedValue({
      ok: true,
      status_code: 200,
      latency_ms: 42,
      models_found: 3,
      message: "连接成功",
    });
    api.hubUpdatePluginConfig.mockResolvedValue({ ok: true });

    renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });

    const row = await screen.findByTestId("optional-plugin-echo_media");
    expect(row).toHaveTextContent("Echo 视觉创作（生图 · 生视频）");

    await user.click(
      within(row).getByRole("button", {
        name: "查看Echo 视觉创作（生图 · 生视频）详情",
      }),
    );

    const dialog = await screen.findByTestId("hub-asset-detail-dialog");
    expect(
      await within(dialog).findByTestId("echo-media-plugin-config"),
    ).toBeVisible();
    expect(within(dialog).getByTestId("echo-media-oct-status")).toHaveTextContent(
      "creator@echo.ai",
    );
    expect(within(dialog).getByTestId("echo-media-oct-credits")).toHaveTextContent(
      "剩余积分：420",
    );
    expect(within(dialog).getByDisplayValue("seedream-5")).toBeVisible();

    await user.click(
      within(dialog).getByRole("button", { name: "agnes-image-2.5-flash" }),
    );
    expect(within(dialog).getByLabelText("默认生图模型")).toHaveValue(
      "agnes-image-2.5-flash",
    );

    await user.click(within(dialog).getByTestId("echo-media-test-button"));
    await waitFor(() =>
      expect(api.hubTestEchoMedia).toHaveBeenCalledWith({
        provider: "echo_gateway",
        base_url: "https://media.example.com/v1",
        image_model: "agnes-image-2.5-flash",
        video_model: "seedance-1.5",
      }),
    );
    expect(
      await within(dialog).findByTestId("echo-media-test-result"),
    ).toHaveTextContent("42ms");
    expect(within(dialog).getByTestId("echo-media-test-result")).toHaveTextContent(
      "3 个可用模型",
    );

    await user.clear(within(dialog).getByLabelText("默认生图模型"));
    await user.type(within(dialog).getByLabelText("默认生图模型"), "seedream-pro");
    await user.click(within(dialog).getByRole("button", { name: "保存媒体配置" }));

    await waitFor(() =>
      expect(api.hubUpdatePluginConfig).toHaveBeenCalledWith("echo_media", {
        provider: "echo_gateway",
        base_url: "https://media.example.com/v1",
        image_model: "seedream-pro",
        video_model: "seedance-1.5",
      }),
    );
  });

  it("prioritizes echo_media ahead of other uninstalled optional plugins", async () => {
    api.hubListPlugins.mockResolvedValueOnce([
      plugin({ id: "clip_studio", name: "AI 剪辑工坊", optional: true, installed: false }),
      plugin({ id: "github", name: "github", optional: true, installed: false }),
      plugin({
        id: "echo_media",
        name: "Echo 视觉创作",
        display_name: "Echo 视觉创作",
        optional: true,
        installed: false,
      }),
    ]);

    renderWithProviders(<PluginStoreSection />, { locale: "zh-CN" });

    const store = await screen.findByTestId("plugin-store");
    const rows = within(store).getAllByTestId(/^optional-plugin-/);
    expect(rows.map((el) => el.getAttribute("data-testid"))).toEqual([
      "optional-plugin-echo_media",
      "optional-plugin-clip_studio",
      "optional-plugin-github",
    ]);
  });

  it("auto-opens detail dialog when initialInspectPluginId matches and notifies on dismiss", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    api.hubListPlugins.mockResolvedValueOnce([
      plugin({
        id: "echo_media",
        name: "echo_media",
        display_name: "Echo 视觉创作",
        optional: true,
        installed: false,
      }),
    ]);

    renderWithProviders(
      <PluginStoreSection
        initialInspectPluginId="echo_media"
        onDismissInitialPlugin={onDismiss}
      />,
      { locale: "zh-CN" },
    );

    const dialog = await screen.findByTestId("hub-asset-detail-dialog");
    expect(within(dialog).getByText("Echo 视觉创作（生图 · 生视频）")).toBeVisible();

    await user.click(within(dialog).getAllByRole("button", { name: "关闭" })[0]!);
    await waitFor(() =>
      expect(
        screen.queryByTestId("hub-asset-detail-dialog"),
      ).not.toBeInTheDocument(),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
