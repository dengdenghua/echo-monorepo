import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CodingToolboxPanel } from "./coding-toolbox-panel";

describe("CodingToolboxPanel", () => {
  it("renders localized 工作树 and 已就绪 and wires clickable destinations", () => {
    const onOpen = vi.fn();
    render(<CodingToolboxPanel onOpen={onOpen} />);

    expect(screen.getByText("工作树")).toBeInTheDocument();
    expect(screen.getByText("已就绪")).toBeInTheDocument();
    expect(screen.queryByText("Worktrees")).toBeNull();
    expect(screen.queryByText("后端可用")).toBeNull();

    expect(screen.getByRole("button", { name: /钩子/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /工作树/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /连接/ }));
    expect(onOpen).toHaveBeenCalledWith("tools");

    fireEvent.click(screen.getByRole("button", { name: /环境/ }));
    expect(onOpen).toHaveBeenCalledWith("automationSecurity");
  });
});
