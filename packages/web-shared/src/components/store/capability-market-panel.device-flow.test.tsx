import {
  cliCapability,
  activeDeviceFlow,
} from "./capability-market-fixtures";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { CapabilityMarketPanel } from "./capability-market-panel";
import {
  chooseManagementAction,
  deferred,
  resetCapabilityMarketMocks,
} from "./capability-market-panel.test-helpers";

const mocks = vi.hoisted(() => ({
  listCapabilities: vi.fn(),
  loadCapabilityIcon: vi.fn(),
  getCapabilityInstallPlan: vi.fn(),
  installCapability: vi.fn(),
  uninstallCapability: vi.fn(),
  setCapabilityEnabled: vi.fn(),
  getCapabilityStatus: vi.fn(),
  getCapabilityDeviceFlow: vi.fn(),
  cancelCapabilityDeviceFlow: vi.fn(),
  connectCapability: vi.fn(),
  disconnectCapability: vi.fn(),
  oauthAuthorize: vi.fn(),
  oauthStatus: vi.fn(),
}));

vi.mock("@/core/agents/agent-world-api", () => ({
  listCapabilities: mocks.listCapabilities,
  loadCapabilityIcon: mocks.loadCapabilityIcon,
  getCapabilityInstallPlan: mocks.getCapabilityInstallPlan,
  installCapability: mocks.installCapability,
  uninstallCapability: mocks.uninstallCapability,
  setCapabilityEnabled: mocks.setCapabilityEnabled,
  getCapabilityStatus: mocks.getCapabilityStatus,
  getCapabilityDeviceFlow: mocks.getCapabilityDeviceFlow,
  cancelCapabilityDeviceFlow: mocks.cancelCapabilityDeviceFlow,
  connectCapability: mocks.connectCapability,
  disconnectCapability: mocks.disconnectCapability,
}));

vi.mock("@/core/mcp/api", () => ({
  deleteOAuthApp: vi.fn(),
  getOAuthApp: vi.fn(),
  oauthAuthorize: mocks.oauthAuthorize,
  oauthStatus: mocks.oauthStatus,
  saveOAuthApp: vi.fn(),
}));

describe("CapabilityMarketPanel · device flow", () => {
  beforeEach(() => {
    resetCapabilityMarketMocks(mocks);
  });

  it("重开连接弹窗会恢复设备流，关闭时取消并停止轮询", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    mocks.getCapabilityDeviceFlow.mockResolvedValue({
      connector_id: "cli-one",
      active: true,
      device_flow: activeDeviceFlow,
    });

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });

    await chooseManagementAction("连接");
    expect(await screen.findByText("ABCD-EFGH")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.getCapabilityStatus.mock.calls.length).toBeGreaterThan(1),
    );

    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
        "cli-one",
        "flow-a",
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("ABCD-EFGH")).not.toBeInTheDocument(),
    );

    const statusCallsAfterClose = mocks.getCapabilityStatus.mock.calls.length;
    await new Promise((resolve) => window.setTimeout(resolve, 2_100));
    expect(mocks.getCapabilityStatus).toHaveBeenCalledTimes(
      statusCallsAfterClose,
    );
  }, 7_000);

  it("父组件直接卸载时使用已展示设备流的 generation 清理", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    mocks.getCapabilityDeviceFlow.mockResolvedValue({
      connector_id: "cli-one",
      active: true,
      device_flow: activeDeviceFlow,
    });

    const rendered = renderWithProviders(<CapabilityMarketPanel />, {
      locale: "zh-CN",
    });
    await chooseManagementAction("连接");
    expect(await screen.findByText("ABCD-EFGH")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.getCapabilityStatus.mock.calls.length).toBeGreaterThan(1),
    );

    rendered.unmount();

    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
        "cli-one",
        "flow-a",
      ),
    );
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledTimes(1);
    const statusCallsAfterUnmount = mocks.getCapabilityStatus.mock.calls.length;
    await new Promise((resolve) => window.setTimeout(resolve, 2_100));
    expect(mocks.getCapabilityStatus).toHaveBeenCalledTimes(
      statusCallsAfterUnmount,
    );
  }, 7_000);

  it("恢复请求未返回时关闭会等待并清理迟到 generation", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    const recovery = deferred<{
      connector_id: string;
      active: boolean;
      device_flow: typeof activeDeviceFlow;
    }>();
    mocks.getCapabilityDeviceFlow.mockReturnValue(recovery.promise);

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });
    await chooseManagementAction("连接");
    await waitFor(() =>
      expect(mocks.getCapabilityDeviceFlow).toHaveBeenCalledWith("cli-one"),
    );

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.getByRole("button", { name: "正在关闭…" })).toBeDisabled();
    expect(mocks.cancelCapabilityDeviceFlow).not.toHaveBeenCalled();

    await act(async () => {
      recovery.resolve({
        connector_id: "cli-one",
        active: true,
        device_flow: activeDeviceFlow,
      });
      await recovery.promise;
    });

    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
        "cli-one",
        "flow-a",
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("连接 · CLI One")).not.toBeInTheDocument(),
    );
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledTimes(1);
  });

  it("恢复请求未返回时卸载会由迟到响应自清理 generation", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    const recovery = deferred<{
      connector_id: string;
      active: boolean;
      device_flow: typeof activeDeviceFlow;
    }>();
    mocks.getCapabilityDeviceFlow.mockReturnValue(recovery.promise);
    const rendered = renderWithProviders(<CapabilityMarketPanel />, {
      locale: "zh-CN",
    });
    await chooseManagementAction("连接");
    await waitFor(() =>
      expect(mocks.getCapabilityDeviceFlow).toHaveBeenCalledWith("cli-one"),
    );

    rendered.unmount();
    await act(async () => {
      recovery.resolve({
        connector_id: "cli-one",
        active: true,
        device_flow: activeDeviceFlow,
      });
      await recovery.promise;
    });

    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
        "cli-one",
        "flow-a",
      ),
    );
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledTimes(1);
  });

  it("连接响应落地但状态提交前卸载仍按 generation 清理", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    const connectPost = deferred<{
      connected: boolean;
      device_flow: typeof activeDeviceFlow;
    }>();
    mocks.connectCapability.mockReturnValue(connectPost.promise);
    const rendered = renderWithProviders(<CapabilityMarketPanel />, {
      locale: "zh-CN",
    });
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => {
      rendered.unmount();
      return null;
    });

    await chooseManagementAction("连接");
    const submit = await screen.findByRole("button", {
      name: "执行 CLI 登录",
    });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await act(async () => {
      connectPost.resolve({
        connected: false,
        device_flow: activeDeviceFlow,
      });
      await connectPost.promise;
    });

    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
        "cli-one",
        "flow-a",
      ),
    );
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledTimes(1);
    openSpy.mockRestore();
  });

  it("连接响应落地但状态提交前关闭优先使用 active generation", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    const connectPost = deferred<{
      connected: boolean;
      device_flow: typeof activeDeviceFlow;
    }>();
    mocks.connectCapability.mockReturnValue(connectPost.promise);
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => {
      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      return null;
    });

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });
    await chooseManagementAction("连接");
    const submit = await screen.findByRole("button", {
      name: "执行 CLI 登录",
    });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);

    await act(async () => {
      connectPost.resolve({
        connected: false,
        device_flow: activeDeviceFlow,
      });
      await connectPost.promise;
    });

    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
        "cli-one",
        "flow-a",
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("连接 · CLI One")).not.toBeInTheDocument(),
    );
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledTimes(1);
    openSpy.mockRestore();
  });

  it("连接请求未完成时关闭会隔离迟到设备流并在重开前回收", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    const connectPost = deferred<{
      connected: boolean;
      device_flow: typeof activeDeviceFlow;
    }>();
    mocks.connectCapability.mockReturnValue(connectPost.promise);
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });

    await chooseManagementAction("连接");
    const submit = await screen.findByRole("button", {
      name: "执行 CLI 登录",
    });
    await waitFor(() => expect(submit).toBeEnabled());
    act(() => {
      submit.click();
      submit.click();
    });
    await waitFor(() =>
      expect(mocks.connectCapability).toHaveBeenCalledWith("cli-one", {
        run_cli: true,
        tokens: undefined,
      }),
    );
    expect(mocks.connectCapability).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    const closingButton = await screen.findByRole("button", {
      name: "正在关闭…",
    });
    expect(closingButton).toBeDisabled();
    expect(mocks.cancelCapabilityDeviceFlow).not.toHaveBeenCalled();

    const statusCallsBeforeLateResponse =
      mocks.getCapabilityStatus.mock.calls.length;
    await act(async () => {
      connectPost.resolve({
        connected: false,
        device_flow: activeDeviceFlow,
      });
      await connectPost.promise;
    });

    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledTimes(1),
    );
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
      "cli-one",
      "flow-a",
    );
    await waitFor(() =>
      expect(screen.queryByText("连接 · CLI One")).not.toBeInTheDocument(),
    );
    expect(openSpy).not.toHaveBeenCalled();
    expect(screen.queryByText("ABCD-EFGH")).not.toBeInTheDocument();
    expect(mocks.getCapabilityStatus).toHaveBeenCalledTimes(
      statusCallsBeforeLateResponse,
    );

    await chooseManagementAction("连接");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "执行 CLI 登录" }),
      ).toBeEnabled(),
    );
    expect(screen.queryByText("ABCD-EFGH")).not.toBeInTheDocument();
    expect(openSpy).not.toHaveBeenCalled();

    openSpy.mockRestore();
  });

  it("关闭等待连接请求有界超时并保持旧 generation 隔离", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    const connectPost = deferred<{
      connected: boolean;
      device_flow: typeof activeDeviceFlow;
    }>();
    mocks.connectCapability.mockReturnValue(connectPost.promise);

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });

    await chooseManagementAction("连接");
    const submit = await screen.findByRole("button", {
      name: "执行 CLI 登录",
    });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    await waitFor(() =>
      expect(mocks.connectCapability).toHaveBeenCalledTimes(1),
    );

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      expect(screen.getByRole("button", { name: "正在关闭…" })).toBeDisabled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_001);
      });
      expect(
        screen.getByText(
          "连接操作仍在处理中，已隔离迟到结果；请稍后重试关闭。",
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "取消" })).toBeEnabled();
      expect(submit).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }

    await act(async () => {
      connectPost.resolve({
        connected: false,
        device_flow: activeDeviceFlow,
      });
      await connectPost.promise;
    });
    await waitFor(() =>
      expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledTimes(1),
    );
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
      "cli-one",
      "flow-a",
    );
    await waitFor(() => expect(submit).toBeEnabled());
    expect(screen.queryByText("ABCD-EFGH")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByText("连接 · CLI One")).not.toBeInTheDocument(),
    );
  });

  it("迟到设备流回收失败时恢复授权信息供再次清理", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    const connectPost = deferred<{
      connected: boolean;
      device_flow: typeof activeDeviceFlow;
    }>();
    mocks.connectCapability.mockReturnValue(connectPost.promise);
    mocks.getCapabilityDeviceFlow
      .mockResolvedValueOnce({
        connector_id: "cli-one",
        active: false,
        device_flow: null,
      })
      .mockResolvedValue({
        connector_id: "cli-one",
        active: true,
        device_flow: activeDeviceFlow,
      });
    mocks.cancelCapabilityDeviceFlow.mockRejectedValueOnce(
      new Error("late cleanup failed"),
    );
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });

    await chooseManagementAction("连接");
    const submit = await screen.findByRole("button", {
      name: "执行 CLI 登录",
    });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    await act(async () => {
      connectPost.resolve({
        connected: false,
        device_flow: activeDeviceFlow,
      });
      await connectPost.promise;
    });

    expect(await screen.findByText("ABCD-EFGH")).toBeInTheDocument();
    expect(screen.getByText("late cleanup failed")).toBeInTheDocument();
    expect(openSpy).not.toHaveBeenCalled();
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
      "cli-one",
      "flow-a",
    );

    mocks.cancelCapabilityDeviceFlow.mockResolvedValue({
      cancelled: true,
      connector_id: "cli-one",
    });
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() =>
      expect(screen.queryByText("连接 · CLI One")).not.toBeInTheDocument(),
    );
    openSpy.mockRestore();
  });

  it("取消设备流失败时保持弹窗打开", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    mocks.getCapabilityDeviceFlow.mockResolvedValue({
      connector_id: "cli-one",
      active: true,
      device_flow: activeDeviceFlow,
    });
    mocks.cancelCapabilityDeviceFlow.mockRejectedValue(
      new Error("cancel unavailable"),
    );

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });

    await chooseManagementAction("连接");
    expect(await screen.findByText("ABCD-EFGH")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    expect(await screen.findByText("cancel unavailable")).toBeInTheDocument();
    expect(screen.getByText("ABCD-EFGH")).toBeInTheDocument();
  });

  it("卸载 CLI 能力前先幂等取消设备流", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    mocks.getCapabilityDeviceFlow.mockResolvedValue({
      connector_id: "cli-one",
      active: true,
      device_flow: activeDeviceFlow,
    });
    const lifecycle: string[] = [];
    mocks.cancelCapabilityDeviceFlow.mockImplementation(async () => {
      lifecycle.push("cancel");
      return { cancelled: true, connector_id: "cli-one" };
    });
    mocks.uninstallCapability.mockImplementation(async () => {
      lifecycle.push("uninstall");
    });

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });

    await screen.findByText("CLI One");
    await userEvent.click(screen.getByRole("button", { name: /^管理 / }));
    await userEvent.click(screen.getByRole("menuitem", { name: "卸载插件" }));
    expect(mocks.uninstallCapability).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "卸载插件" }));
    await waitFor(() => expect(lifecycle).toEqual(["cancel", "uninstall"]));
    expect(mocks.cancelCapabilityDeviceFlow).toHaveBeenCalledWith(
      "cli-one",
      "flow-a",
    );
  });

  it("旧 generation 取消失配时明示由权威卸载流程回收新会话", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    mocks.getCapabilityDeviceFlow.mockResolvedValue({
      connector_id: "cli-one",
      active: true,
      device_flow: activeDeviceFlow,
    });
    mocks.cancelCapabilityDeviceFlow.mockResolvedValue({
      cancelled: false,
      connector_id: "cli-one",
      reason: "generation_mismatch",
    });

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });
    await screen.findByText("CLI One");
    await userEvent.click(screen.getByRole("button", { name: /^管理 / }));
    await userEvent.click(screen.getByRole("menuitem", { name: "卸载插件" }));
    expect(mocks.uninstallCapability).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "卸载插件" }));

    expect(
      await screen.findByText(
        "授权会话已被新窗口替换，将由卸载操作统一回收最新会话。",
      ),
    ).toBeInTheDocument();
    expect(mocks.uninstallCapability).toHaveBeenCalledWith("cli-one");
  });

  it("设备流取消失败时阻止卸载", async () => {
    mocks.listCapabilities.mockResolvedValue({
      capabilities: [cliCapability],
      total: 1,
    });
    mocks.getCapabilityDeviceFlow.mockResolvedValue({
      connector_id: "cli-one",
      active: true,
      device_flow: activeDeviceFlow,
    });
    mocks.cancelCapabilityDeviceFlow.mockRejectedValue(
      new Error("cleanup failed"),
    );

    renderWithProviders(<CapabilityMarketPanel />, { locale: "zh-CN" });

    await screen.findByText("CLI One");
    await userEvent.click(screen.getByRole("button", { name: /^管理 / }));
    await userEvent.click(screen.getByRole("menuitem", { name: "卸载插件" }));
    expect(mocks.uninstallCapability).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "卸载插件" }));

    expect(await screen.findByText("cleanup failed")).toBeInTheDocument();
    expect(mocks.uninstallCapability).not.toHaveBeenCalled();
  });
});
