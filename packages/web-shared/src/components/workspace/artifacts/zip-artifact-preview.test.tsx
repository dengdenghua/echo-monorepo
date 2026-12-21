import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { ZipArtifactPreview, parseZipCentralDirectory } from "./zip-artifact-preview";

vi.mock("@/core/auth/api", () => ({
  authHeaders: () => ({ Authorization: "Bearer zip-token" }),
}));
vi.mock("@/core/config", () => ({
  getBackendBaseURL: () => "http://localhost:8001",
}));

function buildSyntheticZip(
  items: Array<{ name: string; uncompressedSize: number }>,
): ArrayBuffer {
  const encoder = new TextEncoder();
  const cdChunks: Uint8Array[] = [];

  for (const item of items) {
    const nameBytes = encoder.encode(item.name);
    const header = new Uint8Array(46 + nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint32(20, Math.floor(item.uncompressedSize / 2), true);
    view.setUint32(24, item.uncompressedSize, true);
    view.setUint16(28, nameBytes.length, true);
    header.set(nameBytes, 46);
    cdChunks.push(header);
  }

  const cdSize = cdChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, items.length, true);
  eocdView.setUint16(10, items.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, 0, true);

  const out = new Uint8Array(cdSize + 22);
  let cursor = 0;
  for (const chunk of cdChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  out.set(eocd, cursor);
  return out.buffer;
}

describe("ZipArtifactPreview", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("parses central directory entries cleanly", () => {
    const buffer = buildSyntheticZip([
      { name: "src/Cinema.frag", uncompressedSize: 2048 },
      { name: "src/", uncompressedSize: 0 },
    ]);
    const entries = parseZipCentralDirectory(buffer);
    expect(entries).toEqual([
      {
        name: "src/",
        isDirectory: true,
        compressedSize: 0,
        uncompressedSize: 0,
      },
      {
        name: "src/Cinema.frag",
        isDirectory: false,
        compressedSize: 1024,
        uncompressedSize: 2048,
      },
    ]);
  });

  it("renders archive entries and summary from fetched zip bytes", async () => {
    const buffer = buildSyntheticZip([
      { name: "Cinema.frag", uncompressedSize: 2048 },
      { name: "Optics.frag", uncompressedSize: 1024 },
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(buffer, {
          status: 200,
          headers: { "Content-Type": "application/zip" },
        }),
      ),
    );

    renderWithProviders(
      <ZipArtifactPreview
        filepath="workspace-output:final:Cinema_source.zip"
        threadId="t1"
      />,
      { locale: "zh-CN" },
    );

    expect(await screen.findByText("共 2 个条目")).toBeInTheDocument();
    expect(screen.getByText("Cinema.frag")).toBeInTheDocument();
    expect(screen.getByText("Optics.frag")).toBeInTheDocument();
    expect(screen.getByText("3.0 KB")).toBeInTheDocument();
  });

  it("falls back to parse failure card on non-zip bytes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { "Content-Type": "application/zip" },
        }),
      ),
    );

    renderWithProviders(
      <ZipArtifactPreview
        filepath="workspace-output:final:broken.zip"
        onDownload={() => undefined}
        threadId="t1"
      />,
      { locale: "zh-CN" },
    );

    expect(
      await screen.findByText("无法在线解析此压缩包目录结构，请下载查看。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下载" })).toBeInTheDocument();
  });
});
