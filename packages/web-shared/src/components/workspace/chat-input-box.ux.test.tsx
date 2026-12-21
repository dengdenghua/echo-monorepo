import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { ChatInputBox } from "./chat-input-box";

describe("global composer quick actions, expandable editor, and shortcut hint", () => {
  it("keeps a minimal ChatGPT-style toolbar and expandable editor", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-quick-actions" />,
      { locale: "zh-CN" },
    );

    const toolsBtn = screen.getByTestId("chat-tools-trigger");
    expect(toolsBtn).toBeInTheDocument();
    expect(screen.queryByTestId("composer-quick-attach")).not.toBeInTheDocument();
    expect(screen.queryByTestId("composer-copilot-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("permission-mode-trigger")).not.toBeInTheDocument();
    expect(screen.getByTestId("composer-voice-orb")).toBeInTheDocument();
    expect(screen.queryByTestId("composer-quick-image")).not.toBeInTheDocument();
    expect(screen.queryByTestId("composer-quick-mention")).not.toBeInTheDocument();
    expect(screen.queryByTestId("composer-quick-slash")).not.toBeInTheDocument();
    expect(screen.getByTestId("composer-shortcut-hint")).toHaveTextContent(
      "Enter 发送 · Shift+Enter 换行",
    );

    const input = screen.getByTestId("chat-composer-input") as HTMLTextAreaElement;
    expect(input.closest('[translate="no"]')).toContainElement(
      screen.getByTestId("chat-send-button"),
    );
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

  it("keeps the textarea editable while uploading and during streaming", () => {
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-uploading" isUploading />,
      { locale: "zh-CN" },
    );
    expect(screen.getByTestId("chat-composer-input")).not.toBeDisabled();
    expect(screen.getByTestId("chat-send-button")).toBeDisabled();

    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-streaming" status="streaming" />,
      { locale: "zh-CN" },
    );
    expect(screen.getAllByTestId("chat-composer-input")[1]).not.toBeDisabled();
  });

  it("preserves the textarea DOM instance across command mode changes", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-undo-node" />,
      { locale: "zh-CN" },
    );
    const input = screen.getByTestId("chat-composer-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "优化认证流程" } });
    await user.click(screen.getByTestId("chat-tools-trigger"));
    await user.hover(await screen.findByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByTestId("chat-insert-codex-plan"));
    expect(screen.getByTestId("chat-composer-input")).toBe(input);
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent("Plan");
  });

  it("handles file drag-and-drop on the full composer card with a visual overlay", async () => {
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-dnd" />,
      { locale: "zh-CN" },
    );
    const card = screen.getByTestId("chat-composer");
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    const dt = { types: ["Files"], files: [file], dropEffect: "none" };

    fireEvent.dragEnter(card, { dataTransfer: dt });
    expect(screen.getByTestId("composer-drop-overlay")).toBeInTheDocument();

    fireEvent.drop(card, { dataTransfer: dt });
    expect(screen.queryByTestId("composer-drop-overlay")).not.toBeInTheDocument();
    expect(await screen.findByText("notes.txt")).toBeInTheDocument();
  });

  it("recalls sent prompts with ArrowUp and restores unsent draft on ArrowDown", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-history" onSubmit={onSubmit} />,
      { locale: "zh-CN" },
    );
    const input = screen.getByTestId("chat-composer-input") as HTMLTextAreaElement;

    fireEvent.change(input, { target: { value: "第一条历史指令" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "第一条历史指令" }),
    );

    fireEvent.change(input, { target: { value: "正在写的半成品" } });
    input.setSelectionRange(0, 0);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.value).toBe("第一条历史指令");

    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.value).toBe("正在写的半成品");
  });

  it("collapses large pasted text into an editable chip and submits the full content", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-paste-clip" onSubmit={onSubmit} />,
      { locale: "zh-CN" },
    );
    const input = screen.getByTestId("chat-composer-input") as HTMLTextAreaElement;
    const bigLog = Array.from({ length: 30 }, (_, i) => `line-${i + 1}`).join("\n");

    fireEvent.paste(input, {
      clipboardData: {
        items: [],
        getData: (type: string) => (type === "text/plain" ? bigLog : ""),
      },
    });

    const clip = screen.getByTestId("pasted-text-clip");
    expect(clip).toHaveTextContent("粘贴文本 · 30 行");
    expect(input.value).toBe("");

    // Expand chip editor, then collapse and submit alongside user note.
    await user.click(screen.getByText("粘贴文本 · 30 行"));
    expect(screen.getByTestId("pasted-text-clip-editor")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "帮我看下这个报错" } });
    await user.click(screen.getByTestId("chat-send-button"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: `帮我看下这个报错\n\n${bigLog}`,
      }),
    );
    expect(screen.queryByTestId("pasted-text-clip")).not.toBeInTheDocument();
  });

  it("hides the desktop mode picker when idle and reveals an exit pill when activated from + menu", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ux-desktop-mode-picker" />,
      { locale: "zh-CN" },
    );

    expect(screen.queryByTestId("composer-copilot-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("composer-copilot-clear")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("chat-tools-trigger"));
    await user.hover(await screen.findByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByTestId("chat-insert-guide-surface"));

    const trigger = screen.getByTestId("composer-copilot-toggle");
    expect(trigger).toHaveTextContent("同屏指引");
    expect(trigger).toHaveAttribute("aria-pressed", "true");

    await user.click(trigger);
    await user.click(await screen.findByTestId("desktop-mode-option-computer"));
    expect(screen.getByTestId("composer-copilot-toggle")).toHaveTextContent("同屏共驾");

    await user.click(screen.getByTestId("composer-copilot-clear"));
    expect(screen.queryByTestId("composer-copilot-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("composer-copilot-clear")).not.toBeInTheDocument();
  });

  it("dispatches autoStart Skydive Mini event from the voice orb and swaps focus when typing", async () => {
    const user = userEvent.setup();
    const events: CustomEvent[] = [];
    const listener = (event: Event) => {
      events.push(event as CustomEvent);
    };
    window.addEventListener("echo:open-skydive-mini", listener);
    try {
      renderWithProviders(
        <ChatInputBox mode="react" threadId="ux-voice-orb" />,
        { locale: "zh-CN" },
      );

      const voiceOrb = screen.getByTestId("composer-voice-orb");
      const sendBtn = screen.getByTestId("chat-send-button");
      expect(sendBtn).toBeDisabled();
      expect(voiceOrb.className).toContain("bg-foreground");

      await user.click(voiceOrb);
      expect(events).toHaveLength(1);
      expect(events[0]?.detail).toEqual({ autoStart: true });

      const input = screen.getByTestId("chat-composer-input");
      fireEvent.change(input, { target: { value: "你好 Echo" } });
      expect(sendBtn).toBeEnabled();
      expect(voiceOrb).toBeInTheDocument();
      expect(voiceOrb.className).not.toContain("bg-foreground");
    } finally {
      window.removeEventListener("echo:open-skydive-mini", listener);
    }
  });
});
