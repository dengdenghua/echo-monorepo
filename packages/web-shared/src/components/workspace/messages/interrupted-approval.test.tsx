import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { registerHeadingEditor } from "@/core/messages/heading-editor";
import { InterruptedApproval } from "./interrupted-approval";

describe("InterruptedApproval", () => {
  it("never inserts a request on mount or on a synthetic click", () => {
    const editor = vi.fn(() => true);
    const unregister = registerHeadingEditor("thread", editor);
    try {
      render(
        <InterruptedApproval thread="thread" draft="original request" zh />,
      );
      const button = screen.getByRole("button", { name: "填回原任务" });
      fireEvent.click(button);
      expect(screen.getByRole("status")).toHaveTextContent("手动发送");
      expect(editor).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it("shows only guidance without a known origin", () => {
    const { rerender } = render(
      <InterruptedApproval thread="thread" draft={null} zh={false} />,
    );
    expect(screen.getByText(/Previous approval/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<InterruptedApproval thread={null} draft="task" zh />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
