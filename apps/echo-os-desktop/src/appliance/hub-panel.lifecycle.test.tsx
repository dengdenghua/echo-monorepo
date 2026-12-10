import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HubPanel } from "./hub-panel";
import type {
  HubInstallPlan,
  HubUninstallPlan,
  HubUpdatePlan,
} from "./hub";
import {
  catalog,
  hostLanApp,
  hubOperation,
  installableApp,
  installedApp,
  operationList,
  render,
  resourcePreflight,
  updatableApp,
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
describe("ECHO Hub panel · install, update & uninstall", () => {
  it("reviews a deterministic plan, requires password approval, then applies it", async () => {
    const plan: HubInstallPlan = {
      schema: "echo.hub.install-plan.v1",
      planId: "c".repeat(64),
      operation: "install",
      ready: true,
      requiresApproval: true,
      approvalAction: "hub.app.install",
      approvalTarget: "c".repeat(64),
      current: installableApp.installation,
      desired: {
        appId: installableApp.id,
        architecture: "amd64",
        catalogDigest: "b".repeat(64),
        package: installableApp.package,
      },
      changes: [
        { field: "image", before: null, after: installableApp.package?.image },
      ],
      blockers: [],
      resourcePreflight: resourcePreflight(installableApp),
    };
    const installResult = {
      schema: "echo.hub.install-result.v1",
      appId: installableApp.id,
      planId: plan.planId,
      catalogDigest: "b".repeat(64),
      containerId: "d".repeat(12),
      state: "running",
      image: installableApp.package?.image,
      revealedSecrets: { "admin-password": "one-time-admin-secret" },
    };
    let queued = false;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([installableApp])), {
            status: 200,
          });
        }
        if (url.endsWith("/plans/install") && init?.method === "POST") {
          return new Response(JSON.stringify(plan), { status: 200 });
        }
        if (url.endsWith("/approvals")) {
          return new Response(
            JSON.stringify({
              approvalToken: "approval-once",
              expiresIn: 60,
              action: "hub.app.install",
              target: plan.planId,
            }),
            { status: 200 },
          );
        }
        if (url.includes("/operations?")) {
          return new Response(
            JSON.stringify(
              operationList(
                queued
                  ? [
                      hubOperation({
                        operation: "install",
                        appId: installableApp.id,
                        planId: plan.planId,
                        status: "succeeded",
                        result: {
                          ...installResult,
                          revealedSecrets: undefined,
                        },
                        credentialsAvailable: true,
                      }),
                    ]
                  : [],
              ),
            ),
            { status: 200 },
          );
        }
        if (url.endsWith("/plans/install/queue")) {
          queued = true;
          return new Response(
            JSON.stringify(
              hubOperation({
                operation: "install",
                appId: installableApp.id,
                planId: plan.planId,
                status: "queued",
              }),
            ),
            { status: 202 },
          );
        }
        if (url.endsWith("/credentials/claim")) {
          return new Response(
            JSON.stringify({
              schema: "echo.hub.operation-credentials.v1",
              operationId: "1".repeat(32),
              credentials: { "admin-password": "one-time-admin-secret" },
            }),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const onAppsChanged = vi.fn();
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} onAppsChanged={onAppsChanged} />);

    await user.click(await screen.findByRole("button", { name: "安装" }));
    expect(
      await screen.findByRole("alertdialog", { name: "安装“演示应用”？" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "内存上限 2 GB · 1 个固定端口已核对",
    );
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Docker 可用 64 GB，预留 768 MB",
    );
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "下载量来自受信 OCI 清单",
    );
    await user.type(
      screen.getByLabelText("设备管理员密码"),
      "correct-horse-battery-staple",
    );
    await user.click(screen.getByRole("button", { name: "确认安装" }));

    await waitFor(() => expect(onAppsChanged).toHaveBeenCalledOnce());
    expect(
      screen.getByRole("dialog", { name: "演示应用 初始凭据" }),
    ).toBeInTheDocument();
    expect(screen.getByText("one-time-admin-secret")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "我已保存，关闭" }));
    expect(screen.queryByText("one-time-admin-secret")).not.toBeInTheDocument();
    const approvalRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/approvals"),
    );
    const applyRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/plans/install/queue"),
    );
    expect(JSON.parse(String(approvalRequest?.[1]?.body))).toEqual({
      action: "hub.app.install",
      target: plan.planId,
      password: "correct-horse-battery-staple",
    });
    expect(applyRequest?.[1]?.headers).toEqual(
      expect.objectContaining({ "X-Echo-Approval": "approval-once" }),
    );
  });

  it("shows real image-layer and multi-image progress without a fake percentage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([installableApp])), {
            status: 200,
          });
        }
        if (url.includes("/operations?")) {
          return new Response(
            JSON.stringify(
              operationList([
                hubOperation({
                  operation: "install",
                  appId: installableApp.id,
                  planId: "c".repeat(64),
                  status: "running",
                  progress: {
                    schema: "echo.hub.progress.v1",
                    stage: "pulling",
                    step: "pulling-image",
                    completed: 4,
                    total: 11,
                    unit: "layers",
                    item: 2,
                    items: 3,
                    sequence: 7,
                  },
                }),
              ]),
            ),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      }),
    );

    render(<HubPanel open onClose={vi.fn()} />);

    expect(
      await screen.findByText("镜像层 4/11 · 镜像 2/3"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it("shows host-LAN scope and hardware exclusions before approval", async () => {
    const plan: HubInstallPlan = {
      schema: "echo.hub.install-plan.v1",
      planId: "7".repeat(64),
      operation: "install",
      ready: true,
      requiresApproval: true,
      approvalAction: "hub.app.install",
      approvalTarget: "7".repeat(64),
      current: hostLanApp.installation,
      desired: {
        appId: hostLanApp.id,
        architecture: "amd64",
        catalogDigest: "b".repeat(64),
        package: null,
        bundle: hostLanApp.bundle,
      },
      changes: [
        {
          field: "networkModes",
          before: [],
          after: [{ id: "app", mode: "host" }],
        },
      ],
      blockers: [],
      resourcePreflight: resourcePreflight(hostLanApp),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([hostLanApp])), {
            status: 200,
          });
        }
        if (url.endsWith("/plans/install") && init?.method === "POST") {
          return new Response(JSON.stringify(plan), { status: 200 });
        }
        return new Response(null, { status: 404 });
      }),
    );
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    expect(
      await screen.findByText(/v2026\.8\.3 · 局域网发现 · 无硬件直通/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "安装" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "安装“智能家庭”？",
    });
    expect(dialog).toHaveTextContent("mDNS/SSDP");
    expect(dialog).toHaveTextContent("当前不支持 USB、Bluetooth 或 Zigbee");
    expect(dialog).toHaveTextContent("局域网发现模式");
  });

  it("uninstalls only the container after review and explains that data is retained", async () => {
    const plan: HubUninstallPlan = {
      schema: "echo.hub.uninstall-plan.v1",
      planId: "e".repeat(64),
      operation: "uninstall",
      ready: true,
      requiresApproval: true,
      approvalAction: "hub.app.uninstall",
      approvalTarget: "e".repeat(64),
      current: installedApp.installation,
      desired: {
        appId: installedApp.id,
        catalogDigest: "b".repeat(64),
        containerRemoved: true,
        dataVolumesRetained: true,
        nasDataRetained: true,
      },
      changes: [
        {
          field: "container",
          before: installedApp.installation.containerId,
          after: null,
        },
      ],
      blockers: [],
    };
    const uninstallResult = {
      schema: "echo.hub.uninstall-result.v1",
      appId: installedApp.id,
      planId: plan.planId,
      catalogDigest: "b".repeat(64),
      containerId: installedApp.installation.containerId,
      state: "not-installed",
      dataVolumesRetained: true,
      nasDataRetained: true,
    };
    let queued = false;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([installedApp])), {
            status: 200,
          });
        }
        if (url.endsWith("/plans/uninstall") && init?.method === "POST") {
          return new Response(JSON.stringify(plan), { status: 200 });
        }
        if (url.endsWith("/approvals")) {
          return new Response(
            JSON.stringify({
              approvalToken: "approval-remove-once",
              expiresIn: 60,
              action: "hub.app.uninstall",
              target: plan.planId,
            }),
            { status: 200 },
          );
        }
        if (url.includes("/operations?")) {
          return new Response(
            JSON.stringify(
              operationList(
                queued
                  ? [
                      hubOperation({
                        operation: "uninstall",
                        appId: installedApp.id,
                        planId: plan.planId,
                        status: "succeeded",
                        result: uninstallResult,
                      }),
                    ]
                  : [],
              ),
            ),
            { status: 200 },
          );
        }
        if (url.endsWith("/plans/uninstall/queue")) {
          queued = true;
          return new Response(
            JSON.stringify(
              hubOperation({
                operation: "uninstall",
                appId: installedApp.id,
                planId: plan.planId,
                status: "queued",
              }),
            ),
            { status: 202 },
          );
        }
        return new Response(null, { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const onAppsChanged = vi.fn();
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} onAppsChanged={onAppsChanged} />);

    await user.click(
      await screen.findByRole("button", { name: "卸载 演示应用" }),
    );
    expect(
      await screen.findByRole("alertdialog", { name: "卸载“演示应用”？" }),
    ).toHaveTextContent("应用配置卷和 NAS 文件都会保留");
    await user.type(screen.getByLabelText("设备管理员密码"), "remove-safely");
    await user.click(screen.getByRole("button", { name: "确认卸载" }));

    await waitFor(() => expect(onAppsChanged).toHaveBeenCalledOnce());
    const approvalRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/approvals"),
    );
    const applyRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/plans/uninstall/queue"),
    );
    expect(JSON.parse(String(approvalRequest?.[1]?.body))).toEqual({
      action: "hub.app.uninstall",
      target: plan.planId,
      password: "remove-safely",
    });
    expect(applyRequest?.[1]?.headers).toEqual(
      expect.objectContaining({ "X-Echo-Approval": "approval-remove-once" }),
    );
  });

  it("updates through a reviewed rollback plan and retains application data", async () => {
    const plan: HubUpdatePlan = {
      schema: "echo.hub.update-plan.v1",
      planId: "f".repeat(64),
      operation: "update",
      ready: true,
      requiresApproval: true,
      approvalAction: "hub.app.update",
      approvalTarget: "f".repeat(64),
      current: updatableApp.installation,
      desired: {
        appId: updatableApp.id,
        architecture: "amd64",
        catalogDigest: "b".repeat(64),
        packageDigest: "1".repeat(64),
        package: updatableApp.package,
        appDataVolumesRetained: true,
        nasDataRetained: true,
        runningStatePreserved: true,
      },
      changes: [
        {
          field: "image",
          before: updatableApp.installation.image,
          after: updatableApp.package?.image,
        },
      ],
      blockers: [],
    };
    const updateResult = {
      schema: "echo.hub.update-result.v1",
      appId: updatableApp.id,
      planId: plan.planId,
      catalogDigest: "b".repeat(64),
      previousContainerId: updatableApp.installation.containerId,
      containerId: "a".repeat(12),
      previousImage: updatableApp.installation.image,
      image: updatableApp.package?.image,
      state: "running",
      dataVolumesRetained: true,
      nasDataRetained: true,
    };
    let queued = false;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([updatableApp])), {
            status: 200,
          });
        }
        if (url.endsWith("/plans/update") && init?.method === "POST") {
          return new Response(JSON.stringify(plan), { status: 200 });
        }
        if (url.endsWith("/approvals")) {
          return new Response(
            JSON.stringify({
              approvalToken: "approval-update-once",
              expiresIn: 60,
              action: "hub.app.update",
              target: plan.planId,
            }),
            { status: 200 },
          );
        }
        if (url.includes("/operations?")) {
          return new Response(
            JSON.stringify(
              operationList(
                queued
                  ? [
                      hubOperation({
                        operation: "update",
                        appId: updatableApp.id,
                        planId: plan.planId,
                        status: "succeeded",
                        result: updateResult,
                      }),
                    ]
                  : [],
              ),
            ),
            { status: 200 },
          );
        }
        if (url.endsWith("/plans/update/queue")) {
          queued = true;
          return new Response(
            JSON.stringify(
              hubOperation({
                operation: "update",
                appId: updatableApp.id,
                planId: plan.planId,
                status: "queued",
              }),
            ),
            { status: 202 },
          );
        }
        return new Response(null, { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const onAppsChanged = vi.fn();
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} onAppsChanged={onAppsChanged} />);

    await user.click(await screen.findByRole("button", { name: "更新" }));
    expect(screen.getByText(/v0\.9\.0 → v1\.0\.0/)).toBeInTheDocument();
    expect(
      await screen.findByRole("alertdialog", { name: "更新“演示应用”？" }),
    ).toHaveTextContent("失败时恢复旧容器");
    expect(
      screen.getByRole("button", { name: "卸载 演示应用" }),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText("设备管理员密码"), "update-safely");
    await user.click(screen.getByRole("button", { name: "确认更新" }));

    await waitFor(() => expect(onAppsChanged).toHaveBeenCalledOnce());
    const approvalRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/approvals"),
    );
    const applyRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/plans/update/queue"),
    );
    expect(JSON.parse(String(approvalRequest?.[1]?.body))).toEqual({
      action: "hub.app.update",
      target: plan.planId,
      password: "update-safely",
    });
    expect(applyRequest?.[1]?.headers).toEqual(
      expect.objectContaining({ "X-Echo-Approval": "approval-update-once" }),
    );
  });
});
