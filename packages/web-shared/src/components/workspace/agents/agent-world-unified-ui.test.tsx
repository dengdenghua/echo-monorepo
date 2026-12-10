vi.mock("@/components/store/personal-apps-panel", () => ({
  PersonalAppsPanel: () => null,
}));
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SidebarProvider } from "@/components/ui/sidebar";
import { renderWithProviders } from "@/test/harness";
import type * as AgentsApiModule from "@/core/agents/api";
import type { AuthStatus, User } from "@/core/auth/types";
import type * as AuthProviderModule from "@/providers/AuthProvider";
import * as enabledModules from "@/core/modules/enabled-modules";
import type { AgentRoleProfileDialog } from "./agent-role-profile-dialog";
import type { ComponentProps } from "react";

const listLocalAgentsMock = vi.hoisted(() => vi.fn());
const listRegistryRolesMock = vi.hoisted(() => vi.fn());
const installRegistryRoleMock = vi.hoisted(() => vi.fn());
const waitForBackendAvailabilityMock = vi.hoisted(() => vi.fn());
const agentWorldApiMocks = vi.hoisted(() => ({
  installAgent: vi.fn(),
  fetchCloudInstalled: vi.fn(),
  fetchRuntimePluginStatus: vi.fn(),
  fetchRuntimePluginStatuses: vi.fn(),
  installCloudPlugin: vi.fn(),
  rollbackCloudPlugin: vi.fn(),
  setCloudPluginEnabled: vi.fn(),
  uninstallCloudPlugin: vi.fn(),
}));

vi.mock("@/core/agents/agent-world-api", () => agentWorldApiMocks);

// ``undefined`` means "no auth shell" (the server decides); a test that needs
// an ordinary signed-in account sets it.
const authState = vi.hoisted(() => {
  const state: {
    current: { authStatus: AuthStatus | null; user: User | null } | undefined;
  } = { current: undefined };
  return state;
});

vi.mock("@/providers/AuthProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthProviderModule>()),
  useOptionalAuth: () => authState.current,
}));

vi.mock("@/core/backend/readiness", () => ({
  waitForBackendAvailability: (...args: unknown[]) =>
    waitForBackendAvailabilityMock(...args),
}));

vi.mock("@/core/agents/api", async (importOriginal) => {
  const actual = await importOriginal<typeof AgentsApiModule>();
  return {
    ...actual,
    listAgents: listLocalAgentsMock,
  };
});

vi.mock("@/core/registry/api", () => ({
  listRegistryRoles: listRegistryRolesMock,
  installRegistryRole: installRegistryRoleMock,
}));

vi.mock("@/components/store/workbuddy-cloud-store-panel", () => ({
  WorkBuddyCloudStorePanel: ({
    embedded,
    kind,
    searchQuery,
    showTypeFilter,
    showTeamFilter,
  }: {
    embedded?: boolean;
    kind?: string;
    searchQuery?: string;
    showTypeFilter?: boolean;
    showTeamFilter?: boolean;
  }) => (
    <div
      data-testid="workbuddy-talent-market"
      data-embedded={String(embedded)}
      data-kind={kind}
      data-search={searchQuery}
      data-show-type-filter={String(showTypeFilter)}
      data-show-team-filter={String(showTeamFilter)}
    />
  ),
}));

vi.mock("@/components/workspace/a2a-agents-panel", () => ({
  A2AAgentsPanel: () => <div data-testid="a2a-agents-panel" />,
}));

vi.mock("./agent-role-profile-dialog", () => ({
  AgentRoleProfileDialog: ({
    agent,
    agents,
    onSelectAgent,
    onOpenChange,
  }: ComponentProps<typeof AgentRoleProfileDialog>) => (
    <div data-testid="agent-role-profile-dialog">
      <h2>{agent?.display_name}</h2>
      {agents?.map(candidate => (
        <button key={candidate.id} onClick={() => onSelectAgent?.(candidate)}>
          {candidate.display_name}
        </button>
      ))}
      <button onClick={() => onOpenChange(false)}>Close</button>
    </div>
  ),
}));

import {
  AgentWorldUnified,
  AgentsTab,
  resolveHubMarketRoute,
  resolveHubOrgRedirect,
  resolveHubTalentView,
} from "./agent-world-unified";

const apiGetMock = vi.hoisted(() => vi.fn());
vi.mock("@/core/api/request", async (original) => ({
  ...(await original()),
  apiGet: apiGetMock,
}));
const hubPluginsMock = vi.hoisted(() => ({
  hubListPlugins: vi.fn(),
  hubChangeLifecycle: vi.fn(),
}));
vi.mock("@/core/plugins/api", () => hubPluginsMock);

beforeEach(() => {
  apiGetMock.mockReset().mockResolvedValue({
    engines: [],
    checking_updates: false,
    updates_checked_at: null,
  });
  hubPluginsMock.hubListPlugins.mockReset().mockResolvedValue([]);
  hubPluginsMock.hubChangeLifecycle.mockReset();
  authState.current = undefined;
  listLocalAgentsMock.mockReset();
  listLocalAgentsMock.mockResolvedValue([]);
  listRegistryRolesMock.mockReset();
  listRegistryRolesMock.mockResolvedValue({ roles: [] });
  installRegistryRoleMock.mockReset();
  waitForBackendAvailabilityMock.mockReset().mockResolvedValue(undefined);
  agentWorldApiMocks.fetchCloudInstalled.mockReset().mockResolvedValue({
    skills: [],
    plugins: [],
    plugin_states: {},
  });
  agentWorldApiMocks.fetchRuntimePluginStatus
    .mockReset()
    .mockRejectedValue(new Error("not installed"));
  agentWorldApiMocks.fetchRuntimePluginStatuses
    .mockReset()
    .mockResolvedValue(new Map());
  agentWorldApiMocks.installCloudPlugin.mockReset().mockResolvedValue({
    installed: true,
    plugin_id: "test",
    path: "/tmp/test",
  });
  agentWorldApiMocks.rollbackCloudPlugin.mockReset();
  agentWorldApiMocks.setCloudPluginEnabled.mockReset();
  agentWorldApiMocks.uninstallCloudPlugin.mockReset();
});

function renderAgentsTab({
  loading = false,
  loadError = false,
  sceneOnly = false,
  onRetry = vi.fn(),
}: {
  loading?: boolean;
  loadError?: boolean;
  sceneOnly?: boolean;
  onRetry?: () => void;
} = {}) {
  renderWithProviders(
    <AgentsTab
      agents={[]}
      filteredAgents={[]}
      loading={loading}
      loadError={loadError}
      activeCategory="all"
      onCategoryChange={vi.fn()}
      onSelectAgent={vi.fn()}
      onInstallChange={vi.fn()}
      onRetry={onRetry}
      sceneOnly={sceneOnly}
    />,
    { locale: "zh-CN" },
  );
}

describe("Agent Hub role list states", () => {
  it("announces loading without exposing empty controls", () => {
    renderAgentsTab({ loading: true });
    expect(screen.getByRole("status")).toHaveTextContent("正在加载智能体");
    expect(screen.queryByRole("button", { name: "全部" })).toBeNull();
  });

  it("keeps a failed load recoverable", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderAgentsTab({ loadError: true, onRetry });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "智能体列表加载失败，请稍后重试。",
    );
    await user.click(screen.getByRole("button", { name: "重新加载" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("keeps a scene-only failure compact", () => {
    renderAgentsTab({ loadError: true, sceneOnly: true });
    expect(screen.getByRole("alert")).toHaveTextContent("精选场景暂时不可用");
    expect(screen.queryByText("智能体列表加载失败，请稍后重试。")).toBeNull();
  });

  it("exposes category selection state without counts polluting names", () => {
    renderAgentsTab();
    expect(screen.getByRole("group", { name: "按业务领域筛选" })).toBeVisible();
    expect(screen.getByRole("button", { name: "全部" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "编程" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

function LocationEcho() {
  const { pathname, search } = useLocation();
  return <div data-testid="redirect-location">{`${pathname}${search}`}</div>;
}

describe("HUB market shell", () => {
  it.each([
    ["/workspace/agents?tab=agents", "/workspace/organizations?view=agents"],
    [
      "/workspace/agents?tab=agents&talent=teams",
      "/workspace/organizations?view=agents",
    ],
    [
      "/workspace/agents?surface=chat&tab=plugins&view=remote",
      "/workspace/organizations?view=agents&remote=1",
    ],
  ])(
    "redirects %s into Organization without fetching agent directories in HUB",
    async (initialRoute, expected) => {
      renderWithProviders(
        <Routes>
          <Route
            path="/workspace/agents"
            element={
              <SidebarProvider>
                <AgentWorldUnified />
              </SidebarProvider>
            }
          />
          <Route path="/workspace/organizations" element={<LocationEcho />} />
        </Routes>,
        {
          initialRoute,
          locale: "zh-CN",
        },
      );

      expect(await screen.findByTestId("redirect-location")).toHaveTextContent(
        expected,
      );
      expect(listLocalAgentsMock).not.toHaveBeenCalled();
    },
  );

  it("opens the HUB directly on the app, plugin and skill marketplace", () => {
    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents",
        locale: "zh-CN",
      },
    );

    expect(screen.queryByRole("tab", { name: "开始" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "智能体" })).toBeNull();
    expect(screen.getByRole("tab", { name: "应用" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "插件" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "技能" })).toBeVisible();
    expect(screen.getAllByRole("heading", { name: "HUB" })).not.toHaveLength(0);
    expect(
      // type=search (autofill guard) makes this a searchbox, not a textbox.
      screen.getByRole("searchbox", {
        name: "搜索应用…",
      }),
    ).toBeVisible();
    expect(screen.queryByText(/统一资产/)).toBeNull();
    expect(listLocalAgentsMock).not.toHaveBeenCalled();
    expect(
      within(screen.getByTestId("hub-market-navigation"))
        .getAllByRole("tab")
        .map((tab) => tab.textContent?.trim()),
    ).toEqual(["应用", "引擎", "插件", "技能"]);
  });

  it("maps HUB tabs cleanly and routes legacy agent deep links to Organization", () => {
    expect(resolveHubMarketRoute("")).toEqual({
      section: "applications",
      applicationView: "all",
    });
    expect(resolveHubMarketRoute("?tab=plugins")).toEqual({
      section: "plugins",
      applicationView: "featured",
    });
    expect(resolveHubMarketRoute("?tab=plugins&view=featured")).toEqual({
      section: "plugins",
      applicationView: "featured",
    });
    expect(resolveHubMarketRoute("?tab=plugins&view=all")).toEqual({
      section: "plugins",
      applicationView: "all",
    });
    expect(resolveHubMarketRoute("?tab=plugins&view=installed")).toEqual({
      section: "plugins",
      applicationView: "installed",
    });
    expect(resolveHubMarketRoute("?tab=skills")).toEqual({
      section: "skills",
      applicationView: "all",
    });
    expect(resolveHubMarketRoute("?tab=assets")).toEqual({
      section: "applications",
      applicationView: "all",
    });
    expect(resolveHubOrgRedirect("")).toBeNull();
    expect(resolveHubOrgRedirect("?tab=agents")).toBe(
      "/workspace/organizations?view=agents",
    );
    expect(resolveHubOrgRedirect("?tab=plugins&view=remote")).toBe(
      "/workspace/organizations?view=agents&remote=1",
    );
    expect(resolveHubOrgRedirect("?hud=1&agent=eve&tab=agents")).toBeNull();
    expect(resolveHubTalentView("?tab=agents")).toBe("roles");
    expect(resolveHubTalentView("?tab=agents&talent=experts")).toBe("experts");
    expect(resolveHubTalentView("?tab=agents&talent=teams")).toBe("teams");
    expect(resolveHubTalentView("?tab=agents&talent=cloud")).toBe("cloud");
    expect(resolveHubTalentView("?tab=agents&talent=remote")).toBe("remote");
  });

  it("keeps plugin discovery separate from role management", async () => {
    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=plugins",
        locale: "zh-CN",
      },
    );

    expect(
      screen.queryByRole("heading", { name: "应用中心" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "生成插件" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "推荐插件" })).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "从这些能力开始" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "推荐" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "全部" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "已安装" })).toBeVisible();
    expect(
      screen.queryByRole("button", {
        name: "模拟炒股 · 策略验证与模拟交易",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "设计画布 · 视觉创作、素材编排与设计工作流",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "安装模拟炒股" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "从侧栏移除设计画布" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "应用范围" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "应用来源" })).toBeNull();
    expect(screen.getByRole("tab", { name: "技能" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "管理已添加应用" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "添加", exact: true }),
    ).toBeNull();
    expect(screen.queryByText("创建 AI 成员")).toBeNull();
    expect(agentWorldApiMocks.fetchRuntimePluginStatuses).not.toHaveBeenCalled();
    expect(agentWorldApiMocks.fetchRuntimePluginStatus).not.toHaveBeenCalled();
  });

  it("keeps installed state cleanly separated across plugins and apps tabs", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=plugins&view=all",
        locale: "zh-CN",
      },
    );

    expect(screen.queryByRole("tab", { name: "已添加" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "应用范围" })).toBeNull();
    expect(screen.getByRole("heading", { name: "插件" })).toBeVisible();
    expect(screen.getByTestId("agents-search-input")).toHaveAttribute(
      "placeholder",
      "搜索插件…",
    );

    await user.click(screen.getByRole("tab", { name: "应用" }));
    expect(screen.getByRole("heading", { name: "应用", exact: true })).toBeVisible();
    expect(screen.getByTestId("agents-search-input")).toHaveAttribute(
      "placeholder",
      "搜索应用…",
    );
  });

  it("shows repair and rollback controls for a broken workbench package", async () => {
    const user = userEvent.setup();
    agentWorldApiMocks.fetchCloudInstalled.mockResolvedValue({
      skills: [],
      plugins: ["design"],
      plugin_states: {
        design: {
          installed: true,
          enabled: false,
          lifecycle_state: "broken",
          rollback_available: true,
          rollback_operation: "update",
          transaction_id: "tx-update",
          error: "digest mismatch",
        },
      },
    });

    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=applications",
        locale: "zh-CN",
      },
    );

    expect(await screen.findByText("安装损坏 · 点击修复")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "管理设计画布" }));
    expect(
      screen.getByRole("menuitem", { name: "重新安装修复" }),
    ).toBeVisible();
    expect(
      screen.getByRole("menuitem", { name: "回退上个版本" }),
    ).toBeVisible();
  });

  it("does not offer machine-wide installs to an ordinary account", async () => {
    const user = userEvent.setup();
    authState.current = {
      authStatus: {
        enabled: true,
        jwt_available: true,
        allow_registration: false,
        exempt_paths: [],
      },
      user: { user_id: "local:reader", username: "reader", roles: ["user"] },
    };

    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=applications",
        locale: "zh-CN",
      },
    );

    expect((await screen.findAllByText("由管理员安装")).length).toBeGreaterThan(
      0,
    );
    expect(screen.queryAllByRole("button", { name: /^安装/ })).toHaveLength(0);
    // The row opens the app's own page, which explains who installs it.
    await user.click(
      screen.getByRole("button", {
        name: "设计画布 · 视觉创作、素材编排与设计工作流",
      }),
    );
    expect(agentWorldApiMocks.installCloudPlugin).not.toHaveBeenCalled();
  });

  it("opens installed app management without changing it, then reinstalls explicitly", async () => {
    const user = userEvent.setup();
    const pinSpy = vi.spyOn(enabledModules, "setModuleEnabled");
    agentWorldApiMocks.fetchCloudInstalled.mockResolvedValue({
      skills: [],
      plugins: ["design"],
      plugin_states: {
        design: {
          installed: true,
          enabled: true,
          lifecycle_state: "installed",
        },
      },
    });
    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=applications",
        locale: "zh-CN",
      },
    );
    await user.click(
      await screen.findByRole("button", { name: "管理设计画布" }),
    );
    expect(
      screen.getByRole("menuitem", { name: "重新安装", exact: true }),
    ).toBeVisible();
    expect(agentWorldApiMocks.installCloudPlugin).not.toHaveBeenCalled();
    expect(agentWorldApiMocks.uninstallCloudPlugin).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("menuitem", { name: "重新安装", exact: true }),
    );
    await waitFor(() =>
      expect(agentWorldApiMocks.installCloudPlugin).toHaveBeenCalledWith(
        "workbench_design",
        expect.anything(),
      ),
    );
    expect(agentWorldApiMocks.uninstallCloudPlugin).not.toHaveBeenCalled();
    expect(pinSpy).not.toHaveBeenCalled();
    pinSpy.mockRestore();
  });

  it("offers to restore retained work when reinstalling", async () => {
    const user = userEvent.setup();
    agentWorldApiMocks.fetchCloudInstalled.mockResolvedValue({
      skills: [],
      plugins: [],
      plugin_states: {
        narrative_studio: {
          installed: false,
          enabled: false,
          lifecycle_state: "available",
          recoveries: [{ recovery_id: "recover-1" }],
        },
      },
    });

    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=applications",
        locale: "zh-CN",
      },
    );

    expect(await screen.findByText("有可恢复的作品")).toBeVisible();
    await user.click(
      screen.getByRole("button", {
        name: "叙事工坊 · 角色、世界观、剧情分支与正典协作",
      }),
    );
    expect(
      screen.getByRole("heading", { name: "恢复叙事工坊作品" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "安装并恢复作品" }),
    ).toBeVisible();
  });

  it("returns to the applications marketplace when the HUB link clears a legacy tab", async () => {
    function NavigableHub() {
      const navigate = useNavigate();
      return (
        <>
          <button
            type="button"
            onClick={() => navigate("/workspace/agents?surface=chat")}
          >
            返回 HUB
          </button>
          <SidebarProvider>
            <AgentWorldUnified />
          </SidebarProvider>
        </>
      );
    }

    renderWithProviders(<NavigableHub />, {
      initialRoute: "/workspace/agents?tab=plugins",
      locale: "zh-CN",
    });

    expect(screen.getByRole("tab", { name: "插件" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("tab", { name: "全部应用" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "返回 HUB" }));

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "应用" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });

  it("leaves the HUD deep-link surface free of marketplace chrome", () => {
    renderWithProviders(<AgentWorldUnified />, {
      initialRoute: "/workspace/agents?hud=1&agent=eve",
      locale: "zh-CN",
    });

    expect(screen.queryByTestId("hub-market-navigation")).toBeNull();
  });

  it("keeps the deep link, displayed role and chat destination in sync after switching", async () => {
    listLocalAgentsMock.mockResolvedValue([
      { name: "zero", display_name: "Zero" },
      { name: "kane", display_name: "Kane" },
    ]);
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <Routes>
          <Route path="/workspace/agents" element={<AgentWorldUnified />} />
          <Route path="/workspace/realtime/new" element={null} />
        </Routes>
        <LocationEcho />
      </>,
      { initialRoute: "/workspace/agents?hud=1&surface=chat&agent=zero", locale: "zh-CN" },
    );
    expect(await screen.findByRole("heading", { name: "Zero" })).toBeVisible();
    expect(listLocalAgentsMock).toHaveBeenCalledWith(
      expect.objectContaining({ includeVisuals: true }),
    );
    await user.click(screen.getByRole("button", { name: "Kane" }));
    expect(screen.getByRole("heading", { name: "Kane" })).toBeVisible();
    expect(screen.getByTestId("redirect-location")).toHaveTextContent(
      "/workspace/agents?hud=1&surface=chat&agent=kane",
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByTestId("redirect-location")).toHaveTextContent("/workspace/realtime/new?agent=kane");
  });

  it("handles cross-section search, filter pills, inline workbench updates, tab search reset, and local plugins in Plugins tab", async () => {
    const user = userEvent.setup();
    apiGetMock.mockResolvedValue({
      engines: [
        {
          id: "antigravity",
          name: "Antigravity CLI",
          version: "1.5.15",
          license: "Proprietary",
          homepage: "https://antigravity.google/docs/cli/reference",
          supported: true,
          download_size: null,
          state: "ready",
          source: "system",
          detected_version: "1.5.14",
          latest_version: "1.5.15",
          installed_version: null,
          installed_size: null,
          update_available: true,
          can_uninstall: false,
          job: null,
        },
      ],
      checking_updates: false,
      updates_checked_at: 1_700_000_000,
    });
    agentWorldApiMocks.fetchCloudInstalled.mockResolvedValue({
      skills: [],
      plugins: ["design"],
      plugin_states: {
        design: {
          installed: true,
          enabled: true,
          lifecycle_state: "update_available",
        },
      },
    });
    hubPluginsMock.hubListPlugins.mockResolvedValue([
      {
        id: "clip_studio",
        name: "AI 剪辑工坊",
        version: "0.7.0",
        description: "clip studio",
        author: "Echo",
        capabilities: [],
        loaded: true,
        installed: true,
        started: true,
        enabled: true,
        optional: true,
        dir: "",
        dependencies: [],
        state: "running",
      },
    ]);

    renderWithProviders(
      <SidebarProvider>
        <AgentWorldUnified />
      </SidebarProvider>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=applications",
        locale: "zh-CN",
      },
    );

    // Pure built-in system surfaces (本地数据库, 邮箱, 广场) stay out of HUB Apps
    expect(screen.queryByRole("button", { name: /本地数据库/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^邮箱/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^广场/ })).toBeNull();

    // Update badges split: 1 app update (design) + 1 engine update (antigravity)
    await waitFor(() =>
      expect(screen.getByTestId("hub-apps-update-badge")).toHaveTextContent(
        "1",
      ),
    );
    expect(screen.getByTestId("hub-engines-update-badge")).toHaveTextContent(
      "1",
    );
    expect(
      await screen.findByRole("button", { name: "更新设计画布" }),
    ).toBeVisible();

    // Unknown search in Apps offers cross-tab links including 引擎 / 插件 / 技能
    const searchInput = screen.getByTestId("agents-search-input");
    await user.type(searchInput, "Antigravity");
    const emptyApps = await screen.findByTestId("hub-apps-empty-state");
    expect(emptyApps).toHaveTextContent("未找到与“Antigravity”匹配的应用。");
    await user.click(
      within(emptyApps).getByRole("button", {
        name: "在「引擎」中搜索“Antigravity”",
      }),
    );
    expect(await screen.findByTestId("engine-antigravity")).toBeVisible();

    // Switching back to Apps and searching an unknown term shows all jump actions
    await user.click(screen.getByRole("tab", { name: /应用/ }));
    await user.clear(searchInput);
    await user.type(searchInput, "nonexistent-xyz");
    const emptyState = await screen.findByTestId("hub-apps-empty-state");
    expect(emptyState).toHaveTextContent("未找到与“nonexistent-xyz”匹配的应用。");
    expect(
      within(emptyState).getByRole("button", {
        name: "在「引擎」中搜索“nonexistent-xyz”",
      }),
    ).toBeVisible();
    expect(
      within(emptyState).getByRole("button", {
        name: "在「插件」中搜索“nonexistent-xyz”",
      }),
    ).toBeVisible();

    // Filtering Apps by 可更新 shows design update; filtering Engines shows Antigravity update
    await user.clear(searchInput);
    await user.click(screen.getByTestId("hub-apps-filter-updatable"));
    expect(screen.getByRole("button", { name: "更新设计画布" })).toBeVisible();
    await user.click(screen.getByRole("tab", { name: /引擎/ }));
    await user.click(screen.getByTestId("hub-apps-filter-updatable"));
    expect(await screen.findByTestId("engine-antigravity")).toBeVisible();

    await user.type(searchInput, "temporary");
    await user.click(screen.getByRole("tab", { name: "插件" }));
    expect(screen.getByTestId("agents-search-input")).toHaveValue("");
    expect(
      await screen.findByTestId("optional-plugin-clip_studio"),
    ).toBeVisible();
  });

  it("places knowledge_storage as 知识库 in 应用 with install & navigation and keeps it out of 插件", async () => {
    const user = userEvent.setup();
    let knowledgePlugin = {
      id: "knowledge_storage",
      name: "知识库",
      display_name: "知识库",
      version: "0.2.0",
      description: "本地目录授权、中文全文检索与来源引用",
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
    };
    hubPluginsMock.hubListPlugins.mockImplementation(async () => [
      knowledgePlugin,
    ]);
    hubPluginsMock.hubChangeLifecycle.mockImplementation(async () => {
      knowledgePlugin = {
        ...knowledgePlugin,
        installed: true,
        enabled: true,
        loaded: true,
        started: true,
        state: "running",
      };
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/workspace/agents"
          element={
            <SidebarProvider>
              <AgentWorldUnified />
            </SidebarProvider>
          }
        />
        <Route path="/workspace/storage" element={<LocationEcho />} />
      </Routes>,
      {
        initialRoute: "/workspace/agents?surface=chat&tab=applications",
        locale: "zh-CN",
      },
    );

    const row = await screen.findByTestId("hub-app-plugin-knowledge_storage");
    expect(row).toBeVisible();
    expect(within(row).getByText("知识库")).toBeVisible();

    const searchInput = screen.getByTestId("agents-search-input");
    await user.type(searchInput, "知识库");
    expect(row).toBeVisible();
    expect(screen.queryByTestId("hub-apps-empty-state")).toBeNull();
    await user.clear(searchInput);

    await user.click(within(row).getByRole("button", { name: "安装知识库" }));
    expect(hubPluginsMock.hubChangeLifecycle).toHaveBeenCalledWith(
      "knowledge_storage",
      "install",
    );
    await waitFor(() =>
      expect(within(row).getByText("已安装 · v0.2.0")).toBeVisible(),
    );

    await user.click(screen.getByRole("tab", { name: "插件" }));
    expect(
      screen.queryByTestId("optional-plugin-knowledge_storage"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "应用" }));
    const openRow = await screen.findByTestId(
      "hub-app-plugin-knowledge_storage",
    );
    await user.click(
      within(openRow).getByRole("button", { name: /知识库 · / }),
    );
    expect(await screen.findByTestId("redirect-location")).toHaveTextContent(
      "/workspace/storage",
    );
  });
});
