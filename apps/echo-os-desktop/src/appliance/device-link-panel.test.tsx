import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requestHighRiskApproval } from "./approval";
import { createPairingInvitation, fetchDeviceLinkStatus } from "./device-link";
import { DeviceLinkPanel } from "./device-link-panel";
import { fetchDeviceSyncStatus, setDeviceSyncScope } from "./device-sync";

vi.mock("./approval", () => ({ requestHighRiskApproval: vi.fn() }));
vi.mock("./device-link", () => ({
  fetchDeviceLinkStatus: vi.fn(),
  enableDeviceLink: vi.fn(),
  disableDeviceLink: vi.fn(),
  createPairingInvitation: vi.fn(),
  revokeLinkedDevice: vi.fn(),
}));
vi.mock("./device-sync", () => ({
  fetchDeviceSyncStatus: vi.fn(),
  setDeviceSyncScope: vi.fn(),
}));

const status = {
  schema: "echo.device-link.v1" as const,
  enabled: true,
  listenerActive: true,
  mode: "echo-managed" as const,
  scope: "lan" as const,
  wsPort: 8765,
  canManageListener: true,
  canPair: true,
  pairedDeviceCount: 1,
  onlineDeviceCount: 1,
  devices: [
    {
      id: "phone-1",
      type: "mobile",
      platform: "android",
      brand: "Echo",
      model: "Pocket",
      version: "1.0",
      status: "online",
      online: true,
      busy: false,
      battery: 82,
      charging: false,
      currentApp: "相册",
      pairedAt: 1,
      lastSeenAt: 1,
      capabilities: ["android.tap"],
      totalCapabilities: 8,
      individuallyRevocable: true,
    },
  ],
  startupError: "",
  transport: {
    protocol: "websocket" as const,
    encrypted: false,
    authenticated: true,
  },
  remoteAccess: {
    schema: "echo.remote-access.v1" as const,
    provider: "none",
    available: false,
    mode: "not-configured",
    configured: false,
    state: "not-configured",
    scope: "none",
    endpoint: null,
    lastCheckedAt: null,
    transport: {
      protocol: "none",
      encrypted: false,
      tailnetOnly: false,
    },
    features: {
      desktopWeb: false,
      deviceLink: false,
      fileSync: false,
      photoSync: false,
    },
    reason: "private network or relay is not configured",
  },
};

const syncStatus = {
  schema: "echo.device-sync.v1" as const,
  available: true,
  mode: "echo-managed" as const,
  conflictPolicy: "keep-both" as const,
  roots: {
    photos: "Mobile Uploads/<device>/Photos",
    files: "Mobile Uploads/<device>/Files",
  },
  devices: [
    {
      id: "phone-1",
      name: "Echo Pocket",
      online: true,
      grants: { photos: false, files: false },
      summary: {
        photos: { committed: 0, uploading: 0, conflicts: 0, bytes: 0 },
        files: { committed: 0, uploading: 0, conflicts: 0, bytes: 0 },
      },
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchDeviceLinkStatus).mockResolvedValue(status);
  vi.mocked(fetchDeviceSyncStatus).mockResolvedValue(syncStatus);
  vi.mocked(setDeviceSyncScope).mockResolvedValue({
    ...syncStatus,
    devices: [
      {
        ...syncStatus.devices[0],
        grants: { photos: true, files: false },
      },
    ],
  });
  vi.mocked(requestHighRiskApproval).mockResolvedValue({
    approvalToken: "approved",
    expiresIn: 90,
    action: "device-link.pair",
    target: "lan",
  });
  vi.mocked(createPairingInvitation).mockResolvedValue({
    schema: "echo.device-link.invitation.v1",
    scope: "lan",
    wsUrl: "ws://192.168.1.2:8765",
    connectString: "echo://join?ws=local&token=secret",
    expiresAt: 2_000,
    credentialMode: "per-device",
    deviceSync: {
      baseUrl: "http://192.168.1.2:8000",
      protocolVersion: 1,
      transport: "lan-http",
    },
  });
});

describe("device link panel", () => {
  it("shows real Tentacle devices and the honest remote-access boundary", async () => {
    const user = userEvent.setup();
    render(<DeviceLinkPanel open onClose={vi.fn()} />);

    expect(await screen.findByText("Echo Pocket")).toBeInTheDocument();
    expect(screen.getByText("8 项设备能力")).toBeInTheDocument();
    expect(screen.getByText("1 台已配对 · 1 台在线")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "远程访问" }));
    expect(screen.getByText("当前只支持同一局域网")).toBeInTheDocument();
    expect(screen.getByText(/Tailscale 私网/)).toBeInTheDocument();
    expect(screen.getByText(/局域网未加密/)).toBeInTheDocument();
  });

  it("requires password approval before revealing a pairing link", async () => {
    const user = userEvent.setup();
    render(<DeviceLinkPanel open onClose={vi.fn()} />);

    await screen.findByText("Echo Pocket");
    await user.click(screen.getByRole("button", { name: "添加设备" }));
    await user.click(screen.getByRole("button", { name: "创建配对邀请…" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    await user.type(screen.getByLabelText("设备管理员密码"), "password");
    await user.click(screen.getByRole("button", { name: "创建邀请" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "device-link.pair",
        "lan",
        "password",
      ),
    );
    expect(
      await screen.findByText("echo://join?ws=local&token=secret"),
    ).toBeInTheDocument();
    expect(screen.getByText(/自动备份入口已一并配置/)).toBeInTheDocument();
  });

  it("shows a connected Tailscale web gateway without claiming remote device control", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchDeviceLinkStatus).mockResolvedValue({
      ...status,
      remoteAccess: {
        schema: "echo.remote-access.v1",
        provider: "tailscale",
        available: true,
        mode: "sidecar",
        configured: true,
        state: "connected",
        scope: "private-network",
        endpoint: "https://echo-os.example.ts.net",
        lastCheckedAt: 2_000,
        transport: {
          protocol: "wireguard+https",
          encrypted: true,
          tailnetOnly: true,
        },
        features: {
          desktopWeb: true,
          deviceLink: false,
          fileSync: false,
          photoSync: false,
        },
        reason: "connected",
      },
    });
    render(<DeviceLinkPanel open onClose={vi.fn()} />);

    await screen.findByText("Echo Pocket");
    await user.click(screen.getByRole("button", { name: "远程访问" }));

    expect(screen.getByText("已可从个人私网访问 Echo")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /打开远程地址/ })).toHaveAttribute(
      "href",
      "https://echo-os.example.ts.net",
    );
    expect(screen.getByText(/手机控制端口仍只在局域网/)).toBeInTheDocument();
    expect(screen.getByText(/WireGuard \+ HTTPS/)).toBeInTheDocument();
  });

  it("separates photo backup permission from pairing and requires approval", async () => {
    const user = userEvent.setup();
    render(<DeviceLinkPanel open onClose={vi.fn()} />);

    await screen.findByText("Echo Pocket");
    await user.click(screen.getByRole("button", { name: "自动备份" }));
    expect(screen.getByText("服务端同步已就绪")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "开启照片备份：Echo Pocket" }),
    );
    await user.type(screen.getByLabelText("设备管理员密码"), "password");
    await user.click(screen.getByRole("button", { name: "确认开启" }));

    await waitFor(() =>
      expect(requestHighRiskApproval).toHaveBeenCalledWith(
        "device-sync.photos.enable",
        "phone-1",
        "password",
      ),
    );
    expect(setDeviceSyncScope).toHaveBeenCalledWith(
      "phone-1",
      "photos",
      true,
      "approved",
    );
  });

  it("triggers onOpenPhoneMirror when clicking 多屏协同 button on an online phone", async () => {
    const user = userEvent.setup();
    const onOpenPhoneMirror = vi.fn();
    render(
      <DeviceLinkPanel
        open
        onClose={vi.fn()}
        onOpenPhoneMirror={onOpenPhoneMirror}
      />,
    );

    await screen.findByText("Echo Pocket");
    const mirrorBtn = screen.getByRole("button", {
      name: /多屏协同 Echo Pocket/,
    });
    expect(mirrorBtn).toBeInTheDocument();

    await user.click(mirrorBtn);
    expect(onOpenPhoneMirror).toHaveBeenCalledWith(
      expect.objectContaining({ id: "phone-1" }),
    );
  });

  it("says there is no paired phone when opened from 手机镜像", async () => {
    vi.mocked(fetchDeviceLinkStatus).mockResolvedValue({
      ...status,
      pairedDeviceCount: 0,
      onlineDeviceCount: 0,
      devices: [],
    });
    render(<DeviceLinkPanel open intent="phone-mirror" onClose={vi.fn()} />);

    const notice = await screen.findByRole("status", { name: "手机镜像" });
    expect(notice).toHaveTextContent("还没有配对的手机");
    expect(notice).toHaveTextContent("在上方添加设备");
  });

  it("points at 多屏协同 when a paired phone is online", async () => {
    render(<DeviceLinkPanel open intent="phone-mirror" onClose={vi.fn()} />);

    await screen.findByText("Echo Pocket");
    expect(screen.getByRole("status", { name: "手机镜像" })).toHaveTextContent(
      "选择一台手机开始镜像",
    );
  });

  it("shows no phone-mirror notice when opened as 设备连接", async () => {
    render(<DeviceLinkPanel open onClose={vi.fn()} />);

    await screen.findByText("Echo Pocket");
    expect(
      screen.queryByRole("status", { name: "手机镜像" }),
    ).not.toBeInTheDocument();
  });

  it("renders quickstart CLI commands when remote access is not configured and QR onboarding card when WireGuard is connected", async () => {
    const user = userEvent.setup();
    const first = render(<DeviceLinkPanel open onClose={vi.fn()} />);

    await screen.findByText("Echo Pocket");
    await user.click(screen.getByRole("button", { name: "远程访问" }));
    expect(screen.getByTestId("remote-access-quickstart")).toHaveTextContent(
      "echo-remote-gateway init-wireguard",
    );
    first.unmount();

    vi.mocked(fetchDeviceLinkStatus).mockResolvedValue({
      ...status,
      remoteAccess: {
        ...status.remoteAccess,
        provider: "wireguard",
        mode: "native",
        configured: true,
        available: true,
        state: "connected",
        scope: "private-network",
        endpoint: "http://10.88.0.1:8765",
        transport: {
          protocol: "wireguard",
          encrypted: true,
          tailnetOnly: false,
        },
      },
    });
    const second = render(<DeviceLinkPanel open onClose={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "远程访问" }));
    const qrCard = await screen.findByTestId("remote-access-qr-card");
    expect(qrCard).toHaveTextContent("http://10.88.0.1:8765/#/mobile");
    expect(qrCard).toHaveTextContent("http://10.88.0.1:8765/webdav");
    expect(qrCard).toHaveTextContent("原生系统网关");
    second.unmount();
  });

  it("renders Echo Shell runtime badge and dispatches SuperHub AirDrop event", async () => {
    const user = userEvent.setup();
    const win = window as unknown as Record<string, unknown>;
    const prevEcho = win.echo;
    win.echo = {
      isEchoShell: true,
      isElectron: false,
      echoBrowser: {
        getStatus: vi.fn().mockResolvedValue({ available: true, running: false, pipeName: "ego-test" }),
        launch: vi.fn().mockResolvedValue({ available: true, running: true, pipeName: "ego-test" }),
        stop: vi.fn().mockResolvedValue({ running: false, pipeName: "ego-test" }),
      },
      clipboard: {
        getAutoSyncState: vi.fn().mockResolvedValue({ autoSync: false }),
        setAutoSync: vi.fn().mockImplementation(async (val: boolean) => ({ autoSync: val })),
      },
      kvm: {
        getState: vi.fn().mockResolvedValue({ serverRunning: false, serverPort: null }),
        startServer: vi.fn().mockResolvedValue({
          serverRunning: true,
          serverPort: 49200,
          localAddresses: ["192.168.1.50"],
          pairingUri: "echo-kvm://192.168.1.50:49200?token=tok-123",
        }),
        stopServer: vi.fn().mockResolvedValue({ serverRunning: false, serverPort: null }),
        connectPeer: vi.fn().mockResolvedValue({
          serverRunning: true,
          serverPort: 49200,
          peer: { host: "192.168.1.88", port: 49200 },
        }),
        disconnect: vi.fn().mockResolvedValue({
          serverRunning: true,
          serverPort: 49200,
          peer: null,
        }),
        pingPeer: vi.fn().mockResolvedValue({ ok: true, statusCode: 200 }),
      },
    };

    let superhubEvents = 0;
    const onSuperhub = () => {
      superhubEvents += 1;
    };
    window.addEventListener("echo:open-edge-superhub", onSuperhub);

    try {
      const rendered = render(<DeviceLinkPanel open onClose={vi.fn()} />);
      await screen.findByText("Echo Pocket");
      expect(screen.getByTestId("desktop-runtime-badge")).toHaveTextContent(
        "Echo Shell · Chromium 159",
      );
      const browserBtn = await screen.findByTestId("echo-browser-toggle-btn");
      await user.click(browserBtn);
      await waitFor(() => {
        expect(screen.getByTestId("echo-browser-toggle-btn")).toHaveTextContent("Chromium 159 运行中");
      });
      await user.click(screen.getByTestId("toggle-auto-clipboard-btn"));
      expect(screen.getByTestId("toggle-auto-clipboard-btn")).toHaveTextContent("自动同步剪贴板: 开");
      const kvmBtn = await screen.findByTestId("lan-kvm-toggle-btn");
      await user.click(kvmBtn);
      await waitFor(() => {
        expect(screen.getByTestId("lan-kvm-toggle-btn")).toHaveTextContent("LAN KVM :49200 运行中");
      });
      const pairingCard = await screen.findByTestId("lan-kvm-pairing-card");
      expect(pairingCard).toHaveTextContent("echo-kvm://192.168.1.50:49200?token=tok-123");

      await user.type(
        screen.getByLabelText("对端配对 URI"),
        "echo-kvm://192.168.1.88:49200?token=peer-secret",
      );
      await user.click(screen.getByTestId("lan-kvm-connect-peer-btn"));
      await waitFor(() => {
        expect((win.echo as { kvm: { connectPeer: ReturnType<typeof vi.fn> } }).kvm.connectPeer).toHaveBeenCalledWith(
          expect.objectContaining({
            host: "192.168.1.88",
            port: 49200,
            token: "peer-secret",
          }),
        );
      });
      await user.click(screen.getByTestId("lan-kvm-ping-peer-btn"));
      expect(pairingCard).toHaveTextContent("HTTP 200");

      await user.click(screen.getByTestId("open-superhub-airdrop-btn"));
      expect(superhubEvents).toBe(1);
      rendered.unmount();
    } finally {
      window.removeEventListener("echo:open-edge-superhub", onSuperhub);
      if (prevEcho === undefined) delete win.echo;
      else win.echo = prevEcho;
    }
  });
});
