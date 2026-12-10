import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { apiGet, apiPost } from "@/core/api/request";
import type * as Request from "@/core/api/request";
import { renderWithProviders } from "@/test/harness";

import {
  ExecutionEngineBadge,
  ExecutionEnginePicker,
} from "./execution-engine-picker";

vi.mock("@/core/api/request", async (original) => ({
  ...(await original<typeof Request>()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(apiGet).mockReset().mockResolvedValue({ engines: [] });
  vi.mocked(apiPost).mockReset();
});

it("installs a missing engine from the menu instead of selecting it", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const codex = {
    id: "codex",
    name: "Codex",
    version: "0.162.0",
    license: "Apache-2.0",
    homepage: "https://github.com/openai/codex",
    supported: true,
    download_size: 165_147_932,
    state: "not_installed" as const,
    source: null,
    installed_version: null,
    installed_size: null,
    update_available: false,
    can_uninstall: false,
    job: null,
  };
  vi.mocked(apiGet).mockResolvedValue({ engines: [codex] });
  vi.mocked(apiPost).mockResolvedValue({ ...codex, state: "installing" });
  renderWithProviders(
    <ExecutionEnginePicker
      value="opencode"
      onChange={onChange}
      codexAvailable={false}
      unavailableReason="not_installed"
      opencodeAvailable
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Execution engine: OpenCode" }),
  );
  const item = await screen.findByRole("menuitem", {
    name: /Codex.*Not installed · click to install \(about 165 MB\)/,
  });
  expect(item).not.toHaveAttribute("aria-disabled", "true");
  // The first click only asks: a stray click never starts a 165 MB download.
  await user.click(item);
  expect(apiPost).not.toHaveBeenCalled();
  const confirm = screen.getByRole("menuitem", {
    name: /Codex.*Click again to start the download \(about 165 MB\)/,
  });
  await user.click(confirm);
  expect(apiPost).toHaveBeenCalledWith("/api/engines/{engine_id}/install", {
    path: { engine_id: "codex" },
  });
  expect(onChange).not.toHaveBeenCalled();
  // The menu stays open to show the download.
  expect(screen.getByRole("menuitem", { name: /Codex/ })).toBeInTheDocument();
});

it("allows selecting Codex to configure its model when the current model is incompatible", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderWithProviders(
    <ExecutionEnginePicker
      value="opencode"
      onChange={onChange}
      codexAvailable={false}
      unavailableReason="model_incompatible"
      opencodeAvailable
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Execution engine: OpenCode" }),
  );
  const codex = screen.getByRole("menuitem", {
    name: /Codex.*Select this engine/,
  });
  expect(codex).not.toHaveAttribute("aria-disabled", "true");
  await user.click(codex);
  expect(onChange).toHaveBeenCalledExactlyOnceWith("codex");
});

it("shows a selected unavailable OpenCode reason and keeps alternate engines reachable", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderWithProviders(
    <ExecutionEnginePicker
      value="opencode"
      onChange={onChange}
      codexAvailable
      opencodeAvailable={false}
      opencodeUnavailableReason="OpenCode is offline"
    />,
  );
  const trigger = screen.getByRole("button", {
    name: "Execution engine: OpenCode (unavailable: OpenCode is offline)",
  });
  expect(trigger).toHaveAttribute("title", "OpenCode is offline");
  expect(
    trigger.querySelector('[data-testid="opencode-logo"]'),
  ).toBeInTheDocument();
  expect(trigger).not.toBeDisabled();
  await user.click(trigger);
  expect(screen.getByRole("status")).toHaveTextContent(
    "OpenCode is unavailable: OpenCode is offline",
  );
  expect(
    screen.getByRole("menuitem", { name: /OpenCode.*OpenCode is offline/ }),
  ).toHaveAttribute("aria-disabled", "true");
  await user.click(
    screen.getByRole("menuitem", { name: /Codex.*Codex identity/ }),
  );
  expect(onChange).toHaveBeenCalledWith("codex");
});

it("offers three engines and Auto, without creating new native selections", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderWithProviders(
    <ExecutionEnginePicker
      value="auto"
      resolvedEngine="opencode"
      onChange={onChange}
      codexAvailable={false}
      opencodeAvailable
      unavailableReason="account_required"
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Execution engine: Auto" }),
  );
  expect(screen.getByTestId("execution-engine-trigger")).toHaveAttribute(
    "title",
    "Execution engine: Auto · OpenCode",
  );
  expect(screen.getByTestId("execution-engine-trigger")).toHaveTextContent("");
  expect(
    screen.getByRole("menuitem", { name: /Codex.*Connect a Codex account/ }),
  ).toHaveAttribute("aria-disabled", "true");
  expect(screen.getAllByRole("menuitem")).toHaveLength(5);
  expect(screen.queryByRole("menuitem", { name: /Echo/ })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: /DeepSeek Harness/ })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: /Custom ACP/ })).toBeNull();
  await user.click(
    screen.getByRole("menuitem", { name: /OpenCode.*OpenCode identity/ }),
  );
  expect(onChange).toHaveBeenCalledExactlyOnceWith("opencode");
});

it("preserves a saved native setting until the user chooses another engine", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderWithProviders(
    <ExecutionEnginePicker
      value="echo"
      onChange={onChange}
      codexAvailable
      opencodeAvailable
    />,
  );
  const trigger = screen.getByRole("button", { name: "Execution engine: Legacy native mode" });
  expect(trigger.querySelector("svg circle")).toHaveAttribute("fill", "var(--echo-core)");
  await user.click(trigger);
  expect(
    screen.getByText(/This session retains a legacy native setting/),
  ).toBeVisible();
  expect(onChange).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("menuitem", { name: /OpenCode.*OpenCode identity/ }),
  );
  expect(onChange).toHaveBeenCalledExactlyOnceWith("opencode");
});

it("allows Codex for any role and freezes the choice while running", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = renderWithProviders(
    <ExecutionEnginePicker value="auto" onChange={onChange} codexAvailable />,
  );
  await user.click(
    screen.getByRole("button", { name: "Execution engine: Auto" }),
  );
  await user.click(
    screen.getByRole("menuitem", { name: /Codex.*Codex identity/ }),
  );
  expect(onChange).toHaveBeenCalledExactlyOnceWith("codex");
  rerender(
    <ExecutionEnginePicker
      value="codex"
      onChange={onChange}
      codexAvailable
      disabled
    />,
  );
  expect(
    screen.getByRole("button", { name: "Execution engine: Codex" }),
  ).toBeDisabled();
  expect(
    screen
      .getByRole("button", { name: "Execution engine: Codex" })
      .querySelector('[data-testid="codex-logo"]'),
  ).toBeInTheDocument();
});

it("does not invent an engine receipt for legacy or malformed history", () => {
  const { container, rerender } = renderWithProviders(
    <ExecutionEngineBadge engine={undefined} />,
  );
  expect(container.querySelector("[data-execution-engine]")).toBeNull();
  rerender(<ExecutionEngineBadge engine="codex_app_server" />);
  expect(container.querySelector("[data-execution-engine]")).toBeNull();
  rerender(<ExecutionEngineBadge engine="codex" />);
  expect(screen.getByTitle("Executed by Codex")).toBeVisible();
  rerender(<ExecutionEngineBadge engine="echo" />);
  expect(screen.getByTitle("Executed by Echo").querySelector("svg circle")).toHaveAttribute(
    "fill",
    "var(--echo-core)",
  );
});

it("does not flag an engine as broken while its readiness is still loading", () => {
  renderWithProviders(
    <ExecutionEnginePicker
      value="codex"
      onChange={vi.fn()}
      codexAvailable={false}
      unavailableReason="checking"
      checking
    />,
  );
  const trigger = screen.getByTestId("execution-engine-trigger");
  expect(trigger).toHaveAttribute("aria-label", "Execution engine: Codex");
  expect(trigger.querySelector(".bg-destructive")).toBeNull();
});


it("selects a local CodeBuddy engine and preserves its history badge", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderWithProviders(<ExecutionEnginePicker value="auto" codexAvailable codebuddyAvailable onChange={onChange} />);
  await user.click(screen.getByRole("button", { name: /Execution engine:/ }));
  await user.click(screen.getByRole("menuitem", { name: /CodeBuddy/ }));
  expect(onChange).toHaveBeenCalledWith("codebuddy");
});

it("explains a missing CodeBuddy CLI without starting an unrelated download", async () => {
  const user = userEvent.setup();
  renderWithProviders(<ExecutionEnginePicker value="codebuddy" codexAvailable onChange={vi.fn()}
    codebuddyUnavailableReason="Install CodeBuddy CLI and sign in" />);
  expect(screen.getByRole("button", { name: /CodeBuddy.*unavailable/i })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /CodeBuddy/ }));
  expect(screen.getByRole("menuitem", { name: /CodeBuddy/ })).toHaveAttribute("aria-disabled", "true");
  expect(apiPost).not.toHaveBeenCalled();
});

it("selects a local Antigravity CLI engine and preserves its history badge", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = renderWithProviders(
    <ExecutionEnginePicker
      value="auto"
      codexAvailable
      antigravityAvailable
      onChange={onChange}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Execution engine:/ }));
  await user.click(screen.getByRole("menuitem", { name: /Antigravity CLI/ }));
  expect(onChange).toHaveBeenCalledWith("antigravity");

  rerender(
    <ExecutionEnginePicker
      value="antigravity"
      codexAvailable
      antigravityAvailable
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole("button", {
    name: "Execution engine: Antigravity CLI",
  });
  expect(
    trigger.querySelector('[data-testid="antigravity-logo"]'),
  ).toBeInTheDocument();

  renderWithProviders(<ExecutionEngineBadge engine="antigravity" />);
  expect(screen.getByTitle("Executed by Antigravity CLI")).toBeVisible();
});

it("selects a local DeepSeek Harness (DSH) engine and preserves its history badge", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = renderWithProviders(
    <ExecutionEnginePicker
      value="auto"
      codexAvailable
      dshAvailable
      onChange={onChange}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Execution engine:/ }));
  await user.click(
    screen.getByRole("menuitem", { name: /DeepSeek Harness \(DSH\)/ }),
  );
  expect(onChange).toHaveBeenCalledWith("dsh");

  rerender(
    <ExecutionEnginePicker
      value="dsh"
      codexAvailable
      dshAvailable
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole("button", {
    name: "Execution engine: DeepSeek Harness (DSH)",
  });
  expect(trigger.querySelector('[data-testid="dsh-logo"]')).toBeInTheDocument();

  renderWithProviders(<ExecutionEngineBadge engine="dsh" />);
  expect(screen.getByTitle("Executed by DeepSeek Harness")).toBeVisible();
});

it("shows an update hint inside the engine menu when a ready engine has a newer official release", async () => {
  const user = userEvent.setup();
  vi.mocked(apiGet).mockResolvedValue({
    engines: [
      {
        id: "codex",
        name: "Codex",
        version: "0.162.0",
        license: "Apache-2.0",
        homepage: "https://github.com/openai/codex",
        supported: true,
        download_size: 165_147_932,
        state: "ready",
        source: "installed",
        installed_version: "0.162.0",
        detected_version: "0.162.0",
        latest_version: "0.165.0",
        installed_size: null,
        update_available: true,
        can_uninstall: true,
        job: null,
      },
    ],
  });
  renderWithProviders(
    <ExecutionEnginePicker
      value="codex"
      codexAvailable
      onChange={vi.fn()}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Execution engine: Codex" }),
  );
  expect(
    await screen.findByText(/Update v0\.165\.0 available in HUB Execution Engines/),
  ).toBeVisible();
});

it("selects a custom ACP engine and renders its history badge", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  renderWithProviders(
    <ExecutionEnginePicker
      value="auto"
      codexAvailable
      acpAvailable
      onChange={onChange}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Execution engine: Auto" }),
  );
  await user.click(screen.getByRole("menuitem", { name: /Custom ACP/ }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith("acp");

  renderWithProviders(
    <ExecutionEnginePicker
      value="acp"
      codexAvailable
      acpAvailable
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole("button", {
    name: "Execution engine: Custom ACP",
  });
  expect(trigger.querySelector('[data-testid="acp-logo"]')).toBeInTheDocument();

  renderWithProviders(<ExecutionEngineBadge engine="acp" />);
  expect(screen.getByTitle("Executed by Custom ACP")).toBeVisible();
});

it("defaults the composer menu to primary engines while hiding unconfigured secondary ones", async () => {
  const user = userEvent.setup();
  renderWithProviders(
    <ExecutionEnginePicker
      value="auto"
      onChange={vi.fn()}
      codexAvailable
      codebuddyAvailable
      antigravityAvailable
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Execution engine: Auto" }),
  );
  expect(screen.getAllByRole("menuitem")).toHaveLength(4);
  expect(screen.getByRole("menuitem", { name: /Codex/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /CodeBuddy/ })).toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: /Antigravity CLI/ })).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: /OpenCode/ })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: /DeepSeek Harness/ })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: /Custom ACP/ })).toBeNull();
});
