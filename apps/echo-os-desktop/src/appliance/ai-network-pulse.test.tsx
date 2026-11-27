import { fetchDeviceLinkStatus } from "./device-link";
vi.mock("./device-link", () => ({
  fetchDeviceLinkStatus: vi.fn(async () => ({
    devices: [
      { id: "paired-phone", model: "Pixel", platform: "android", online: true },
    ],
  })),
}));
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiNetworkPulse } from "./ai-network-pulse";
import { toast } from "sonner";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("AiNetworkPulse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders trigger button with AI Network status pill", () => {
    render(<AiNetworkPulse />);
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });
    expect(trigger).toBeInTheDocument();
    expect(screen.getByText("AI")).toBeInTheDocument();
    expect(screen.getByText("演示")).toBeInTheDocument();
  });

  it("opens popover menu and displays Agents, Plans, and Policy sections", async () => {
    render(<AiNetworkPulse />);
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });
    fireEvent.click(trigger);
    await screen.findByText(/台设备/);

    expect(
      screen.getByRole("heading", { name: "AI 网络" }),
    ).toBeInTheDocument();
    expect(screen.getByText("演示数据")).toBeInTheDocument();
    expect(
      screen.getByText("以下数字和模型均为示例，不是实时遥测"),
    ).toBeInTheDocument();

    // Policy section
    expect(screen.getByText("调度原则")).toBeInTheDocument();
    for (const name of ["本地", "自动", "品质", "成本", "隐私"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }

    // Model Switcher section
    expect(screen.getByText("主选模型（示例）")).toBeInTheDocument();
    expect(
      screen.getAllByText("Claude 3.5 Sonnet").length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("GPT-4o")).toBeInTheDocument();
    expect(screen.getByText("DeepSeek-V3")).toBeInTheDocument();

    // Agents section
    expect(screen.getByText("数字员工（示例）")).toBeInTheDocument();
    expect(screen.getByText("调研员")).toBeInTheDocument();
    expect(screen.getByText("架构师")).toBeInTheDocument();
    expect(screen.getByText("管家")).toBeInTheDocument();

    // No third-party plans or prices in system chrome.
    expect(screen.queryByText(/\$\d/)).not.toBeInTheDocument();
    expect(screen.queryByText("OpenAI Pro")).not.toBeInTheDocument();
    expect(screen.queryByText("Anthropic Max")).not.toBeInTheDocument();
  });

  it("switches model directly from dropdown and triggers callback", async () => {
    const onSelectModel = vi.fn();
    render(<AiNetworkPulse onSelectModel={onSelectModel} />);
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });
    fireEvent.click(trigger);
    await screen.findByText(/台设备/);

    const claudeButtons = screen.getAllByText("Claude 3.5 Sonnet");
    const claudeBtn = claudeButtons[0].closest("button")!;
    fireEvent.click(claudeBtn);

    expect(onSelectModel).toHaveBeenCalledWith("claude-3-5-sonnet");
    expect(toast.success).toHaveBeenCalledWith(
      "演示：主选模型切换为 Claude 3.5 Sonnet",
      expect.objectContaining({
        description: expect.stringContaining("演示数据"),
      }),
    );
  });

  it("switches routing policy and triggers toast notification", async () => {
    render(<AiNetworkPulse />);
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });
    fireEvent.click(trigger);
    await screen.findByText(/台设备/);

    const costBtn = screen.getByRole("button", { name: "成本" });
    fireEvent.click(costBtn);

    expect(toast.success).toHaveBeenCalledWith(
      "演示：调度原则切换为成本压制",
      expect.objectContaining({
        description: expect.stringContaining("优先采用本地与经济型模型"),
      }),
    );
  });

  it("handles onOpenWorkbench and onOpenSettings callbacks", async () => {
    const onOpenWorkbench = vi.fn();
    const onOpenSettings = vi.fn();

    render(
      <AiNetworkPulse
        onOpenWorkbench={onOpenWorkbench}
        onOpenSettings={onOpenSettings}
      />,
    );
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });
    fireEvent.click(trigger);
    await screen.findByText(/台设备/);

    const workbenchBtn = screen.getByText("打开 AI 网络工作台 →");
    fireEvent.click(workbenchBtn);
    expect(onOpenWorkbench).toHaveBeenCalledOnce();

    fireEvent.click(trigger);
    await screen.findByText(/台设备/);
    const settingsBtn = screen.getByText("连接设置");
    fireEvent.click(settingsBtn);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("syncs activeModel when selectedModel prop changes", async () => {
    const { rerender } = render(
      <AiNetworkPulse selectedModel="auto" defaultOpen />,
    );
    await screen.findByText(/台设备/);
    expect(
      screen.getAllByText("Claude 3.5 Sonnet").length,
    ).toBeGreaterThanOrEqual(1);

    rerender(<AiNetworkPulse selectedModel="deepseek-v3" defaultOpen />);
    expect(screen.getAllByText("DeepSeek-V3").length).toBeGreaterThanOrEqual(1);
  });

  it("reliably opens with pointerdown+click sequence without closing immediately", async () => {
    render(<AiNetworkPulse />);
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });

    // Simulate real browser mouse interaction: pointerdown then click within 50ms
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    await screen.findByText(/台设备/);

    expect(
      screen.getByRole("heading", { name: "AI 网络" }),
    ).toBeInTheDocument();
    expect(trigger).toHaveAttribute("data-state", "open");
  });

  it("reliably closes when clicked again with pointerdown+click sequence", async () => {
    render(<AiNetworkPulse />);
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });

    // 1. Open
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    await screen.findByText(/台设备/);
    expect(
      screen.getByRole("heading", { name: "AI 网络" }),
    ).toBeInTheDocument();

    // 2. Click again to close
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    expect(
      screen.queryByRole("heading", { name: "AI 网络" }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute("data-state", "closed");
  });

  it("targets .macos-desktop-root container when opened inside desktop shell", async () => {
    const { container } = render(
      <div className="macos-desktop-root">
        <AiNetworkPulse />
      </div>,
    );
    const trigger = screen.getByRole("button", {
      name: /打开 AI Network 面板/,
    });

    fireEvent.click(trigger);
    await screen.findByText(/台设备/);
    const menuContent = screen
      .getByRole("heading", { name: "AI 网络" })
      .closest("[data-slot='dropdown-menu-content']");
    expect(menuContent).not.toBeNull();
    // Portal should be inside .macos-desktop-root container
    const desktopRoot = container.querySelector(".macos-desktop-root");
    expect(desktopRoot?.contains(menuContent)).toBe(true);
  });

  it("opens the actual registered phone from the device radar", async () => {
    const onOpenPhoneMirror = vi.fn();
    render(
      <AiNetworkPulse defaultOpen onOpenPhoneMirror={onOpenPhoneMirror} />,
    );

    expect(screen.getByTestId("softbus-radar-section")).toBeInTheDocument();
    const mirrorBtn = await screen.findByRole("button", { name: "打开手机" });
    expect(mirrorBtn).toBeInTheDocument();

    fireEvent.click(mirrorBtn);
    expect(onOpenPhoneMirror).toHaveBeenCalledWith(
      expect.objectContaining({ id: "paired-phone" }),
    );
    expect(fetchDeviceLinkStatus).toHaveBeenCalled();
  });

  it("renders live OS telemetry and automation readiness without demo badges when liveMode is enabled", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/sync/bootstrap")) {
        return new Response(
          JSON.stringify({
            engines: [
              { id: "claude-sonnet-4", label: "Claude Sonnet 4", available: true },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/computer/status")) {
        return new Response(
          JSON.stringify({
            ok: true,
            ready: true,
            pyautogui_available: true,
            uia_available: true,
            screen: { width: 1440, height: 900 },
            skills: [],
            mode: "preview-confirm-execute-with-lease",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/browser/relay/status")) {
        return new Response(
          JSON.stringify({
            connected: true,
            extension_version: "1.0.0",
            pending_commands: 0,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const onOpenOperatorPip = vi.fn();
    const onOpenComputerConsole = vi.fn();

    render(
      <AiNetworkPulse
        liveMode
        activeTaskCount={2}
        trustedMcpCount={3}
        boundTargetLabel="Example Shop"
        agents={[{ id: "researcher", name: "研究助手", description: "多源检索" }]}
        onOpenOperatorPip={onOpenOperatorPip}
        onOpenComputerConsole={onOpenComputerConsole}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: "打开 AI 网络状态面板",
    });
    expect(trigger).toHaveTextContent("2 运行中");
    expect(screen.queryByText("演示")).toBeNull();

    fireEvent.click(trigger);

    expect(await screen.findByText("Claude Sonnet 4")).toBeInTheDocument();
    await screen.findByText(/台设备/);
    expect(screen.getByText("活跃任务")).toBeInTheDocument();
    expect(screen.getByText("数字员工")).toBeInTheDocument();
    expect(screen.getByText("受信任 MCP")).toBeInTheDocument();
    expect(screen.getByText("研究助手")).toBeInTheDocument();
    expect(screen.queryByText("演示数据")).toBeNull();

    const automationSection = screen.getByTestId("ai-pulse-automation-section");
    expect(automationSection).toHaveTextContent("已绑定 · Example Shop");
    await waitFor(() => {
      expect(automationSection).toHaveTextContent("就绪 · UIA");
      expect(automationSection).toHaveTextContent("在线");
    });

    fireEvent.click(screen.getByTestId("ai-pulse-open-pip"));
    expect(onOpenOperatorPip).toHaveBeenCalledOnce();
  });
});
