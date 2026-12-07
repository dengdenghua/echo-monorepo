import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT,
  UniversalEdgeControl,
} from "./universal-edge-control";
import { useDeviceDirectory } from "./device-directory";
import { phoneRequest } from "./phone-mirror-api";

vi.mock("./device-directory", () => ({
  useDeviceDirectory: vi.fn(),
}));

vi.mock("./phone-mirror-api", () => ({
  phoneRequest: vi.fn().mockResolvedValue({ applied: true }),
}));

describe("UniversalEdgeControl", () => {
  beforeEach(() => {
    vi.mocked(useDeviceDirectory).mockReturnValue({
      status: {
        devices: [
          {
            id: "phone-1",
            type: "phone",
            platform: "android",
            brand: "OPPO",
            model: "Find X8",
            version: "1.0",
            status: "online",
            online: true,
            busy: false,
            battery: 90,
            charging: false,
            pairedAt: 1,
            lastSeenAt: 1,
            capabilities: [],
            totalCapabilities: 0,
            individuallyRevocable: true,
          },
        ],
      } as never,
      error: "",
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("engages via event/shortcut, routes keyboard & pointer control with edge_control flag, and exits on Escape", async () => {
    render(<UniversalEdgeControl />);
    expect(screen.getByTestId("universal-edge-rail")).toBeInTheDocument();

    fireEvent(
      window,
      new CustomEvent(TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT, {
        detail: { engage: true, deviceId: "phone-1" },
      }),
    );

    expect(screen.getByTestId("universal-edge-overlay")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "a" });
    await waitFor(() =>
      expect(phoneRequest).toHaveBeenCalledWith("phone-1", "control", {
        action: "edit",
        command: "insert",
        text: "a",
        edge_control: true,
      }),
    );

    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    await waitFor(() =>
      expect(phoneRequest).toHaveBeenCalledWith("phone-1", "control", {
        action: "back",
        edge_control: true,
      }),
    );

    const imeInput = screen.getByTestId(
      "universal-edge-ime-input",
    ) as HTMLTextAreaElement;
    fireEvent.compositionStart(imeInput);
    imeInput.value = "你好世界";
    fireEvent.compositionEnd(imeInput);
    await waitFor(() =>
      expect(phoneRequest).toHaveBeenCalledWith("phone-1", "control", {
        action: "edit",
        command: "insert",
        text: "你好世界",
        edge_control: true,
      }),
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByTestId("universal-edge-overlay"),
    ).not.toBeInTheDocument();
  });
});
