import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import SubscriptionSettingsPage from "./subscription-settings-page";

const subscriptionMocks = vi.hoisted(() => ({
  subscription: null as null | Record<string, unknown>,
  cancel: vi.fn(),
  refetchSubscription: vi.fn(),
  refetchLink: vi.fn(),
  authUser: { user_id: "123", username: "123" } as {
    user_id: string;
    username?: string;
    provider?: string;
  },
  authEnabled: true,
  subscriptionArgs: [] as unknown[],
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: subscriptionMocks.authUser,
    authStatus: { enabled: subscriptionMocks.authEnabled },
  }),
}));

vi.mock("@/core/account", () => ({
  useSubscription: (args: unknown) => {
    subscriptionMocks.subscriptionArgs.push(args);
    return {
      data: subscriptionMocks.subscription,
      isLoading: false,
      isError: false,
      refetch: subscriptionMocks.refetchSubscription,
    };
  },
  useCancelSubscription: () => ({
    mutate: subscriptionMocks.cancel,
    isPending: false,
  }),
  useProfile: () => ({ data: undefined }),
}));

vi.mock("@/core/oct/hooks", () => ({
  useOctLink: () => ({
    data: null,
    isLoading: false,
    isError: true,
    refetch: subscriptionMocks.refetchLink,
  }),
  useOctGoods: () => ({
    data: [],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useCreateOrder: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@/components/workspace/pay-order-dialog", () => ({
  PayOrderDialog: () => null,
}));

describe("SubscriptionSettingsPage", () => {
  beforeEach(() => {
    subscriptionMocks.subscription = null;
    subscriptionMocks.authUser = { user_id: "123", username: "123" };
    subscriptionMocks.authEnabled = true;
    subscriptionMocks.subscriptionArgs = [];
    vi.clearAllMocks();
  });

  it("turns a missing billing link into an explained, recoverable state", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SubscriptionSettingsPage />, { locale: "zh-CN" });

    expect(screen.getByText("套餐暂时不可用")).toBeInTheDocument();
    expect(screen.getByText(/计费服务尚未连接/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新连接套餐服务" }));
    expect(subscriptionMocks.refetchLink).toHaveBeenCalledOnce();
  });

  it("renders the current plan name only once", () => {
    subscriptionMocks.subscription = { tier: "free" };
    renderWithProviders(<SubscriptionSettingsPage />, { locale: "zh-CN" });

    expect(screen.getAllByText("FREE")).toHaveLength(1);
  });

  it("does not repeat the fallback account label as a badge", () => {
    subscriptionMocks.authUser = { user_id: "123" };
    renderWithProviders(<SubscriptionSettingsPage />, { locale: "zh-CN" });

    expect(screen.getAllByText("当前登录账号")).toHaveLength(1);
  });

  it("requires confirmation before cancelling a paid subscription", async () => {
    const user = userEvent.setup();
    subscriptionMocks.subscription = {
      tier: "pro",
      auto_renew: true,
    };
    renderWithProviders(<SubscriptionSettingsPage />, { locale: "zh-CN" });

    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(subscriptionMocks.cancel).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "取消订阅？" });
    expect(dialog).toHaveTextContent("当前权益会保留到已付费周期结束");
    await user.click(screen.getByRole("button", { name: "取消订阅" }));
    expect(subscriptionMocks.cancel).toHaveBeenCalledOnce();
  });

  it("tells a local account it needs no plan instead of reporting an outage", () => {
    subscriptionMocks.authUser = {
      user_id: "local:ada",
      username: "ada",
      provider: "local",
    };
    renderWithProviders(<SubscriptionSettingsPage />, { locale: "zh-CN" });

    expect(screen.getByText("本地账户无需订阅")).toBeInTheDocument();
    expect(screen.queryByText("立即升级")).toBeNull();
    expect(screen.queryByText("套餐暂时不可用")).toBeNull();
  });

  it("does not query removed legacy /api/account/subscription regardless of auth mode", () => {
    renderWithProviders(<SubscriptionSettingsPage />, { locale: "zh-CN" });
    expect(subscriptionMocks.subscriptionArgs.at(-1)).toEqual({
      enabled: false,
    });

    subscriptionMocks.authEnabled = false;
    renderWithProviders(<SubscriptionSettingsPage />, { locale: "zh-CN" });
    expect(subscriptionMocks.subscriptionArgs.at(-1)).toEqual({
      enabled: false,
    });
  });
});
