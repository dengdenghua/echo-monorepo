import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { MediaArtifactPreview } from "./media-artifact-preview";

const mockAuth = vi.hoisted(() => ({
  headers: { Authorization: "Bearer media-token" } as Record<string, string>,
}));

vi.mock("@/core/auth/api", () => ({
  authHeaders: () => mockAuth.headers,
}));
vi.mock("@/core/config", () => ({
  getBackendBaseURL: () => "http://localhost:8001",
}));

const createObjectURL = vi.fn(() => "blob:media-blob");
const revokeObjectURL = vi.fn();

describe("MediaArtifactPreview", () => {
  beforeEach(() => {
    mockAuth.headers = { Authorization: "Bearer media-token" };
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads image blobs with auth headers, supports zoom, and revokes on unmount", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("png-bytes", {
        headers: { "Content-Type": "image/png" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const view = renderWithProviders(
      <MediaArtifactPreview
        filepath="workspace-output:final:cover.png"
        kind="image"
        threadId="t1"
      />,
      { locale: "zh-CN" },
    );

    const img = await screen.findByRole("img", { name: "cover.png" });
    expect(img).toHaveAttribute("src", "blob:media-blob");
    expect(screen.getByText("适应窗口")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    expect(screen.getByText("125%")).toBeInTheDocument();

    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:media-blob");
  });

  it("renders SVG safely through an img tag", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<svg><script>alert(1)</script></svg>", {
          headers: { "Content-Type": "image/svg+xml" },
        }),
      ),
    );

    renderWithProviders(
      <MediaArtifactPreview
        filepath="workspace-output:final:icon.svg"
        kind="image"
        threadId="t1"
      />,
      { locale: "zh-CN" },
    );

    const img = await screen.findByRole("img", { name: "icon.svg" });
    expect(img.tagName).toBe("IMG");
  });

  it("streams video directly when no bearer header is present", () => {
    mockAuth.headers = {};
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(
      <MediaArtifactPreview
        filepath="workspace-output:final:Cinema_15s.mp4"
        kind="video"
        threadId="t1"
      />,
      { locale: "zh-CN" },
    );

    const video = screen.getByLabelText("Cinema_15s.mp4");
    expect(video.tagName).toBe("VIDEO");
    expect(video).toHaveAttribute(
      "src",
      "http://localhost:8001/api/threads/t1/outputs/Cinema_15s.mp4?area=final&_rev=0",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows error state and retries on HTTP 404", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("missing", { status: 404 }))
      .mockResolvedValueOnce(
        new Response("ok", { headers: { "Content-Type": "image/png" } }),
      );
    vi.stubGlobal("fetch", fetchMock);

    renderWithProviders(
      <MediaArtifactPreview
        filepath="C:\\ws\\missing.png"
        kind="image"
        threadId="t1"
      />,
      { locale: "zh-CN" },
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "可能已被移动或删除",
    );
    fireEvent.click(screen.getByRole("button", { name: "重新加载预览" }));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "missing.png" })).toBeVisible(),
    );
  });
});
