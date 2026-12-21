import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@/core/i18n/context";
import { zhCN } from "@/core/i18n/locales";
import { EmbeddedAgentWorkspace } from "./embedded-agent-workspace";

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
vi.mock("@/components/workspace/sidebar-footer", () => ({
  AgentFooter: () => <div data-testid="mock-agent-footer" />,
}));
vi.mock("@/components/workspace/command-palette", () => ({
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

vi.mock("@/app/workspace/workspace-routes", () => ({
  createWorkspaceRoute: () => {
    function Task() {
      const navigate = useNavigate();
      return (
        <button
          onClick={() =>
            navigate("/workspace/realtime/created-thread?agent=coder")
          }
        >
          创建后定位
        </button>
      );
    }
    return <Route path="/workspace/*" element={<Task />} />;
  },
}));

it("mounts the unified DesktopWorkspaceShell and reports the actual task route to its desktop host after creating a thread", async () => {
  const onRouteChange = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
        <MemoryRouter initialEntries={["/desktop"]}>
          <EmbeddedAgentWorkspace onRouteChange={onRouteChange} />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByTestId("desktop-workspace-shell")).toHaveAttribute(
    "data-embedded-window",
    "true",
  );
  expect(screen.getByTestId("desktop-rail-core")).toBeInTheDocument();
  expect(onRouteChange).toHaveBeenCalledWith("/workspace/realtime/new");
  fireEvent.click(screen.getByRole("button", { name: "创建后定位" }));
  await waitFor(() =>
    expect(onRouteChange).toHaveBeenLastCalledWith(
      "/workspace/realtime/created-thread?agent=coder",
    ),
  );
});

it("triggers CommandPalette inside windowed workspace and promotes active route to full-screen workbench", async () => {
  function OuterProbe() {
    const location = useLocation();
    return (
      <output data-testid="outer-promoted-location">
        {`${location.pathname}${location.search}`}
      </output>
    );
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLocale="zh-CN" initialTranslations={zhCN}>
        <MemoryRouter initialEntries={["/desktop"]}>
          <Routes>
            <Route
              path="/desktop"
              element={<EmbeddedAgentWorkspace />}
            />
            <Route path="*" element={<OuterProbe />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );

  // The shell lazy-loads the palette and onboarding under one Suspense boundary.
  const palette = await screen.findByTestId("mock-command-palette");
  expect(palette).toHaveAttribute("data-embedded", "true");
  expect(palette).toHaveAttribute("data-open-signal", "0");

  fireEvent.click(screen.getByRole("button", { name: "搜索或跳转…" }));
  expect(palette).toHaveAttribute("data-open-signal", "1");

  fireEvent.click(screen.getByRole("button", { name: "创建后定位" }));
  await waitFor(() =>
    expect(screen.getByTestId("desktop-window-promote-workbench")).toBeVisible(),
  );
  fireEvent.click(screen.getByTestId("desktop-window-promote-workbench"));
  expect(screen.getByTestId("outer-promoted-location")).toHaveTextContent(
    "/workspace/realtime/created-thread?agent=coder&presentation=workbench",
  );
});
