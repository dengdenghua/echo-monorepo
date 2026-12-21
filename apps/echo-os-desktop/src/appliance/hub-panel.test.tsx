import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HubPanel } from "./hub-panel";
import {
  appDetail,
  bundledPendingApp,
  catalog,
  detailApp,
  hostLanApp,
  installableApp,
  installedApp,
  operationList,
  pendingApp,
  portConflictApp,
  render,
  runtimeOfflineApp,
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
describe("ECHO Hub panel", () => {
  it("keeps member browsing available but blocks device lifecycle planning", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(catalog([installableApp])), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<HubPanel open canManageDevice={false} onClose={vi.fn()} />);

    expect(await screen.findByText("演示应用")).toBeInTheDocument();
    expect(
      screen.getByText(
        "你可以浏览设备与 Agent 目录，并连接自己的账户；安装、更新和设备控制由管理员完成。",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "安装" }));

    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes("/api/appliance/hub/plans/install"),
      ),
    ).toBe(false);
  });

  it("shows truthful integration state and filters the featured catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(catalog([pendingApp, installableApp])), {
          status: 200,
        }),
      ),
    );
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    expect(
      await screen.findByRole("dialog", { name: "ECHO Hub" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("智能相册")).toBeInTheDocument();
    expect(screen.getAllByText("接入中")).toHaveLength(2);
    expect(screen.getByText("可安装")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "接入中" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "照片" }));
    expect(screen.getByText("智能相册")).toBeInTheDocument();
    expect(screen.queryByText("演示应用")).not.toBeInTheDocument();

    await user.clear(screen.getByRole("textbox", { name: "搜索 Hub 应用" }));
    await user.type(
      screen.getByRole("textbox", { name: "搜索 Hub 应用" }),
      "不存在",
    );
    expect(screen.getByText("没有找到匹配的应用")).toBeInTheDocument();
  });

  it("shows a locked multi-container contract without claiming installability", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(catalog([bundledPendingApp])), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    render(<HubPanel open onClose={vi.fn()} />);

    expect(await screen.findByText("家庭云盘")).toBeInTheDocument();
    expect(screen.getByText("多容器合同已锁定")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "接入中" })).toBeDisabled();
  });

  it("distinguishes an offline installer from an unfinished integration", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ...catalog([runtimeOfflineApp]),
            runtime: { available: false, error: "Docker is offline" },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
    );

    render(<HubPanel open onClose={vi.fn()} />);

    expect(await screen.findByText("演示应用")).toBeInTheDocument();
    expect(screen.getByText("暂不可用")).toBeInTheDocument();
    expect(screen.getByText("应用服务暂时离线")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "服务离线" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "接入中" }),
    ).not.toBeInTheDocument();
  });

  it("explains when the preview is not connected to an Echo OS app service", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ...catalog([runtimeOfflineApp]),
            runtime: {
              available: false,
              error:
                "direct Docker socket access is disabled in appliance mode; configure ECHO_DOCKER_HOST",
            },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      ),
    );

    render(<HubPanel open onClose={vi.fn()} />);

    expect(
      await screen.findByText(
        "当前预览未连接 ECHO OS 设备应用服务；部署到设备或配置受限容器代理后即可安装。",
      ),
    ).toBeInTheDocument();
  });

  it("explains fixed ports, storage access and retention in one detail sheet", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/catalog")) {
        return new Response(JSON.stringify(catalog([detailApp])), {
          status: 200,
        });
      }
      if (url.endsWith(`/apps/${detailApp.id}`)) {
        return new Response(JSON.stringify(appDetail(detailApp)), {
          status: 200,
        });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(
      await screen.findByRole("button", { name: "查看 演示应用 详情" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "演示应用 应用详情",
    });
    expect(dialog).toHaveTextContent("18080/TCP");
    expect(dialog).toHaveTextContent("应用内部 8080");
    expect(dialog).toHaveTextContent("NAS 全盘");
    expect(dialog).toHaveTextContent("应用私有数据");
    expect(within(dialog).getByText("只读")).toBeInTheDocument();
    expect(within(dialog).getByText("读写")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("运行上限：2 GB 内存 · 384 个进程");
    expect(dialog).toHaveTextContent("18080/TCP → 应用内部 8080可用");
    expect(dialog).toHaveTextContent("NAS 当前可用 1.3 TB，总容量 2 TB");
    expect(dialog).toHaveTextContent(
      "Docker 数据盘可用 64 GB，本次保守预留 768 MB",
    );
    expect(dialog).toHaveTextContent(
      "受信 OCI 清单下载量 256 MB · 8 个去重分层",
    );
    expect(dialog).toHaveTextContent("固定摘要镜像 1 个");
    expect(dialog).toHaveTextContent(
      "卸载只移除受管容器，应用配置和 NAS 文件继续保留",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/appliance/hub/apps/demo-app",
      expect.any(Object),
    );

    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: "演示应用 应用详情" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: "ECHO Hub" }),
    ).toBeInTheDocument();
  });

  it("makes host-LAN scope and hardware exclusions visible before install", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([hostLanApp])), {
            status: 200,
          });
        }
        if (url.endsWith(`/apps/${hostLanApp.id}`)) {
          return new Response(JSON.stringify(appDetail(hostLanApp)), {
            status: 200,
          });
        }
        return new Response(null, { status: 404 });
      }),
    );
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(
      await screen.findByRole("button", { name: "查看 智能家庭 详情" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "智能家庭 应用详情",
    });
    expect(dialog).toHaveTextContent("直接接入家庭局域网");
    expect(dialog).toHaveTextContent("mDNS/SSDP");
    expect(dialog).toHaveTextContent("8123/TCP");
    expect(dialog).toHaveTextContent("不开放 USB、Bluetooth 或 Zigbee");
    expect(dialog).toHaveTextContent("更新前创建回退快照");
  });

  it("keeps the catalog usable when application detail refresh fails", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/catalog")) {
        return new Response(JSON.stringify(catalog([installableApp])), {
          status: 200,
        });
      }
      if (url.endsWith(`/apps/${installableApp.id}`)) {
        return new Response(JSON.stringify({ detail: "详情服务暂时不可用" }), {
          status: 503,
        });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(
      await screen.findByRole("button", { name: "查看 演示应用 详情" }),
    );
    expect(await screen.findByText("详情服务暂时不可用")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新读取" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).endsWith(`/apps/${installableApp.id}`),
        ),
      ).toHaveLength(2),
    );
    expect(
      within(screen.getByRole("dialog", { name: "ECHO Hub" })).getByText(
        "演示应用",
      ),
    ).toBeInTheDocument();
  });

  it("names the exact occupied port instead of showing a generic install failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([portConflictApp])), {
            status: 200,
          });
        }
        if (url.endsWith(`/apps/${portConflictApp.id}`)) {
          return new Response(JSON.stringify(appDetail(portConflictApp)), {
            status: 200,
          });
        }
        return new Response(null, { status: 404 });
      }),
    );
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    expect(await screen.findByText("所需端口已被占用")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "查看 演示应用 详情" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "演示应用 应用详情",
    });
    expect(dialog).toHaveTextContent("18080/TCP → 应用内部 8080已被占用");
  });

  it("keeps open primary and routes stop through an all-service safety plan", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/plans/stop")) {
          return new Response(
            JSON.stringify({
              schema: "echo.hub.stop-plan.v1",
              planId: "e".repeat(64),
              operation: "stop",
              ready: true,
              requiresApproval: true,
              approvalAction: "hub.app.stop",
              approvalTarget: "e".repeat(64),
              current: { installation: installedApp.installation, runtime: {} },
              desired: {
                appId: installedApp.id,
                catalogDigest: "b".repeat(64),
                state: "stopped",
                serviceOrder: ["app"],
                dataVolumesRetained: true,
                nasDataRetained: true,
              },
              changes: [{ field: "services", before: [], after: [] }],
              blockers: [],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify(catalog([installedApp])), {
          status: 200,
        });
      }),
    );
    const onOpenDeviceApp = vi.fn();
    const user = userEvent.setup();

    render(
      <HubPanel open onClose={vi.fn()} onOpenDeviceApp={onOpenDeviceApp} />,
    );

    await user.click(await screen.findByRole("button", { name: "打开" }));
    expect(onOpenDeviceApp).toHaveBeenCalledWith(installedApp);
    expect(screen.getByText(/v1\.0\.0 · 影音/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "停止 演示应用" }));
    expect(
      await screen.findByRole("alertdialog", { name: "停止“演示应用”？" }),
    ).toHaveTextContent("停止全部受管服务");
    expect(
      screen.getByRole("button", { name: "卸载 演示应用" }),
    ).toBeInTheDocument();
  });

  it("shows sanitized post-install health and aggregate resources", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([installedApp])), {
            status: 200,
          });
        }
        if (url.endsWith(`/apps/${installedApp.id}`)) {
          return new Response(JSON.stringify(appDetail(installedApp)), {
            status: 200,
          });
        }
        return new Response(null, { status: 404 });
      }),
    );
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(
      await screen.findByRole("button", { name: "查看 演示应用 详情" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "演示应用 应用详情",
    });
    expect(dialog).toHaveTextContent("运行健康");
    expect(dialog).toHaveTextContent("全部受管服务运行正常");
    expect(dialog).toHaveTextContent("3.2%");
    expect(dialog).toHaveTextContent("256 MB");
    expect(dialog).toHaveTextContent("不读取应用内容和原始日志");
    expect(dialog).not.toHaveTextContent("PASSWORD");
  });

  it("turns bounded incidents into recovery guidance and a safe restart plan", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/catalog")) {
          return new Response(JSON.stringify(catalog([installedApp])), {
            status: 200,
          });
        }
        if (url.endsWith(`/apps/${installedApp.id}`)) {
          const detail = appDetail(installedApp);
          detail.appRuntime.status = "degraded";
          detail.appRuntime.services[0].state = "exited";
          detail.appRuntime.services[0].oomKilled = true;
          detail.appRuntime.services[0].exitCode = 137;
          detail.diagnostics.status = "attention";
          detail.diagnostics.incidents = [
            {
              code: "OOM_KILLED",
              severity: "critical",
              serviceId: "app",
              recovery: "restart",
            },
          ];
          return new Response(JSON.stringify(detail), { status: 200 });
        }
        if (url.endsWith("/plans/restart")) {
          return new Response(
            JSON.stringify({
              schema: "echo.hub.restart-plan.v1",
              planId: "f".repeat(64),
              operation: "restart",
              ready: true,
              requiresApproval: true,
              approvalAction: "hub.app.restart",
              approvalTarget: "f".repeat(64),
              current: { installation: installedApp.installation, runtime: {} },
              desired: {
                appId: installedApp.id,
                catalogDigest: "b".repeat(64),
                state: "running",
                serviceOrder: ["app"],
                dataVolumesRetained: true,
                nasDataRetained: true,
              },
              changes: [{ field: "services", before: [], after: [] }],
              blockers: [],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify(operationList()), { status: 200 });
      }),
    );
    const user = userEvent.setup();
    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(
      await screen.findByRole("button", { name: "查看 演示应用 详情" }),
    );
    const details = await screen.findByRole("dialog", {
      name: "演示应用 应用详情",
    });
    expect(details).toHaveTextContent("内存达到上限，服务被系统终止");
    expect(details).toHaveTextContent("可执行安全重启");
    await user.click(within(details).getByRole("button", { name: "安全重启" }));

    expect(
      await screen.findByRole("alertdialog", { name: "安全重启“演示应用”？" }),
    ).toHaveTextContent("整组停止后按依赖顺序重新启动");
  });

  it("groups installed applications and available updates without another data store", async () => {
    const updateCandidate: HubApp = {
      ...updatableApp,
      id: "update-candidate",
      name: "Update Candidate",
      nameZh: "待更新应用",
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify(
              catalog([pendingApp, installedApp, updateCandidate]),
            ),
            { status: 200 },
          ),
        ),
    );
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    await user.click(await screen.findByRole("button", { name: "已安装 5" }));
    expect(screen.getByText("演示应用")).toBeInTheDocument();
    expect(screen.getByText("待更新应用")).toBeInTheDocument();
    expect(screen.queryByText("智能相册")).not.toBeInTheDocument();
    expect(screen.getByText(/5\/6 个应用/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "可更新 1" }));
    expect(screen.getByText("待更新应用")).toBeInTheDocument();
    expect(screen.queryByText("演示应用")).not.toBeInTheDocument();
    expect(screen.getByText(/1\/6 个应用/)).toBeInTheDocument();
  });

  it("opens the offline package import dialog for operators, installs .deb via container subsystem, and explains .flatpak", async () => {
    const validDebHeader = new TextEncoder().encode(
      "!<arch>\n" +
        "debian-binary   0           0     0     100644  4         `\n" +
        "2.0\n",
    );
    let installedDebs: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/appliance/hub/catalog")) {
        return new Response(JSON.stringify(catalog([installableApp])), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/appliance/deb-apps")) {
        return new Response(JSON.stringify({ apps: installedDebs, total: installedDebs.length }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/appliance/deb-apps/inspect")) {
        return new Response(
          JSON.stringify({
            ok: true,
            metadata: {
              package: "wechat",
              version: "4.0.1",
              architecture: "amd64",
              summary: "微信 Linux 桌面版",
              description: "微信 Linux 桌面版",
              maintainer: "Tencent",
              section: "net",
              depends: ["libc6"],
              installedSizeKb: 204800,
              sizeBytes: validDebHeader.byteLength,
              sha256: "a".repeat(64),
              filename: "wechat.deb",
              hostArchitecture: "amd64",
              compatible: true,
              warnings: [],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/appliance/deb-apps/install")) {
        installedDebs = [
          {
            package: "wechat",
            version: "4.0.1",
            architecture: "amd64",
            summary: "微信 Linux 桌面版",
            sha256: "a".repeat(64),
            sizeBytes: validDebHeader.byteLength,
            installMode: "apt",
            containerName: "echo-debian-apps",
            desktopEntries: [
              {
                desktopId: "echo-deb-wechat-wechat.desktop",
                name: "微信",
                exec: "/usr/bin/wechat",
                path: "/home/u/.local/share/applications/echo-deb-wechat-wechat.desktop",
              },
            ],
            installedAt: "2026-12-14T00:00:00Z",
          },
        ];
        return new Response(JSON.stringify({ ok: true, app: installedDebs[0] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<HubPanel open onClose={vi.fn()} />);

    const importBtn = await screen.findByRole("button", { name: "导入离线包" });
    await user.click(importBtn);

    const dialog = await screen.findByRole("dialog", { name: "导入离线安装包" });
    const fileInput = within(dialog).getByLabelText("选择离线包文件") as HTMLInputElement;

    await user.upload(fileInput, new File(["flatpak-bytes"], "vlc.flatpak"));
    expect(
      await within(dialog).findByText("Echo OS 持久化桌面应用包（Flatpak）"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/flatpak install --bundle/)).toBeInTheDocument();

    await user.upload(fileInput, new File([validDebHeader], "wechat.deb"));
    expect(await within(dialog).findByText("wechat (4.0.1)")).toBeInTheDocument();
    expect(within(dialog).getByText("持久化 Debian 容器 · A/B 升级保留")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "安装到 Debian 容器" }));
    expect(await within(dialog).findByTestId("installed-deb-apps")).toHaveTextContent("微信");
    expect(within(dialog).getByRole("button", { name: "启动 wechat" })).toBeInTheDocument();

    // Closing the dialog surfaces the installed .deb app directly in ECHO Hub main view
    await user.click(within(dialog).getByRole("button", { name: "关闭导入弹窗" }));
    const debCard = await screen.findByTestId("hub-deb-card-wechat");
    expect(debCard).toHaveTextContent("微信");
    expect(debCard).toHaveTextContent("Debian 容器");
    await user.click(within(debCard).getByRole("button", { name: "打开" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).includes("/api/appliance/deb-apps/wechat/launch"),
        ),
      ).toBe(true),
    );
  });
});
