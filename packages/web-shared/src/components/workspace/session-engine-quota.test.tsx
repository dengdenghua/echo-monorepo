import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { accountApi } from "@/core/account/api";
import type * as AccountApiModule from "@/core/account/api";
import { fetchAntigravityQuota } from "@/core/agents/antigravity-status";
import type * as AntigravityStatusModule from "@/core/agents/antigravity-status";
import { fetchDshQuota } from "@/core/agents/dsh-status";
import { claimCodeBuddyCredits, connectCodeBuddyCredits, fetchCodeBuddyCredits } from "@/core/agents/codebuddy-status";
import type * as DshStatusModule from "@/core/agents/dsh-status";
import { getCoderAccount, getCoderRateLimits } from "@/core/coder/api";
import type * as CoderApiModule from "@/core/coder/api";
import { openEngineAccountSetup } from "@/core/models/setup";
import { octApi } from "@/core/oct/api";
import type * as OctApiModule from "@/core/oct/api";

import { CodeBuddyCreditIndicator, SessionEngineQuotaSection } from "./session-engine-quota";

vi.mock("@/core/account/api", async () => {
  const actual = await vi.importActual<typeof AccountApiModule>(
    "@/core/account/api",
  );
  return {
    ...actual,
    accountApi: {
      ...actual.accountApi,
      getEngineUsageSummary: vi.fn(),
    },
  };
});

vi.mock("@/core/agents/antigravity-status", async () => {
  const actual = await vi.importActual<typeof AntigravityStatusModule>(
    "@/core/agents/antigravity-status",
  );
  return {
    ...actual,
    fetchAntigravityQuota: vi.fn(),
  };
});

vi.mock("@/core/agents/dsh-status", async () => {
  const actual = await vi.importActual<typeof DshStatusModule>(
    "@/core/agents/dsh-status",
  );
  return {
    ...actual,
    fetchDshQuota: vi.fn(),
  };
});

vi.mock("@/core/oct/api", async () => {
  const actual = await vi.importActual<typeof OctApiModule>("@/core/oct/api");
  return {
    ...actual,
    octApi: {
      ...actual.octApi,
      get: vi.fn(),
      refresh: vi.fn(),
    },
  };
});

vi.mock("@/core/coder/api", async () => {
  const actual =
    await vi.importActual<typeof CoderApiModule>("@/core/coder/api");
  return {
    ...actual,
    getCoderAccount: vi.fn(),
    getCoderRateLimits: vi.fn(),
  };
});

vi.mock("@/core/models/setup", () => ({
  openEngineAccountSetup: vi.fn(),
}));

vi.mock("@/core/agents/codebuddy-status", () => ({
  fetchCodeBuddyCredits: vi.fn(),
  connectCodeBuddyCredits: vi.fn(),
  claimCodeBuddyCredits: vi.fn(),
}));

describe("SessionEngineQuotaSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchCodeBuddyCredits).mockResolvedValue({ status: "sign_in", balance: null });
  });

  it.each([0, 134.75])("displays the connected website balance of %s separately from usage", async (balance) => {
    vi.mocked(connectCodeBuddyCredits).mockResolvedValue({ status: "ready", balance });
    const empty = { requests: 0, total_tokens: 0, input_tokens: 0, output_tokens: 0, cost_usd: "0" };
    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValueOnce({
      engine: "codebuddy", today: empty, last_5h: empty, last_7d: empty, thread: empty,
    });
    renderWithProviders(
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />,
      { locale: "en-US" },
    );
    const connect = await screen.findByRole("button", { name: "Connect website account" });
    expect(screen.getByText("Credits left").parentElement).toHaveTextContent("—");
    await userEvent.click(connect);
    await waitFor(() => expect(screen.getByText("Credits left").parentElement).toHaveTextContent(String(balance)));
    expect(screen.getByText("No usage recorded")).toBeInTheDocument();
  });

  it("claims only the selected reward and shows the fresh official balance", async () => {
    vi.mocked(fetchCodeBuddyCredits).mockResolvedValue({
      status: "ready", balance: 12, rewards: [{ id: "task_a", title: "Completed task", credits: 20 }],
    });
    vi.mocked(claimCodeBuddyCredits).mockResolvedValue({
      status: "ready", balance: 30, rewards: [], claim_result: "claimed",
    });
    const empty = { requests: 0, total_tokens: 0, input_tokens: 0, output_tokens: 0, cost_usd: "0" };
    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValueOnce({
      engine: "codebuddy", today: empty, last_5h: empty, last_7d: empty, thread: empty,
    });
    renderWithProviders(
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />,
      { locale: "en-US" },
    );
    const claim = await screen.findByRole("button", { name: "Claim credits +20 · Completed task" });
    expect(claimCodeBuddyCredits).not.toHaveBeenCalled();
    await userEvent.click(claim);
    expect(await screen.findByText("Credits claimed")).toBeInTheDocument();
    expect(claimCodeBuddyCredits).toHaveBeenCalledExactlyOnceWith("task_a");
    expect(screen.getByText("Credits left").parentElement).toHaveTextContent("30");
    expect(screen.queryByRole("button", { name: /Claim credits/ })).toBeNull();
  });

  it("shows the balance on the conversation header before opening the panel", async () => {
    vi.mocked(fetchCodeBuddyCredits).mockResolvedValue({ status: "ready", balance: 1234 });
    renderWithProviders(<CodeBuddyCreditIndicator />, { locale: "en-US" });
    expect(await screen.findByText("1,234")).toBeInTheDocument();
    expect(connectCodeBuddyCredits).not.toHaveBeenCalled();
    expect(claimCodeBuddyCredits).not.toHaveBeenCalled();
  });

  it("shows live 5h/weekly quotas, group toggle, AI Credits, and refresh for Antigravity", async () => {
    vi.mocked(fetchAntigravityQuota)
      .mockResolvedValueOnce({
        available: true,
        remaining_credits: 320,
        fetched_at: 1_795_572_000,
        groups: [
          {
            id: "gemini",
            name: "Gemini Models",
            description: "Gemini 4 Neon",
            buckets: [
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_percent: 98.4,
                reset_time: "2026-11-25T06:37:40Z",
              },
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_percent: 87.5,
                reset_time: "2026-11-30T20:04:43Z",
              },
            ],
          },
          {
            id: "third_party",
            name: "Claude and GPT models",
            description: "",
            buckets: [
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_percent: 100,
                reset_time: null,
              },
              {
                id: "3p-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_percent: 3,
                reset_time: null,
              },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({
        available: true,
        remaining_credits: 300,
        fetched_at: 1_795_572_100,
        groups: [
          {
            id: "gemini",
            name: "Gemini Models",
            description: "",
            buckets: [
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_percent: 95,
                reset_time: null,
              },
            ],
          },
        ],
      });

    renderWithProviders(
      <SessionEngineQuotaSection
        engine="antigravity"
        modelLabel="antigravity/gemini-4-neon"
        threadId="thread-1"
        turnCount={1}
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );

    expect(await screen.findByText("98% left")).toBeInTheDocument();
    expect(screen.getByText("88% left")).toBeInTheDocument();
    expect(screen.getByText("320")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check quota" })).toHaveAttribute(
      "href",
      "https://antigravity.google/",
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Claude / GPT" }));
    expect(screen.getByText("100% left")).toBeInTheDocument();
    expect(screen.getByText("3% left")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Refresh quota" }));
    await waitFor(() => expect(screen.getByText("95% left")).toBeInTheDocument());
    expect(fetchAntigravityQuota).toHaveBeenLastCalledWith({ force: true });
  });

  it("falls back to rolling 5h/7d token windows when Antigravity CLI quota is unavailable", async () => {
    vi.mocked(fetchAntigravityQuota).mockResolvedValueOnce({
      available: false,
      groups: [],
      remaining_credits: null,
      fetched_at: null,
    });
    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValueOnce({
      engine: "antigravity",
      today: {
        input_tokens: 1800,
        output_tokens: 600,
        total_tokens: 2400,
        requests: 2,
        cost_usd: "0",
      },
      last_5h: {
        input_tokens: 1800,
        output_tokens: 600,
        total_tokens: 2400,
        requests: 2,
        cost_usd: "0",
      },
      last_7d: {
        input_tokens: 4500,
        output_tokens: 1500,
        total_tokens: 6000,
        requests: 4,
        cost_usd: "0",
      },
      thread: {
        input_tokens: 900,
        output_tokens: 300,
        total_tokens: 1200,
        requests: 1,
        cost_usd: "0",
      },
    });

    renderWithProviders(
      <SessionEngineQuotaSection
        engine="antigravity"
        threadId="thread-fallback"
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );

    expect(await screen.findByText("2.4K")).toBeInTheDocument();
    expect(screen.getByText("6K")).toBeInTheDocument();
    expect(screen.getByText("1.2K")).toBeInTheDocument();
  });

  it("highlights personal credits link plus rolling 5h/7d windows for CodeBuddy and OpenCode", async () => {
    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValueOnce({
      engine: "codebuddy",
      today: {
        input_tokens: 500,
        output_tokens: 100,
        total_tokens: 600,
        requests: 1,
        cost_usd: "0",
      },
      last_5h: {
        input_tokens: 500,
        output_tokens: 100,
        total_tokens: 600,
        requests: 1,
        cost_usd: "0",
      },
      last_7d: {
        input_tokens: 1500,
        output_tokens: 500,
        total_tokens: 2000,
        requests: 2,
        cost_usd: "0",
      },
      thread: {
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        requests: 0,
        cost_usd: "0",
      },
    });

    const first = renderWithProviders(
      <SessionEngineQuotaSection
        engine="codebuddy"
        threadId="thread-cb"
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );
    expect(await screen.findByText("600 tokens")).toBeInTheDocument();
    expect(screen.getByText("Local usage")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "CodeBuddy account credits" })).toHaveAttribute(
      "href",
      "https://www.codebuddy.cn/profile/plans-usage",
    );
    expect(screen.getByText("2K tokens")).toBeInTheDocument();
    expect(screen.getByText("No usage recorded")).toBeInTheDocument();
    first.unmount();

    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValueOnce({
      engine: "opencode",
      today: {
        input_tokens: 2000,
        output_tokens: 500,
        total_tokens: 2500,
        requests: 2,
        cost_usd: "0.042",
      },
      last_5h: {
        input_tokens: 2000,
        output_tokens: 500,
        total_tokens: 2500,
        requests: 2,
        cost_usd: "0.042",
      },
      last_7d: {
        input_tokens: 6000,
        output_tokens: 1000,
        total_tokens: 7000,
        requests: 5,
        cost_usd: "0.12",
      },
      thread: {
        input_tokens: 2000,
        output_tokens: 500,
        total_tokens: 2500,
        requests: 2,
        cost_usd: "0.042",
      },
    });

    renderWithProviders(
      <SessionEngineQuotaSection
        engine="opencode"
        threadId="thread-oc"
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );

    expect(await screen.findAllByText("2.5K · $0.04")).toHaveLength(2);
    expect(screen.getByText("7K · $0.12")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check quota" })).toHaveAttribute(
      "href",
      "https://opencode.ai/auth",
    );
  });

  it("distinguishes loading, failure, empty windows and a recorded zero on CodeBuddy refresh", async () => {
    const user = userEvent.setup();
    const empty = {
      requests: 0,
      total_tokens: 0,
      input_tokens: 0,
      output_tokens: 0,
      cost_usd: "0",
    };
    let fail!: (error: Error) => void;
    vi.mocked(accountApi.getEngineUsageSummary)
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      )
      .mockResolvedValueOnce({
        engine: "codebuddy",
        today: empty,
        thread: empty,
        last_5h: empty,
        last_7d: empty,
      })
      .mockResolvedValueOnce({
        engine: "codebuddy",
        today: empty,
        thread: empty,
        last_5h: { ...empty, requests: 1 },
      });
    renderWithProviders(
      <SessionEngineQuotaSection
        engine="codebuddy"
        threadId="test"
        enabled
        sectionLabelClass=""
      />,
      { locale: "en-US" },
    );
    expect(await screen.findByText("Reading usage…")).toBeVisible();
    expect(screen.queryByText("0 tokens")).toBeNull();
    fail(new Error("offline"));
    expect(await screen.findByText("Usage unavailable")).toBeVisible();
    expect(screen.queryByText("0 tokens")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Refresh local usage" }),
    );
    expect(await screen.findByText("No usage recorded")).toBeVisible();
    expect(screen.queryByText("0 tokens")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Refresh local usage" }),
    );
    expect(await screen.findByText("0 tokens")).toBeVisible();
    expect(screen.getByText("Usage unavailable")).toBeVisible();
  });

  it("renders both 5h primary and weekly secondary rate limits for ChatGPT Codex", async () => {
    vi.mocked(getCoderAccount).mockResolvedValueOnce({
      requires_openai_auth: false,
      account: {
        type: "chatgpt",
        email: "dev@example.com",
        plan_type: "plus",
      },
      login_id: null,
      login_error: null,
    });
    vi.mocked(getCoderRateLimits).mockResolvedValueOnce({
      buckets: [
        {
          limit_id: "codex-main",
          limit_name: null,
          plan_type: "plus",
          rate_limit_reached_type: null,
          primary: {
            used_percent: 25,
            remaining_percent: 75,
            window_duration_mins: 300,
            resets_at: Math.floor(Date.now() / 1000) + 3600,
          },
          secondary: {
            used_percent: 40,
            remaining_percent: 60,
            window_duration_mins: 10080,
            resets_at: Math.floor(Date.now() / 1000) + 86400 * 3,
          },
        },
      ],
      reset_credits_available: 2,
    });

    const connected = renderWithProviders(
      <SessionEngineQuotaSection
        engine="codex"
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );

    expect(await screen.findByText("75% left")).toBeInTheDocument();
    expect(screen.getByText("60% left")).toBeInTheDocument();
    expect(screen.getByText("5h limit")).toBeInTheDocument();
    expect(screen.getByText("Weekly")).toBeInTheDocument();
    expect(screen.getByText("Reset credits 2")).toBeInTheDocument();
    connected.unmount();

    vi.mocked(getCoderAccount).mockResolvedValueOnce({
      requires_openai_auth: true,
      account: null,
      login_id: null,
      login_error: null,
    });
    renderWithProviders(
      <SessionEngineQuotaSection
        engine="codex"
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );

    expect(
      await screen.findByText("Codex account not connected"),
    ).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(openEngineAccountSetup).toHaveBeenCalledWith("codex");
  });

  it("shows live OCT credits when linked and local 5h/7d fallback when offline for Echo", async () => {
    vi.mocked(octApi.get).mockResolvedValueOnce({
      oct_user_id: "u1",
      linked_at: 100,
      credits: { surplusCredits: 4250 },
    });
    vi.mocked(octApi.refresh).mockResolvedValueOnce({
      oct_user_id: "u1",
      linked_at: 100,
      credits: { surplusCredits: 4300 },
    });
    const linkedEchoUsage = {
      engine: "echo" as const,
      today: {
        input_tokens: 1000,
        output_tokens: 200,
        total_tokens: 1200,
        requests: 1,
        cost_usd: "0",
      },
      last_5h: {
        input_tokens: 1000,
        output_tokens: 200,
        total_tokens: 1200,
        requests: 1,
        cost_usd: "0",
      },
      last_7d: {
        input_tokens: 3000,
        output_tokens: 500,
        total_tokens: 3500,
        requests: 3,
        cost_usd: "0",
      },
      thread: {
        input_tokens: 1000,
        output_tokens: 200,
        total_tokens: 1200,
        requests: 1,
        cost_usd: "0",
      },
    };
    vi.mocked(accountApi.getEngineUsageSummary)
      .mockResolvedValueOnce(linkedEchoUsage)
      .mockResolvedValueOnce(linkedEchoUsage);

    const linked = renderWithProviders(
      <SessionEngineQuotaSection
        engine="echo"
        threadId="thread-echo"
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );
    expect(await screen.findByText("4,250")).toBeInTheDocument();
    expect(screen.getByText("1.2K")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Refresh quota" }));
    await waitFor(() =>
      expect(screen.getByText("4,300")).toBeInTheDocument(),
    );
    linked.unmount();

    vi.mocked(octApi.get).mockResolvedValueOnce(null);
    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValueOnce({
      engine: "echo",
      today: {
        input_tokens: 400,
        output_tokens: 100,
        total_tokens: 500,
        requests: 1,
        cost_usd: "0",
      },
      last_5h: {
        input_tokens: 400,
        output_tokens: 100,
        total_tokens: 500,
        requests: 1,
        cost_usd: "0",
      },
      last_7d: {
        input_tokens: 1000,
        output_tokens: 500,
        total_tokens: 1500,
        requests: 2,
        cost_usd: "0",
      },
      thread: {
        input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        requests: 0,
        cost_usd: "0",
      },
    });

    renderWithProviders(
      <SessionEngineQuotaSection
        engine="echo"
        threadId="thread-local"
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );
    expect(await screen.findByText("500")).toBeInTheDocument();
    expect(screen.getByText("1.5K")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows live CNY/USD balances and refresh for DeepSeek Harness (DSH)", async () => {
    vi.mocked(fetchDshQuota)
      .mockResolvedValueOnce({
        available: true,
        is_available: true,
        fetched_at: 1_795_572_000,
        balances: [
          {
            currency: "CNY",
            total_balance: "88.50",
            granted_balance: "8.50",
            topped_up_balance: "80.00",
          },
          {
            currency: "USD",
            total_balance: "4.20",
            granted_balance: "0.00",
            topped_up_balance: "4.20",
          },
        ],
      })
      .mockResolvedValueOnce({
        available: true,
        is_available: true,
        fetched_at: 1_795_572_100,
        balances: [
          {
            currency: "CNY",
            total_balance: "86.00",
            granted_balance: "6.00",
            topped_up_balance: "80.00",
          },
        ],
      });
    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValue({
      engine: "dsh",
      today: {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        requests: 1,
        cost_usd: "0",
      },
      last_5h: {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        requests: 1,
        cost_usd: "0",
      },
      last_7d: {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        requests: 1,
        cost_usd: "0",
      },
      thread: {
        input_tokens: 100,
        output_tokens: 50,
        total_tokens: 150,
        requests: 1,
        cost_usd: "0",
      },
    });

    renderWithProviders(
      <SessionEngineQuotaSection
        engine="dsh"
        modelLabel="dsh/deepseek-chat"
        threadId="thread-dsh"
        turnCount={1}
        enabled
        sectionLabelClass="text-xs"
      />,
      { locale: "en-US" },
    );

    expect(await screen.findByText("CNY 88.50")).toBeInTheDocument();
    expect(screen.getByText("USD 4.20")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check quota" })).toHaveAttribute(
      "href",
      "https://platform.deepseek.com/usage",
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Refresh quota" }));
    expect(await screen.findByText("CNY 86.00")).toBeInTheDocument();
    expect(fetchDshQuota).toHaveBeenLastCalledWith({ force: true });
  });
});
