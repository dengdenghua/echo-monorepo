import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SystemControlState } from "@/types/electron";
import {
  downloadDiagnosticBundle,
  fetchServiceHealth,
} from "@/appliance/diagnostics";

import { SystemDeviceSettings } from "./system-device-settings";

vi.mock("@/appliance/diagnostics", () => ({
  downloadDiagnosticBundle: vi.fn(),
  fetchServiceHealth: vi.fn(),
}));

const healthyServices = {
  schema: "echo.appliance-diagnostics-services.v1" as const,
  state: "healthy" as const,
  available: true,
  checkedAt: "2026-09-09T01:02:03Z",
  counts: { monitored: 7, expected: 5, active: 5, failed: 0, restarts: 2 },
  alerts: { total: 0, bySeverity: {}, codes: [] },
};

const nativeControls: SystemControlState = {
  nativeShell: true,
  wifi: { available: true, enabled: true, connection: "Echo Lab" },
  bluetooth: {
    available: true,
    present: true,
    enabled: false,
    controller: "hci0",
  },
  audio: { available: true, volume: 42, muted: false },
  display: { available: true, brightness: 78 },
  battery: {
    available: true,
    present: true,
    percentage: 86,
    state: "Discharging",
  },
};

describe("SystemDeviceSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchServiceHealth).mockResolvedValue(healthyServices);
  });

  it("operates real native connectivity controls", async () => {
    const user = userEvent.setup();
    const onSetWifiEnabled = vi.fn();
    const onSetBluetoothEnabled = vi.fn();
    render(
      <SystemDeviceSettings
        section="connectivity"
        controls={nativeControls}
        onSetWifiEnabled={onSetWifiEnabled}
        onSetBluetoothEnabled={onSetBluetoothEnabled}
      />,
    );

    expect(screen.getByText("Echo Lab")).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Wi-Fi" }));
    await user.click(screen.getByRole("switch", { name: "蓝牙" }));
    expect(onSetWifiEnabled).toHaveBeenCalledWith(false);
    expect(onSetBluetoothEnabled).toHaveBeenCalledWith(true);
  });

  it("commits native display and audio sliders", () => {
    const onSetDisplayBrightness = vi.fn();
    const onSetAudioVolume = vi.fn();
    render(
      <SystemDeviceSettings
        section="displaySound"
        controls={nativeControls}
        onSetDisplayBrightness={onSetDisplayBrightness}
        onSetAudioVolume={onSetAudioVolume}
      />,
    );

    const brightness = screen.getByRole("slider", { name: "显示器亮度" });
    fireEvent.change(brightness, { target: { value: "65" } });
    fireEvent.keyUp(brightness, { key: "ArrowLeft" });
    expect(onSetDisplayBrightness).toHaveBeenCalledWith(65);

    const volume = screen.getByRole("slider", { name: "系统音量" });
    fireEvent.change(volume, { target: { value: "35" } });
    fireEvent.keyUp(volume, { key: "ArrowLeft" });
    expect(onSetAudioVolume).toHaveBeenCalledWith(35);
  });

  it("uses the shared OS wallpaper rather than a workbench theme", async () => {
    const user = userEvent.setup();
    const onWallpaperChange = vi.fn();
    render(
      <SystemDeviceSettings
        section="wallpaper"
        wallpaper="orbit"
        onWallpaperChange={onWallpaperChange}
      />,
    );

    expect(
      screen.getByText(/按本地时间自动换景/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "自然风景" })).toHaveAttribute(
      "aria-pressed", "true",
    );
    expect(screen.queryByRole("button", { name: /原声|轨道/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /极光/ }));
    expect(onWallpaperChange).toHaveBeenCalledWith("aurora");
  });

  it("shows a single preview for a custom photo alongside the paired landscape", () => {
    const photo = {url:"data:image/webp;base64,UklGRg==",label:"我的照片"};
    render(<SystemDeviceSettings section="wallpaper" wallpaper="custom" customWallpaper={photo} />);
    const pinned = screen.getByRole("button", {name:photo.label});
    expect(pinned).toHaveAttribute("aria-pressed","true");
    expect(pinned.querySelectorAll("img")).toHaveLength(1);
    expect(pinned.querySelector("img")).toHaveAttribute("src",photo.url);
    expect(screen.getByRole("button",{name:"自然风景"}).querySelectorAll("img")).toHaveLength(2);
  });

  it("previews each wallpaper with its own image", () => {
    const { container } = render(
      <SystemDeviceSettings section="wallpaper" wallpaper="orbit" />,
    );
    expect(
      Array.from(container.querySelectorAll("button img")).map((image) =>
        image.getAttribute("src"),
      ),
    ).toEqual([
      ...["serenity","living","nature", "glass", "universe", "serenity", "living"].map((name)=>"/echo/thumbs/wallpaper-"+name+"-thumb.webp"),
      expect.stringMatching(/wallpaper-(living|serenity|nature|universe)-thumb\.webp$/),
      "/echo/thumbs/wallpaper-lakeshore-thumb.webp",
      "/echo/thumbs/wallpaper-aurora-thumb.webp",
      "/echo/thumbs/wallpaper-sunset-thumb.webp",
      "/echo/thumbs/wallpaper-midnight-thumb.webp",
      "/echo/thumbs/wallpaper-daylight-thumb.webp",
      "/echo/thumbs/wallpaper-ocean-glass-thumb.webp",
      "/echo/thumbs/wallpaper-violet-ribbon-thumb.webp",
      "/echo/thumbs/wallpaper-amber-dusk-thumb.webp",
    ]);
  });

  it("shows a truthful unavailable state outside the native shell", () => {
    render(<SystemDeviceSettings section="connectivity" controls={null} />);

    expect(
      screen.getByText(/仅在 ECHO OS 原生 Linux 会话中可用/),
    ).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Wi-Fi" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "蓝牙" })).toBeDisabled();
  });

  it("exports the privacy-preserving support bundle from general settings", async () => {
    const user = userEvent.setup();
    vi.mocked(downloadDiagnosticBundle).mockResolvedValue(
      "echo-diagnostics-20260908T123456Z.zip",
    );
    render(<SystemDeviceSettings section="general" />);

    expect(
      screen.getByText(/不包含原始日志、账号、主机\/IP/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "导出诊断包" }));

    expect(downloadDiagnosticBundle).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "echo-diagnostics-20260908T123456Z.zip",
    );
  });

  it("shows bounded system service health and allows a fresh probe", async () => {
    const user = userEvent.setup();
    render(<SystemDeviceSettings section="general" />);

    expect(
      await screen.findByText("5 个应运行服务状态正常，累计重启 2 次"),
    ).toBeInTheDocument();
    expect(fetchServiceHealth).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "刷新系统服务健康" }));
    await waitFor(() => expect(fetchServiceHealth).toHaveBeenCalledTimes(2));
  });

  it("offers a durable entry point for reopening the first-use guide", async () => {
    const user = userEvent.setup();
    const onOpenGettingStarted = vi.fn();
    render(
      <SystemDeviceSettings
        section="general"
        onOpenGettingStarted={onOpenGettingStarted}
      />,
    );

    expect(
      screen.getByText(/数据目录、模型连接、执行权限和首个任务/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开使用引导" }));
    expect(onOpenGettingStarted).toHaveBeenCalledOnce();
  });

  it("keeps diagnostic export failures visible without disabling retry", async () => {
    const user = userEvent.setup();
    vi.mocked(downloadDiagnosticBundle).mockRejectedValueOnce(
      new Error("诊断服务暂不可用"),
    );
    render(<SystemDeviceSettings section="general" />);

    const button = screen.getByRole("button", { name: "导出诊断包" });
    await user.click(button);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "诊断服务暂不可用",
    );
    await waitFor(() => expect(button).toBeEnabled());
  });

  it("exposes liquid glass shortcut, default shell mode switch, and companion card in wallpaper settings", async () => {
    const user = userEvent.setup();
    const onOpenLiquidGlass = vi.fn();
    const onDefaultShellModeChange = vi.fn();
    render(
      <SystemDeviceSettings
        section="wallpaper"
        wallpaper="lakeshore"
        onOpenLiquidGlass={onOpenLiquidGlass}
        defaultShellMode="desktop"
        onDefaultShellModeChange={onDefaultShellModeChange}
      />,
    );

    await user.click(screen.getByRole("button", { name: "调整流光玻璃" }));
    expect(onOpenLiquidGlass).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "娱乐模式" }));
    expect(onDefaultShellModeChange).toHaveBeenCalledWith("tv");

    expect(screen.getByTestId("companion-settings-card")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: /显示桌面小怪兽/ }),
    ).toBeChecked();
  });
});
