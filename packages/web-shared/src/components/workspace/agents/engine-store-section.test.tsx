import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiDelete, apiGet, apiPost, apiPut } from "@/core/api/request";
import type * as Request from "@/core/api/request";
import type { EngineStatus } from "@/core/engines/api";
import { renderWithProviders } from "@/test/harness";

import { EngineStoreSection } from "./engine-store-section";

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof Request>()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  apiDelete: vi.fn(),
}));

function engine(overrides: Partial<EngineStatus> = {}): EngineStatus {
  return {
    id: "codex",
    name: "Codex",
    version: "0.162.0",
    license: "Apache-2.0",
    homepage: "https://github.com/openai/codex",
    supported: true,
    download_size: 165_147_932,
    state: "not_installed",
    source: null,
    installed_version: null,
    installed_size: null,
    update_available: false,
    can_uninstall: false,
    job: null,
    ...overrides,
  };
}

const opencode = engine({
  id: "opencode",
  name: "OpenCode",
  version: "1.18.29",
  download_size: 60_655_378,
  state: "ready",
  source: "bundled",
});

beforeEach(() => {
  vi.mocked(apiGet).mockReset();
  vi.mocked(apiPost).mockReset();
  vi.mocked(apiPut).mockReset();
  vi.mocked(apiDelete).mockReset();
});

describe("EngineStoreSection", () => {
  it("offers a missing engine with its download size and starts the install", async () => {
    const user = userEvent.setup();
    const installing = engine({
      state: "installing",
      job: {
        engine: "codex",
        version: "0.162.0",
        state: "downloading",
        received: 41_000_000,
        total: 165_147_932,
        source: "mirror",
      },
    });
    let installedTriggered = false;
    vi.mocked(apiGet).mockImplementation(async (path: string) => {
      if (path === "/api/engines/acp") {
        return { engines: [], presets: [] };
      }
      return { engines: [installedTriggered ? installing : engine(), opencode] };
    });
    vi.mocked(apiPost).mockImplementation(async () => {
      installedTriggered = true;
      return installing;
    });
    renderWithProviders(<EngineStoreSection />);

    const codex = await screen.findByTestId("engine-codex");
    expect(codex).toHaveTextContent("Not installed · About 165 MB");
    expect(screen.getByTestId("engine-opencode")).toHaveTextContent(
      "Included with the app · 1.18.29",
    );
    expect(
      within(screen.getByTestId("engine-opencode")).queryByRole("button", {
        name: /Manage OpenCode/,
      }),
    ).not.toBeNull();

    await user.click(
      within(codex).getByRole("button", { name: "Install Codex" }),
    );
    expect(apiPost).toHaveBeenCalledWith("/api/engines/{engine_id}/install", {
      path: { engine_id: "codex" },
    });
    await waitFor(() =>
      expect(codex).toHaveTextContent("Downloading from the Echo mirror · 24%"),
    );
    expect(within(codex).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "24",
    );
  });

  it("explains a failed install and lets an installed engine be removed", async () => {
    const user = userEvent.setup();
    vi.mocked(apiGet).mockResolvedValue({
      engines: [
        engine({
          job: {
            engine: "codex",
            version: "0.162.0",
            state: "failed",
            received: 0,
            total: 165_147_932,
            source: "upstream",
            error: "download_failed",
          },
        }),
        engine({
          id: "opencode",
          name: "OpenCode",
          state: "ready",
          source: "installed",
          installed_version: "1.18.29",
          can_uninstall: true,
        }),
      ],
    });
    vi.mocked(apiDelete).mockResolvedValue(
      engine({ id: "opencode", name: "OpenCode" }),
    );
    renderWithProviders(<EngineStoreSection />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "neither the Echo mirror nor the official source",
    );
    await user.click(screen.getByRole("button", { name: "Manage OpenCode" }));
    await user.click(screen.getByRole("menuitem", { name: "Uninstall" }));
    expect(apiDelete).toHaveBeenCalledWith("/api/engines/{engine_id}", {
      path: { engine_id: "opencode" },
    });
  });
});

it("updates a bundled engine independently and offers its previous version", async () => {
  const user = userEvent.setup();
  vi.mocked(apiGet).mockResolvedValue({
    engines: [
      engine({
        state: "ready",
        source: "bundled",
        can_rollback: true,
        previous_version: "0.161.0",
      }),
    ],
  });
  vi.mocked(apiPost).mockResolvedValue(engine({ state: "ready" }));
  renderWithProviders(<EngineStoreSection />);
  await user.click(await screen.findByRole("button", { name: "Manage Codex" }));
  await user.click(screen.getByRole("menuitem", { name: /Check and update/ }));
  expect(apiPost).toHaveBeenCalledWith("/api/engines/{engine_id}/update", {
    path: { engine_id: "codex" },
  });
  await user.click(await screen.findByRole("button", { name: "Manage Codex" }));
  await user.click(
    screen.getByRole("menuitem", { name: /Roll back to v0.161.0/ }),
  );
  expect(apiPost).toHaveBeenCalledWith("/api/engines/{engine_id}/rollback", {
    path: { engine_id: "codex" },
  });
});

it("shows waiting tasks and prevents duplicate changes", async () => {
  vi.mocked(apiGet).mockResolvedValue({
    engines: [
      engine({
        state: "pending_activation",
        pending_version: "0.167.0",
        active_tasks: 2,
      }),
    ],
  });
  renderWithProviders(<EngineStoreSection />);
  expect(await screen.findByText(/Waiting for 2 tasks/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Manage Codex" })).toBeNull();
});

it("prompts update sync badges, triggers /update and check-updates, and formats npm engines cleanly", async () => {
  const user = userEvent.setup();
  const readyOutdatedCodex = engine({
    state: "ready",
    source: "installed",
    installed_version: "0.162.0",
    detected_version: "0.162.0",
    latest_version: "0.165.0",
    update_available: true,
    can_uninstall: true,
  });
  const missingAntigravity = engine({
    id: "antigravity",
    name: "Antigravity CLI",
    version: "1.5.15",
    download_size: null,
    state: "not_installed",
    latest_version: "1.5.16",
    update_available: false,
  });
  vi.mocked(apiGet).mockResolvedValue({
    engines: [readyOutdatedCodex, missingAntigravity],
    checking_updates: false,
    updates_checked_at: 1_700_000_000,
  });
  vi.mocked(apiPost)
    .mockResolvedValueOnce({
      ...readyOutdatedCodex,
      state: "installing",
    })
    .mockResolvedValueOnce({
      ...readyOutdatedCodex,
      state: "installing",
    })
    .mockResolvedValueOnce({
      engines: [readyOutdatedCodex, missingAntigravity],
      checking_updates: false,
      updates_checked_at: 1_700_000_100,
    });

  const view = renderWithProviders(<EngineStoreSection />);
  expect(await screen.findByTestId("engine-updates-badge")).toHaveTextContent(
    "1 update available",
  );
  expect(screen.getByTestId("engine-update-badge-codex")).toHaveTextContent(
    "v0.165.0 available",
  );
  expect(screen.getByTestId("engine-codex")).toHaveTextContent(
    "Update available: v0.165.0 (current v0.162.0)",
  );
  expect(screen.getByTestId("engine-antigravity")).toHaveTextContent(
    "Not installed · v1.5.16",
  );
  expect(screen.getByTestId("engine-antigravity")).not.toHaveTextContent("1 MB");

  await user.click(screen.getByRole("button", { name: "Update Codex" }));
  expect(apiPost).toHaveBeenCalledWith("/api/engines/{engine_id}/update", {
    path: { engine_id: "codex" },
  });

  await user.click(screen.getByTestId("engine-update-all"));
  expect(apiPost).toHaveBeenCalledTimes(2);

  await user.click(screen.getByTestId("engine-check-updates"));
  expect(apiPost).toHaveBeenCalledWith("/api/engines/check-updates", {
    body: { force: true },
  });

  view.unmount();

  vi.mocked(apiGet).mockResolvedValue({
    engines: [
      engine({
        id: "codebuddy",
        name: "CodeBuddy",
        version: "2.181.0",
        download_size: null,
        state: "ready",
        source: "system",
        detected_version: "2.181.0",
        latest_version: "2.181.0",
        update_available: false,
      }),
    ],
    checking_updates: false,
    updates_checked_at: 1_700_000_200,
  });
  renderWithProviders(<EngineStoreSection />);
  expect(await screen.findByTestId("engine-synced-badge")).toHaveTextContent(
    "Up to date",
  );
  expect(screen.getByTestId("engine-codebuddy")).toHaveTextContent(
    "System install · 2.181.0 · Up to date",
  );
  view.unmount();

  vi.mocked(apiGet).mockResolvedValue({
    engines: [readyOutdatedCodex, missingAntigravity],
    checking_updates: false,
    updates_checked_at: 1_700_000_300,
  });
  const updatableView = renderWithProviders(
    <EngineStoreSection statusFilter="updatable" />,
  );
  expect(await screen.findByTestId("engine-codex")).toBeVisible();
  expect(screen.queryByTestId("engine-antigravity")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "View Codex details" }));
  const dialog = await screen.findByTestId("hub-asset-detail-dialog");
  expect(within(dialog).getByText("Apache-2.0")).toBeVisible();
  expect(within(dialog).getByText("0.165.0")).toBeVisible();
  expect(
    within(dialog).getByRole("link", { name: "Open homepage" }),
  ).toHaveAttribute("href", "https://github.com/openai/codex");
  updatableView.unmount();

  renderWithProviders(<EngineStoreSection statusFilter="installed" />);
  expect(await screen.findByTestId("engine-codex")).toBeVisible();
  expect(screen.queryByTestId("engine-antigravity")).not.toBeInTheDocument();
});

it("renders built-in and custom ACP engines inside one unified grid, hides add button on updatable filter, and matches custom ACP searches", async () => {
  const customAcp = {
    id: "claude-code-acp",
    name: "Claude Code (ACP)",
    command: "claude-code-acp",
    args: [],
    env_keys: [],
    env_masked: {},
    default_model: "auto",
    description: "Claude Code via ACP",
    preset: "claude-code",
    enabled: true,
    supports_vision: true,
    allow_fs: false,
    allow_terminal: false,
    discovered_models: ["sonnet-4"],
    discovered_efforts: ["low", "high"],
    available: true,
    executable_path: "/usr/local/bin/claude-code-acp",
    reason: null,
  };
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp") {
      return { engines: [customAcp], presets: [] };
    }
    return {
      engines: [
        engine({
          id: "codex",
          state: "ready",
          update_available: true,
          installed_version: "0.162.0",
          latest_version: "0.165.0",
        }),
        opencode,
      ],
    };
  });

  const allView = renderWithProviders(<EngineStoreSection hideWhenEmpty />);
  const store = await screen.findByTestId("engine-store");
  expect(within(store).getByTestId("engine-codex")).toBeVisible();
  expect(within(store).getByTestId("custom-acp-card-claude-code-acp")).toBeVisible();
  expect(within(store).getByTestId("custom-acp-add-btn")).toBeVisible();
  expect(screen.queryByTestId("custom-acp-engines-section")).toBeNull();
  allView.unmount();

  const searchView = renderWithProviders(
    <EngineStoreSection searchQuery="claude" hideWhenEmpty />,
  );
  expect(
    await screen.findByTestId("custom-acp-card-claude-code-acp"),
  ).toBeVisible();
  expect(screen.queryByTestId("engine-codex")).toBeNull();
  searchView.unmount();

  renderWithProviders(
    <EngineStoreSection statusFilter="updatable" hideWhenEmpty />,
  );
  expect(await screen.findByTestId("engine-codex")).toBeVisible();
  expect(screen.queryByTestId("custom-acp-card-claude-code-acp")).toBeNull();
  expect(screen.queryByTestId("custom-acp-add-btn")).toBeNull();
});

it("renders newly added store-managed ACP engines with brand icons, ACP badge, and install action", async () => {
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp") {
      return { engines: [], presets: [] };
    }
    return {
      engines: [
        engine({
          id: "claude-code",
          name: "Claude Code",
          version: "0.113.0",
          download_size: null,
          state: "not_installed",
        }),
        engine({
          id: "qwen-code",
          name: "Qwen Code",
          version: "0.28.6",
          download_size: null,
          state: "not_installed",
        }),
        engine({
          id: "kimi-code",
          name: "Kimi Code",
          version: "2.8.1",
          download_size: null,
          state: "not_installed",
        }),
        engine({
          id: "pi",
          name: "Pi",
          version: "0.0.35",
          download_size: null,
          state: "not_installed",
        }),
        engine({
          id: "zcode",
          name: "ZCode",
          version: "0.94.1",
          download_size: null,
          state: "not_installed",
        }),
        engine({
          id: "hermes",
          name: "Hermes Agent",
          version: "1.0.2",
          download_size: null,
          state: "not_installed",
        }),
        engine({
          id: "minimax-code",
          name: "MiniMax Code",
          version: "0.8.8",
          download_size: null,
          state: "not_installed",
        }),
        engine({
          id: "opencode-v2",
          name: "OpenCode v2",
          version: "2.5.1",
          download_size: 135_743_746,
          state: "not_installed",
        }),
      ],
    };
  });

  const user = userEvent.setup();
  renderWithProviders(<EngineStoreSection />);
  await user.click(await screen.findByTestId("engine-store-more-toggle"));
  for (const [id, logoId, label] of [
    ["claude-code", "claude-code-logo", "Claude Code"],
    ["qwen-code", "qwen-code-logo", "Qwen Code"],
    ["kimi-code", "kimi-code-logo", "Kimi Code"],
    ["pi", "pi-logo", "Pi"],
    ["zcode", "zcode-logo", "ZCode"],
    ["hermes", "hermes-logo", "Hermes Agent"],
    ["minimax-code", "minimax-code-logo", "MiniMax Code"],
  ] as const) {
    const row = await screen.findByTestId(`engine-${id}`);
    expect(within(row).getByTestId(logoId)).toBeInTheDocument();
    expect(within(row).getByText("ACP")).toBeVisible();
    expect(
      within(row).getByRole("button", { name: `Install ${label}` }),
    ).toBeVisible();
  }
  const opencodeV2Row = await screen.findByTestId("engine-opencode-v2");
  expect(within(opencodeV2Row).getByText("ACP")).toBeVisible();
  expect(
    within(opencodeV2Row).getByRole("button", { name: "Install OpenCode v2" }),
  ).toBeVisible();
});

it("shows managed ACP account status and handles login and API key actions in detail dialog", async () => {
  const user = userEvent.setup();
  let savedQwenKey: string | null = null;
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp") {
      return { engines: [], presets: [] };
    }
    if (path === "/api/engines/acp/managed/auth") {
      return {
        engines: {
          "claude-code": {
            engine_id: "claude-code",
            authenticated: true,
            method: "oauth",
            detail: "~/.claude.json",
            oauth_supported: true,
            api_key_env: "ANTHROPIC_API_KEY",
            api_key_configured: false,
            api_key_masked: null,
            api_key_placeholder: "sk-ant-...",
            hint_zh: "支持 Claude 官方账号",
            login_supported: true,
          },
          "qwen-code": {
            engine_id: "qwen-code",
            authenticated: Boolean(savedQwenKey),
            method: savedQwenKey ? "api_key" : "none",
            detail: savedQwenKey ? "sk-q...6789" : null,
            oauth_supported: false,
            api_key_env: "DASHSCOPE_API_KEY",
            api_key_configured: Boolean(savedQwenKey),
            api_key_masked: savedQwenKey ? "sk-q...6789" : null,
            api_key_placeholder: "sk-...",
            hint_zh: "仅支持 DASHSCOPE_API_KEY",
            login_supported: false,
          },
        },
      };
    }
    return {
      engines: [
        engine({
          id: "claude-code",
          name: "Claude Code",
          version: "0.113.0",
          download_size: null,
          state: "ready",
          source: "store",
          installed_version: "0.113.0",
        }),
        engine({
          id: "qwen-code",
          name: "Qwen Code",
          version: "0.28.6",
          download_size: null,
          state: "ready",
          source: "store",
          installed_version: "0.28.6",
        }),
      ],
    };
  });
  vi.mocked(apiPut).mockImplementation(async () => {
    savedQwenKey = "sk-qwen-123456789";
    return {
      ok: true,
      engine: {
        engine_id: "qwen-code",
        authenticated: true,
        method: "api_key",
        detail: "sk-q...6789",
        oauth_supported: false,
        api_key_env: "DASHSCOPE_API_KEY",
        api_key_configured: true,
        api_key_masked: "sk-q...6789",
        api_key_placeholder: "sk-...",
        hint_zh: "仅支持 DASHSCOPE_API_KEY",
        login_supported: false,
      },
    };
  });
  vi.mocked(apiDelete).mockImplementation(async () => {
    savedQwenKey = null;
    return {
      ok: true,
      engine: {
        engine_id: "qwen-code",
        authenticated: false,
        method: "none",
        detail: null,
        oauth_supported: false,
        api_key_env: "DASHSCOPE_API_KEY",
        api_key_configured: false,
        api_key_masked: null,
        api_key_placeholder: "sk-...",
        hint_zh: "仅支持 DASHSCOPE_API_KEY",
        login_supported: false,
      },
    };
  });
  vi.mocked(apiPost).mockResolvedValue({
    launched: true,
    engine_id: "claude-code",
    instruction: "Opening login terminal",
  });

  renderWithProviders(<EngineStoreSection />);
  expect(
    await screen.findByTestId("engine-auth-badge-claude-code"),
  ).toHaveTextContent("Account linked");
  expect(screen.getByTestId("engine-auth-badge-qwen-code")).toHaveTextContent(
    "Needs auth",
  );

  // Open Claude Code detail -> triggers official account login button
  await user.click(
    within(screen.getByTestId("engine-claude-code")).getByRole("button", {
      name: /View Claude Code details/i,
    }),
  );
  const claudeDialog = await screen.findByTestId("hub-asset-detail-dialog");
  const claudePanel = within(claudeDialog).getByTestId(
    "managed-acp-auth-panel",
  );
  expect(
    within(claudePanel).getByTestId("managed-acp-auth-status"),
  ).toHaveTextContent("Signed in with official account");
  await user.click(within(claudePanel).getByTestId("managed-acp-login-btn"));
  expect(apiPost).toHaveBeenCalledWith(
    "/api/engines/acp/managed/{engine_id}/login",
    { path: { engine_id: "claude-code" } },
  );

  // Close dialog, open Qwen Code detail -> save & clear API key
  await user.keyboard("{Escape}");
  await user.click(
    within(screen.getByTestId("engine-qwen-code")).getByRole("button", {
      name: /View Qwen Code details/i,
    }),
  );
  const qwenDialog = await screen.findByTestId("hub-asset-detail-dialog");
  const qwenPanel = within(qwenDialog).getByTestId("managed-acp-auth-panel");
  expect(within(qwenPanel).queryByTestId("managed-acp-login-btn")).toBeNull();
  expect(qwenPanel).toHaveTextContent("API key only for this engine");

  await user.type(
    within(qwenPanel).getByTestId("managed-acp-apikey-input"),
    "sk-qwen-123456789",
  );
  await user.click(within(qwenPanel).getByTestId("managed-acp-apikey-save"));
  expect(apiPut).toHaveBeenCalledWith(
    "/api/engines/acp/managed/{engine_id}/api-key",
    {
      path: { engine_id: "qwen-code" },
      body: { api_key: "sk-qwen-123456789" },
    },
  );
  const clearBtn = await within(qwenPanel).findByTestId(
    "managed-acp-apikey-clear",
  );
  await user.click(clearBtn);
  expect(apiDelete).toHaveBeenCalledWith(
    "/api/engines/acp/managed/{engine_id}/api-key",
    { path: { engine_id: "qwen-code" } },
  );
});

it("collapses uninstalled secondary ACP engines by default and expands on toggle or search", async () => {
  const user = userEvent.setup();
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp") {
      return { engines: [], presets: [] };
    }
    return {
      engines: [
        engine({ id: "codex", name: "Codex", tier: "primary" }),
        engine({
          id: "dsh",
          name: "DeepSeek Harness (DSH)",
          tier: "acp_preset",
          state: "not_installed",
        }),
        engine({
          id: "hermes",
          name: "Hermes Agent",
          tier: "acp_preset",
          state: "not_installed",
        }),
      ],
    };
  });

  const view = renderWithProviders(<EngineStoreSection />);
  expect(await screen.findByTestId("engine-codex")).toBeVisible();
  expect(screen.queryByTestId("engine-dsh")).toBeNull();
  const toggle = screen.getByTestId("engine-store-more-toggle");
  expect(toggle).toHaveTextContent("Show 2 more community ACP engines");

  await user.click(toggle);
  expect(screen.getByTestId("engine-dsh")).toBeVisible();
  expect(screen.getByTestId("engine-hermes")).toBeVisible();
  view.unmount();

  renderWithProviders(<EngineStoreSection searchQuery="hermes" />);
  expect(await screen.findByTestId("engine-hermes")).toBeVisible();
  expect(screen.queryByTestId("engine-dsh")).toBeNull();
});

it("excludes fresh installs from installed filter until ready, keeps in-progress updates, and displays inline failure details", async () => {
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp") {
      return { engines: [], presets: [] };
    }
    return {
      engines: [
        engine({
          id: "antigravity",
          name: "Antigravity CLI",
          version: "1.5.25",
          download_size: null,
          state: "installing",
          source: null,
          installed_version: null,
          job: {
            engine: "antigravity",
            version: "1.5.25",
            state: "downloading",
            received: 10,
            total: 100,
            source: "upstream",
          },
        }),
        engine({
          id: "codex",
          name: "Codex",
          version: "0.174.0",
          state: "installing",
          source: "installed",
          installed_version: "0.162.0",
          job: {
            engine: "codex",
            version: "0.174.0",
            state: "downloading",
            received: 50,
            total: 100,
            source: "upstream",
          },
        }),
        engine({
          id: "codebuddy",
          name: "CodeBuddy",
          version: "2.190.0",
          download_size: null,
          state: "not_installed",
          job: {
            engine: "codebuddy",
            version: "2.190.0",
            state: "failed",
            received: 0,
            total: 0,
            source: "upstream",
            error: "verify_failed",
            error_detail: "engine version smoke test failed (exit 3221225794 (0xC0000142))",
          },
        }),
      ],
    };
  });

  const installedView = renderWithProviders(
    <EngineStoreSection statusFilter="installed" />,
  );
  expect(await screen.findByTestId("engine-codex")).toBeVisible();
  expect(screen.queryByTestId("engine-antigravity")).not.toBeInTheDocument();
  expect(screen.queryByTestId("engine-codebuddy")).not.toBeInTheDocument();
  installedView.unmount();

  renderWithProviders(<EngineStoreSection statusFilter="all" />);
  const detail = await screen.findByTestId("engine-error-detail-codebuddy");
  expect(detail).toHaveTextContent(
    "engine version smoke test failed (exit 3221225794 (0xC0000142))",
  );
});

it("renders codex and antigravity brand logos inside their engine cards", async () => {
  vi.mocked(apiGet).mockImplementation(async (url: string) => {
    if (url.includes("/api/engines/custom-acp")) return { engines: [] };
    return {
      engines: [
        engine({ id: "codex", name: "Codex", state: "ready" }),
        engine({ id: "antigravity", name: "Antigravity CLI", state: "not_installed" }),
      ],
    };
  });

  renderWithProviders(<EngineStoreSection statusFilter="all" />);
  const codexCard = await screen.findByTestId("engine-codex");
  const agyCard = await screen.findByTestId("engine-antigravity");
  expect(
    codexCard.querySelector('[data-testid="codex-logo"]'),
  ).toBeInTheDocument();
  expect(
    agyCard.querySelector('[data-testid="antigravity-logo"]'),
  ).toBeInTheDocument();
});

it("renders OpenCode v2 managed ACP auth panel in its detail dialog", async () => {
  const user = userEvent.setup();
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp") return { engines: [], presets: [] };
    if (path === "/api/engines/acp/managed/auth") {
      return {
        engines: {
          "opencode-v2": {
            engine_id: "opencode-v2",
            authenticated: false,
            method: "none",
            detail: null,
            oauth_supported: true,
            api_key_env: "GEMINI_API_KEY",
            api_key_configured: false,
            api_key_masked: null,
            api_key_placeholder: "AIza...",
            hint_zh: "支持官方 OAuth 登录 Google AI Ultra",
            login_supported: true,
          },
        },
      };
    }
    return {
      engines: [
        engine({
          id: "opencode-v2",
          name: "OpenCode v2",
          version: "2.5.1",
          tier: "acp_preset",
          state: "ready",
          source: "installed",
          installed_version: "2.5.1",
        }),
      ],
    };
  });

  renderWithProviders(<EngineStoreSection statusFilter="all" />);
  await user.click(
    await within(await screen.findByTestId("engine-opencode-v2")).findByRole(
      "button",
      { name: /View OpenCode v2 details/i },
    ),
  );
  const dialog = await screen.findByTestId("hub-asset-detail-dialog");
  const panel = within(dialog).getByTestId("managed-acp-auth-panel");
  expect(panel).toHaveTextContent("Google AI Ultra");
  expect(within(panel).getByTestId("managed-acp-login-btn")).toBeVisible();
});

it("renders MiniMax Code managed ACP auth panel in its detail dialog", async () => {
  const user = userEvent.setup();
  vi.mocked(apiGet).mockImplementation(async (path: string) => {
    if (path === "/api/engines/acp") return { engines: [], presets: [] };
    if (path === "/api/engines/acp/managed/auth") {
      return {
        engines: {
          "minimax-code": {
            engine_id: "minimax-code",
            authenticated: false,
            method: "none",
            detail: null,
            oauth_supported: true,
            api_key_env: "MINIMAX_API_KEY",
            api_key_configured: false,
            api_key_masked: null,
            api_key_placeholder: "sk-...",
            hint_zh: "支持 MiniMax 官方账号登录或 MINIMAX_API_KEY",
            login_supported: true,
          },
        },
      };
    }
    return {
      engines: [
        engine({
          id: "minimax-code",
          name: "MiniMax Code",
          version: "0.8.8",
          tier: "acp_preset",
          state: "ready",
          source: "installed",
          installed_version: "0.8.8",
        }),
      ],
    };
  });

  renderWithProviders(<EngineStoreSection statusFilter="all" />);
  await user.click(
    await within(await screen.findByTestId("engine-minimax-code")).findByRole(
      "button",
      { name: /View MiniMax Code details/i },
    ),
  );
  const dialog = await screen.findByTestId("hub-asset-detail-dialog");
  const panel = within(dialog).getByTestId("managed-acp-auth-panel");
  expect(panel).toHaveTextContent("MINIMAX_API_KEY");
  expect(within(panel).getByTestId("managed-acp-login-btn")).toBeVisible();
});
