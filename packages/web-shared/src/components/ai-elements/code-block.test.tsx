import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { CodeBlock, CodeBlockCopyButton, highlightCode } from "./code-block";

it("renders an unrecognized fence language as plain text", async () => {
  const html = await highlightCode("a < b", "echo-custom-format");
  const doc = new DOMParser().parseFromString(html, "text/html");
  expect(doc.querySelector("pre code")?.textContent).toBe("a < b");
});

describe("CodeBlockCopyButton", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("copies through the desktop bridge when browser Clipboard API is absent", async () => {
    const writeText = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("echo", { clipboard: { writeText } });
    vi.stubGlobal("navigator", {});
    const onCopy = vi.fn();
    renderWithProviders(
      <CodeBlock code={'console.log("复制成功")'} language="ts">
        <CodeBlockCopyButton aria-label="Copy code" onCopy={onCopy} />
      </CodeBlock>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(onCopy).toHaveBeenCalledOnce());
    expect(writeText).toHaveBeenCalledWith('console.log("复制成功")');
  });
  it("does not show copy actions while the code block is still streaming", () => {
    const { container } = renderWithProviders(
      <CodeBlock code={'console.log("half")'} language="ts" isStreaming>
        <CodeBlockCopyButton />
      </CodeBlock>,
    );

    expect(screen.getByText("ts")).toBeInTheDocument();
    expect(container.querySelector("button")).toBeNull();
  });

  it("shows copy actions once the code block is complete", () => {
    const { container } = renderWithProviders(
      <CodeBlock code={'console.log("done")'} language="ts">
        <CodeBlockCopyButton />
      </CodeBlock>,
    );

    expect(container.querySelector("button")).not.toBeNull();
  });

  it("names the default copy action and announces a rejected copy without reporting success", async () => {
    vi.stubGlobal("echo", {
      clipboard: { writeText: vi.fn().mockResolvedValue({ ok: false }) },
    });
    vi.stubGlobal("navigator", {});
    const onError = vi.fn();
    renderWithProviders(
      <CodeBlock code="print(2870)" language="python">
        <CodeBlockCopyButton onError={onError} />
      </CodeBlock>,
      { locale: "zh-CN" },
    );
    fireEvent.click(screen.getByRole("button", { name: "复制到剪贴板" }));
    await waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "复制到剪贴板失败" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("复制到剪贴板失败");
    expect(
      screen.queryByRole("button", { name: "已复制到剪贴板" }),
    ).not.toBeInTheDocument();
  });

  it("keeps rendering live code updates with syntax highlighting while streaming", () => {
    const { rerender } = renderWithProviders(
      <CodeBlock code={"const a = 1;"} language="ts" isStreaming />,
    );
    const liveCode = screen.getByTestId("streaming-highlighted-code");
    expect(liveCode).toHaveTextContent("const a = 1;");
    expect(liveCode.querySelector("span")).not.toBeNull();

    rerender(
      <CodeBlock code={"const a = 1;\nconst b = 2;"} language="ts" isStreaming />,
    );
    expect(screen.getByTestId("streaming-highlighted-code")).toHaveTextContent(
      /const b = 2;/,
    );
  });

  it("shows localized line count, line-number toggle, long-code folding and sandboxed HTML preview when settled", () => {
    const longCode = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
    renderWithProviders(
      <CodeBlock code={longCode} language="ts">
        <CodeBlockCopyButton />
      </CodeBlock>,
      { locale: "zh-CN" },
    );
    expect(screen.getByText("30 行")).toBeInTheDocument();
    const foldBtn = screen.getByRole("button", { name: "折叠代码" });
    fireEvent.click(foldBtn);
    expect(screen.getByRole("button", { name: "展开全部 (30 行)" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "显示行号" }));
    expect(screen.getByRole("button", { name: "隐藏行号" })).toBeInTheDocument();

    renderWithProviders(
      <CodeBlock code="<h1>Hi</h1>" language="html">
        <CodeBlockCopyButton />
      </CodeBlock>,
      { locale: "zh-CN" },
    );
    fireEvent.click(screen.getByRole("button", { name: "沙箱预览" }));
    const frame = screen.getByTitle("代码安全预览");
    expect(frame).toHaveAttribute("sandbox", "");

    renderWithProviders(
      <CodeBlock code="const x = 1;" language="ts">
        <CodeBlockCopyButton />
      </CodeBlock>,
      { locale: "en-US" },
    );
    expect(screen.getByText("1 lines")).toBeInTheDocument();
  });
});
