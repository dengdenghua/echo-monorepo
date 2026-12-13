import { QueryClient } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { accountApi } from "@/core/account/api";
import { EchoAPIError } from "@/core/api/request";
import type * as AccountApiModule from "@/core/account/api";
import { fetchAntigravityQuota } from "@/core/agents/antigravity-status";
import type * as AntigravityStatusModule from "@/core/agents/antigravity-status";
import { fetchDshQuota } from "@/core/agents/dsh-status";
import { claimCodeBuddyCredits, claimWorkBuddyDaily, connectCodeBuddyCredits, fetchCodeBuddyCredits } from "@/core/agents/codebuddy-status";
import type * as DshStatusModule from "@/core/agents/dsh-status";
import { getCoderAccount, getCoderRateLimits } from "@/core/coder/api";
import type * as CoderApiModule from "@/core/coder/api";
import { openEngineAccountSetup } from "@/core/models/setup";
import { octApi } from "@/core/oct/api";
import type * as OctApiModule from "@/core/oct/api";

import { CodeBuddyCreditIndicator, CodeBuddyLinkedBalanceSection, SessionEngineQuotaSection } from "./session-engine-quota";

const optionalAuth = vi.hoisted(() => vi.fn());
vi.mock("@/providers/AuthProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/AuthProvider")>()),
  useOptionalAuth: optionalAuth,
}));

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
  claimWorkBuddyDaily: vi.fn(),
}));

describe("SessionEngineQuotaSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    optionalAuth.mockReset();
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
    expect(screen.queryByRole("button", { name: "Read WorkBuddy balance" })).toBeNull();
    expect(screen.queryByText(/Open your profile menu in WorkBuddy, then select/)).toBeNull();
    expect(screen.getByRole("link", { name: "Open WorkBuddy" })).toHaveAttribute("href", "workbuddy://home");
    expect(screen.getByText("Credits left").parentElement).toHaveTextContent("—");
    await userEvent.click(connect);
    await waitFor(() => expect(screen.getByText("Credits left").parentElement).toHaveTextContent(String(balance)));
    expect(screen.getByText("No usage recorded")).toBeInTheDocument();
  });

  it.each(["sign_in", "unavailable"] as const)("offers a read from the local desktop to its verified owner when %s", async (status) => {
    vi.mocked(fetchCodeBuddyCredits).mockImplementation(async (_signal, refresh) => refresh
      ? { status: "ready", balance: 108.75, source: "workbuddy_desktop", desktop_account: "Desk User", observed_at: 1796832000 }
      : { status, balance: null, desktop_available: true });
    renderWithProviders(
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />,
      { locale: "en-US" },
    );
    const read = await screen.findByRole("button", { name: "Read WorkBuddy balance" });
    const hint = "Open your profile menu in WorkBuddy, then select “Read WorkBuddy balance” here.";
    expect(screen.getByText(hint)).toBeInTheDocument();
    expect(fetchCodeBuddyCredits).not.toHaveBeenCalledWith(undefined, true);
    await userEvent.click(read);
    expect(await screen.findByText("108.75", { selector: "strong" })).toBeInTheDocument();
    expect(fetchCodeBuddyCredits).toHaveBeenCalledWith(undefined, true);
    expect(connectCodeBuddyCredits).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Read WorkBuddy balance" })).toBeNull();
    expect(screen.queryByText(hint)).toBeNull();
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

  it("does not expose cached account credits or controls to an anonymous workspace", async () => {
    optionalAuth.mockReturnValue({ user: null, authStatus: { enabled: false } });
    const client = new QueryClient();
    client.setQueryData(["session-quota", "codebuddy-portal", "local"], { status: "ready", balance: 1234 });
    const empty = { requests: 0, total_tokens: 0, input_tokens: 0, output_tokens: 0, cost_usd: "0" };
    vi.mocked(accountApi.getEngineUsageSummary).mockResolvedValueOnce({
      engine: "codebuddy", today: empty, last_5h: empty, last_7d: empty, thread: empty,
    });
    renderWithProviders(<>
      <CodeBuddyCreditIndicator showProvider />
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />
    </>, { queryClient: client, locale: "en-US" });
    expect(await screen.findByText("No usage recorded")).toBeInTheDocument();
    expect(screen.queryByText(/1,234/)).toBeNull();
    expect(screen.queryByText("CodeBuddy account credits")).toBeNull();
    expect(fetchCodeBuddyCredits).not.toHaveBeenCalled();
  });

  it("shows the balance on the conversation header before opening the panel", async () => {
    vi.mocked(fetchCodeBuddyCredits).mockResolvedValue({ status: "ready", balance: 1234 });
    renderWithProviders(<CodeBuddyCreditIndicator />, { locale: "en-US" });
    expect(await screen.findByText("1,234")).toBeInTheDocument();
    expect(connectCodeBuddyCredits).not.toHaveBeenCalled();
    expect(claimCodeBuddyCredits).not.toHaveBeenCalled();
  });

  it("shows only the linked account and names its provider on other engine surfaces", async () => {
    const client = new QueryClient();
    renderWithProviders(<>
      <CodeBuddyCreditIndicator showProvider />
      <CodeBuddyLinkedBalanceSection enabled inMenu={false} />
    </>, { queryClient: client });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByText("CodeBuddy account credits")).toBeNull();
    expect(screen.queryByText("Connect website account")).toBeNull();
    vi.mocked(fetchCodeBuddyCredits).mockResolvedValue({ status: "ready", source: "workbuddy_desktop", balance: 0 });
    await act(() => client.invalidateQueries({ queryKey: ["session-quota", "codebuddy-portal"] }));
    expect(await screen.findByText("WorkBuddy")).toBeInTheDocument();
    expect(screen.getAllByText("0")).toHaveLength(2);
    expect(screen.getByText("CodeBuddy account credits")).toBeInTheDocument();
    expect(screen.queryByText("Local usage")).toBeNull();
    expect(accountApi.getEngineUsageSummary).not.toHaveBeenCalled();
    client.clear();
  });

  it.each(["available", "claimed", "unknown"] as const)("shows the desktop balance and its observation time when daily status is %s", async (state) => {
    const now = new Date();
    const day = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
    vi.mocked(fetchCodeBuddyCredits).mockResolvedValue({
      status: "ready", balance: 361.89, source: "workbuddy_desktop", desktop_account: "Desk User",
      observed_at: Math.floor(now.getTime() / 1000),
      daily: state === "unknown" ? null : { date: day, amount: 100, state },
    });
    renderWithProviders(<>
      <CodeBuddyCreditIndicator />
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />
    </>, { locale: "en-US" });
    const note = `WorkBuddy Desktop · Desk User · Last read ${now.toLocaleTimeString("en-US", {
      hour: "2-digit", minute: "2-digit", hour12: false,
    })}`;
    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(screen.getByTitle(note)).toHaveTextContent("361.89");
    expect(screen.getByText("361.89", { selector: "strong" })).toBeInTheDocument();
    if (state === "claimed") {
      expect(screen.getByText("Claimed today")).toBeInTheDocument();
    } else {
      expect(screen.getByRole("link", { name: "Open WorkBuddy" })).toHaveAttribute("href", "workbuddy://home");
    }
    expect(screen.queryByRole("button", { name: "Claim today’s gift" })).toBeNull();
    expect(screen.queryByText("Credit rewards are unavailable")).toBeNull();
    expect(connectCodeBuddyCredits).not.toHaveBeenCalled();
    expect(claimWorkBuddyDaily).not.toHaveBeenCalled();
  });

  it("preserves the last desktop reading and explains a failed manual refresh", async () => {
    vi.mocked(fetchCodeBuddyCredits).mockImplementation(async (_signal, refresh) => ({
      status: "ready", balance: 321.50, source: "workbuddy_desktop", desktop_account: "Desk User",
      observed_at: 1796832000, desktop_refresh_unavailable: refresh === true,
    }));
    renderWithProviders(
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />,
      { locale: "en-US" },
    );
    const message = "Couldn’t refresh the balance. Showing the last reading from WorkBuddy Desktop. Open your profile menu in WorkBuddy, then refresh here.";
    expect(await screen.findByText("321.5", { selector: "strong" })).toBeInTheDocument();
    expect(screen.queryByText(message)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Refresh quota" }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText("321.5", { selector: "strong" })).toBeInTheDocument();
  });

  it("keeps the timestamped portal balance after a temporary server failure and allows a retry", async () => {
    const credits = vi.mocked(fetchCodeBuddyCredits);
    credits.mockResolvedValue({ status: "unavailable", balance: 0, observed_at: 1796832000 });
    renderWithProviders(<>
      <CodeBuddyCreditIndicator showProvider />
      <CodeBuddyLinkedBalanceSection enabled inMenu={false} />
    </>, { locale: "en-US" });
    expect(await screen.findByText(/Showing the last known balance/)).toBeInTheDocument();
    expect(screen.getByText(/Last read/)).toBeInTheDocument();
    expect(screen.getAllByText("0")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Connect website account" })).toBeNull();
    credits.mockResolvedValue({ status: "ready", balance: 12.25 });
    await userEvent.click(screen.getByRole("button", { name: "Refresh quota" }));
    await waitFor(() => expect(screen.getAllByText("12.25")).toHaveLength(2));
    expect(screen.queryByText(/Showing the last known balance/)).toBeNull();
  });

  it.each(["poll", "button"] as const)("keeps the known balance when a %s fails and recovers on retry", async (method) => {
    const client = new QueryClient();
    const credits = vi.mocked(fetchCodeBuddyCredits);
    credits.mockResolvedValue({ status: "ready", balance: 351.30, source: "workbuddy_desktop", observed_at: 1796832000 });
    renderWithProviders(<>
      <CodeBuddyCreditIndicator />
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />
    </>, { queryClient: client });
    await waitFor(() => expect(screen.getAllByText("351.3")).toHaveLength(2));
    credits.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    if (method === "poll") {
      await act(() => client.refetchQueries({ queryKey: ["session-quota", "codebuddy-portal"] }));
    } else {
      await userEvent.click(screen.getByRole("button", { name: "Refresh quota" }));
    }
    expect(await screen.findByText(/Showing the last known balance/)).toBeInTheDocument();
    expect(screen.getAllByText("351.3")).toHaveLength(2);
    credits.mockResolvedValue({ status: "ready", balance: 350 });
    await userEvent.click(screen.getByRole("button", { name: "Refresh quota" }));
    await waitFor(() => expect(screen.getAllByText("350")).toHaveLength(2));
    expect(screen.queryByText(/Showing the last known balance/)).toBeNull();
    credits.mockRejectedValueOnce(new EchoAPIError("Forbidden", 403, null));
    await act(() => client.refetchQueries({ queryKey: ["session-quota", "codebuddy-portal"] }));
    await waitFor(() => expect(screen.queryAllByText("350")).toHaveLength(0));
    credits.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await act(() => client.refetchQueries({ queryKey: ["session-quota", "codebuddy-portal"] }));
    expect(screen.queryAllByText("350")).toHaveLength(0);
    client.clear();
  });

  it.each(["available", "claimed"] as const)("keeps the daily station separate from growth rewards when %s", async (state) => {
    const day = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    vi.mocked(fetchCodeBuddyCredits).mockResolvedValue({
      status: "ready", balance: 361.89, rewards: [], daily: { date: day, amount: 100, state },
    });
    vi.mocked(claimWorkBuddyDaily).mockResolvedValue({
      status: "ready", balance: 458.24, rewards: [],
      daily: { date: day, amount: 100, state: "claimed" }, claim_result: "claimed",
    });
    renderWithProviders(
      <SessionEngineQuotaSection engine="codebuddy" threadId="cb" enabled sectionLabelClass="text-xs" />,
      { locale: "en-US" },
    );
    expect(await screen.findByText("100 credits per day")).toBeInTheDocument();
    expect(screen.getByText("Credits left").parentElement).toHaveTextContent("361.89");
    expect(claimWorkBuddyDaily).not.toHaveBeenCalled();
    if (state === "available") {
      await userEvent.click(screen.getByRole("button", { name: "Claim today’s gift" }));
      expect(await screen.findByText("Claimed today")).toBeInTheDocument();
      expect(claimWorkBuddyDaily).toHaveBeenCalledExactlyOnceWith(day);
      expect(screen.getByText("Credits left").parentElement).toHaveTextContent("458.24");
    } else {
      expect(screen.getByText("Claimed today")).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Claim today’s gift" })).toBeNull();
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
