import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RELAY_CONTEXT_TO_WORKBENCH_EVENT } from "./agent-workspace";
import { FileManager } from "./file-manager";
import { listDir } from "./files";
import type * as FilesModule from "./files";

vi.mock("./files", async (importOriginal) => {
  const actual = await importOriginal<typeof FilesModule>();
  return {
    ...actual,
    copyEntry: vi.fn(),
    downloadFile: vi.fn(),
    emptyTrash: vi.fn(),
    listDir: vi.fn(),
    listTrash: vi.fn().mockResolvedValue({ entries: [] }),
    restoreTrash: vi.fn(),
    trashEntry: vi.fn(),
    uploadFile: vi.fn(),
  };
});

vi.mock("./storage", () => ({
  answerStorage: vi.fn(),
  searchStorage: vi.fn(),
}));

vi.mock("./approval", () => ({
  requestHighRiskApproval: vi.fn(),
}));

describe("Finder Spacebar AI QuickLook", () => {
  const files = [
    { name: "notes.md", path: "notes.md", kind: "file" as const, size: 120, mtime: 1000 },
    { name: "summary.txt", path: "summary.txt", kind: "file" as const, size: 64, mtime: 1001 },
  ];

  beforeEach(() => {
    vi.mocked(listDir).mockResolvedValue({ path: "", entries: files });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const text = url.includes("summary.txt")
          ? "Second file summary content"
          : "# QuickLook Markdown Preview";
        return new Response(text, { status: 200 });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("opens text preview on Space, steps on ArrowDown, and relays to AI workbench", async () => {
    const relayEvents: unknown[] = [];
    const onRelay = (e: Event) => relayEvents.push((e as CustomEvent).detail);
    window.addEventListener(RELAY_CONTEXT_TO_WORKBENCH_EVENT, onRelay);

    try {
      render(<FileManager onClose={vi.fn()} />);
      const firstRowBtn = await screen.findByRole("button", { name: "notes.md" });
      fireEvent.click(firstRowBtn);
      fireEvent.keyDown(firstRowBtn, { key: " ", code: "Space" });

      expect(await screen.findByTestId("finder-quicklook-modal")).toBeInTheDocument();
      expect(await screen.findByText(/# QuickLook Markdown Preview/)).toBeInTheDocument();

      fireEvent.keyDown(window, { key: "ArrowDown" });
      expect(await screen.findByText(/Second file summary content/)).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("quicklook-ask-ai"));
      await waitFor(() =>
        expect(screen.queryByTestId("finder-quicklook-modal")).not.toBeInTheDocument(),
      );
      expect(relayEvents).toHaveLength(1);
      expect(relayEvents[0]).toMatchObject({
        title: "文件分析 · summary.txt",
      });
    } finally {
      window.removeEventListener(RELAY_CONTEXT_TO_WORKBENCH_EVENT, onRelay);
    }
  });

  it("closes QuickLook on Escape", async () => {
    render(<FileManager onClose={vi.fn()} />);
    const firstRowBtn = await screen.findByRole("button", { name: "notes.md" });
    fireEvent.click(firstRowBtn);
    fireEvent.keyDown(firstRowBtn, { key: " ", code: "Space" });
    expect(await screen.findByTestId("finder-quicklook-modal")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("finder-quicklook-modal")).not.toBeInTheDocument(),
    );
  });
});
