import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeAll, describe, expect, test, vi } from "vitest";
import type * as TaskSpaceModule from "@/appliance/task-space";

import WorkspaceLayout from "@/app/workspace/layout";
import { registerOsWorkspaceExtensions } from "@/appliance/register-workspace-extensions";
import { DesktopWorkspaceShell } from "@/components/workspace/desktop-workspace-shell";
import { renderWithProviders } from "@/test/harness";

beforeAll(() => {
  registerOsWorkspaceExtensions();
});

vi.mock("@/core/engines/api", () => ({
  useEngines: () => ({ data: { engines: [] } }),
}));
vi.mock("@/core/workbench/availability", () => ({
  useWorkbenchAvailabilitySync: vi.fn(),
}));
vi.mock("@/core/workbench/use-workbench-packages", () => ({
  useWorkbenchPackages: () => ({
    installedSet: new Set<string>(),
    packageStatuses: new Map(),
    runtimeStatuses: new Map(),
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    invalidate: vi.fn(),
  }),
}));
vi.mock("@/components/store/use-personal-apps", () => ({
  usePersonalApps: () => ({
    data: { apps: [] },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/components/workspace/attention-notifier-host", () => ({
  AttentionNotifierHost: () => null,
}));
vi.mock("@/components/workspace/workspace-sidebar", () => ({
  WorkspaceSidebar: () => <aside data-testid="mock-workspace-sidebar">sidebar</aside>,
}));
vi.mock("@/components/workspace/sidebar-footer", () => ({
  AgentFooter: () => <div data-testid="mock-agent-footer" />,
}));
vi.mock("@/components/workspace/command-palette", () => ({
  CommandPalette: () => null,
}));
vi.mock("@/appliance/system-model-status", () => ({
  SystemModelStatus: ({ onOpenSettings }: { onOpenSettings: () => void }) => (
    <button onClick={onOpenSettings}>模型与用量</button>
  ),
}));
vi.mock("@/appliance/task-space", async (importOriginal) => {
  const actual = await importOriginal<typeof TaskSpaceModule>();
  return {
    ...actual,
    useEchoTaskProjection: () => ({
      projection: null,
      loading: false,
      error: null,
      refresh: vi.fn(),
      takeover: vi.fn(),
      resumeExecution: vi.fn(),
      decideApproval: vi.fn(),
    }),
  };
});

function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="os-shell-location">
      {`${location.pathname}${location.search}`}
    </div>
  );
}

describe("Echo OS full-screen workbench shell integration", () => {
  test("hosts WorkspaceLayout inside DesktopWorkspaceShell, renders OsWorkbenchStatusBar once in desktop-toolbar, and preserves presentation=workbench on rail clicks", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route element={<DesktopWorkspaceShell />}>
          <Route path="/workspace" element={<WorkspaceLayout />}>
            <Route path="realtime/:threadId" element={<LocationProbe />} />
            <Route path="workbench" element={<LocationProbe />} />
            <Route path="organizations" element={<LocationProbe />} />
            <Route path="*" element={<LocationProbe />} />
          </Route>
        </Route>
      </Routes>,
      {
        initialRoute: "/workspace/realtime/new?presentation=workbench",
        locale: "zh-CN",
      },
    );

    expect(screen.getByTestId("desktop-workspace-shell")).toBeInTheDocument();
    expect(screen.getByTestId("desktop-rail-core")).toBeInTheDocument();

    // Host status bar renders inline inside .desktop-toolbar with no duplicate full-width bar inside WorkspaceLayout.
    expect(screen.getAllByTestId("os-workbench-toolbar-actions")).toHaveLength(1);
    expect(
      screen.queryByRole("banner", { name: "工作台系统状态" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "任务空间" })).toBeVisible();
    expect(screen.getByRole("button", { name: "模型与用量" })).toBeVisible();
    expect(screen.getByRole("button", { name: "切换到桌面" })).toBeVisible();

    const topCore = screen.getByTestId("desktop-rail-core");
    await user.click(within(topCore).getByRole("link", { name: "工作台" }));
    expect(screen.getByTestId("os-shell-location")).toHaveTextContent(
      "/workspace/workbench?presentation=workbench",
    );

    await user.click(within(topCore).getByRole("link", { name: "组织" }));
    expect(screen.getByTestId("os-shell-location")).toHaveTextContent(
      "/workspace/organizations?presentation=workbench",
    );
  });
});
