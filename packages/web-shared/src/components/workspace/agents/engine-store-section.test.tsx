import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiDelete, apiGet, apiPost, untypedApi } from "@/core/api/request";
import type * as Request from "@/core/api/request";
import type { EngineStatus } from "@/core/engines/api";
import { renderWithProviders } from "@/test/harness";

import { EngineStoreSection } from "./engine-store-section";

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof Request>()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiDelete: vi.fn(),
  untypedApi: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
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
  vi.mocked(apiDelete).mockReset();
  vi.mocked(untypedApi.post).mockReset();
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
    vi.mocked(apiGet)
      .mockResolvedValueOnce({ engines: [engine(), opencode] })
      .mockResolvedValue({ engines: [installing, opencode] });
    vi.mocked(apiPost).mockResolvedValue(installing);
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
