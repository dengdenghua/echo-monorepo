import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { GroupQuickTemplates } from "./group-quick-templates";

describe("GroupQuickTemplates", () => {
  it("renders all 4 localized template pills in zh-CN and calls onSelect with prompt", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    renderWithProviders(<GroupQuickTemplates onSelect={onSelect} />, {
      locale: "zh-CN",
    });

    expect(screen.getByTestId("group-quick-template-cross_check")).toHaveTextContent("交叉核查");
    expect(screen.getByTestId("group-quick-template-red_blue")).toHaveTextContent("红蓝对抗");
    expect(screen.getByTestId("group-quick-template-roundtable")).toHaveTextContent("多视角圆桌");
    expect(screen.getByTestId("group-quick-template-breakdown")).toHaveTextContent("分工落地");

    await user.click(screen.getByTestId("group-quick-template-red_blue"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]?.[0]).toContain("正反两个角度辩论");
  });

  it("renders English labels in en-US locale", () => {
    renderWithProviders(<GroupQuickTemplates onSelect={vi.fn()} />, {
      locale: "en-US",
    });

    expect(screen.getByTestId("group-quick-template-cross_check")).toHaveTextContent("Cross-check");
    expect(screen.getByTestId("group-quick-template-red_blue")).toHaveTextContent("Red vs Blue");
    expect(screen.getByTestId("group-quick-template-roundtable")).toHaveTextContent("Roundtable");
    expect(screen.getByTestId("group-quick-template-breakdown")).toHaveTextContent("Assign & execute");
  });
});
