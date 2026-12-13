import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import WorkbenchPage from "@/app/workspace/workbench/page";
import type * as AgentWorldApiModule from "@/core/agents/agent-world-api";
import type * as RequestModule from "@/core/api/request";
import {
  resetWorkspaceWebShortcutCache,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import {
  resetLastWorkbenchRouteCache,
  resetRecentWorkbenchCache,
} from "@/core/workspace/workbench-application";
import { DesktopShellContext } from "@/components/workspace/desktop-shell-context";
import { renderWithProviders } from "@/test/harness";

import { WorkbenchApplicationLayout } from "./workbench-application-layout";

const agentWorldApiMocks = vi.hoisted(() => ({
  fetchCloudInstalled: vi.fn(),
  fetchRuntimePluginStatuses: vi.fn(),
  installCloudPlugin: vi.fn(),
}));

const untypedApiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/core/agents/agent-world-api", async (importOriginal) => {
  const actual = await importOriginal<typeof AgentWorldApiModule>();
  return {
    ...actual,
    fetchCloudInstalled: agentWorldApiMocks.fetchCloudInstalled,
    fetchRuntimePluginStatuses: agentWorldApiMocks.fetchRuntimePluginStatuses,
    installCloudPlugin: agentWorldApiMocks.installCloudPlugin,
  };
});

vi.mock("@/core/api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof RequestModule>();
  return {
    ...actual,
    apiGet: untypedApiMocks.get,
    untypedApi: {
      ...actual.untypedApi,
      get: untypedApiMocks.get,
      fetch: untypedApiMocks.fetch,
    },
  };
});

function renderWorkbench(initialRoute = "/workspace/workbench") {
  return renderWithProviders(
    <WorkbenchApplicationLayout returnTo="/workspace/realtime/new">
      <Routes>
        <Route path="/workspace/workbench" element={<WorkbenchPage />} />
        <Route
          path="/workspace/mail"
          element={<div data-testid="mail-route">Mail Stage</div>}
        />
        <Route
          path="/workspace/design"
          element={<div data-testid="design-route">Design Stage</div>}
        />
        <Route
          path="/workspace/web-app"
          element={<div data-testid="web-app-route">Web App Stage</div>}
        />
      </Routes>
    </WorkbenchApplicationLayout>,
    {
      initialRoute,
      locale: "zh-CN",
    },
  );
}

describe("Workbench unified hub", () => {
  beforeEach(() => {
    localStorage.clear();
    resetWorkspaceWebShortcutCache();
    resetRecentWorkbenchCache();
    resetLastWorkbenchRouteCache();

    agentWorldApiMocks.fetchCloudInstalled.mockReset().mockResolvedValue({
      skills: [],
      plugins: ["projects"],
      plugin_states: {
        projects: {
          installed: true,
          enabled: true,
          lifecycle_state: "enabled",
        },
        design: {
          installed: false,
          enabled: false,
          lifecycle_state: "available",
        },
      },
    });
    agentWorldApiMocks.fetchRuntimePluginStatuses
      .mockReset()
      .mockResolvedValue(new Map());
    agentWorldApiMocks.installCloudPlugin.mockReset().mockResolvedValue({
      installed: true,
      plugin_id: "workbench_design",
      path: "/tmp/design",
    });

    untypedApiMocks.get.mockReset().mockImplementation(async (path: string) => {
      if (path === "/api/personal-apps") {
        return { apps: [] };
      }
      return {};
    });
    untypedApiMocks.fetch.mockReset().mockResolvedValue(
      new Response("<html><body><h1>My App</h1></body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );
  });

  it("renders business apps including projects, design, and mail, and supports filters & search", async () => {
    const user = userEvent.setup();
    renderWorkbench();

    expect(
      await screen.findByTestId("workbench-business-card-projects"),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByTestId("workbench-ready-business-apps"),
      ).toContainElement(screen.getByTestId("workbench-business-card-projects")),
    );
    expect(
      screen.getByTestId("workbench-available-business-apps"),
    ).toContainElement(screen.getByTestId("workbench-business-card-design"));
    expect(
      screen.getByTestId("workbench-business-card-design"),
    ).toBeVisible();
    expect(
      screen.queryByTestId("workbench-business-card-paper-trading"),
    ).toBeNull();
    expect(screen.getByTestId("workbench-business-card-mail")).toBeVisible();

    const searchInput = screen.getByTestId("workbench-search-input");
    await user.type(searchInput, "画布");
    expect(
      screen.getByTestId("workbench-business-card-design"),
    ).toBeVisible();
    expect(
      screen.queryByTestId("workbench-business-card-projects"),
    ).toBeNull();

    await user.clear(searchInput);
    await user.type(searchInput, "nonexistent-item");
    expect(await screen.findByTestId("workbench-empty-state")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "清空搜索条件" }));
    expect(
      screen.getByTestId("workbench-business-card-projects"),
    ).toBeVisible();

    await user.click(screen.getByTestId("workbench-filter-ready"));
    expect(
      screen.getByTestId("workbench-business-card-projects"),
    ).toBeVisible();
    expect(
      screen.queryByTestId("workbench-business-card-design"),
    ).toBeNull();
  });

  it("lets users install an uninstalled business app like design directly from Workbench", async () => {
    const user = userEvent.setup();
    renderWorkbench();

    const designCard = await screen.findByTestId(
      "workbench-business-card-design",
    );
    await user.click(within(designCard).getByRole("button", { name: /安装/ }));

    await waitFor(() => {
      expect(agentWorldApiMocks.installCloudPlugin).toHaveBeenCalledWith(
        "workbench_design",
      );
    });
  });

  it("adds custom web apps via the Workbench dialog and opens them inside Workbench", async () => {
    const user = userEvent.setup();
    renderWorkbench();

    await user.click(screen.getByRole("button", { name: "添加第一个网页" }));
    await user.type(screen.getByLabelText("网页名称"), "代码看板");
    await user.type(
      screen.getByLabelText("网页网址"),
      "https://linear.app/team",
    );
    await user.click(screen.getByRole("button", { name: "添加网页" }));
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const sidebar = screen.getByTestId("workbench-sidebar");
    expect(within(sidebar).getByText("代码看板")).toBeVisible();

    const webSection = screen.getByTestId("workbench-web-section");
    expect(within(webSection).getByText("代码看板")).toBeVisible();
    expect(within(webSection).getByText("linear.app")).toBeVisible();

    const openLink = within(webSection).getByRole("link", {
      name: "在工作台打开",
    });
    expect(openLink.getAttribute("href")).toBe(
      workspaceWebAppRoute({
        name: "代码看板",
        url: "https://linear.app/team",
      }),
    );

    await user.click(openLink);
    expect(await screen.findByTestId("web-app-route")).toBeVisible();
  });

  it("lists personal AI apps and renders them full-stage inside Workbench when selected", async () => {
    untypedApiMocks.get.mockImplementation(async (path: string) => {
      if (path === "/api/personal-apps") {
        return {
          apps: [
            {
              id: "dep_tracker",
              app: {
                schema: "echo.app.v1",
                id: "trade-tracker",
                name: "持仓复盘台",
                description: "每日持仓收益与纪律复盘",
                version: "1.2.0",
              },
            },
          ],
        };
      }
      return {};
    });

    const user = userEvent.setup();
    renderWorkbench();

    const personalCard = await screen.findByTestId(
      "workbench-personal-card-trade-tracker",
    );
    expect(personalCard).toBeVisible();
    expect(within(personalCard).getByText("持仓复盘台")).toBeVisible();

    await user.click(within(personalCard).getByRole("link", { name: "打开" }));
    expect(await screen.findByTestId("workbench-personal-stage")).toBeVisible();
    await waitFor(() => {
      expect(screen.getByTitle("持仓复盘台")).toBeInTheDocument();
    });
  });

  it("keeps the Workbench sidebar permanently visible and collapses uninstalled apps until expanded or searched", async () => {
    const user = userEvent.setup();
    renderWorkbench("/workspace/mail");

    const sidebar = screen.getByTestId("workbench-sidebar");
    expect(sidebar).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "收起工作台导航" }),
    ).toBeNull();
    expect(screen.queryByTestId("workbench-collapsed-quickbar")).toBeNull();

    // Ready/installed apps (Mail, Projects per mock) show immediately or on query resolve
    expect(within(sidebar).getByRole("link", { name: "邮箱" })).toBeVisible();
    expect(
      await within(sidebar).findByRole("link", { name: "项目管理" }),
    ).toBeVisible();

    // Uninstalled apps start collapsed under "更多可安装 (N)"
    const moreToggle = within(sidebar).getByTestId(
      "workbench-sidebar-more-uninstalled",
    );
    expect(moreToggle).toHaveAttribute("aria-expanded", "false");
    expect(within(sidebar).queryByRole("link", { name: /^同花顺远航版/ })).toBeNull();
    expect(
      within(sidebar).queryByRole("link", { name: /^设计画布/ }),
    ).toBeNull();

    // Searching auto-expands uninstalled matches
    const sidebarSearch = within(sidebar).getByPlaceholderText("筛选应用与网页…");
    await user.type(sidebarSearch, "画布");
    expect(
      within(sidebar).getByRole("link", { name: /^设计画布/ }),
    ).toBeVisible();
    await user.click(within(sidebar).getByRole("button", { name: "清空搜索" }));
    expect(
      within(sidebar).queryByRole("link", { name: /^设计画布/ }),
    ).toBeNull();

    // Clicking "更多可安装" expands uninstalled apps for 1-click direct switching
    await user.click(moreToggle);
    expect(moreToggle).toHaveAttribute("aria-expanded", "true");
    await user.click(within(sidebar).getByRole("link", { name: /^设计画布/ }));
    expect(await screen.findByTestId("design-route")).toBeVisible();
    expect(screen.getByTestId("workbench-sidebar")).toBeVisible();

    await user.click(within(sidebar).getByRole("link", { name: "工作台总览" }));
    expect(await screen.findByTestId("workbench-overview")).toBeVisible();
  });

  it("omits duplicate HUB, activity, creation, and return links inside DesktopWorkspaceShell", async () => {
    renderWithProviders(
      <DesktopShellContext.Provider value={true}>
        <Routes>
          <Route
            path="/workspace/workbench"
            element={
              <WorkbenchApplicationLayout returnTo="/workspace/realtime/new">
                <WorkbenchPage />
              </WorkbenchApplicationLayout>
            }
          />
        </Routes>
      </DesktopShellContext.Provider>,
      {
        initialRoute: "/workspace/workbench",
        locale: "zh-CN",
      },
    );

    expect(await screen.findByTestId("workbench-overview")).toBeVisible();
    expect(screen.queryByRole("link", { name: "HUB" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: /HUB 应用与扩展/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: /任务与运行记录/ }),
    ).toBeNull();
    expect(screen.queryByRole("link", { name: "返回对话" })).toBeNull();
    expect(screen.queryByRole("button", { name: "管理网页" })).toBeNull();
    expect(screen.getAllByRole("link", { name: /生成.*应用/ })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /添加.*网页/ })).toHaveLength(2);
  });

  it("shows category badges on local-database and projects cards", async () => {
    renderWorkbench();

    expect(document.querySelectorAll("main")).toHaveLength(1);
    const localDbCard = await screen.findByTestId(
      "workbench-business-card-local-database",
    );
    expect(within(localDbCard).getByText("知识存储")).toBeVisible();

    const projectsCard = screen.getByTestId("workbench-business-card-projects");
    expect(within(projectsCard).getAllByText("项目管理")).toHaveLength(1);
    expect(within(projectsCard).getByText("项目协作")).toBeVisible();

    const mailCard = screen.getByTestId("workbench-business-card-mail");
    expect(within(mailCard).getByText("沟通协同")).toBeVisible();
  });
});
