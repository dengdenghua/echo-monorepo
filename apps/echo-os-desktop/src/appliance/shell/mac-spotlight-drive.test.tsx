import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as OrgApi from "@/core/organizations/api";
import { renderWithProviders } from "@/test/harness";
import { MacSpotlight } from "./mac-spotlight";

const driveMocks = vi.hoisted(() => ({
  searchAllOrgDriveFiles: vi.fn(),
  previewOrgDriveFile: vi.fn(),
}));

vi.mock("@/core/organizations/api", async (original) => ({
  ...(await original<typeof OrgApi>()),
  searchAllOrgDriveFiles: driveMocks.searchAllOrgDriveFiles,
  previewOrgDriveFile: driveMocks.previewOrgDriveFile,
}));

describe("MacSpotlight Enterprise Drive RAG integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    driveMocks.searchAllOrgDriveFiles.mockResolvedValue({
      query: "finance cost",
      mode: "hybrid",
      hits: [
        {
          drive_id: "builtin",
          org_id: "org-1",
          org_name: "瑞钡健康",
          space: "shared",
          scope_id: "",
          rel_path: "finance/Q4预算.md",
          file_name: "Q4预算.md",
          mime_type: "text/markdown",
          snippet: "...研发预算额度 480 万元...",
          score: 1.64,
          semantic_score: 0.43,
          match_mode: "semantic",
          size: 217,
          uploaded_by: "alice",
          updated_at: 1700000000,
        },
      ],
    });
    driveMocks.previewOrgDriveFile.mockResolvedValue({
      kind: "text",
      name: "Q4预算.md",
      path: "finance/Q4预算.md",
      mime_type: "text/markdown",
      size: 217,
      content: "# Q4 预算正文内容：480 万元",
      truncated: false,
      docx_extracted: false,
    });
  });

  it("searches enterprise drive semantically, opens QuickLook preview, and selects into workbench", async () => {
    const onSelectDriveFile = vi.fn();
    const onClose = vi.fn();

    renderWithProviders(
      <MacSpotlight
        open
        query="finance cost"
        apps={[]}
        onQueryChange={vi.fn()}
        onClose={onClose}
        onSubmit={vi.fn()}
        onSelectDriveFile={onSelectDriveFile}
      />,
      { locale: "zh-CN" },
    );

    await waitFor(() =>
      expect(driveMocks.searchAllOrgDriveFiles).toHaveBeenCalledWith(
        expect.objectContaining({ q: "finance cost", mode: "hybrid" }),
        expect.any(AbortSignal),
      ),
    );

    expect(await screen.findByText("企业云盘 · 语义检索")).toBeInTheDocument();
    expect(screen.getByText("Q4预算.md")).toBeInTheDocument();
    expect(screen.getByText("语义命中 · 43%")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("spotlight-drive-preview-Q4预算.md"));
    expect(
      await screen.findByText("# Q4 预算正文内容：480 万元"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("spotlight-quicklook-close"));
    fireEvent.click(screen.getByTestId("spotlight-drive-Q4预算.md"));
    expect(onSelectDriveFile).toHaveBeenCalledWith(
      expect.objectContaining({
        org_id: "org-1",
        rel_path: "finance/Q4预算.md",
      }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("supports multi-document joint RAG relay when 2+ enterprise drive hits are returned", async () => {
    driveMocks.searchAllOrgDriveFiles.mockResolvedValue({
      query: "Q4",
      mode: "hybrid",
      hits: [
        {
          drive_id: "builtin",
          org_id: "org-1",
          org_name: "瑞钡健康",
          space: "shared",
          scope_id: "",
          rel_path: "finance/Q4预算.md",
          file_name: "Q4预算.md",
          mime_type: "text/markdown",
          snippet: "...预算...",
          score: 1.6,
          semantic_score: 0.88,
          match_mode: "hybrid",
          size: 200,
          uploaded_by: "alice",
          updated_at: 1700000000,
        },
        {
          drive_id: "builtin",
          org_id: "org-1",
          org_name: "瑞钡健康",
          space: "shared",
          scope_id: "",
          rel_path: "finance/Q4复盘.md",
          file_name: "Q4复盘.md",
          mime_type: "text/markdown",
          snippet: "...复盘...",
          score: 1.4,
          semantic_score: 0.72,
          match_mode: "semantic",
          size: 180,
          uploaded_by: "alice",
          updated_at: 1700000001,
        },
      ],
    });

    const onSelectAllDriveFiles = vi.fn();
    const onClose = vi.fn();
    renderWithProviders(
      <MacSpotlight
        open
        query="Q4"
        apps={[]}
        onQueryChange={vi.fn()}
        onClose={onClose}
        onSubmit={vi.fn()}
        onSelectAllDriveFiles={onSelectAllDriveFiles}
      />,
      { locale: "zh-CN" },
    );

    const multiBtn = await screen.findByTestId("spotlight-drive-multi-rag");
    expect(multiBtn).toHaveTextContent("多文档联合问答（2 份）");
    expect(screen.getByText("混合 RAG · 88%")).toBeInTheDocument();

    fireEvent.click(multiBtn);
    expect(onSelectAllDriveFiles).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ file_name: "Q4预算.md" }),
        expect.objectContaining({ file_name: "Q4复盘.md" }),
      ]),
    );
    expect(onClose).toHaveBeenCalled();
  });
});
