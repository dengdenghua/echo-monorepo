import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  beginAdministratorTotpEnrollment,
  confirmAdministratorTotpEnrollment,
  disableAdministratorTotp,
  fetchAdministratorTotpStatus,
  revokeAllSessions,
  rotateAdminPassword,
} from "./account-security";
import { AccountSecurityPanel } from "./account-security-panel";
import { SystemAppWindowProvider } from "./system-app-window";
import { requestHighRiskApproval } from "./approval";
import {
  fetchNativeFilesystems,
  fetchNativeHealth,
  fetchNativeSmartDevices,
  fetchNativeStorageTopology,
  fetchNativeStatus,
  fetchOmvFilesystems,
  fetchOmvHealth,
  fetchOmvSharePrivileges,
  fetchOmvSharingOverview,
  fetchOmvSmartDevices,
  fetchOmvStorageTopology,
  fetchOmvStatus,
} from "./omv";

vi.mock("./account-security", () => ({
  beginAdministratorTotpEnrollment: vi.fn(),
  confirmAdministratorTotpEnrollment: vi.fn(),
  disableAdministratorTotp: vi.fn(),
  fetchAdministratorTotpStatus: vi.fn(),
  revokeAllSessions: vi.fn(),
  rotateAdminPassword: vi.fn(),
}));

vi.mock("./approval", () => ({
  requestHighRiskApproval: vi.fn(),
}));

vi.mock("./omv", () => ({
  fetchNativeFilesystems: vi.fn(),
  fetchNativeHealth: vi.fn(),
  fetchNativeSmart: vi.fn(),
  fetchNativeSmartDevices: vi.fn(),
  fetchNativeStorageTopology: vi.fn(),
  fetchNativeStatus: vi.fn(),
  fetchOmvFilesystems: vi.fn(),
  fetchOmvHealth: vi.fn(),
  fetchOmvSharePrivileges: vi.fn(),
  fetchOmvSharingOverview: vi.fn(),
  fetchOmvSmart: vi.fn(),
  fetchOmvSmartDevices: vi.fn(),
  fetchOmvStorageTopology: vi.fn(),
  fetchOmvStatus: vi.fn(),
}));

vi.mock(
  "@/components/workspace/settings/system-agent-settings-content",
  () => ({
    OS_AGENT_SETTINGS_ITEMS: [
      { id: "models", label: "模型与 Codex" },
      { id: "tools", label: "工具、技能与 MCP" },
    ],
    preloadOsAgentSettingsSection: vi.fn(),
    SystemAgentSettingsContent: ({ section }: { section: string }) => (
      <div data-testid="embedded-agent-settings">{section}</div>
    ),
  }),
);

it("keeps desktop settings inline while retaining nested approval and busy guards", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const onBusyChange = vi.fn();
  render(
    <SystemAppWindowProvider>
      <button type="button">另一窗口</button>
      <AccountSecurityPanel
        open
        onClose={onClose}
        onSessionEnded={vi.fn()}
        onBusyChange={onBusyChange}
      />
    </SystemAppWindowProvider>,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.type(screen.getByLabelText("当前密码"), "unsent-password");
  await user.click(screen.getByRole("button", { name: "另一窗口" }));
  expect(screen.getByRole("button", { name: "另一窗口" })).toHaveFocus();
  expect(screen.getByLabelText("当前密码")).toHaveValue("unsent-password");
  await user.click(screen.getByRole("button", { name: "全部退出…" }));
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(true));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  await waitFor(() => expect(onBusyChange).toHaveBeenLastCalledWith(false));
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requestHighRiskApproval).mockResolvedValue({
    approvalToken: "one-shot.signature",
    expiresIn: 90,
    action: "credentials.rotate",
    target: "admin",
  });
  vi.mocked(rotateAdminPassword).mockResolvedValue({
    success: true,
    sessionsRevoked: true,
    sessionNotBefore: 42,
  });
  vi.mocked(revokeAllSessions).mockResolvedValue({
    success: true,
    sessionsRevoked: true,
    sessionNotBefore: 43,
  });
  vi.mocked(fetchAdministratorTotpStatus).mockResolvedValue({
    enabled: false,
    recoveryCodesRemaining: 0,
  });
  vi.mocked(beginAdministratorTotpEnrollment).mockResolvedValue({
    enrollmentId: "enrollment-id",
    secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
    otpauthUri: "otpauth://totp/Echo%20OS%3Aadmin?secret=example",
    recoveryCodes: ["AAAA-BBBB-CCCC-DDDD"],
    expiresIn: 300,
  });
  vi.mocked(confirmAdministratorTotpEnrollment).mockResolvedValue({
    success: true,
    sessionsRevoked: true,
    sessionNotBefore: 44,
  });
  vi.mocked(disableAdministratorTotp).mockResolvedValue({
    success: true,
    sessionsRevoked: true,
    sessionNotBefore: 45,
  });
  vi.mocked(fetchOmvStatus).mockResolvedValue({
    configured: true,
    available: true,
    readOnly: true,
    adminUrl: "https://nas.example.test",
  });
  vi.mocked(fetchOmvFilesystems).mockResolvedValue([]);
  vi.mocked(fetchOmvHealth).mockResolvedValue({
    schemaVersion: 1,
    state: "healthy",
    stale: false,
    checkedAt: "2026-08-26T01:00:00Z",
    lastSuccessfulAt: "2026-08-26T01:00:00Z",
    intervalSeconds: 300,
    persistenceHealthy: true,
    monitoring: true,
    activeAlerts: [],
    events: [],
    summary: { critical: 0, warning: 0, total: 0 },
    readOnly: true,
  });
  vi.mocked(fetchOmvSmartDevices).mockResolvedValue([]);
  vi.mocked(fetchOmvStorageTopology).mockResolvedValue({
    devices: [],
    arrays: [],
  });
  vi.mocked(fetchNativeStatus).mockResolvedValue({
    configured: true,
    available: true,
    readOnly: true,
    adminUrl: null,
    capabilities: [],
    source: "native",
  });
  vi.mocked(fetchNativeFilesystems).mockResolvedValue([]);
  vi.mocked(fetchNativeSmartDevices).mockResolvedValue([]);
  vi.mocked(fetchNativeStorageTopology).mockResolvedValue({
    devices: [],
    arrays: [],
  });
  vi.mocked(fetchNativeHealth).mockResolvedValue({
    schemaVersion: 1,
    state: "unknown",
    stale: false,
    checkedAt: null,
    lastSuccessfulAt: null,
    intervalSeconds: 0,
    persistenceHealthy: null,
    monitoring: false,
    activeAlerts: [],
    events: [],
    summary: { critical: 0, warning: 0, total: 0 },
    readOnly: true,
    coverage: "none",
    probeEvidence: [],
  });
  vi.mocked(fetchOmvSharingOverview).mockResolvedValue({
    sharedFolders: [],
    sharedFolderTargets: [],
    users: [],
    groups: [],
    smb: { enabled: true, shares: [] },
    nfs: { enabled: false, shares: [] },
  });
  vi.mocked(fetchOmvSharePrivileges).mockResolvedValue([]);
});

describe("Echo OS account security settings", () => {
  it.each(["Eight7!a", "中文密码测试八位"])(
    "accepts an eight-character password: %s",
    async (password) => {
      const user = userEvent.setup();
      render(
        <AccountSecurityPanel
          open
          onClose={vi.fn()}
          onSessionEnded={vi.fn()}
        />,
      );
      expect(screen.getByPlaceholderText("至少 8 个字符")).toBeInTheDocument();
      await user.type(screen.getByLabelText("当前密码"), "current-device-pass");
      await user.type(screen.getByLabelText("新密码"), password);
      await user.type(screen.getByLabelText("确认新密码"), password);
      await user.click(screen.getByRole("button", { name: "更新密码" }));
      await waitFor(() =>
        expect(rotateAdminPassword).toHaveBeenCalledWith(
          password,
          "one-shot.signature",
        ),
      );
    },
  );

  it.each(["Short7!", "😀😀😀😀😀😀😀"])(
    "rejects fewer than eight characters before approval: %s",
    async (password) => {
      const user = userEvent.setup();
      render(
        <AccountSecurityPanel
          open
          onClose={vi.fn()}
          onSessionEnded={vi.fn()}
        />,
      );
      await user.type(screen.getByLabelText("当前密码"), "current-device-pass");
      await user.type(screen.getByLabelText("新密码"), password);
      await user.type(screen.getByLabelText("确认新密码"), password);
      await user.click(screen.getByRole("button", { name: "更新密码" }));
      expect(screen.getByRole("alert")).toHaveTextContent(
        "新密码至少需要 8 个字符",
      );
      expect(requestHighRiskApproval).not.toHaveBeenCalled();
      expect(rotateAdminPassword).not.toHaveBeenCalled();
    },
  );

  it("rotates the password through a password-bound approval", async () => {
    const user = userEvent.setup();
    const onSessionEnded = vi.fn();
    render(
      <AccountSecurityPanel
        open
        onClose={vi.fn()}
        onSessionEnded={onSessionEnded}
      />,
    );

    await user.type(screen.getByLabelText("当前密码"), "current-device-pass");
    await user.type(screen.getByLabelText("新密码"), "replacement-device-pass");
    await user.type(
      screen.getByLabelText("确认新密码"),
      "replacement-device-pass",
    );
    await user.click(screen.getByRole("button", { name: "更新密码" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "credentials.rotate",
        "admin",
        "current-device-pass",
      ),
    );
    expect(rotateAdminPassword).toHaveBeenCalledWith(
      "replacement-device-pass",
      "one-shot.signature",
    );
    expect(onSessionEnded).toHaveBeenCalledWith(
      "管理员密码已更新，请使用新密码重新登录",
    );
  });

  it("requires a second password check before signing out every device", async () => {
    const user = userEvent.setup();
    const onSessionEnded = vi.fn();
    vi.mocked(requestHighRiskApproval).mockResolvedValue({
      approvalToken: "revoke.signature",
      expiresIn: 90,
      action: "sessions.revoke",
      target: "all",
    });
    render(
      <AccountSecurityPanel
        open
        onClose={vi.fn()}
        onSessionEnded={onSessionEnded}
      />,
    );

    await user.click(screen.getByRole("button", { name: "全部退出…" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await user.type(screen.getByLabelText("设备管理员密码"), "device-pass");
    await user.click(screen.getByRole("button", { name: "全部退出" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "sessions.revoke",
        "all",
        "device-pass",
      ),
    );
    expect(revokeAllSessions).toHaveBeenCalledWith("revoke.signature");
    expect(onSessionEnded).toHaveBeenCalledWith(
      "所有设备会话都已退出，请重新登录",
    );
  });

  it("dismisses nested approval with Escape without closing settings", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <AccountSecurityPanel open onClose={onClose} onSessionEnded={vi.fn()} />,
    );
    await user.click(screen.getByRole("button", { name: "全部退出…" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("enrolls administrator TOTP and shows one-time recovery material", async () => {
    const user = userEvent.setup();
    const onSessionEnded = vi.fn();
    render(
      <AccountSecurityPanel
        open
        onClose={vi.fn()}
        onSessionEnded={onSessionEnded}
      />,
    );

    await user.type(
      await screen.findByLabelText("启用动态验证码的管理员密码"),
      "current-device-pass",
    );
    await user.click(screen.getByRole("button", { name: "设置动态验证码…" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "credentials.totp.enroll",
        "admin",
        "current-device-pass",
      ),
    );
    expect(await screen.findByText("AAAA-BBBB-CCCC-DDDD")).toBeInTheDocument();
    await user.type(screen.getByLabelText("6 位动态验证码"), "123456");
    await user.click(screen.getByRole("button", { name: "启用并退出旧会话" }));

    await waitFor(() =>
      expect(confirmAdministratorTotpEnrollment).toHaveBeenCalledWith(
        "enrollment-id",
        "123456",
      ),
    );
    expect(onSessionEnded).toHaveBeenCalledWith(
      "动态验证码已启用，请使用密码和验证码重新登录",
    );
  });

  it("opens read-only storage health inside system settings", async () => {
    const user = userEvent.setup();
    render(
      <AccountSecurityPanel open onClose={vi.fn()} onSessionEnded={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "存储健康" }));

    expect(
      await screen.findByRole("heading", { name: "存储健康" }),
    ).toBeInTheDocument();
    expect(fetchNativeStatus).toHaveBeenCalledOnce();
  });

  it("opens model configuration independently from Agent settings", async () => {
    const user = userEvent.setup();
    render(
      <AccountSecurityPanel open onClose={vi.fn()} onSessionEnded={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "模型与用量" }));
    expect(
      screen.getByRole("heading", { name: "模型与用量" }),
    ).toBeInTheDocument();

    expect(screen.getByTestId("embedded-agent-settings")).toHaveTextContent(
      "models",
    );
    await user.click(screen.getByRole("button", { name: "AI 与 Agent" }));
    expect(
      screen.queryByRole("button", { name: "模型与 Codex" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("embedded-agent-settings")).toHaveTextContent(
      "tools",
    );
  });

  it("can open directly on storage health from a recovery action", async () => {
    render(
      <AccountSecurityPanel
        open
        initialSection="storage"
        onClose={vi.fn()}
        onSessionEnded={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "存储健康" }),
    ).toBeInTheDocument();
    expect(fetchNativeStatus).toHaveBeenCalled();
  });

  it("opens the OMV-backed sharing and user overview", async () => {
    const user = userEvent.setup();
    render(
      <AccountSecurityPanel open onClose={vi.fn()} onSessionEnded={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: "共享与用户" }));

    expect(
      await screen.findByRole("heading", { name: "共享与用户" }),
    ).toBeInTheDocument();
    expect(fetchOmvSharingOverview).toHaveBeenCalledOnce();
  });

  it("supports sidebar search jumping directly to AI sub-tabs and top-level appearance", async () => {
    const user = userEvent.setup();
    render(
      <AccountSecurityPanel
        open
        userDisplayName="alex"
        userRoleLabel="设备管理员"
        onClose={vi.fn()}
        onSessionEnded={vi.fn()}
      />,
    );

    expect(screen.getByText("alex")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "外观与壁纸" }));
    expect(
      screen.getByRole("heading", { name: "外观与壁纸" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "语言与界面" }));
    expect(screen.getByTestId("embedded-agent-settings")).toHaveTextContent(
      "appearance",
    );

    await user.type(screen.getByLabelText("搜索设置"), "mcp");
    const subtabButton = await screen.findByRole("button", {
      name: /AI · 工具、技能与 MCP/,
    });
    await user.click(subtabButton);
    expect(screen.getByTestId("embedded-agent-settings")).toHaveTextContent(
      "tools",
    );
  });

  it("hides device-admin sections for family members while allowing personal and AI preferences", () => {
    render(
      <AccountSecurityPanel
        open
        isDeviceOperator={false}
        userDisplayName="member-1"
        onClose={vi.fn()}
        onSessionEnded={vi.fn()}
      />,
    );

    expect(screen.getByText("member-1")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "账户与安全" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "存储健康" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "外观与壁纸" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "壁纸与桌面" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "模型与用量" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AI 与 Agent" })).toBeInTheDocument();
    expect(fetchAdministratorTotpStatus).not.toHaveBeenCalled();
  });
});
