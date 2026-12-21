import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/auth/api", () => ({
  authHeaders: () => ({ Authorization: "Bearer test-token" }),
}));
vi.mock("@/core/config", () => ({
  getBackendBaseURL: () => "http://localhost:8000",
}));

import { type ArtifactLoadError, loadArtifactContent } from "./loader";
import { workspaceOutputRef } from "./utils";

describe("loadArtifactContent", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("does not cache a 404 response body as artifact content", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response('{"detail":"output not found"}', { status: 404 }),
      );

    await expect(
      loadArtifactContent({
        filepath: workspaceOutputRef({
          area: "final",
          relativePath: "报告.md",
        }),
        threadId: "thread-1",
      }),
    ).rejects.toEqual(
      expect.objectContaining<Partial<ArtifactLoadError>>({ status: 404 }),
    );
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer test-token",
        }),
      }),
    );
  });

  it("returns persisted artifact content", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("# 报告", { status: 200 }),
    );
    const result = await loadArtifactContent({
      filepath: workspaceOutputRef({ area: "final", relativePath: "报告.md" }),
      threadId: "thread-1",
    });
    expect(result.content).toBe("# 报告");
  });

  it("reads local filesystem drive paths via /api/fs/read and surfaces HTTP status", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ content: "print(1)\n", binary: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "path_outside_workspace" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const okResult = await loadArtifactContent({
      filepath: "E:\\proj\\app.py",
      threadId: "thread-1",
    });
    expect(okResult).toEqual({
      content: "print(1)\n",
      url: "",
      contentType: "text/plain",
      isBinary: false,
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/fs/read");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("thread_id=thread-1");

    await expect(
      loadArtifactContent({
        filepath: "E:\\outside\\secret.py",
        threadId: "thread-1",
      }),
    ).rejects.toEqual(
      expect.objectContaining<Partial<ArtifactLoadError>>({ status: 403 }),
    );
  });
});
