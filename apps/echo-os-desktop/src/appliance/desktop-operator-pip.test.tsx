import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopOperatorPip } from "./desktop-operator-pip";
import {
  captureBrowserRelayPreview,
  getRelayStatus,
} from "@/core/browser/api";
import {
  captureComputerScreen,
  captureComputerWindowPreview,
  getComputerStatus,
  releaseComputerLease,
} from "@/core/computer/api";
import {
  getControlSessionReplay,
  setControlSessionState,
} from "@/core/control-session";

vi.mock("@/appliance/auth", () => ({
  authHeader: () => ({ Authorization: "Bearer test" }),
}));

vi.mock("@/core/browser/api", () => ({
  getRelayStatus: vi.fn(),
  captureBrowserRelayPreview: vi.fn(),
}));

vi.mock("@/core/computer/api", () => ({
  getComputerStatus: vi.fn(),
  captureComputerScreen: vi.fn(),
  captureComputerWindowPreview: vi.fn(),
  releaseComputerLease: vi.fn(),
}));

vi.mock("@/core/control-session", () => ({
  getControlSessionReplay: vi.fn(),
  setControlSessionState: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("DesktopOperatorPip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getRelayStatus).mockResolvedValue({
      connected: true,
      extension_version: "1.0.0",
      pending_commands: 0,
      active_tab: { id: "99", title: "Example Shop", url: "https://example.com" },
    });
    vi.mocked(captureBrowserRelayPreview).mockResolvedValue({
      dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
    });
    vi.mocked(captureComputerWindowPreview).mockResolvedValue({
      ok: true,
      data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
      target: { title: "订单 ERP" },
    } as never);
    vi.mocked(captureComputerScreen).mockResolvedValue({
      ok: true,
      data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
    });
    vi.mocked(getComputerStatus).mockResolvedValue({
      ok: true,
      ready: true,
      pyautogui_available: true,
      uia_available: true,
      lease: {
        held: true,
        owner_id: "agent-1",
        owner_label: "Echo",
        ttl_seconds: 30,
        lease_ttl_seconds: 30,
      },
      screen: { width: 1440, height: 900 },
      skills: [],
      mode: "preview-confirm-execute-with-lease",
    });
    vi.mocked(getControlSessionReplay).mockResolvedValue({
      schema: "echo.control_session_replay.v1",
      session: {
        session_id: "thread:thr-1",
        owner_id: "agent-1",
        owner_label: "Echo",
        surface: "chrome",
        target_id: "99",
        status: "running",
        paused: false,
        takeover_count: 0,
        metadata: {},
        created_at: 1,
        updated_at: 2,
      },
      actions: [],
      evidence: [],
      timeline: {
        schema: "echo.control_session_replay_timeline.v1",
        items: [
          {
            id: "tl-1",
            kind: "action",
            phase: "done",
            at: 100,
            status: "done",
            summary: "点击比价按钮",
          },
        ],
        count: 1,
      },
    });
    vi.mocked(setControlSessionState).mockResolvedValue({} as never);
    vi.mocked(releaseComputerLease).mockResolvedValue({
      ok: true,
      lease: { held: false, ttl_seconds: 30, lease_ttl_seconds: 30 },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders browser relay preview and triggers Pause and Takeover with lease release", async () => {
    render(
      <DesktopOperatorPip
        open
        onClose={vi.fn()}
        binding={{
          kind: "target",
          target: {
            kind: "browser_tab",
            source: "browser_relay",
            id: "99",
            title: "Example Shop",
          },
        }}
        activeThreadId="thr-1"
        activeTaskTitle="比价任务"
        onOpenComputerConsole={vi.fn()}
        onOpenBrowser={vi.fn()}
      />,
    );

    const img = await screen.findByAltText("Example Shop 实况画面");
    expect(img).toBeInTheDocument();
    expect(screen.getByText("点击比价按钮")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("operator-pip-pause-btn"));
    await waitFor(() => {
      expect(setControlSessionState).toHaveBeenCalledWith(
        "thread:thr-1",
        "pause",
        "user pause",
      );
    });

    fireEvent.click(screen.getByTestId("operator-pip-takeover-btn"));
    await waitFor(() => {
      expect(setControlSessionState).toHaveBeenCalledWith(
        "thread:thr-1",
        "takeover",
        "user takeover",
      );
      expect(releaseComputerLease).toHaveBeenCalledWith({
        owner_id: "agent-1",
        owner_label: "Echo",
      });
    });
  });

  it("supports Work Computer frame streaming and human controller handoff", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/work-computer/status")) {
        return new Response(
          JSON.stringify({
            running: true,
            controller: "agent",
            generation: "gen-42",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/work-computer/frame")) {
        return new Response(new Blob(["jpeg"], { type: "image/jpeg" }), {
          status: 200,
        });
      }
      if (url.includes("/api/work-computer/control")) {
        return new Response(
          JSON.stringify({
            running: true,
            controller: "human",
            generation: "gen-42",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:work-frame-1");
    URL.revokeObjectURL = vi.fn();

    try {
      render(
        <DesktopOperatorPip
          open
          onClose={vi.fn()}
          binding={{ kind: "work-computer" }}
          onOpenComputerConsole={vi.fn()}
          onOpenBrowser={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId("work-computer-takeover-btn")).toBeInTheDocument();
      });
      expect(screen.getByAltText("Echo 独立电脑 实况画面")).toHaveAttribute(
        "src",
        "blob:work-frame-1",
      );

      fireEvent.click(screen.getByTestId("work-computer-takeover-btn"));
      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/work-computer/control",
          expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ controller: "human", generation: "gen-42" }),
          }),
        );
      });
      expect(screen.getByText("你已接管")).toBeInTheDocument();
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });
});
