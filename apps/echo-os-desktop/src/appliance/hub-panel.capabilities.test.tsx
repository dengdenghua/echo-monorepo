import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HubPanel } from "./hub-panel";
import {
  catalog,
  operationList,
  pendingApp,
  render,
} from "./hub-panel.test-helpers";
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), message: vi.fn() },
}));

// Hub renders CoreAppCard, whose active-persona hook otherwise issues an
// unrelated `/api/agents` request and consumes the one-shot fetch fixture used
// by each catalog test.
vi.mock("@/core/agents", () => ({
  useAgents: () => ({
    agents: [],
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe("ECHO Hub panel · Agent capabilities & launcher", () => {
  it("unifies standalone and workbench apps while keeping Agent capabilities separate", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/appliance/hub/catalog")) {
        return new Response(JSON.stringify(catalog([pendingApp])), {
          status: 200,
        });
      }
      if (url.includes("/api/appliance/agent-assets/catalog")) {
        return new Response(
          JSON.stringify({
            schema: "echo.agent-assets.v6",
            available: true,
            plugins: [
              {
                id: "documents",
                plugin: "documents",
                name_zh: "文档助手",
                description: "创建与整理文档",
                source: "codex",
                kind: "workbench",
                version: "1.0.0",
                release_summary: "1.1.0：新增受信版本说明。",
                host_api: ">=0.2,<0.3",
                permissions: ["content.read", "content.write"],
                authModes: ["oauth"],
                dependencies: [],
                runtimeDependencies: [],
                connectors: ["documents-app"],
              },
              {
                id: "wecom",
                plugin: "wecom",
                name_zh: "企业微信",
                description: "连接企业微信消息",
                source: "workbuddy",
                kind: "connector",
                version: "1.0.0",
                release_summary: "1.0.0：首次纳入受信连接器目录。",
                host_api: ">=0.2,<0.3",
                permissions: ["account.credentials", "network.remote"],
                authModes: ["token"],
                dependencies: [],
                runtimeDependencies: ["wecom.tgz"],
                connectors: [],
              },
            ],
            skills: [],
            installed: { plugins: ["documents"], skills: [] },
            pluginStates: [
              {
                id: "documents",
                catalogId: "documents",
                kind: "workbench",
                source: "cloud",
                state: "update_available",
                installed: true,
                enabled: true,
                rollbackAvailable: true,
                recoveryCount: 2,
                trustLevel: "publisher",
                integrityVerified: true,
                publisherVerified: true,
                publisher: "Echo Publisher",
                compatibility: "compatible",
                hostApi: ">=0.2,<0.3",
                releaseSummary: "1.1.0：新增受信版本说明。",
                version: "1.0.0",
                availableVersion: "1.1.0",
                permissions: ["content.read", "content.write"],
                permissionsGranted: ["content.read", "content.write"],
                permissionReviewRequired: false,
                permissionActive: true,
                authModes: ["oauth"],
                dependencies: [],
                runtimeDependencies: [],
                connectors: ["documents-app"],
              },
              {
                id: "wecom",
                catalogId: "wecom",
                kind: "connector",
                source: "cloud",
                state: "available",
                installed: false,
                enabled: false,
                rollbackAvailable: false,
                recoveryCount: 0,
                trustLevel: "catalog",
                integrityVerified: false,
                publisherVerified: false,
                compatibility: "not_checked",
                releaseSummary: "1.0.0：首次纳入受信连接器目录。",
                availableVersion: "1.0.0",
                permissions: ["account.credentials", "network.remote"],
                permissionsGranted: [],
                permissionReviewRequired: false,
                permissionActive: false,
                authModes: ["token"],
                dependencies: [],
                runtimeDependencies: ["wecom.tgz"],
                connectors: [],
              },
            ],
            unavailableSources: [],
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<HubPanel open onClose={vi.fn()} />);

    expect(await screen.findByText("文档助手")).toBeInTheDocument();
    expect(screen.getByText("智能相册")).toBeInTheDocument();
    expect(screen.getAllByText("独立窗口").length).toBeGreaterThan(0);
    expect(screen.getAllByText("工作台内嵌").length).toBeGreaterThan(0);
    expect(screen.queryByText("企业微信")).not.toBeInTheDocument();
    expect(screen.getByText("可更新")).toBeInTheDocument();
    expect(screen.getByText("可回滚")).toBeInTheDocument();
    expect(screen.getByText("2 个恢复点")).toBeInTheDocument();
    expect(screen.getByText("发布者已验证")).toBeInTheDocument();
    expect(screen.getByText("当前兼容")).toBeInTheDocument();
    expect(screen.getByText("2 项权限")).toBeInTheDocument();
    expect(screen.getByText("需认证")).toBeInTheDocument();
    expect(screen.getByText("1 个依赖")).toBeInTheDocument();
    expect(screen.getByText("版本说明（已验证）")).toBeInTheDocument();
    expect(screen.getByTitle("1.1.0：新增受信版本说明。")).toBeInTheDocument();
    expect(screen.getByTitle("需要 Agent >=0.2,<0.3")).toBeInTheDocument();
    expect(screen.getByText(/同一生命周期/)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "查看“文档助手”详情" }),
    );
    const detail = screen.getByRole("dialog", { name: "文档助手 详情" });
    expect(within(detail).getByText("需要的权限")).toBeInTheDocument();
    expect(within(detail).getByText("读取内容")).toBeInTheDocument();
    expect(within(detail).getByText("修改内容")).toBeInTheDocument();
    expect(within(detail).getByText("外部连接器")).toBeInTheDocument();
    expect(within(detail).getByText("documents-app")).toBeInTheDocument();
    expect(
      within(detail).getByText("发布者签名已验证 · Echo Publisher"),
    ).toBeInTheDocument();
    await user.click(
      within(detail).getByRole("button", { name: "关闭 Agent 能力详情" }),
    );

    await user.click(screen.getByRole("button", { name: "Agent 能力" }));
    expect(await screen.findByText("企业微信")).toBeInTheDocument();
    expect(screen.queryByText("文档助手")).not.toBeInTheDocument();
    expect(screen.getByText("目录版本说明")).toBeInTheDocument();
    expect(screen.getByText(/能力目录归 Agent 所有/)).toBeInTheDocument();
  });

  it("installs a connector inside Hub through a reviewed Agent plan", async () => {
    const planId = "d".repeat(64);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/appliance/hub/catalog")) {
        return new Response(JSON.stringify(catalog([pendingApp])), {
          status: 200,
        });
      }
      if (url.includes("/api/appliance/hub/operations")) {
        return new Response(JSON.stringify(operationList()), { status: 200 });
      }
      if (url.includes("/api/appliance/agent-assets/catalog")) {
        return new Response(
          JSON.stringify({
            schema: "echo.agent-assets.v6",
            available: true,
            plugins: [
              {
                id: "wecom",
                plugin: "wecom",
                name_zh: "企业微信",
                description: "连接企业微信消息",
                source: "workbuddy",
                kind: "connector",
                version: "1.0.0",
                permissions: ["account.credentials", "network.remote"],
                authModes: ["token"],
                dependencies: [],
                runtimeDependencies: [],
                connectors: [],
              },
            ],
            skills: [],
            installed: { plugins: [], skills: [] },
            pluginStates: [
              {
                id: "wecom",
                catalogId: "wecom",
                kind: "connector",
                source: "cloud",
                state: "available",
                installed: false,
                enabled: false,
                rollbackAvailable: false,
                recoveryCount: 0,
                trustLevel: "catalog",
                integrityVerified: false,
                publisherVerified: false,
                compatibility: "compatible",
                permissions: ["account.credentials", "network.remote"],
                permissionsGranted: [],
                permissionReviewRequired: false,
                permissionActive: false,
                authModes: ["token"],
                dependencies: [],
                runtimeDependencies: [],
                connectors: [],
              },
            ],
            unavailableSources: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/appliance/agent-capabilities/plans/install")) {
        return new Response(
          JSON.stringify({
            schema: "echo.capability_install_plan.v1",
            service_schema: "echo.capability-service.v1",
            capability_id: "wecom",
            plan_id: planId,
            can_install: true,
            permissions: ["account.credentials", "network.remote"],
            blockers: [],
            changes: ["verify_publisher_signature"],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/appliance/approvals")) {
        return new Response(
          JSON.stringify({
            approvalToken: "agent-install-once",
            expiresIn: 90,
            action: "agent.capability.install",
            target: planId,
          }),
          { status: 200 },
        );
      }
      if (
        url.endsWith("/api/appliance/agent-capabilities/plans/install/apply")
      ) {
        return new Response(
          JSON.stringify({
            schema: "echo.capability-service.v1",
            operation: "install",
            capability: { id: "wecom", installed: true, enabled: false },
            result: { installed: true },
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "Agent 能力" }));
    await user.click(
      await screen.findByRole("button", { name: "查看“企业微信”详情" }),
    );
    const detail = screen.getByRole("dialog", { name: "企业微信 详情" });
    await user.click(
      within(detail).getByRole("button", { name: "安装到设备" }),
    );
    const approvalDialog = await screen.findByRole("alertdialog");
    expect(within(approvalDialog).getByText(/发布者签名/)).toBeInTheDocument();
    await user.type(
      within(approvalDialog).getByLabelText("设备管理员密码"),
      "install-agent-capability",
    );
    await user.click(
      within(approvalDialog).getByRole("button", { name: "确认安装" }),
    );

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith(
            "/api/appliance/agent-capabilities/plans/install/apply",
          ),
        ),
      ).toBe(true);
    });
    const approvalRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/api/appliance/approvals"),
    );
    const applyRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith(
        "/api/appliance/agent-capabilities/plans/install/apply",
      ),
    );
    expect(JSON.parse(String(approvalRequest?.[1]?.body))).toEqual({
      action: "agent.capability.install",
      target: planId,
      password: "install-agent-capability",
    });
    expect(applyRequest?.[1]?.headers).toEqual(
      expect.objectContaining({ "X-Echo-Approval": "agent-install-once" }),
    );
  });

  it("connects a principal-scoped Agent account directly inside Hub", async () => {
    const secret = "current-user-access-token";
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/appliance/hub/catalog")) {
        return new Response(JSON.stringify(catalog([pendingApp])), {
          status: 200,
        });
      }
      if (url.includes("/api/appliance/hub/operations")) {
        return new Response(JSON.stringify(operationList()), { status: 200 });
      }
      if (url.includes("/api/appliance/agent-assets/catalog")) {
        return new Response(
          JSON.stringify({
            schema: "echo.agent-assets.v6",
            available: true,
            plugins: [
              {
                id: "wecom",
                plugin: "wecom",
                name_zh: "企业微信",
                description: "连接企业微信消息",
                source: "workbuddy",
                kind: "connector",
                version: "1.0.0",
                permissions: ["account.credentials", "network.remote"],
                authModes: ["token"],
                dependencies: [],
                runtimeDependencies: [],
                connectors: [],
              },
            ],
            skills: [],
            installed: { plugins: ["wecom"], skills: [] },
            pluginStates: [
              {
                id: "wecom",
                catalogId: "wecom",
                kind: "connector",
                source: "cloud",
                state: "enabled",
                installed: true,
                enabled: true,
                rollbackAvailable: false,
                recoveryCount: 0,
                trustLevel: "publisher",
                integrityVerified: true,
                publisherVerified: true,
                compatibility: "compatible",
                permissions: ["account.credentials", "network.remote"],
                permissionsGranted: ["account.credentials", "network.remote"],
                permissionReviewRequired: false,
                permissionActive: true,
                authModes: ["token"],
                dependencies: [],
                runtimeDependencies: [],
                connectors: [],
              },
            ],
            unavailableSources: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/wecom/connection-profile")) {
        return new Response(
          JSON.stringify({
            schema: "echo.capability-service.v1",
            capability_id: "wecom",
            auth_mode: "token",
            mode: "principal_credentials",
            can_connect: true,
            connected: false,
            minimum_credentials: 1,
            fields: [
              {
                key: "access_token",
                label: "Access Token",
                label_zh: "访问令牌",
                secret: true,
                required: false,
              },
              {
                key: "api_key",
                label: "API Key",
                label_zh: "API 密钥",
                secret: true,
                required: false,
              },
            ],
            blockers: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/appliance/agent-capabilities/connect")) {
        return new Response(
          JSON.stringify({
            schema: "echo.capability-service.v1",
            operation: "connect",
            capability: { id: "wecom", installed: true, enabled: true },
            result: { connected: true },
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "Agent 能力" }));
    await user.click(
      await screen.findByRole("button", { name: "查看“企业微信”详情" }),
    );
    const detail = screen.getByRole("dialog", { name: "企业微信 详情" });
    await user.click(within(detail).getByRole("button", { name: "连接账户" }));

    const connection = await screen.findByRole("dialog", {
      name: "企业微信 账户连接",
    });
    await user.type(within(connection).getByLabelText("访问令牌"), secret);
    await user.click(
      within(connection).getByRole("button", { name: "保存并连接" }),
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "企业微信 账户连接" }),
      ).not.toBeInTheDocument();
    });
    const connectRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/api/appliance/agent-capabilities/connect"),
    );
    expect(JSON.parse(String(connectRequest?.[1]?.body))).toEqual({
      capabilityId: "wecom",
      tokens: { access_token: secret },
    });
  });
});

it("launches an installed registered app in either host instead of opening plugin management", async () => {
  const onOpenWorkbench = vi.fn();
  const onOpenSystemApp = vi.fn();
  const onOpenAgentAssets = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/appliance/agent-assets/catalog"))
        return new Response(
          JSON.stringify({
            schema: "echo.agent-assets.v6",
            available: true,
            plugins: [
              {
                id: "workbench_design",
                plugin: "design",
                kind: "workbench",
                name_zh: "设计画布",
                permissions: [],
                authModes: [],
                dependencies: [],
                runtimeDependencies: [],
                connectors: [],
              },
            ],
            skills: [],
            installed: { plugins: ["design"], skills: [] },
            unavailableSources: [],
            pluginStates: [
              {
                id: "design",
                catalogId: "workbench_design",
                source: "cloud",
                rollbackAvailable: false,
                recoveryCount: 0,
                trustLevel: "catalog",
                integrityVerified: false,
                publisherVerified: false,
                kind: "workbench",
                installed: true,
                enabled: true,
                state: "enabled",
                compatibility: "compatible",
                permissionReviewRequired: false,
                permissionActive: true,
                permissions: [],
                authModes: [],
                dependencies: [],
                runtimeDependencies: [],
                connectors: [],
                permissionsGranted: [],
              },
            ],
          }),
        );
      if (url.endsWith("/api/appliance/hub/catalog"))
        return new Response(JSON.stringify(catalog([])));
      return new Response("{}", { status: 404 });
    }),
  );
  render(
    <HubPanel
      open
      onClose={vi.fn()}
      onOpenWorkbench={onOpenWorkbench}
      onOpenSystemApp={onOpenSystemApp}
      onOpenAgentAssets={onOpenAgentAssets}
    />,
  );
  const open = await screen.findByRole("button", { name: "打开“设计画布”" });
  await userEvent.click(open);
  expect(onOpenWorkbench).toHaveBeenCalledWith("/workspace/design");
  expect(onOpenAgentAssets).not.toHaveBeenCalled();
  const buttons = screen.getAllByRole("button", { name: "独立窗口打开" });
  await userEvent.click(buttons[buttons.length - 1]!);
  expect(onOpenSystemApp).toHaveBeenCalledWith("/workspace/design");
});
