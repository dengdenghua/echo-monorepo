import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { CodeBuddyConnection } from "./codebuddy-connection";
import type * as RequestModule from "@/core/api/request";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const clipboard = vi.hoisted(() => ({ write: vi.fn() }));

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof RequestModule>()),
  apiGet: api.get,
  apiPost: api.post,
}));
vi.mock("@/core/clipboard", () => ({
  copyTextToClipboard: clipboard.write,
}));

beforeEach(() => {
  vi.clearAllMocks();
  clipboard.write.mockResolvedValue(undefined);
});

it("keeps installation separate from login, launches the CLI only on request and links real credits", async () => {
  api.get.mockImplementation(async (path) =>
    path.endsWith("/models")
      ? { models: ["hy3"] }
      : { available: true, login_launch_supported: true },
  );
  api.post.mockResolvedValue({ launched: true, flow: "official_cli" });
  const user = userEvent.setup();
  renderWithProviders(<CodeBuddyConnection />, { locale: "zh-CN" });
  await screen.findByText("已检测到官方 CLI");
  expect(screen.getByText(/安装就绪不代表已登录/)).toBeVisible();
  expect(api.post).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "查看剩余积分" })).toHaveAttribute(
    "href",
    "https://www.codebuddy.cn/profile/plans-usage",
  );
  await user.click(screen.getByRole("button", { name: "登录 / 重新授权" }));
  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith("/api/config/codebuddy/login"),
  );
  expect(clipboard.write).toHaveBeenCalledWith("/login");
  expect(await screen.findByText(/输入 \/login/)).toBeVisible();
  expect(await screen.findByText(/等待授权中/)).toBeVisible();
});

it("copies /login on button click and auto-refreshes status when window regains focus", async () => {
  let verified = false;
  api.get.mockImplementation(async (path) =>
    path.endsWith("/models")
      ? { models: ["hy3", "deepseek-v4"] }
      : {
          available: true,
          login_launch_supported: true,
          capability_checks: verified
            ? { chat: { state: "verified", model: "hy3" } }
            : undefined,
        },
  );
  api.post.mockResolvedValue({ launched: true, flow: "official_cli" });
  const user = userEvent.setup();
  renderWithProviders(<CodeBuddyConnection />, { locale: "zh-CN" });

  const copyBtn = await screen.findByRole("button", { name: "复制 /login" });
  await user.click(copyBtn);
  expect(clipboard.write).toHaveBeenCalledWith("/login");
  expect(
    await screen.findByRole("button", { name: "已复制 /login" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "登录 / 重新授权" }));
  await screen.findByText(/等待授权中/);

  const callsBeforeFocus = api.get.mock.calls.filter(([path]) =>
    String(path).endsWith("/status"),
  ).length;

  verified = true;
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });

  await waitFor(() => {
    const callsAfterFocus = api.get.mock.calls.filter(([path]) =>
      String(path).endsWith("/status"),
    ).length;
    expect(callsAfterFocus).toBeGreaterThan(callsBeforeFocus);
  });
  expect(await screen.findByText(/最近调用通过 · hy3/)).toBeVisible();
});
