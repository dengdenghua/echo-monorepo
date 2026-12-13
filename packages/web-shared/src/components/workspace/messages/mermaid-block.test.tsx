import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { MermaidBlock } from "./mermaid-block";

vi.mock("mermaid-real", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (_id: string, source: string) => ({
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 240"><g><text x="20" y="40">${source}</text></g></svg>`,
    })),
  },
}));

describe("MermaidBlock", () => {
  it("renders SVG, zooms, and opens/closes fullscreen lightbox", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MermaidBlock code={"graph TD\nA-->B"} />, {
      locale: "zh-CN",
    });

    const zoomIn = await screen.findByRole("button", { name: "放大" });
    expect(screen.getByText("100%")).toBeInTheDocument();

    await user.click(zoomIn);
    expect(screen.getByText("125%")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "全屏查看" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("Mermaid 图表全屏预览")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "关闭全屏" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
});
