import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadPromptInputFiles } from "./use-thread-stream-realtime";

afterEach(() => vi.unstubAllGlobals());

// ── attach-time uploads are not re-posted at send ─
//
// The composer now uploads the moment a file lands in it. Sending used to
// upload unconditionally, which would push the same bytes twice and mint a
// second artifact for one picture.
describe("uploadPromptInputFiles", () => {
  const file = new File(["img"], "shot.png", { type: "image/png" });
  const uploaded = {
    filename: "shot.png",
    size: file.size,
    path: "/artifacts/shot.png",
    virtual_path: "uploads/shot.png",
    artifact_url: "https://example.test/shot.png",
    content_type: "image/png",
  };

  it("skips the network when every part carries server-side info", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const attachments = await uploadPromptInputFiles("thread-1", [
      {
        type: "file",
        mediaType: "image/png",
        filename: "shot.png",
        url: "data:image/png;base64,aW1n",
        file,
        uploaded,
      },
    ]);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(attachments[0]).toMatchObject({
      filename: "shot.png",
      artifact_url: "https://example.test/shot.png",
    });
  });

  it("still uploads when a part has no attach-time info", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, files: [uploaded] }),
    });
    vi.stubGlobal("fetch", fetchSpy);
    await uploadPromptInputFiles("thread-1", [
      {
        type: "file",
        mediaType: "image/png",
        filename: "shot.png",
        url: "data:image/png;base64,aW1n",
        file,
      },
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])(
    "keeps same-named images paired with their bytes (preuploaded=%s)",
    async (preuploaded) => {
      const files = ["first", "second"].map(
        (content) => new File([content], "shot.png", { type: "image/png" }),
      );
      const metadata = files.map((file, index) => ({
        ...uploaded,
        size: file.size,
        path: `/uploads/upload-${index}/shot.png`,
        artifact_url: `/api/threads/thread-1/artifacts/upload-${index}/shot.png`,
      }));
      const fetchSpy = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, files: metadata }),
      });
      vi.stubGlobal("fetch", fetchSpy);
      const attachments = await uploadPromptInputFiles(
        "thread-1",
        files.map((file, index) => ({
          type: "file",
          mediaType: file.type,
          filename: file.name,
          url: "unused",
          file,
          ...(preuploaded ? { uploaded: metadata[index] } : {}),
        })),
      );
      expect(attachments.map((attachment) => attachment.data_url)).toEqual([
        "data:image/png;base64,Zmlyc3Q=",
        "data:image/png;base64,c2Vjb25k",
      ]);
      expect(attachments.map((attachment) => attachment.path)).toEqual(
        metadata.map((entry) => entry.path),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(preuploaded ? 0 : 1);
    },
  );

  it("omits bulky data_url and truncates CJK extracted_text under the 64 KiB frame limit", async () => {
    const largeBytes = new Uint8Array(64 * 1024);
    const largeImage = new File([largeBytes], "screen.png", {
      type: "image/png",
    });
    const docText = "中文文档摘要内容".repeat(2000);
    const docFile = new File(["doc"], "notes.md", { type: "text/markdown" });
    const attachments = await uploadPromptInputFiles("thread-1", [
      {
        type: "file",
        mediaType: "image/png",
        filename: "screen.png",
        url: "",
        file: largeImage,
        uploaded: {
          ...uploaded,
          filename: "screen.png",
          size: largeBytes.length,
          path: "/uploads/screen.png",
        },
      },
      {
        type: "file",
        mediaType: "text/markdown",
        filename: "notes.md",
        url: "",
        file: docFile,
        uploaded: {
          ...uploaded,
          filename: "notes.md",
          size: 3,
          path: "/uploads/notes.md",
          extracted_text: docText,
        },
      },
    ]);

    expect(attachments[0].data_url).toBeUndefined();
    expect(attachments[0].mediaType).toBe("image/png");
    expect(
      new TextEncoder().encode(JSON.stringify({ attachments })).byteLength,
    ).toBeLessThan(65_536);
  });
});
