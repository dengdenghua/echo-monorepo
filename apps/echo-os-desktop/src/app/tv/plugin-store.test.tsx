import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CapabilityInfo,
  CapabilityInstallPlan,
} from "@/core/agents/agent-world-api";
import type { HubPluginInfo } from "@/core/plugins/types";
import { renderWithProviders } from "@/test/harness";
import { TVPluginStore } from "./plugin-store";

const api = vi.hoisted(() => ({
  listPlugins: vi.fn(async (): Promise<HubPluginInfo[]> => []),
  changeLifecycle: vi.fn(async () => {}),
  getPluginConfig: vi.fn(async () => ({ retry: 2 })),
  updatePluginConfig: vi.fn(async () => ({ ok: true })),
  listCapabilities: vi.fn(async () => ({
    capabilities: [] as CapabilityInfo[],
    total: 0,
  })),
  getCapabilityInstallPlan: vi.fn(
    async (): Promise<CapabilityInstallPlan> => ({
      schema: "echo.capability_install_plan.v1",
      capability_id: "",
      kind: "connector",
      version: "1.0.0",
      host_api: null,
      permissions: [],
      auth_modes: [],
      dependencies: [],
      runtime_dependencies: [],
      changes: [],
      permission_review_required: false,
      can_install: true,
      blockers: [],
      plan_id: "plan-default",
    }),
  ),
  installCapability: vi.fn(async () => ({
    installed: true,
    enabled: true,
    permissions: [] as string[],
  })),
  uninstallCapability: vi.fn(async () => {}),
  setCapabilityEnabled: vi.fn(async () => {}),
  loadCapabilityIcon: vi.fn(async () => ""),
}));

vi.mock("@/core/plugins/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/plugins/api")>()),
  hubListPlugins: api.listPlugins,
  hubChangeLifecycle: api.changeLifecycle,
  hubGetPluginConfig: api.getPluginConfig,
  hubUpdatePluginConfig: api.updatePluginConfig,
}));

vi.mock("@/core/agents/agent-world-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/agents/agent-world-api")>()),
  listCapabilities: api.listCapabilities,
  getCapabilityInstallPlan: api.getCapabilityInstallPlan,
  installCapability: api.installCapability,
  uninstallCapability: api.uninstallCapability,
  setCapabilityEnabled: api.setCapabilityEnabled,
  loadCapabilityIcon: api.loadCapabilityIcon,
}));

function buildFixtureCapabilities(): CapabilityInfo[] {
  return [
    {
      id: "opencode-zen",
      name: "OpenCode",
      name_zh: "OpenCode",
      description: "Codex coding agent",
      description_zh: "AI 编程搭档",
      type: "plugin",
      auth_mode: "token",
      source: "codex_plugin",
      is_codex_marketplace: true,
      author: "WorkBuddy",
      mcp_servers: [],
      skill_count: 1,
      examples_zh: ["用 OpenCode 排查构建报错"],
      installed: false,
      enabled: false,
      featured: true,
      version: "1.0.0",
    },
    {
      id: "browser",
      name: "Browser",
      name_zh: "Browser",
      description: "Control the in-app browser",
      description_zh: "控制内嵌浏览器",
      type: "plugin",
      auth_mode: "none",
      source: "codex_plugin",
      author: "OpenAI",
      mcp_servers: [],
      skill_count: 2,
      installed: false,
      enabled: false,
      featured: true,
      version: "1.0.0",
    },
    {
      id: "feishu",
      name: "Feishu",
      name_zh: "飞书",
      description: "Feishu docs and messages",
      description_zh: "飞书文档与消息联动",
      category: "productivity",
      type: "mcp",
      auth_mode: "oauth",
      oauth_supported: true,
      source: "connector",
      author: "WorkBuddy",
      mcp_servers: [{ name: "feishu", url: "https://example.test/feishu" }],
      skill_count: 3,
      installed: false,
      enabled: false,
      version: "1.2.0",
    },
    {
      id: "figma",
      name: "Figma",
      name_zh: "Figma",
      description: "Read Figma designs",
      description_zh: "读取设计稿与标注",
      category: "creative",
      type: "mcp",
      auth_mode: "none",
      source: "connector",
      author: "WorkBuddy",
      mcp_servers: [],
      skill_count: 1,
      installed: true,
      enabled: true,
      version: "2.0.0",
    },
  ];
}

function buildFixtureLocalPlugins(): HubPluginInfo[] {
  return [
    {
      id: "clip_studio",
      name: "clip_studio",
      version: "0.7.0",
      description: "",
      author: "Echo",
      capabilities: [],
      dir: "/plugins",
      dependencies: [],
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      id: "github",
      name: "github",
      version: "0.1.0",
      description: "",
      author: "Echo",
      capabilities: [],
      dir: "/plugins",
      dependencies: [],
      loaded: true,
      installed: true,
      enabled: true,
      optional: true,
      state: "active",
    },
  ];
}

describe("TVPluginStore", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.dataset.echoBrand = "ECHO OS";
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete document.documentElement.dataset.echoBrand;
  });

  it("renders Dangbei-style Bento Spotlight, Metro tiles, Categories, Hot Search, and full plugin lifecycle", async () => {
    let caps = buildFixtureCapabilities();
    let locals = buildFixtureLocalPlugins();
    const onOpenWorkbenchHub = vi.fn();
    const onOpenLibrary = vi.fn();
    const builtinApps = [
      {
        id: "tv-library",
        title: "影视库",
        subtitle: "浏览与播放自己的视频",
        icon: "play" as const,
        onOpen: onOpenLibrary,
      },
    ];

    api.listPlugins.mockImplementation(async () => locals);
    api.listCapabilities.mockImplementation(async () => ({
      capabilities: caps,
      total: caps.length,
    }));
    api.getCapabilityInstallPlan.mockImplementation(async (id: string) => ({
      schema: "echo.capability_install_plan.v1",
      capability_id: id,
      kind: "connector",
      version: "1.0.0",
      host_api: null,
      permissions: id === "browser" ? ["network.remote"] : [],
      auth_modes: [],
      dependencies: [],
      runtime_dependencies: [],
      changes: [],
      permission_review_required: id === "browser",
      can_install: true,
      blockers: [],
      plan_id: `plan-${id}`,
    }));
    api.installCapability.mockImplementation(async (id: string) => {
      caps = caps.map((c) =>
        c.id === id
          ? {
              ...c,
              installed: true,
              enabled: c.is_codex_marketplace === true,
            }
          : c,
      );
      return {
        installed: true,
        enabled: id === "opencode-zen",
        permissions: id === "browser" ? ["network.remote"] : [],
      };
    });
    api.setCapabilityEnabled.mockImplementation(
      async (id: string, enabled: boolean) => {
        caps = caps.map((c) => (c.id === id ? { ...c, enabled } : c));
      },
    );
    api.uninstallCapability.mockImplementation(async (id: string) => {
      caps = caps.map((c) =>
        c.id === id ? { ...c, installed: false, enabled: false } : c,
      );
    });
    api.changeLifecycle.mockImplementation(async (id: string, act: string) => {
      locals = locals.map((p) => {
        if (p.id !== id) return p;
        if (act === "install" || act === "enable") {
          return { ...p, installed: true, enabled: true, loaded: true };
        }
        if (act === "disable") return { ...p, enabled: false };
        return { ...p, installed: false, enabled: false, loaded: false };
      });
    });

    renderWithProviders(
      <TVPluginStore
        builtinApps={builtinApps}
        onOpenWorkbenchHub={onOpenWorkbenchHub}
      />,
      { locale: "zh-CN" },
    );

    // Hero Spotlight + Bento Metro tiles + built-in apps strip + local ECHO OS hint
    expect(
      await screen.findByRole("heading", { level: 2, name: /OpenCode/ }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("tv-builtin-app-tv-library")).toBeInTheDocument();
    const metro = screen.getByLabelText("快捷分类入口");
    expect(
      within(metro).getByRole("button", { name: /全部插件/ }),
    ).toHaveTextContent("4 项完整目录");
    expect(
      within(metro).getByRole("button", { name: /大屏应用/ }),
    ).toHaveTextContent("1 项");
    expect(
      within(metro).getByRole("button", { name: /效率办公/ }),
    ).toHaveTextContent("1 项");
    expect(screen.getByText(/随 ECHO OS 提供/)).toBeInTheDocument();

    // Direct jump to Built-in Apps tab via Metro "大屏应用"
    fireEvent.click(within(metro).getByRole("button", { name: /大屏应用/ }));
    expect(screen.getByRole("tab", { name: "应用 (1)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.click(screen.getByTestId("tv-builtin-app-tv-library"));
    expect(onOpenLibrary).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab", { name: "精选" }));

    // Direct 1-click install from Hero Spotlight (Codex plugin)
    fireEvent.click(screen.getByRole("button", { name: "立即安装" }));
    await waitFor(() =>
      expect(api.installCapability).toHaveBeenCalledWith("opencode-zen"),
    );

    // Opening a signed capability card opens Detail Dialog -> Permission Review -> Install & Enable
    fireEvent.click(await screen.findByTestId("tv-store-cap-browser"));
    const detail = await screen.findByRole("dialog", { name: "Browser" });
    fireEvent.click(
      within(detail).getByRole("button", { name: "一键安装 Browser" }),
    );
    const permDialog = await screen.findByRole("dialog", {
      name: "确认插件权限 · Browser",
    });
    expect(within(permDialog).getByText("访问外部网络服务")).toBeInTheDocument();
    fireEvent.click(within(permDialog).getByRole("button", { name: "确认" }));
    await waitFor(() =>
      expect(api.installCapability).toHaveBeenCalledWith(
        "browser",
        "plan-browser",
      ),
    );
    await waitFor(() =>
      expect(api.setCapabilityEnabled).toHaveBeenCalledWith("browser", true, [
        "network.remote",
      ]),
    );
    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));

    // Clicking Metro "效率办公" jumps straight to Categories tab + "效率" rail
    fireEvent.click(
      within(screen.getByLabelText("快捷分类入口")).getByRole("button", {
        name: /效率办公/,
      }),
    );
    expect(
      await screen.findByRole("tab", { name: /^效率/ }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("tv-store-cap-feishu")).toBeInTheDocument();
    expect(screen.queryByTestId("tv-store-cap-figma")).not.toBeInTheDocument();

    expect(api.listCapabilities).toHaveBeenCalledWith(
      expect.objectContaining({ source: "echo", includeManual: false }),
    );

    // Toggling manual key visibility refetches catalog with includeManual=true
    fireEvent.click(
      screen.getByRole("button", { name: /需手动配置密钥：/ }),
    );
    await waitFor(() =>
      expect(api.listCapabilities).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: "echo", includeManual: true }),
      ),
    );

    // Search tab: matches built-in TV apps + hot keyword chip
    fireEvent.click(screen.getByRole("tab", { name: "搜索" }));
    fireEvent.change(screen.getByLabelText("搜索应用与插件"), {
      target: { value: "影视库" },
    });
    expect(screen.getByTestId("tv-builtin-app-tv-library")).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByLabelText("热门搜索")).getByRole("button", {
        name: "飞书",
      }),
    );
    expect(screen.getByTestId("tv-store-cap-feishu")).toBeInTheDocument();
    expect(screen.queryByTestId("tv-store-cap-figma")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(screen.getByTestId("tv-store-cap-figma")).toBeInTheDocument();

    // Installed management tab -> Disable/Uninstall capability & Local plugin config/uninstall
    fireEvent.click(screen.getByRole("tab", { name: /^管理/ }));
    fireEvent.click(screen.getByTestId("tv-store-cap-figma"));
    const figmaDialog = await screen.findByRole("dialog", { name: "Figma" });
    fireEvent.click(
      within(figmaDialog).getByRole("button", { name: "停用 Figma" }),
    );
    await waitFor(() =>
      expect(api.setCapabilityEnabled).toHaveBeenCalledWith("figma", false),
    );
    await waitFor(() =>
      expect(
        within(figmaDialog).getByRole("button", { name: "卸载（保留数据）" }),
      ).toBeEnabled(),
    );
    fireEvent.click(
      within(figmaDialog).getByRole("button", { name: "卸载（保留数据）" }),
    );
    const uninstallDialog = await screen.findByRole("dialog", {
      name: "卸载插件",
    });
    fireEvent.click(within(uninstallDialog).getByRole("button", { name: "确认" }));
    await waitFor(() =>
      expect(api.uninstallCapability).toHaveBeenCalledWith("figma"),
    );
    fireEvent.click(within(figmaDialog).getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByTestId("tv-store-local-github"));
    const ghDialog = await screen.findByRole("dialog", { name: "GitHub" });
    fireEvent.click(
      within(ghDialog).getByRole("button", { name: "配置 GitHub" }),
    );
    const cfgDialog = await screen.findByRole("dialog", { name: "插件配置" });
    expect(within(cfgDialog).getByLabelText("retry")).toHaveValue("2");
    fireEvent.click(within(cfgDialog).getByRole("button", { name: "返回插件设置" }));
    fireEvent.click(within(ghDialog).getByRole("button", { name: "关闭" }));
  });

  it("shows empty installed state CTA to jump back to Featured", async () => {
    api.listCapabilities.mockResolvedValue({ capabilities: [], total: 0 });
    api.listPlugins.mockResolvedValue([]);

    renderWithProviders(<TVPluginStore />, { locale: "zh-CN" });

    fireEvent.click(await screen.findByRole("tab", { name: "管理" }));
    expect(screen.getByText("还没有已安装的插件")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "去精选市场看看" }),
    );
    expect(
      screen.getByRole("tab", { name: "精选" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("displays ellipsis instead of 0 while catalogQuery is pending", async () => {
    api.listCapabilities.mockReturnValue(new Promise(() => {}));
    api.listPlugins.mockResolvedValue([]);

    const { container } = renderWithProviders(<TVPluginStore />, { locale: "zh-CN" });
    expect(container.querySelector(".tv-store-stats")).toHaveTextContent("共 … 项");

    fireEvent.click(screen.getByRole("tab", { name: "分类" }));
    const railCounts = Array.from(container.querySelectorAll(".tv-store-rail-count")).map(
      (el) => el.textContent,
    );
    expect(railCounts.slice(0, -1).every((t) => t === "…")).toBe(true);
  });
});
