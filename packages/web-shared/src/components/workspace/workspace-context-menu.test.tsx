import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { useGitSummary } from "@/core/workspace/use-git-summary";
import { ChatPageLayout } from "./chat-page-layout";
import {
  computeSessionStatusChatReservePx,
  SESSION_STATUS_RAIL_STORAGE_KEY,
} from "./session-status-rail-slot";
import { WorkspaceContextMenu } from "./workspace-context-menu";
import type {
  SessionContextStatus,
  SessionEnvironment,
} from "./session-status-sections";

const artifactsState = vi.hoisted(() => ({ artifacts: [] as string[] }));

vi.mock("./artifacts/context", () => ({
  useOptionalArtifacts: () => artifactsState,
}));

vi.mock("@/core/workspace/use-git-summary", () => ({
  useGitSummary: vi.fn(() => ({
    summary: { branch: "codex/source-menu", changedFiles: 2, added: 24, removed: 6, untrackedFiles: 0 },
    isLoading: false,
    error: null,
    refresh: vi.fn(),
  })),
}));

function setup(workDir: string | null = "D:/echo-ai") {
  const callbacks = { onOpenDiff: vi.fn(), onOpenFile: vi.fn() };
  renderWithProviders(<>
    <button>Outside</button>
    <WorkspaceContextMenu workDir={workDir} events={[]} {...callbacks}
      userInput={{ uploadedFiles: [1, 2, 3, 4].map(n => ({ filename: `reference-${n}.png`, path: `/uploads/${n}.png` })), attachments: [{ filename: "reference-1.png" }] }}
      groundingSources={[{kind: "doc", title: "Private profile", path: "agents/private/AGENTS.md"}]} />
  </>, { locale: "en-US" });
  return { user: userEvent.setup(), trigger: screen.getByRole("button", { name: "Environment and sources" }), ...callbacks };
}

describe("WorkspaceContextMenu", () => {
  it("starts closed, closes outside and on Escape, and restores trigger focus", async () => {
    localStorage.setItem("echo.workspace-note.expanded", "1");
    const { user, trigger } = setup();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(useGitSummary).toHaveBeenLastCalledWith("D:/echo-ai", { enabled: false });
    await user.click(trigger);
    expect(screen.getByRole("menu")).toHaveAttribute("data-side", "bottom");
    expect(useGitSummary).toHaveBeenLastCalledWith("D:/echo-ai", { enabled: true });
    await user.click(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await user.click(trigger);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    localStorage.removeItem("echo.workspace-note.expanded");
  });

  it("shows all deduplicated sources immediately and after reopening", async () => {
    const { user, trigger, onOpenFile } = setup();
    await user.click(trigger);
    expect(screen.getAllByText("reference-1.png")).toHaveLength(1);
    expect(screen.getByText("reference-4.png")).toBeInTheDocument();
    expect(screen.queryByText("Private profile")).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /View all/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "reference-4.png" }));
    expect(onOpenFile).toHaveBeenCalledWith("/uploads/4.png");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await user.click(trigger);
    expect(screen.getByText("reference-4.png")).toBeInTheDocument();
  });

  it("opens the existing diff view and omits unsupported actions and process status", async () => {
    const { user, trigger, onOpenDiff } = setup();
    await user.click(trigger);
    expect(screen.getByText("codex/source-menu")).toBeInTheDocument();
    expect(screen.getByText("+24")).toBeInTheDocument();
    expect(screen.queryByText(/Pull Request/)).not.toBeInTheDocument();
    expect(screen.queryByText("Process")).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: /Changes/ }));
    expect(onOpenDiff).toHaveBeenCalledOnce();
  });

  it("keeps sources accessible without a code workspace", async () => {
    const { user, trigger } = setup(null);
    await user.click(trigger);
    expect(screen.getByText("Sources")).toBeInTheDocument();
    expect(screen.queryByText("codex/source-menu")).not.toBeInTheDocument();
    expect(screen.queryByText("+24")).not.toBeInTheDocument();
  });
});


it("opens an observed file directly without reopening the retired overview", async () => {
  const onOpenFile = vi.fn();
  renderWithProviders(<WorkspaceContextMenu events={[{
    id: "read", name: "read_file", status: "done", startedAt: 1, iteration: 0,
    input: {path: "docs/research.md"}, output: "Research notes",
  }]} onOpenDiff={vi.fn()} onOpenFile={onOpenFile} />, {locale: "en-US"});
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", {name: "Environment and sources"}));
  await user.click(screen.getByRole("menuitem", {name: "research.md"}));
  expect(onOpenFile).toHaveBeenCalledWith("docs/research.md");
});

describe("WorkspaceContextMenu status sections", () => {
  function setupStatus(
    context: Partial<SessionContextStatus> = {},
    env: Partial<SessionEnvironment> = {},
  ) {
    const onOpenFile = vi.fn();
    const onCompressContext = vi.fn();
    const onOpenAllOutputs = vi.fn();
    renderWithProviders(
      <WorkspaceContextMenu
        workDir={null}
        events={[]}
        onOpenDiff={vi.fn()}
        onOpenFile={onOpenFile}
        onOpenAllOutputs={onOpenAllOutputs}
        environment={{
          workLocation: { kind: "local" },
          folder: "E:/projects/demo-app",
          engine: "opencode",
          modelLabel: "GPT-5.5",
          ...env,
        }}
        context={{
          contextTokens: 20_000,
          maxContextTokens: 100_000,
          contextSegments: [
            { label: "Messages", tokens: 12_000, color: "bg-primary" },
            { label: "System prompt", tokens: 8_000, color: "bg-warning" },
          ],
          isCompressingContext: false,
          onCompressContext,
          modelLabel: "GPT-5.5",
          turnCount: 20,
          measured: true,
          ...context,
        }}
      />,
      { locale: "en-US" },
    );
    return {
      user: userEvent.setup(),
      trigger: screen.getByRole("button", { name: "Session status" }),
      onOpenFile,
      onCompressContext,
      onOpenAllOutputs,
    };
  }

  it("shows the environment, the context breakdown and compresses in place", async () => {
    const { user, trigger, onCompressContext } = setupStatus();
    await user.click(trigger);
    const menu = screen.getByRole("menu");
    for (const text of [
      "Environment",
      "Local",
      "E:/projects/demo-app",
      "OpenCode",
      "GPT-5.5",
    ]) {
      expect(menu).toHaveTextContent(text);
    }
    const context = screen.getByTestId("session-status-context");
    expect(menu).toHaveTextContent("Context20K / 100K (20%)");
    expect(context).toHaveTextContent("System prompt");
    expect(context).toHaveTextContent("Free space");
    expect(context).not.toHaveTextContent("auto-compact");
    await user.click(screen.getByTestId("session-status-compress"));
    expect(onCompressContext).toHaveBeenCalledOnce();
    // Compressing keeps the menu open so its progress stays visible.
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("warns near auto-compaction and counts compression seconds", () => {
    vi.useFakeTimers();
    try {
      setupStatus({
        contextTokens: 80_000,
        contextSegments: [],
        isCompressingContext: true,
      });
      const trigger = screen.getByRole("button", { name: "Session status" });
      fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
      fireEvent.click(trigger);
      const context = screen.getByTestId("session-status-context");
      expect(context).toHaveTextContent(
        "Auto-compacts in about 10K",
      );
      const button = screen.getByTestId("session-status-compress");
      expect(button).toHaveAttribute("data-disabled");
      expect(button).toHaveTextContent("Compressing… 0s");
      act(() => {
        vi.advanceTimersByTime(3_000);
      });
      expect(button).toHaveTextContent("Compressing… 3s");
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists produced files and opens the one chosen", async () => {
    artifactsState.artifacts = [
      "/mnt/user-data/outputs/report.md",
      "/mnt/user-data/outputs/chart.png",
    ];
    try {
      const { user, trigger, onOpenFile } = setupStatus();
      await user.click(trigger);
      expect(screen.getByText("Outputs")).toBeInTheDocument();
      await user.click(screen.getByRole("menuitem", { name: "chart.png" }));
      expect(onOpenFile).toHaveBeenCalledWith(
        "/mnt/user-data/outputs/chart.png",
      );
    } finally {
      artifactsState.artifacts = [];
    }
  });

  it("says so when nothing has been produced", async () => {
    const { user, trigger } = setupStatus();
    await user.click(trigger);
    const menu = screen.getByRole("menu");
    expect(menu).toHaveTextContent("Outputs");
    expect(menu).toHaveTextContent("None");
    expect(menu).not.toHaveTextContent(
      "No files produced in this conversation yet.",
    );
  });
  it("caps the outputs list and links to all of them", async () => {
    artifactsState.artifacts = Array.from(
      { length: 7 },
      (_, index) => `/mnt/user-data/outputs/file-${index + 1}.md`,
    );
    try {
      const { user, trigger, onOpenAllOutputs } = setupStatus();
      await user.click(trigger);
      expect(screen.getByRole("menuitem", { name: "file-5.md" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "file-6.md" })).toBeNull();
      await user.click(screen.getByRole("menuitem", { name: "View all 7" }));
      expect(onOpenAllOutputs).toHaveBeenCalledOnce();
    } finally {
      artifactsState.artifacts = [];
    }
  });

  it("explains why a short thread cannot be compressed yet", async () => {
    const { user, trigger, onCompressContext } = setupStatus({ turnCount: 3 });
    await user.click(trigger);
    const button = screen.getByTestId("session-status-compress");
    expect(button).toHaveAttribute("data-disabled");
    expect(button).toHaveAttribute(
      "title",
      expect.stringContaining("Available after 12 turns"),
    );
    expect(screen.getByTestId("session-status-context")).toHaveTextContent(
      "Turn 3/12 · Available after 12 turns",
    );
    await user.click(button);
    expect(onCompressContext).not.toHaveBeenCalled();
  });

  it("hides redundant legend rows when only one context segment exists", async () => {
    const { user, trigger } = setupStatus({
      contextTokens: 12,
      maxContextTokens: 128_000,
      contextSegments: [
        { label: "Messages", tokens: 12, color: "bg-foreground/65" },
      ],
    });
    await user.click(trigger);
    expect(screen.getByRole("menu")).toHaveTextContent("Context12 / 128K (0%)");
    const context = screen.getByTestId("session-status-context");
    expect(context).not.toHaveTextContent("Free space");
    expect(context).not.toHaveTextContent("Messages");
  });

  it("strips the redundant engine prefix from model names while keeping full title", async () => {
    const { user, trigger } = setupStatus(
      { modelLabel: "antigravity/gemini-4-neon" },
      { engine: "antigravity", modelLabel: "antigravity/gemini-4-neon" },
    );
    await user.click(trigger);
    expect(screen.getByText("gemini-4-neon")).toBeInTheDocument();
    expect(
      screen.getByTitle("antigravity/gemini-4-neon"),
    ).toBeInTheDocument();
  });

  it("copies the workspace folder path without leaving the menu", async () => {
    const { user, trigger } = setupStatus();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Copy path" }));
    expect(writeText).toHaveBeenCalledWith("E:/projects/demo-app");
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("marks an estimated total and hides an empty sources section", async () => {
    const { user, trigger } = setupStatus({ measured: false });
    await user.click(trigger);
    expect(screen.getByText("est.")).toBeInTheDocument();
    expect(screen.queryByText("Sources")).toBeNull();
    expect(screen.queryByText("No sources")).toBeNull();
  });

  it("keeps the status trigger icon-only with usage in its tooltip", async () => {
    setupStatus({ contextTokens: 60_000 });
    const trigger = screen.getByRole("button", { name: "Session status" });
    expect(trigger.textContent).toBe("");
    expect(trigger).not.toHaveAttribute("title");
    await userEvent.setup().hover(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Context · 60K / 100K (60%)");
    expect(trigger.querySelector("svg")).not.toBeNull();
  });
  it("reaches 压缩上下文 with the arrow keys and keeps the menu open", async () => {
    const { user, trigger, onCompressContext } = setupStatus();
    await user.click(trigger);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("session-status-compress")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onCompressContext).toHaveBeenCalledOnce();
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});

describe("WorkspaceContextMenu docked rail inside ChatPageLayout", () => {
  beforeEach(() => {
    window.localStorage.removeItem(SESSION_STATUS_RAIL_STORAGE_KEY);
  });

  afterEach(() => {
    window.localStorage.removeItem(SESSION_STATUS_RAIL_STORAGE_KEY);
  });

  function renderDocked({
    hasSecondaryPanel = false,
  }: { hasSecondaryPanel?: boolean } = {}) {
    const onCompressContext = vi.fn();
    renderWithProviders(
      <ChatPageLayout
        header={
          <WorkspaceContextMenu
            workDir={null}
            events={[]}
            onOpenDiff={vi.fn()}
            onOpenFile={vi.fn()}
            onOpenAllOutputs={vi.fn()}
            environment={{
              workLocation: { kind: "local" },
              folder: "",
              engine: "antigravity",
              modelLabel: "antigravity/gemini-4-neon",
            }}
            context={{
              contextTokens: 12,
              maxContextTokens: 128_000,
              contextSegments: [
                { label: "Messages", tokens: 12, color: "bg-foreground/65" },
              ],
              isCompressingContext: false,
              onCompressContext,
              modelLabel: "antigravity/gemini-4-neon",
              turnCount: 20,
              measured: false,
            }}
          />
        }
        messageList={<div>Messages</div>}
        inputArea={<div>Composer</div>}
        secondaryPanel={hasSecondaryPanel ? <div>Workbench</div> : undefined}
      />,
      { locale: "en-US" },
    );
    return {
      user: userEvent.setup(),
      onCompressContext,
      trigger: screen.getByRole("button", { name: "Session status" }),
    };
  }

  it("renders expanded by default as a 240px floating rounded card without a rail header bar", async () => {
    renderDocked();
    const rail = await screen.findByLabelText("Session status", {
      selector: "aside[data-slot='session-status-rail']",
    });
    expect(rail).toHaveStyle({ width: "240px" });
    expect(rail).toHaveAttribute("data-presentation", "floating");
    expect(rail).toHaveClass("absolute", "rounded-2xl");
    expect(rail.querySelector("[data-session-status-rail-header]")).toBeNull();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(within(rail).getByText("Workspace")).toBeInTheDocument();
    expect(within(rail).getByText("gemini-4-neon")).toBeInTheDocument();
    expect(within(rail).getByText("Outputs")).toBeInTheDocument();
    expect(within(rail).getByText("None")).toBeInTheDocument();
  });

  it("reserves right chat clearance only when container width would overlap the floating card", () => {
    expect(computeSessionStatusChatReservePx(1344)).toBe(0);
    expect(computeSessionStatusChatReservePx(1200)).toBe(124);
    expect(computeSessionStatusChatReservePx(815)).toBe(272);
    expect(computeSessionStatusChatReservePx(Number.NaN)).toBe(0);
  });

  it("toggles collapse/expand cleanly and compresses inline from the rail", async () => {
    const { user, trigger, onCompressContext } = renderDocked();
    const rail = await screen.findByLabelText("Session status", {
      selector: "aside[data-slot='session-status-rail']",
    });
    await user.click(within(rail).getByTestId("session-status-compress"));
    expect(onCompressContext).toHaveBeenCalledOnce();

    await user.click(within(rail).getByRole("button", { name: "Close" }));
    expect(
      screen.queryByLabelText("Session status", {
        selector: "aside[data-slot='session-status-rail']",
      }),
    ).toBeNull();
    expect(
      window.localStorage.getItem(SESSION_STATUS_RAIL_STORAGE_KEY),
    ).toBe("0");

    await user.click(trigger);
    expect(
      await screen.findByLabelText("Session status", {
        selector: "aside[data-slot='session-status-rail']",
      }),
    ).toBeInTheDocument();
    expect(
      window.localStorage.getItem(SESSION_STATUS_RAIL_STORAGE_KEY),
    ).toBe("1");
  });

  it("yields to the floating menu when a right secondary panel is open", async () => {
    const { user, trigger } = renderDocked({ hasSecondaryPanel: true });
    expect(
      screen.queryByLabelText("Session status", {
        selector: "aside[data-slot='session-status-rail']",
      }),
    ).toBeNull();
    await user.click(trigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });
});
