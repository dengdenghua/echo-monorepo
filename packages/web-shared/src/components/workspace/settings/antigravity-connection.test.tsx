import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { AntigravityConnection } from "./antigravity-connection";

const agy = vi.hoisted(() => ({
  status: vi.fn(),
  models: vi.fn(),
  login: vi.fn(),
}));

vi.mock("@/core/agents/antigravity-status", () => ({
  fetchAntigravityStatus: agy.status,
  fetchAntigravityModels: agy.models,
  launchAntigravityLogin: agy.login,
}));

beforeEach(() => {
  vi.clearAllMocks();
  agy.models.mockResolvedValue({ models: ["gemini-4-neon"] });
  agy.login.mockResolvedValue({ launched: true, flow: "official_cli" });
});

it("watches status after the terminal login and stops once signed in", async () => {
  let authenticated = false;
  agy.status.mockImplementation(async () => ({
    available: true,
    reason: null,
    login_launch_supported: true,
    auth_hint: authenticated ? "configured" : "unknown",
    authenticated,
  }));

  const user = userEvent.setup();
  renderWithProviders(<AntigravityConnection />, { locale: "zh-CN" });

  expect(await screen.findByText(/尚未检测到 Antigravity 授权/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "登录 / 重新授权" }));
  await waitFor(() => expect(agy.login).toHaveBeenCalledTimes(1));
  expect(await screen.findByText(/等待授权中/)).toBeVisible();

  authenticated = true;
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });

  expect(
    await screen.findByText("已检测到本机 Antigravity 授权配置"),
  ).toBeVisible();
  await waitFor(() =>
    expect(screen.queryByText(/等待授权中/)).not.toBeInTheDocument(),
  );
});

it("shows the install reason when the CLI is missing", async () => {
  agy.status.mockResolvedValue({
    available: false,
    reason: "请先安装 Antigravity CLI（agy）",
  });
  renderWithProviders(<AntigravityConnection />, { locale: "zh-CN" });
  expect(await screen.findByText("请先安装 Antigravity CLI（agy）")).toBeVisible();
  expect(screen.getByRole("button", { name: "登录 / 重新授权" })).toBeDisabled();
});

it("displays detected Google OAuth account email without settings.json", async () => {
  agy.status.mockResolvedValue({
    available: true,
    reason: null,
    login_launch_supported: true,
    auth_hint: "oauth",
    account: "deng@example.com",
    authenticated: true,
  });
  renderWithProviders(<AntigravityConnection />, { locale: "zh-CN" });
  expect(await screen.findByText("已检测到本机 Antigravity 授权配置")).toBeVisible();
  expect(await screen.findByText(/deng@example\.com/)).toBeVisible();
});
