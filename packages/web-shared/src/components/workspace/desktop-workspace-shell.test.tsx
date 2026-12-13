import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as RequestModule from "@/core/api/request";
import { resetWorkspaceWebShortcutCache } from "@/core/workbench/apps";
import { resetDesktopDockTabsCache } from "@/core/workspace/desktop-tabs";
import { registerWorkbenchStatusBar } from "@/core/workspace/host-extensions";
import {
  resetLastWorkbenchRouteCache,
  saveLastWorkbenchRoute,
} from "@/core/workspace/workbench-application";
import { renderWithProviders } from "@/test/harness";

import { DesktopWorkspaceShell } from "./desktop-workspace-shell";

const MOCK_ENGINES_DATA = { engines: [] };
const MOCK_INSTALLED_SET = new Set(["projects"]);
const MOCK_PACKAGE_STATUSES = new Map();
const MOCK_RUNTIME_STATUSES = new Map();
const MOCK_PERSONAL_APPS = { apps: [] };

const apiGetMock = vi.hoisted(() => vi.fn());

vi.mock("@/core/api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof RequestModule>();
  return {
    ...actual,
    apiGet: (...args: unknown[]) => apiGetMock(...args),
  };
});

vi.mock("@/core/engines/api", () => ({
  useEngines: () => ({
    data: MOCK_ENGINES_DATA,
  }),
}));

vi.mock("@/core/workbench/availability", () => ({
  useWorkbenchAvailabilitySync: vi.fn(),
}));

vi.mock("@/core/workbench/use-workbench-packages", () => ({
  useWorkbenchPackages: () => ({
    installedSet: MOCK_INSTALLED_SET,
    packageStatuses: MOCK_PACKAGE_STATUSES,
    runtimeStatuses: MOCK_RUNTIME_STATUSES,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    invalidate: vi.fn(),
  }),
}));

vi.mock("@/components/store/use-personal-apps", () => ({
  usePersonalApps: () => ({
    data: MOCK_PERSONAL_APPS,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/components/electron-title-bar", () => ({
  useElectronTitleBar: () => ({
    contentTopInset: "0px",
    controlsSafeInset: "0px",
    controlsSide: "right",
    integratedToolbar: false,
  }),
}));

vi.mock("./sidebar-footer", () => ({
  AgentFooter: () => <div data-testid="mock-agent-footer" />,
}));

vi.mock("./workspace-surface-switch", () => ({
  WorkspaceSurfaceSwitch: () => <div data-testid="mock-surface-switch" />,
}));

vi.mock("./command-palette", () => ({
  CommandPalette: ({
    openSignal = 0,
    embeddedInWindow = false,
  }: {
    openSignal?: number;
    embeddedInWindow?: boolean;
  }) => (
    <div
      data-testid="mock-command-palette"
      data-open-signal={openSignal}
      data-embedded={String(embeddedInWindow)}
    />
  ),
}));

function ShellOutletProbe() {
  const location = useLocation();
  return (
    <div data-testid="shell-outlet">
      <div data-testid="shell-location">{`${location.pathname}${location.search}`}</div>
      <Link to="/workspace/file?path=docs%2F%E9%9C%80%E6%B1%82%E6%96%B9%E6%A1%88.docx&title=%E9%9C%80%E6%B1%82%E6%96%B9%E6%A1%88.docx">
        打开需求文档
      </Link>
      <Link to="/workspace/web-app?url=https%3A%2F%2Flinear.app%2F&title=Linear">
        打开示例网页
      </Link>
    </div>
  );
}

function renderShell(initialRoute = "/workspace/workbench") {
  return renderWithProviders(
    <Routes>
      <Route element={<DesktopWorkspaceShell />}>
        <Route path="*" element={<ShellOutletProbe />} />
      </Route>
    </Routes>,
    {
      initialRoute,
      locale: "zh-CN",
    },
  );
}

describe("DesktopWorkspaceShell", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDesktopDockTabsCache();
    resetWorkspaceWebShortcutCache();
    resetLastWorkbenchRouteCache();
    apiGetMock.mockReset().mockResolvedValue({ entries: [] });
  });

  afterEach(() => {
    registerWorkbenchStatusBar(null);
  });

  it("splits the left rail into permanent upper core icons and lower customizable dock", async () => {
    const user = userEvent.setup();
    renderShell("/workspace/workbench");

    const topCore = screen.getByTestId("desktop-rail-core");
    expect(within(topCore).getByRole("link", { name: "对话" })).toBeVisible();
    expect(within(topCore).getByRole("link", { name: "工作台" })).toBeVisible();
    expect(within(topCore).getByRole("link", { name: "HUB" })).toBeVisible();
    expect(within(topCore).getByRole("link", { name: "助手" })).toBeVisible();
    expect(within(topCore).getByRole("link", { name: "组织" })).toBeVisible();

    const lowerCustom = screen.getByTestId("desktop-rail-custom");
    // Knowledge & Automation are pre-loaded in lower custom zone without repeating top core icons
    expect(
      within(lowerCustom).getByRole("link", { name: "知识库" }),
    ).toBeVisible();
    expect(
      within(lowerCustom).getByRole("link", { name: "自动化" }),
    ).toBeVisible();
    expect(
      within(lowerCustom).queryByRole("link", { name: "对话" }),
    ).toBeNull();
    expect(
      within(lowerCustom).queryByRole("link", { name: "HUB" }),
    ).toBeNull();
    expect(within(lowerCustom).getByTestId("desktop-rail-add-tab")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "更多应用" }));
    const dialog = await screen.findByRole("dialog", { name: "自定义加载区" });
    await waitFor(() => {
      expect(dialog).toBeVisible();
    });

    // Popover shows lower-zone customizable items & quick open triggers without top-5 duplicates
    expect(dialog).toHaveTextContent("知识库");
    expect(dialog).toHaveTextContent("任务与运行记录");
    expect(dialog).toHaveTextContent("自动化");
    expect(dialog).toHaveTextContent("邮箱");
    expect(dialog).toHaveTextContent("项目管理");
    expect(dialog).toHaveTextContent("+ 网页标签");
    expect(dialog).toHaveTextContent("+ 文件标签");
    for (const topPermanent of ["对话", "HUB", "助手", "组织"]) {
      expect(
        within(dialog).queryByRole("link", { name: topPermanent }),
      ).toBeNull();
    }
  });

  it("auto-registers opened file tabs with DingTalk badges and lets users add & close webpage tabs", async () => {
    const user = userEvent.setup();
    renderShell("/workspace/file?path=docs%2Freport.pdf&title=%E5%AD%A3%E5%BA%A6%E6%B1%87%E6%8A%A5.pdf");

    const lowerCustom = screen.getByTestId("desktop-rail-custom");
    const pdfLink = await within(lowerCustom).findByRole("link", {
      name: "季度汇报.pdf",
    });
    expect(pdfLink).toHaveAttribute("aria-current", "page");
    expect(within(pdfLink).getByText("PDF")).toBeVisible();

    // Quick-add a webpage tab from the lower zone "+" trigger
    await user.click(within(lowerCustom).getByTestId("desktop-rail-add-tab"));
    const addDialog = await screen.findByRole("dialog", {
      name: "打开到左侧加载区",
    });
    await user.type(within(addDialog).getByLabelText("网页地址"), "linear.app");
    await user.type(within(addDialog).getByLabelText("显示名称（可选）"), "Linear");
    await user.click(within(addDialog).getByRole("button", { name: "打开标签" }));

    const linearLink = await within(lowerCustom).findByRole("link", {
      name: "Linear",
    });
    expect(linearLink).toHaveAttribute("aria-current", "page");

    // Close the PDF tab while Linear remains open
    await user.click(
      within(lowerCustom).getByRole("button", { name: "关闭标签 季度汇报.pdf" }),
    );
    await waitFor(() => {
      expect(
        within(lowerCustom).queryByRole("link", { name: "季度汇报.pdf" }),
      ).toBeNull();
    });
    expect(
      within(lowerCustom).getByRole("link", { name: "Linear" }),
    ).toBeVisible();
  });

  it("keeps top toolbar free of duplicate tabs while letting lower DingTalk dock and Workbench switch in 1 click", async () => {
    const user = userEvent.setup();
    renderShell("/workspace/workbench");

    expect(screen.queryByTestId("desktop-top-tabs")).toBeNull();

    // Open a file tab and a webpage tab consecutively without closing either
    await user.click(screen.getByRole("link", { name: "打开需求文档" }));
    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/file",
    );

    await user.click(screen.getByRole("link", { name: "打开示例网页" }));
    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/web-app",
    );

    // Top horizontal tab bar remains absent; both tabs live in lower DingTalk dock
    expect(screen.queryByTestId("desktop-top-tabs")).toBeNull();

    const lowerCustom = screen.getByTestId("desktop-rail-custom");
    const docLink = await within(lowerCustom).findByRole("link", {
      name: "需求方案.docx",
    });
    const webLink = await within(lowerCustom).findByRole("link", {
      name: "Linear",
    });
    expect(docLink).toBeVisible();
    expect(webLink).toHaveAttribute("aria-current", "page");

    // Switch back to the Word document in 1 click without closing Linear
    await user.click(docLink);
    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/file",
    );
    expect(
      within(lowerCustom).getByRole("link", { name: "需求方案.docx" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(lowerCustom).getByRole("link", { name: "Linear" }),
    ).toBeVisible();

    // Switch straight to Workbench in 1 click via top core rail while keeping dock tabs open
    const topCore = screen.getByTestId("desktop-rail-core");
    await user.click(within(topCore).getByRole("link", { name: "工作台" }));
    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/workbench",
    );
    expect(
      within(lowerCustom).getByRole("link", { name: "需求方案.docx" }),
    ).toBeVisible();
    expect(
      within(lowerCustom).getByRole("link", { name: "Linear" }),
    ).toBeVisible();

    // Open a file tab again, open "..." popover, and verify clicking Workbench closes popover + navigates in 1 click
    await user.click(
      within(lowerCustom).getByRole("link", { name: "需求方案.docx" }),
    );
    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/file",
    );

    await user.click(screen.getByRole("button", { name: "更多应用" }));
    expect(
      await screen.findByRole("dialog", { name: "自定义加载区" }),
    ).toBeVisible();

    await user.click(within(topCore).getByRole("link", { name: "工作台" }));
    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/workbench",
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "自定义加载区" }),
      ).toBeNull();
    });
    expect(
      within(lowerCustom).getByRole("link", { name: "需求方案.docx" }),
    ).toBeVisible();
  });

  it("restores last Workbench route, supports quick workspace file picker, and provides dock tab context menu", async () => {
    const user = userEvent.setup();
    apiGetMock.mockImplementation(async (path: string) => {
      if (path === "/api/fs/roots") {
        return {
          entries: [
            { name: "data", path: "E:\\workspace", type: "dir", depth: 0 },
          ],
        };
      }
      if (path === "/api/fs/tree") {
        return {
          entries: [
            {
              name: "需求方案.docx",
              path: "preview-demo/需求方案.docx",
              type: "file",
              depth: 1,
            },
            {
              name: "README.md",
              path: "README.md",
              type: "file",
              depth: 0,
            },
          ],
        };
      }
      return { entries: [] };
    });

    saveLastWorkbenchRoute("/workspace/design?section=overview");
    renderShell("/workspace/web-app?url=https%3A%2F%2Flinear.app%2F&title=Linear");

    // Clicking top-core "工作台" restores the last visited Workbench sub-route
    const topCore = screen.getByTestId("desktop-rail-core");
    expect(
      within(topCore).getByRole("link", { name: "工作台" }).getAttribute("href"),
    ).toBe("/workspace/design?section=overview");

    // Quick-open "+" -> "文件标签" shows workspace files and opens one cleanly
    const lowerCustom = screen.getByTestId("desktop-rail-custom");
    await user.click(within(lowerCustom).getByTestId("desktop-rail-add-tab"));
    const addDialog = await screen.findByRole("dialog", {
      name: "打开到左侧加载区",
    });
    await user.click(within(addDialog).getByRole("tab", { name: "文件标签" }));
    const fileList = await within(addDialog).findByTestId(
      "dock-file-picker-list",
    );
    const pickBtn = await within(fileList).findByRole("button", {
      name: /需求方案\.docx/,
    });
    await user.click(pickBtn);

    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/file",
    );
    const docLink = await within(lowerCustom).findByRole("link", {
      name: "需求方案.docx",
    });
    expect(docLink).toBeVisible();
    const docQuery = new URLSearchParams(
      docLink.getAttribute("href")?.split("?")[1] ?? "",
    );
    expect(docQuery.get("path")).toBe("E:\\workspace\\preview-demo\\需求方案.docx");
    expect(
      within(lowerCustom).getByRole("link", { name: "Linear" }),
    ).toBeVisible();

    // Right-click dock tab -> pin, then reopen -> close other tabs
    fireEvent.contextMenu(docLink);
    const menu = await screen.findByTestId("desktop-rail-tab-context-menu");
    await user.click(within(menu).getByText("固定到加载区"));

    fireEvent.contextMenu(docLink);
    const menuAgain = await screen.findByTestId(
      "desktop-rail-tab-context-menu",
    );
    expect(within(menuAgain).getByText("取消固定")).toBeVisible();
    await user.click(within(menuAgain).getByText("关闭其他标签"));

    await waitFor(() => {
      expect(
        within(lowerCustom).queryByRole("link", { name: "Linear" }),
      ).toBeNull();
    });
    expect(
      within(lowerCustom).getByRole("link", { name: "需求方案.docx" }),
    ).toBeVisible();

    // Verify top-core Workbench navigates directly to saved sub-route from file viewer
    await user.click(within(topCore).getByRole("link", { name: "工作台" }));
    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "/workspace/design?section=overview",
    );
  });

  it("closes More apps on Escape without leaving a sticky tooltip", async () => {
    const user = userEvent.setup();
    renderShell("/workspace/workbench");

    await user.click(screen.getByRole("button", { name: "更多应用" }));
    await screen.findByRole("dialog", { name: "自定义加载区" });

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "自定义加载区" }),
      ).toBeNull();
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("preserves presentation=workbench across rail, dock links, and add dialog navigations without polluting storage", async () => {
    const user = userEvent.setup();
    renderShell("/workspace/workbench?presentation=workbench");

    const topCore = screen.getByTestId("desktop-rail-core");
    expect(
      within(topCore).getByRole("link", { name: "对话" }).getAttribute("href"),
    ).toContain("presentation=workbench");
    expect(
      within(topCore).getByRole("link", { name: "工作台" }).getAttribute("href"),
    ).toContain("presentation=workbench");
    expect(
      within(topCore).getByRole("link", { name: "HUB" }).getAttribute("href"),
    ).toContain("presentation=workbench");
    expect(
      within(topCore).getByRole("link", { name: "组织" }).getAttribute("href"),
    ).toContain("presentation=workbench");

    const lowerCustom = screen.getByTestId("desktop-rail-custom");
    expect(
      within(lowerCustom).getByRole("link", { name: "知识库" }).getAttribute("href"),
    ).toContain("presentation=workbench");

    await user.click(within(lowerCustom).getByTestId("desktop-rail-add-tab"));
    const addDialog = await screen.findByRole("dialog", {
      name: "打开到左侧加载区",
    });
    await user.type(within(addDialog).getByLabelText("网页地址"), "linear.app");
    await user.type(within(addDialog).getByLabelText("显示名称（可选）"), "Linear");
    await user.click(within(addDialog).getByRole("button", { name: "打开标签" }));

    expect(screen.getByTestId("shell-location")).toHaveTextContent(
      "presentation=workbench",
    );
    const linearLink = await within(lowerCustom).findByRole("link", {
      name: "Linear",
    });
    expect(linearLink.getAttribute("href")).toContain("presentation=workbench");
    const storedTabs = JSON.parse(
      localStorage.getItem("echo.desktop.open-tabs.v1:anonymous") || "[]",
    ) as Array<{ to: string }>;
    expect(storedTabs[0]?.to).not.toContain("presentation=workbench");
  });

  it("renders registered WorkbenchStatusBar inline inside desktop-toolbar", () => {
    registerWorkbenchStatusBar(
      ({ embeddedInWindow, activeAgentId, currentSearch, variant }) => (
        <div
          data-testid="mock-host-toolbar"
          data-variant={variant}
          data-embedded={String(embeddedInWindow)}
          data-agent={activeAgentId}
        >
          {currentSearch}
        </div>
      ),
    );
    renderShell("/workspace/realtime/new?presentation=workbench");

    const toolbar = screen.getByRole("banner", { name: "Echo AI" });
    const hostActions = within(toolbar).getByTestId("mock-host-toolbar");
    expect(hostActions).toBeVisible();
    expect(hostActions).toHaveAttribute("data-variant", "toolbar");
    expect(hostActions).toHaveAttribute("data-embedded", "false");
  });

  it("sets embedded window attributes, Ctrl Shift P hint, and triggers CommandPalette on search click", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route element={<DesktopWorkspaceShell embeddedInWindow />}>
          <Route path="*" element={<ShellOutletProbe />} />
        </Route>
      </Routes>,
      {
        initialRoute: "/workspace/realtime/new",
        locale: "zh-CN",
      },
    );

    const shell = screen.getByTestId("desktop-workspace-shell");
    expect(shell).toHaveAttribute("data-embedded-window", "true");
    expect(shell.style.paddingTop).toBe("0px");
    const toolbar = screen.getByRole("banner", { name: "Echo AI" });
    expect(toolbar.style.paddingLeft).toBe("72px");
    expect(within(toolbar).getByText("Ctrl Shift P")).toBeInTheDocument();

    const palette = screen.getByTestId("mock-command-palette");
    expect(palette).toHaveAttribute("data-embedded", "true");
    expect(palette).toHaveAttribute("data-open-signal", "0");
    await user.click(within(toolbar).getByRole("button", { name: "搜索或跳转…" }));
    expect(palette).toHaveAttribute("data-open-signal", "1");
  });

  it("marks desktop-toolbar as browser surface on /workspace/browser", () => {
    renderShell("/workspace/browser?presentation=workbench");
    const toolbar = screen.getByRole("banner", { name: "Echo AI" });
    expect(toolbar).toHaveAttribute("data-surface", "browser");
  });

  it("toggles between Personal Focus mode and Team Workbench from the left rail", async () => {
    const user = userEvent.setup();
    renderShell("/workspace/workbench");

    const shell = screen.getByTestId("desktop-workspace-shell");
    const topCore = screen.getByTestId("desktop-rail-core");
    const toggle = screen.getByTestId("desktop-focus-mode-toggle");

    expect(shell).toHaveAttribute("data-workspace-mode", "team");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(within(topCore).getByRole("link", { name: "组织" })).toBeVisible();
    expect(screen.getByTestId("desktop-rail-custom")).toBeVisible();

    await user.click(toggle);

    expect(shell).toHaveAttribute("data-workspace-mode", "focus");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(within(topCore).queryByRole("link", { name: "组织" })).toBeNull();
    expect(within(topCore).queryByRole("link", { name: "HUB" })).toBeNull();
    expect(within(topCore).getByRole("link", { name: "对话" })).toBeVisible();
    expect(within(topCore).getByRole("link", { name: "助手" })).toBeVisible();
    expect(screen.queryByTestId("desktop-rail-custom")).toBeNull();

    await user.click(toggle);

    expect(shell).toHaveAttribute("data-workspace-mode", "team");
    expect(within(topCore).getByRole("link", { name: "组织" })).toBeVisible();
    expect(screen.getByTestId("desktop-rail-custom")).toBeVisible();
  });
});
