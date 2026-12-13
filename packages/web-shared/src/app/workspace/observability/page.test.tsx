import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { untypedApi } from "@/core/api/request";
import { renderWithProviders } from "@/test/harness";

const mocks = vi.hoisted(() => ({
  fetchAgentTraceTaskRuns: vi.fn(),
  getUsageAnalytics: vi.fn(),
  fetchEngineCatalog: vi.fn(),
  useModels: vi.fn(),
  useTasks: vi.fn(),
}));

vi.mock("@/core/account/api", () => ({
  accountApi: {
    getUsageAnalytics: mocks.getUsageAnalytics,
  },
}));
vi.mock("@/core/engines/catalog", () => ({
  fetchEngineCatalog: mocks.fetchEngineCatalog,
}));
vi.mock("@/core/agent-trace/api", () => ({
  fetchAgentTraceTaskRuns: mocks.fetchAgentTraceTaskRuns,
}));
vi.mock("@/core/models/hooks", () => ({
  useModels: mocks.useModels,
}));
vi.mock("@/core/tasks/hooks", () => ({
  useTasks: mocks.useTasks,
}));
vi.mock("@/core/auth/use-control-plane-access", () => ({
  useGlobalControlPlaneAccess: () => true,
}));
vi.mock("@/components/workspace/workspace-container", () => ({
  WorkspaceContainer: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  WorkspaceBody: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("@/components/workspace/agent-operator-panel", () => ({
  AgentOperatorPanel: () => <div data-testid="stub-agent-operator" />,
}));
vi.mock("@/components/workspace/run-review-panel", () => ({
  RunReviewPanel: () => <div data-testid="stub-run-review" />,
}));
vi.mock("@/components/workspace/operator-events-gate", () => ({
  OperatorEventsGate: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("./flagship-benchmark-panel", () => ({
  FlagshipBenchmarkPanel: () => (
    <div data-testid="flagship-benchmark-panel">4 维标杆评测</div>
  ),
}));
vi.mock("./harness-eval-panel", () => ({
  HarnessEvalPanel: () => <div data-testid="harness-eval-panel" />,
}));
vi.mock("./rsi-evolution-panel", () => ({
  RsiEvolutionPanel: () => <div data-testid="rsi-evolution-panel" />,
}));
vi.mock("../diagnostics/page", () => ({
  DiagnosticsContent: ({ embedded }: { embedded?: boolean }) => (
    <div data-testid="stub-diagnostics" data-embedded={String(Boolean(embedded))} />
  ),
}));

import ObservabilityPage from "./page";

describe("ObservabilityPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.useModels.mockReturnValue({
      models: [
        {
          id: "deepseek-chat",
          name: "deepseek-chat",
          display_name: "DeepSeek",
          entry_id: "custom-deepseek",
          custom: true,
        },
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mocks.useTasks.mockReturnValue({
      data: { active: [], pending: [], paused: [] },
      refetch: vi.fn(),
    });
    mocks.fetchEngineCatalog.mockResolvedValue({
      schema: "echo.ecosystem_catalog.v1",
      revision: "1",
      engines: [],
    });
    mocks.getUsageAnalytics.mockResolvedValue({
      user_id: "local",
      period: "7d",
      totals: {
        input_tokens: 1000,
        uncached_input_tokens: 400,
        cached_tokens: 600,
        thinking_tokens: 100,
        output_tokens: 500,
        total_tokens: 1500,
        total_cost_usd: 0.0123,
        cache_hit_rate: 0.6,
        estimated_cache_savings_usd: 0.004,
        total_requests: 4,
        task_count: 1,
        avg_tokens_per_request: 375,
        avg_cost_per_request: 0.003,
      },
      windows: {
        "5h": { total_tokens: 1500, cost_usd: 0.0123, requests: 4 },
        today: { total_tokens: 1500, cost_usd: 0.0123, requests: 4 },
        "7d": { total_tokens: 1500, cost_usd: 0.0123, requests: 4 },
        "30d": { total_tokens: 1500, cost_usd: 0.0123, requests: 4 },
      },
      trend: [
        {
          key: "2026-12-11",
          label: "12-11",
          input_tokens: 1000,
          cached_tokens: 600,
          thinking_tokens: 100,
          output_tokens: 500,
          total_tokens: 1500,
          cost_usd: 0.0123,
          requests: 4,
        },
      ],
      by_engine: [
        {
          engine: "echo",
          requests: 4,
          input_tokens: 1000,
          cached_tokens: 600,
          thinking_tokens: 100,
          output_tokens: 500,
          total_tokens: 1500,
          cost_usd: 0.0123,
          share_pct: 100,
        },
      ],
      by_model: [
        {
          model: "deepseek-chat",
          engine: "echo",
          requests: 4,
          input_tokens: 1000,
          cached_tokens: 600,
          thinking_tokens: 100,
          output_tokens: 500,
          total_tokens: 1500,
          cost_usd: 0.0123,
          avg_cost_usd: 0.003,
          share_pct: 100,
        },
      ],
      by_task: [
        {
          task_id: "task-abc-123",
          thread_id: "thread-xyz",
          engine: "echo",
          model: "deepseek-chat",
          requests: 4,
          input_tokens: 1000,
          cached_tokens: 600,
          thinking_tokens: 100,
          output_tokens: 500,
          total_tokens: 1500,
          cost_usd: 0.0123,
          cache_hit_rate: 0.6,
          last_ts: "2026-12-11T09:50:00Z",
        },
      ],
      insights: [],
    });
    mocks.fetchAgentTraceTaskRuns.mockResolvedValue([
      {
        task_id: "task-abc-123",
        thread_id: "thread-xyz",
        title: "整理 Q4 架构评估报告",
        status: "completed",
        updated_at: new Date().toISOString(),
        tool_calls_started: 3,
        token_totals: { input_tokens: 1000, output_tokens: 500 },
      },
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: "ok", runtime: { version: "0.2.0" } }),
      })),
    );
    vi.spyOn(untypedApi, "get").mockImplementation(async (url: string) => {
      if (url.includes("/api/budget/summary")) {
        return {
          total_tokens: 1500,
          total_usd: 0.0123,
          commit_count: 4,
          task_count: 1,
          tasks: [
            {
              task_id: "task-abc-123",
              tokens: 1500,
              usd: 0.0123,
              commit_count: 4,
              last_ts: "2026-12-11T09:50:00Z",
            },
          ],
        } as never;
      }
      if (url.includes("/api/runtime/self-check")) {
        return {
          ready: true,
          version: "0.2.0",
          version_drift: {
            runtime_matches_pyproject: true,
            frontend_matches_runtime: true,
          },
          checks: [
            { id: "memory", passed: true, detail: "ok" },
            { id: "guards", passed: true, detail: "ok" },
          ],
        } as never;
      }
      return {} as never;
    });
  });

  it("defaults to plain-language 3-tab 运行中心 without developer clutter", async () => {
    renderWithProviders(<ObservabilityPage />, { locale: "zh-CN" });

    expect(screen.getByRole("heading", { name: "运行中心" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "总览" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "用量与花费" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "系统体检" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "开发者调试台" })).toBeNull();
    expect(screen.getByTestId("observability-owner-summary")).toBeInTheDocument();
    expect(screen.queryByTestId("flagship-benchmark-panel")).toBeNull();
  });

  it("shows human task titles and plain metrics under 用量与花费", async () => {
    renderWithProviders(<ObservabilityPage initialTab="resources" />, {
      locale: "zh-CN",
    });

    expect(await screen.findByText("整理 Q4 架构评估报告")).toBeInTheDocument();
    expect(screen.getByText("累计 Token")).toBeInTheDocument();
    expect(screen.getByText("Prompt 缓存命中率")).toBeInTheDocument();
    expect(screen.getAllByText("估算花费").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("模型调用次数")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "整理 Q4 架构评估报告" }),
    ).toHaveAttribute("href", "/workspace/realtime/thread-xyz");
  });

  it("shows plain-language SystemHealthCard under 系统体检 without nested diagnostics chrome", async () => {
    renderWithProviders(<ObservabilityPage initialTab="system" />, {
      locale: "zh-CN",
    });

    const card = await screen.findByTestId("system-health-card");
    expect(card).toBeInTheDocument();
    expect(await screen.findByText("系统运行一切正常")).toBeInTheDocument();
    expect(screen.getByTestId("health-tile-backend")).toHaveTextContent("在线正常");
    expect(screen.getByTestId("health-tile-selfcheck")).toHaveTextContent("2/2 通过");
  });

  it("reveals Developer Console on toggle and supports switching to benchmark & embedded diagnostics", async () => {
    renderWithProviders(<ObservabilityPage />, { locale: "zh-CN" });

    // First verify the subtle overview footer shortcut opens Developer Console
    fireEvent.click(screen.getByTestId("enter-observability-dev-mode"));
    expect(localStorage.getItem("echo:observability_dev_mode")).toBe("true");
    expect(screen.getByRole("tab", { name: "开发者调试台" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("flagship-benchmark-panel")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("dev-subtab-diagnostics"));
    expect(screen.getByTestId("stub-diagnostics")).toHaveAttribute(
      "data-embedded",
      "true",
    );

    // Toggling Developer mode off returns cleanly to the 3-tab user view
    fireEvent.click(screen.getByTestId("toggle-observability-dev-mode"));
    expect(localStorage.getItem("echo:observability_dev_mode")).toBe("false");
    expect(screen.queryByRole("tab", { name: "开发者调试台" })).toBeNull();
    expect(screen.getByTestId("observability-owner-summary")).toBeInTheDocument();
  });
});
