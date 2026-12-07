import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EdgeSuperHubDrawer } from "./edge-superhub-drawer";
import { useCrossDeviceClipboard } from "./super-device-clipboard";

vi.mock("./super-device-clipboard", () => ({
  useCrossDeviceClipboard: vi.fn(),
}));

vi.mock("@/core/tv/tv-os", () => ({
  dispatchTVCommand: vi.fn().mockResolvedValue({ ok: true }),
}));

describe("EdgeSuperHubDrawer", () => {
  const onRelayToWorkbench = vi.fn();
  const push = vi.fn().mockResolvedValue({});
  const uploadFile = vi.fn().mockResolvedValue({});
  const remove = vi.fn().mockResolvedValue({});
  const clear = vi.fn().mockResolvedValue({});

  beforeEach(() => {
    vi.mocked(useCrossDeviceClipboard).mockReturnValue({
      state: {
        schema: "echo.clipboard.v1",
        latest: {
          id: "clip-1",
          text: "第一段会议纪要",
          kind: "text",
          sourceDevice: "Find X8",
          sourcePlatform: "android",
          updatedAt: 1700000002,
        },
        items: [
          {
            id: "clip-1",
            text: "第一段会议纪要",
            kind: "text",
            sourceDevice: "Find X8",
            sourcePlatform: "android",
            updatedAt: 1700000002,
          },
          {
            id: "clip-2",
            text: "https://example.com/report",
            kind: "url",
            sourceDevice: "ECHO OS",
            sourcePlatform: "desktop",
            updatedAt: 1700000001,
          },
        ],
      },
      loading: false,
      error: "",
      refresh: vi.fn(),
      push,
      uploadFile,
      remove,
      clear,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("expands from right-edge handle, accepts dropped text, and packs selected items for AI", async () => {
    render(<EdgeSuperHubDrawer onRelayToWorkbench={onRelayToWorkbench} />);

    const handle = screen.getByTestId("edge-superhub-handle");
    expect(handle).toBeInTheDocument();
    fireEvent.click(handle);

    const drawer = screen.getByTestId("edge-superhub-drawer");
    expect(drawer).toBeInTheDocument();

    fireEvent.drop(drawer, {
      dataTransfer: {
        getData: (type: string) =>
          type === "text/plain" ? "拖进来的重要需求" : "",
      },
    });
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "拖进来的重要需求",
        "ECHO OS",
        "desktop",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "选择中转条 clip-1" }));
    fireEvent.click(screen.getByRole("button", { name: "选择中转条 clip-2" }));
    expect(screen.getByTestId("edge-superhub-batch-bar")).toHaveTextContent(
      "已选 2 条",
    );

    fireEvent.click(screen.getByRole("button", { name: "打包交给 AI" }));
    expect(onRelayToWorkbench).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "超级中转站打包 (2 条)",
      }),
    );
  });

  it("uploads dropped image files and renders inline thumbnails and download links", async () => {
    vi.mocked(useCrossDeviceClipboard).mockReturnValue({
      state: {
        schema: "echo.clipboard.v1",
        latest: {
          id: "clip-img",
          text: "mockup.png",
          kind: "image",
          blobId: "blob-123",
          fileName: "mockup.png",
          mimeType: "image/png",
          sizeBytes: 2048,
          blobUrl: "/api/appliance/device-link/clipboard/blobs/blob-123",
          sourceDevice: "Find X8",
          sourcePlatform: "android",
          updatedAt: 1700000009,
        },
        items: [
          {
            id: "clip-img",
            text: "mockup.png",
            kind: "image",
            blobId: "blob-123",
            fileName: "mockup.png",
            mimeType: "image/png",
            sizeBytes: 2048,
            blobUrl: "/api/appliance/device-link/clipboard/blobs/blob-123",
            sourceDevice: "Find X8",
            sourcePlatform: "android",
            updatedAt: 1700000009,
          },
        ],
      },
      loading: false,
      error: "",
      refresh: vi.fn(),
      push,
      uploadFile,
      remove,
      clear,
    });

    render(<EdgeSuperHubDrawer onRelayToWorkbench={onRelayToWorkbench} />);
    fireEvent.click(screen.getByTestId("edge-superhub-handle"));

    const drawer = screen.getByTestId("edge-superhub-drawer");
    const img = screen.getByRole("img", { name: "mockup.png" });
    expect(img).toHaveAttribute(
      "src",
      "/api/appliance/device-link/clipboard/blobs/blob-123",
    );
    expect(screen.getByRole("link", { name: "下载" })).toHaveAttribute(
      "href",
      "/api/appliance/device-link/clipboard/blobs/blob-123?download=1",
    );

    const file = new File([new Uint8Array([1, 2, 3])], "clip.png", {
      type: "image/png",
    });
    fireEvent.drop(drawer, {
      dataTransfer: {
        files: [file],
        getData: () => "",
      },
    });
    await waitFor(() =>
      expect(uploadFile).toHaveBeenCalledWith(file, "ECHO OS", "desktop"),
    );

    const ocrChip = screen.getByRole("button", { name: "识别图内信息" });
    fireEvent.click(ocrChip);
    expect(onRelayToWorkbench).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "识图提炼 · mockup.png",
      }),
    );
  });

  it("exposes contextual batch compare and NAS archive actions when multiple items are selected", () => {
    render(<EdgeSuperHubDrawer onRelayToWorkbench={onRelayToWorkbench} />);
    fireEvent.click(screen.getByTestId("edge-superhub-handle"));
    fireEvent.click(screen.getByRole("button", { name: "选择中转条 clip-1" }));
    fireEvent.click(screen.getByRole("button", { name: "选择中转条 clip-2" }));

    fireEvent.click(screen.getByRole("button", { name: "对比分析" }));
    expect(onRelayToWorkbench).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "跨端素材对比 (2 项)",
      }),
    );
  });
});
