import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { ChatInputBox } from "./chat-input-box";

describe("global composer quick actions, expandable editor, and shortcut hint", () => {
  it("exposes one-click quick buttons and triggers mention, slash, and expand toggle", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-quick-actions" />,
      { locale: "zh-CN" },
    );

    expect(screen.getByTestId("composer-quick-attach")).toBeInTheDocument();
    expect(screen.getByTestId("composer-quick-image")).toBeInTheDocument();
    expect(screen.getByTestId("composer-shortcut-hint")).toHaveTextContent(
      "Enter 发送 · Shift+Enter 换行",
    );

    const input = screen.getByTestId("chat-composer-input");
    await user.click(screen.getByTestId("composer-quick-mention"));
    expect(input).toHaveValue("@");

    await user.clear(input);
    await user.click(screen.getByTestId("composer-quick-slash"));
    expect(input).toHaveValue("/");

    expect(
      screen.queryByTestId("composer-expand-toggle"),
    ).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: "第一行需求\n第二行需求" } });
    const expandBtn = screen.getByTestId("composer-expand-toggle");
    expect(expandBtn).toHaveAttribute("aria-pressed", "false");
    await user.click(expandBtn);
    expect(expandBtn).toHaveAttribute("aria-pressed", "true");
    expect(input).toHaveClass("min-h-48");
  });
});
