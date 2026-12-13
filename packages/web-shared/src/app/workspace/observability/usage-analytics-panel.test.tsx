import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UsageAnalyticsResponse } from "@/core/account/api";
import { renderWithProviders } from "@/test/harness";
import { EngineQuotaStrip } from "./engine-quota-strip";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUsageAnalytics: vi.fn(),
  fetchAgentTraceTaskRuns: vi.fn(),
  fetchEngineCatalog: vi.fn(),
  getCoderAccount: vi.fn(),
  getCoderRateLimits: vi.fn(),
  fetchCodeBuddyCredits: vi.fn(),
  fetchAntigravityQuota: vi.fn(),
  fetchDshQuota: vi.fn(),
}));

vi.mock("@/providers/AuthProvider", () => ({ useOptionalAuth: mocks.auth }));

vi.mock("@/core/account/api", () => ({
  accountApi: {
    getUsageAnalytics: mocks.getUsageAnalytics,
  },
}));
vi.mock("@/core/agent-trace/api", () => ({
  fetchAgentTraceTaskRuns: mocks.fetchAgentTraceTaskRuns,
}));
vi.mock("@/core/engines/catalog", () => ({
  fetchEngineCatalog: mocks.fetchEngineCatalog,
}));
vi.mock("@/core/coder/api", () => ({
  getCoderAccount: mocks.getCoderAccount,
  getCoderRateLimits: mocks.getCoderRateLimits,
}));
vi.mock("@/core/agents/codebuddy-status", () => ({
  fetchCodeBuddyCredits: mocks.fetchCodeBuddyCredits,
}));
vi.mock("@/core/agents/antigravity-status", () => ({
  fetchAntigravityQuota: mocks.fetchAntigravityQuota,
}));
vi.mock("@/core/agents/dsh-status", () => ({
  fetchDshQuota: mocks.fetchDshQuota,
}));

import { UsageAnalyticsPanel } from "./usage-analytics-panel";

function makeAnalytics(
  overrides: Partial<UsageAnalyticsResponse> = {},
): UsageAnalyticsResponse {
  return {
    user_id: "local",
    period: "7d",
    totals: {
      input_tokens: 100_000,
      uncached_input_tokens: 40_000,
      cached_tokens: 60_000,
      thinking_tokens: 5_000,
      output_tokens: 20_000,
      total_tokens: 120_000,
      total_cost_usd: 0.42,
      cache_hit_rate: 0.6,
      estimated_cache_savings_usd: 0.1575,
      total_requests: 18,
      task_count: 2,
      avg_tokens_per_request: 6666.7,
      avg_cost_per_request: 0.023333,
    },
    windows: {
      "5h": { total_tokens: 25_000, cost_usd: 0.09, requests: 4 },
      today: { total_tokens: 45_000, cost_usd: 0.18, requests: 8 },
      "7d": { total_tokens: 120_000, cost_usd: 0.42, requests: 18 },
      "30d": { total_tokens: 300_000, cost_usd: 1.05, requests: 42 },
    },
    trend: [
      {
        key: "2026-12-10",
        label: "12-10",
        input_tokens: 30_000,
        cached_tokens: 18_000,
        thinking_tokens: 1_500,
        output_tokens: 6_000,
        total_tokens: 36_000,
        cost_usd: 0.12,
        requests: 6,
      },
      {
        key: "2026-12-11",
        label: "12-11",
        input_tokens: 70_000,
        cached_tokens: 42_000,
        thinking_tokens: 3_500,
        output_tokens: 14_000,
        total_tokens: 84_000,
        cost_usd: 0.3,
        requests: 12,
      },
    ],
    by_engine: [
      {
        engine: "echo",
        requests: 12,
        input_tokens: 70_000,
        cached_tokens: 42_000,
        thinking_tokens: 3_000,
        output_tokens: 14_000,
        total_tokens: 84_000,
        cost_usd: 0.32,
        share_pct: 70.0,
      },
      {
        engine: "codex",
        requests: 6,
        input_tokens: 30_000,
        cached_tokens: 18_000,
        thinking_tokens: 2_000,
        output_tokens: 6_000,
        total_tokens: 36_000,
        cost_usd: 0.1,
        share_pct: 30.0,
      },
    ],
    by_model: [
      {
        model: "deepseek-chat",
        engine: "echo",
        requests: 12,
        input_tokens: 70_000,
        cached_tokens: 42_000,
        thinking_tokens: 3_000,
        output_tokens: 14_000,
        total_tokens: 84_000,
        cost_usd: 0.32,
        avg_cost_usd: 0.026667,
        share_pct: 70.0,
      },
    ],
    by_task: [
      {
        task_id: "task-123",
        thread_id: "thread-abc",
        engine: "echo",
        model: "deepseek-chat",
        requests: 12,
        input_tokens: 70_000,
        cached_tokens: 42_000,
        thinking_tokens: 3_000,
        output_tokens: 14_000,
        total_tokens: 84_000,
        cost_usd: 0.32,
        cache_hit_rate: 0.6,
        last_ts: "2026-12-11T10:00:00Z",
      },
    ],
    insights: [
      {
        kind: "good",
        code: "cache_efficient",
        title: "Prompt 缓存复用表现优秀",
        detail: "缓存命中率达 60.0%，估算节省约 $0.1575。",
      },
    ],
    ...overrides,
  };
}

describe("UsageAnalyticsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockReturnValue(undefined);
    localStorage.clear();
    mocks.getUsageAnalytics.mockImplementation(async (period: string) =>
      makeAnalytics({ period }),
    );
    mocks.fetchAgentTraceTaskRuns.mockResolvedValue([
      {
        task_id: "task-123",
        thread_id: "thread-abc",
        title: "梳理核心模块架构债务",
        status: "completed",
      },
    ]);
    mocks.fetchEngineCatalog.mockResolvedValue({
      schema: "echo.ecosystem_catalog.v1",
      revision: "1",
      engines: [
        { id: "echo", display_name: "Echo", available: true, reason_code: null, reason: null, models: [], default_model: null, profile: null, capabilities: {} },
        { id: "codex", display_name: "Codex", available: false, reason_code: "unauthenticated", reason: null, models: [], default_model: null, profile: null, capabilities: {} },
      ],
    });
  });

  it("requests credits only for signed-in accounts and isolates the balance across account changes", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["observability", "engines-catalog"], {
      engines: [{ id: "codebuddy", available: true }],
    });
    const session = { authStatus: { enabled: true }, user: { actor_id: "local:one" } };
    mocks.auth.mockReturnValue({ ...session, user: null });
    mocks.fetchCodeBuddyCredits.mockResolvedValueOnce({ balance: 123.45 })
      .mockResolvedValueOnce({ balance: 0 });
    const strip = () => (
      <EngineQuotaStrip todayUsd={0} weekUsd={0} budgetAlert={{ dailyUsd: null, weeklyUsd: null }} />
    );
    const { rerender } = renderWithProviders(strip(), { queryClient: client });
    expect(mocks.fetchCodeBuddyCredits).not.toHaveBeenCalled();
    mocks.auth.mockReturnValue(session);
    rerender(strip());
    expect(await screen.findByTestId("quota-card-codebuddy")).toHaveTextContent("123.45");
    mocks.auth.mockReturnValue({ ...session, authStatus: { enabled: false } });
    rerender(strip());
    expect(screen.queryByTestId("quota-card-codebuddy")).not.toBeInTheDocument();
    mocks.auth.mockReturnValue({ ...session, user: { actor_id: "local:two" } });
    rerender(strip());
    expect(screen.queryByText("123.45")).not.toBeInTheDocument();
    expect(await screen.findByTestId("quota-card-codebuddy")).toHaveTextContent("0");
    mocks.auth.mockReturnValue({ ...session, user: null });
    rerender(strip());
    expect(screen.queryByTestId("quota-card-codebuddy")).not.toBeInTheDocument();
    expect(mocks.fetchCodeBuddyCredits).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["en-US", "5h", "Budget alert", "Echo Native", "e.g. 2.00"],
    ["zh-CN", "近 5 小时", "预算提醒", "Echo 原生", "例如 2.00"],
    ["ja-JP", "過去5時間", "予算アラート", "Echo ネイティブ", "例 2.00"],
    ["ko-KR", "최근 5시간", "예산 알림", "Echo 기본", "예시 2.00"],
  ] as const)("localizes usage controls and engine names in %s", async (locale, period, alert, engine, example) => {
    renderWithProviders(<UsageAnalyticsPanel />, { locale });
    expect(await screen.findByTestId("usage-period-5h")).toHaveTextContent(period);
    expect(await screen.findByTestId("usage-engine-breakdown")).toHaveTextContent(engine);
    const button = screen.getByTestId("btn-budget-alert-settings");
    expect(button).toHaveTextContent(alert);
    fireEvent.click(button);
    expect(screen.getByTestId("input-daily-budget")).toHaveAttribute("placeholder", example);
  });

  it("renders KPI cards, 4-way token breakdown, trend chart, engine/model attribution, and switches timeframes", async () => {
    renderWithProviders(<UsageAnalyticsPanel />, { locale: "zh-CN" });

    expect(await screen.findByText("梳理核心模块架构债务")).toBeInTheDocument();
    expect(screen.getByTestId("cost-total-tokens")).toHaveTextContent("120K");
    expect(screen.getByTestId("usage-total-cost")).toHaveTextContent("$0.42");
    expect(screen.getByTestId("usage-cache-hit-rate")).toHaveTextContent("60.0%");
    expect(screen.getByTestId("cost-commit-count")).toHaveTextContent("18");
    expect(screen.getByText("Prompt 缓存复用表现优秀")).toBeInTheDocument();
    expect(screen.getByTestId("trend-bar-2026-12-10")).toBeInTheDocument();
    expect(screen.getByTestId("trend-bar-2026-12-11")).toBeInTheDocument();
    expect(screen.getByTestId("usage-engine-breakdown")).toHaveTextContent("Echo 原生");
    expect(screen.getByTestId("usage-engine-breakdown")).toHaveTextContent("Codex");
    expect(screen.getByRole("link", { name: "梳理核心模块架构债务" })).toHaveAttribute(
      "href",
      "/workspace/realtime/thread-abc",
    );

    // Unconfigured Codex must never trigger rate-limit endpoint requests
    expect(mocks.getCoderAccount).not.toHaveBeenCalled();
    expect(mocks.getCoderRateLimits).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("usage-period-5h"));
    await waitFor(() => {
      expect(mocks.getUsageAnalytics).toHaveBeenCalledWith("5h", expect.anything());
    });
  });

  it("renders Codex 5h & weekly quota bars when Codex ChatGPT is connected, and tracks custom budget alerts", async () => {
    mocks.fetchEngineCatalog.mockResolvedValue({
      schema: "echo.ecosystem_catalog.v1",
      revision: "1",
      engines: [
        { id: "codex", display_name: "Codex", available: true, reason_code: null, reason: null, models: [], default_model: null, profile: null, capabilities: {} },
      ],
    });
    mocks.getCoderAccount.mockResolvedValue({
      account: { type: "chatgpt", email: "dev@example.com", plan_type: "plus" },
    });
    mocks.getCoderRateLimits.mockResolvedValue({
      plan_type: "plus",
      buckets: [
        {
          limit_id: "codex",
          limit_name: null,
          plan_type: "plus",
          rate_limit_reached_type: null,
          primary: {
            used_percent: 25,
            window_duration_mins: 300,
            resets_at: Math.floor(Date.now() / 1000) + 3600,
          },
          secondary: {
            used_percent: 40,
            window_duration_mins: 10080,
            resets_at: Math.floor(Date.now() / 1000) + 86400,
          },
        },
      ],
    });

    renderWithProviders(<UsageAnalyticsPanel />, { locale: "zh-CN" });

    const codexCard = await screen.findByTestId("quota-card-codex");
    expect(codexCard).toHaveTextContent("5 小时滚动窗口");
    expect(codexCard).toHaveTextContent("75%");
    expect(codexCard).toHaveTextContent("每周限额");
    expect(codexCard).toHaveTextContent("60%");

    // Configure daily budget cap of $0.10 (below $0.18 today spend -> exceeded)
    fireEvent.click(screen.getByTestId("btn-budget-alert-settings"));
    fireEvent.change(screen.getByTestId("input-daily-budget"), {
      target: { value: "0.10" },
    });
    fireEvent.click(screen.getByTestId("btn-save-budget-alert"));

    const budgetCard = await screen.findByTestId("quota-card-budget-alert");
    expect(budgetCard).toHaveTextContent("已超出每日预算");
  });
});
