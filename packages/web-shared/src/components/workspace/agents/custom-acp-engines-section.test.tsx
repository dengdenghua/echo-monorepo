import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiDelete, apiGet, apiPost, apiPut } from "@/core/api/request";
import type * as Request from "@/core/api/request";
import * as permissions from "@/core/workbench/workbench-permissions";
import { renderWithProviders } from "@/test/harness";

import { CustomAcpEnginesSection } from "./custom-acp-engines-section";

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof Request>()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));

const sampleEngine = {
  id: "claude-code-acp",
  name: "Claude Code (ACP)",
  command: "claude-code-acp",
  args: [],
  env_keys: ["ANTHROPIC_API_KEY"],
  env_masked: { ANTHROPIC_API_KEY: "***" },
  default_model: "auto",
  description: "Claude Code via ACP",
  preset: "claude-code",
  enabled: true,
  supports_vision: true,
  allow_fs: false,
  allow_terminal: false,
  available: true,
  executable_path: "/usr/local/bin/claude-code-acp",
  reason: null,
};

const samplePreset = {
  preset: "gemini-cli",
  id: "gemini-acp",
  name: "Gemini CLI (ACP)",
  command: "gemini",
  args: ["--experimental-acp"],
  default_model: "auto",
  supports_vision: true,
  allow_fs: false,
  allow_terminal: false,
  description: "Google Gemini CLI ACP mode",
};

beforeEach(() => {
  vi.mocked(apiGet).mockReset();
  vi.mocked(apiPost).mockReset();
  vi.mocked(apiPut).mockReset();
  vi.mocked(apiDelete).mockReset();
  vi.spyOn(permissions, "useCanManageWorkbenches").mockReturnValue(true);
});

describe("CustomAcpEnginesSection", () => {
  it("lists custom ACP engines, probes handshake, adds from preset, and deletes", async () => {
    const user = userEvent.setup();
    vi.mocked(apiGet).mockResolvedValue({
      engines: [sampleEngine],
      presets: [samplePreset],
    });
    vi.mocked(apiPost)
      .mockResolvedValueOnce({
        ok: true,
        latency_ms: 42,
        agent_info: { name: "claude-acp-agent" },
      })
      .mockResolvedValueOnce({
        engine: { ...samplePreset, env_keys: [], env_masked: {}, available: true, executable_path: "/usr/bin/gemini", reason: null, enabled: true },
      });
    vi.mocked(apiDelete).mockResolvedValue({ deleted: true, id: "claude-code-acp" });

    renderWithProviders(<CustomAcpEnginesSection />);

    const card = await screen.findByTestId("custom-acp-card-claude-code-acp");
    expect(card).toHaveTextContent("Claude Code (ACP)");
    expect(card).toHaveTextContent("Ready");

    await user.click(screen.getByTestId("custom-acp-probe-claude-code-acp"));
    await waitFor(() =>
      expect(card).toHaveTextContent("Handshake OK · claude-acp-agent (42 ms)"),
    );

    await user.click(screen.getByTestId("custom-acp-add-btn"));
    await user.click(screen.getByRole("button", { name: "Gemini CLI (ACP)" }));
    await user.click(screen.getByTestId("custom-acp-save-btn"));
    expect(apiPost).toHaveBeenCalledWith(
      "/api/engines/acp",
      expect.objectContaining({
        body: expect.objectContaining({
          id: "gemini-acp",
          command: "gemini",
          args: ["--experimental-acp"],
        }),
      }),
    );

    await user.click(screen.getByTestId("custom-acp-manage-claude-code-acp"));
    await user.click(screen.getByTestId("custom-acp-delete-claude-code-acp"));
    expect(apiDelete).toHaveBeenCalledWith("/api/engines/acp/{engine_id}", {
      path: { engine_id: "claude-code-acp" },
    });
  });

  it("shows admin-only notice when user cannot manage workbenches", async () => {
    vi.spyOn(permissions, "useCanManageWorkbenches").mockReturnValue(false);
    vi.mocked(apiGet).mockResolvedValue({
      engines: [sampleEngine],
      presets: [],
    });

    renderWithProviders(<CustomAcpEnginesSection />);

    await screen.findByTestId("custom-acp-card-claude-code-acp");
    expect(screen.getAllByText("Configured by admin")[0]).toBeVisible();
    expect(screen.queryByTestId("custom-acp-add-btn")).toBeNull();
  });

  it("displays discovered models/efforts and collapsible raw probe diagnostics on failure", async () => {
    const user = userEvent.setup();
    vi.spyOn(permissions, "useCanManageWorkbenches").mockReturnValue(true);
    const engineWithDiscovered = {
      ...sampleEngine,
      discovered_models: ["sonnet-4", "haiku-4"],
      discovered_efforts: ["low", "medium", "high"],
    };
    vi.mocked(apiGet).mockResolvedValue({
      engines: [engineWithDiscovered],
      presets: [],
    });
    vi.mocked(apiPost).mockResolvedValue({
      ok: false,
      error: "Authentication expired",
      error_code: "auth",
      raw_detail: "HTTP 401 stderr token missing in subprocess",
      discovered_models: [],
      discovered_efforts: [],
    });

    renderWithProviders(<CustomAcpEnginesSection />);

    await screen.findByTestId("custom-acp-card-claude-code-acp");
    expect(screen.getByText(/2 model\(s\) discovered/)).toBeVisible();
    expect(screen.getByText(/low\/medium\/high/)).toBeVisible();

    await user.click(screen.getByTestId("custom-acp-probe-claude-code-acp"));

    expect(await screen.findByText(/Authentication expired/)).toBeVisible();
    const detailsToggle = screen.getByText(/diagnostic/i);
    expect(detailsToggle).toBeVisible();
    expect(screen.getByText(/HTTP 401 stderr token missing in subprocess/)).toBeInTheDocument();
  });
});
