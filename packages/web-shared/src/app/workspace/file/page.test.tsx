import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EchoAPIError } from "@/core/api/request";
import type * as RequestModule from "@/core/api/request";
import { desktopDockCopy } from "@/core/i18n/locales/desktop-dock";
import { renderWithProviders } from "@/test/harness";

import WorkspaceFilePage from "./page";

const apiFetchMock = vi.fn();
const apiGetMock = vi.fn();
const copyTextMock = vi.fn(async () => {});

vi.mock("@/core/api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof RequestModule>();
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetchMock(...args),
    apiGet: (...args: unknown[]) => apiGetMock(...args),
  };
});

vi.mock("@/core/clipboard", () => ({
  copyTextToClipboard: (...args: unknown[]) => copyTextMock(...args),
}));

vi.mock("@/components/ai-elements/streamdown-host", () => ({
  default: ({ children }: { children: string }) => (
    <div data-testid="streamdown-stub">{children}</div>
  ),
}));

vi.mock("@/core/storage/api", () => ({
  loadNASAssetURL: vi.fn(async () => "blob:nas-asset"),
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

function renderFilePage(query: string) {
  return renderWithProviders(<WorkspaceFilePage />, {
    initialRoute: `/workspace/file?${query}`,
    locale: "zh-CN",
  });
}

describe("WorkspaceFilePage", () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    apiFetchMock.mockReset();
    apiGetMock.mockReset();
    copyTextMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("renders .docx files in a sandboxed iframe via /api/fs/preview office preview", async () => {
    const html =
      '<!doctype html><html><body><main class="document-page"><p>需求正文</p></main></body></html>';
    apiFetchMock.mockResolvedValue(
      new Response(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "X-Echo-Office-Preview": "structured",
        },
      }),
    );

    renderFilePage("path=docs%2Fspec.docx&title=spec.docx");

    const frame = await screen.findByTestId("workspace-file-office-frame");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toBe(html);

    expect(apiFetchMock).toHaveBeenCalledWith(
      "get",
      "/api/fs/preview",
      expect.objectContaining({
        query: expect.objectContaining({
          path: "docs/spec.docx",
          office_preview: true,
          office_fidelity_preview: true,
        }),
      }),
    );
  });

  it("renders .xlsx spreadsheet HTML in the sandboxed iframe", async () => {
    const html =
      '<!doctype html><html><body><main class="sheets"><table><tr><td>Budget</td></tr></table></main></body></html>';
    apiFetchMock.mockResolvedValue(
      new Response(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "X-Echo-Office-Preview": "structured",
        },
      }),
    );

    renderFilePage("path=reports%2Fmodel.xlsx&title=model.xlsx");

    const frame = await screen.findByTestId("workspace-file-office-frame");
    expect(frame.getAttribute("srcdoc")).toContain("Budget");
  });

  it("shows localized 404 state rather than unsupported message when .docx is missing", async () => {
    const copy = desktopDockCopy("zh-CN").fileViewer;
    apiFetchMock.mockRejectedValue(
      new EchoAPIError("file not found", 404, "file not found"),
    );

    renderFilePage("path=docs%2Fmissing.docx&title=missing.docx");

    expect(await screen.findByText(copy.notFoundTitle)).toBeVisible();
    expect(screen.getByText(copy.notFoundBody)).toBeVisible();
    expect(screen.queryByText(copy.binaryBody)).toBeNull();
  });

  it("shows localized 403 state when path is outside allowed roots", async () => {
    const copy = desktopDockCopy("zh-CN").fileViewer;
    apiFetchMock.mockRejectedValue(
      new EchoAPIError("outside allowed roots", 403, "outside allowed roots"),
    );

    renderFilePage("path=D%3A%5Csecret%2Fplan.docx&title=plan.docx");

    expect(await screen.findByText(copy.forbiddenTitle)).toBeVisible();
    expect(screen.getByText(copy.forbiddenBody)).toBeVisible();
  });

  it("shows unsupported fallback card when binary octet-stream is returned", async () => {
    const copy = desktopDockCopy("zh-CN").fileViewer;
    apiFetchMock.mockResolvedValue(
      new Response("binary", {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      }),
    );

    renderFilePage("path=docs%2Flegacy.doc&title=legacy.doc");

    expect(await screen.findByText(copy.binaryTitle)).toBeVisible();
    expect(screen.getByText(copy.binaryBody)).toBeVisible();
  });

  it("creates and revokes a Blob object URL for PDF files", async () => {
    const createObjectURL = vi.fn(() => "blob:pdf-preview-1");
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    apiFetchMock.mockResolvedValue(
      new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      }),
    );

    const view = renderFilePage("path=docs%2Fmanual.pdf&title=manual.pdf");

    await waitFor(() => {
      const iframe = document.querySelector('iframe[title="manual.pdf"]');
      expect(iframe?.getAttribute("src")).toBe("blob:pdf-preview-1");
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:pdf-preview-1");
  });

  it("renders markdown preview by default with preview/source toggle and surfaces 404 errors cleanly", async () => {
    const user = userEvent.setup();
    const copy = desktopDockCopy("zh-CN").fileViewer;
    apiGetMock.mockResolvedValueOnce({
      binary: false,
      content: "# Release Notes\nAll systems green.",
    });

    const first = renderFilePage("path=README.md&title=README.md");
    const mdPreview = await screen.findByTestId(
      "workspace-file-markdown-preview",
    );
    expect(mdPreview).toHaveTextContent("# Release Notes");

    const toggle = screen.getByTestId("workspace-file-markdown-toggle");
    await user.click(within(toggle).getByRole("button", { name: "源码" }));
    const codeView = await screen.findByTestId("workspace-file-code-view");
    expect(codeView).toHaveTextContent("All systems green.");
    expect(codeView.querySelector('[data-line-number="2"]')).toBeVisible();

    await user.click(within(toggle).getByRole("button", { name: "预览" }));
    expect(
      await screen.findByTestId("workspace-file-markdown-preview"),
    ).toBeVisible();
    first.unmount();

    apiGetMock.mockRejectedValueOnce(
      new EchoAPIError("file not found", 404, "file not found"),
    );
    renderFilePage("path=missing.md&title=missing.md");
    expect(await screen.findByText(copy.notFoundTitle)).toBeVisible();
  });

  it("renders line numbers and copy button for code files, and forwards threadId", async () => {
    const user = userEvent.setup();
    const copy = desktopDockCopy("zh-CN").fileViewer;
    apiGetMock.mockResolvedValueOnce({
      binary: false,
      content: "const a = 1;\nexport default a;",
    });

    const codeView = renderFilePage(
      "path=src%2Fapp.ts&title=app.ts&threadId=thr_99",
    );
    const codeBlock = await screen.findByTestId("workspace-file-code-view");
    expect(codeBlock.querySelector('[data-line-number="1"]')).toBeVisible();
    expect(codeBlock.querySelector('[data-line-number="2"]')).toBeVisible();
    expect(apiGetMock).toHaveBeenCalledWith(
      "/api/fs/read",
      expect.objectContaining({
        query: expect.objectContaining({
          path: "src/app.ts",
          thread_id: "thr_99",
          reference: "src/app.ts",
        }),
      }),
    );

    await user.click(screen.getByRole("button", { name: copy.copyContent }));
    expect(copyTextMock).toHaveBeenCalledWith("const a = 1;\nexport default a;");
    codeView.unmount();

    apiFetchMock.mockResolvedValueOnce(
      new Response("<p>Thread Docx</p>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }),
    );
    renderFilePage("path=spec.docx&title=spec.docx&threadId=thr_99");
    await screen.findByTestId("workspace-file-office-frame");
    expect(apiFetchMock).toHaveBeenCalledWith(
      "get",
      "/api/fs/preview",
      expect.objectContaining({
        query: expect.objectContaining({
          path: "spec.docx",
          thread_id: "thr_99",
          reference: "spec.docx",
        }),
      }),
    );
  });
});
