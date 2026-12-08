import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { CodeBuddyConnection } from "./codebuddy-connection";
import type * as RequestModule from "@/core/api/request";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  untypedGet: vi.fn(),
  untypedPost: vi.fn(),
}));
const clipboard = vi.hoisted(() => ({ write: vi.fn() }));

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof RequestModule>()),
  apiGet: api.get,
  untypedApi: {
    ...(await original<typeof RequestModule>()).untypedApi,
    get: api.untypedGet,
    post: api.untypedPost,
  },
}));
vi.mock("@/core/clipboard", () => ({
  copyTextToClipboard: clipboard.write,
}));

beforeEach(() => {
  vi.clearAllMocks();
  clipboard.write.mockResolvedValue(undefined);
});

it("displays unauthenticated state, triggers ACP browser login, opens auth_url, and supports cancel", async () => {
  let pending = false;
  let authenticated = false;
  const authUrl = "https://copilot.tencent.com/login?state=test";
  const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
  api.get.mockResolvedValue({ models: ["hy3"] });
  api.untypedGet.mockImplementation(async () => ({
    available: true,
    login_launch_supported: true,
    terminal_fallback_supported: true,
    login_flow: "acp",
    authenticated,
    account: authenticated
      ? {
          user_id: "u-1",
          user_name: "Alice",
          user_nickname: "阿狸",
          enterprise_id: null,
          enterprise_name: null,
          enterprise: null,
          auth_type: "personal",
        }
      : null,
    login_pending: pending,
    login_id: pending ? "login-123" : null,
    auth_url: pending ? authUrl : null,
    login_error: null,
  }));
  api.untypedPost.mockImplementation(async (path: string) => {
    if (path.endsWith("/cancel")) {
      pending = false;
      return { cancelled: true, login_id: "login-123", reason: null };
    }
    pending = true;
    return {
      launched: true,
      flow: "acp",
      login_id: "login-123",
      method_id: "internal",
      login_pending: true,
      auth_url: authUrl,
    };
  });

  const user = userEvent.setup();
  renderWithProviders(<CodeBuddyConnection />, { locale: "zh-CN" });

  await screen.findByText(/尚未登录 CodeBuddy 官方账号/);
  expect(api.untypedPost).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "查看剩余积分" })).toHaveAttribute(
    "href",
    "https://www.codebuddy.cn/profile/plans-usage",
  );

  await user.click(screen.getByRole("button", { name: "登录 / 重新授权" }));
  await waitFor(() =>
    expect(api.untypedPost).toHaveBeenCalledWith(
      "/api/config/codebuddy/login",
      expect.objectContaining({
        body: { flow: "acp", method_id: "internal" },
      }),
    ),
  );
  expect(openSpy).toHaveBeenCalledWith(authUrl, "_blank", "noopener,noreferrer");
  expect(screen.getByRole("link", { name: "打开授权页面" })).toHaveAttribute(
    "href",
    authUrl,
  );
  expect(await screen.findByText(/已拉起官方浏览器授权/)).toBeVisible();
  openSpy.mockRestore();

  await user.click(screen.getByRole("button", { name: "取消授权" }));
  await waitFor(() =>
    expect(api.untypedPost).toHaveBeenCalledWith(
      "/api/config/codebuddy/login/login-123/cancel",
      expect.any(Object),
    ),
  );
  expect(await screen.findByText(/尚未登录 CodeBuddy 官方账号/)).toBeVisible();
});

it("displays signed-in account and supports terminal /login fallback", async () => {
  let verified = false;
  api.get.mockResolvedValue({ models: ["hy3", "deepseek-v4"] });
  api.untypedGet.mockImplementation(async () => ({
    available: true,
    login_launch_supported: true,
    terminal_fallback_supported: true,
    login_flow: "acp",
    authenticated: true,
    account: {
      user_id: "u-1",
      user_name: "Alice",
      user_nickname: "阿狸",
      enterprise_id: null,
      enterprise_name: "Tencent",
      enterprise: null,
      auth_type: "enterprise",
    },
    capability_checks: verified
      ? { chat: { state: "verified", model: "hy3" } }
      : undefined,
  }));
  api.untypedPost.mockResolvedValue({ launched: true, flow: "official_cli" });

  const user = userEvent.setup();
  renderWithProviders(<CodeBuddyConnection />, { locale: "zh-CN" });

  expect(await screen.findByText("已登录：阿狸（Tencent）")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "终端 /login（备用）" }));
  await waitFor(() =>
    expect(api.untypedPost).toHaveBeenCalledWith(
      "/api/config/codebuddy/login",
      expect.objectContaining({
        body: { flow: "official_cli", method_id: "internal" },
      }),
    ),
  );
  expect(clipboard.write).toHaveBeenCalledWith("/login");
  expect(await screen.findByText(/等待授权中/)).toBeVisible();

  const copyBtn = await screen.findByRole("button", { name: "已复制 /login" });
  await user.click(copyBtn);
  expect(clipboard.write).toHaveBeenCalledWith("/login");

  const callsBeforeFocus = api.untypedGet.mock.calls.length;
  verified = true;
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });

  await waitFor(() => {
    expect(api.untypedGet.mock.calls.length).toBeGreaterThan(callsBeforeFocus);
  });
  expect(await screen.findByText(/最近调用通过 · hy3/)).toBeVisible();
});
