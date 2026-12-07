import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

const mocks = vi.hoisted(() => ({
  listBridges: vi.fn(),
  createBridge: vi.fn(),
  revokeBridge: vi.fn(),
  copyText: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/core/cowork/bot-bridge-api", () => ({
  listGroupBotBridges: mocks.listBridges,
  createGroupBotBridge: mocks.createBridge,
  revokeGroupBotBridge: mocks.revokeBridge,
}));

vi.mock("@/core/clipboard", () => ({
  copyTextToClipboard: mocks.copyText,
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

import { ExternalBotBridgeDialog } from "./external-bot-bridge-dialog";

describe("ExternalBotBridgeDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.copyText.mockResolvedValue(undefined);
    mocks.listBridges.mockResolvedValue([
      {
        id: "br_existing",
        thread_id: "thread-1",
        member_id: "bot_1111aaaa",
        tenant_id: "local",
        name: "OpenClaw",
        description: "",
        grant_scope: "from_join",
        has_webhook: true,
        webhook_host: "claw.example",
        status: "active",
        created_by: "alice",
        created_at: "2026-11-22T00:00:00Z",
        expires_at: "2026-11-22T01:00:00Z",
      },
    ]);
    mocks.createBridge.mockResolvedValue({
      ok: true,
      bridge: {
        id: "br_new",
        thread_id: "thread-1",
        member_id: "bot_2222bbbb",
        tenant_id: "local",
        name: "Claude",
        description: "",
        grant_scope: "from_join",
        has_webhook: false,
        webhook_host: "",
        status: "pending",
        created_by: "alice",
        created_at: "2026-11-22T00:00:00Z",
        expires_at: "2026-11-22T01:00:00Z",
      },
      pair_token: "echo_pair_secret_123",
      install_path: "/api/bot-bridge/install.md",
      prompt_snippet:
        "Read /api/bot-bridge/install.md and call POST /api/bot-bridge/pair code=echo_pair_secret_123",
    });
    mocks.revokeBridge.mockResolvedValue({
      ok: true,
      bridge: {
        id: "br_existing",
        status: "revoked",
      },
    });
  });

  it("creates a bridge from a preset, displays & copies the pairing snippet, and revokes", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ExternalBotBridgeDialog open onOpenChange={vi.fn()} threadId="thread-1" />,
      { locale: "zh-CN" },
    );

    const existingItem = await screen.findByTestId("bot-bridge-item-br_existing");
    expect(existingItem).toHaveTextContent("OpenClaw");
    expect(existingItem).toHaveTextContent("claw.example");

    await user.click(screen.getByRole("button", { name: "Claude" }));
    await user.click(screen.getByRole("button", { name: "生成入群指令" }));

    await waitFor(() =>
      expect(mocks.createBridge).toHaveBeenCalledWith("thread-1", {
        name: "Claude",
        grant_scope: "from_join",
        webhook_url: undefined,
      }),
    );

    const banner = await screen.findByTestId("bot-bridge-created-banner");
    expect(banner).toHaveTextContent("echo_pair_secret_123");
    expect(banner).toHaveTextContent(`${window.location.origin}/api/bot-bridge/install.md`);

    await user.click(screen.getByRole("button", { name: "复制完整指令" }));
    await waitFor(() => expect(mocks.copyText).toHaveBeenCalledTimes(1));
    expect(mocks.copyText.mock.calls[0]?.[0]).toContain(
      `${window.location.origin}/api/bot-bridge/pair`,
    );

    await user.click(screen.getByRole("button", { name: "仅复制配对码" }));
    await waitFor(() =>
      expect(mocks.copyText).toHaveBeenLastCalledWith("echo_pair_secret_123"),
    );

    await user.click(screen.getByRole("button", { name: "断开" }));
    await waitFor(() =>
      expect(mocks.revokeBridge).toHaveBeenCalledWith("thread-1", "br_existing"),
    );
    expect(mocks.toastSuccess).toHaveBeenCalled();
  });
});
