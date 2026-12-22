import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import * as codeBuddyStatus from "@/core/agents/codebuddy-status";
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

  it("replaces a name-only attachment with its openable sources after refresh", async () => {
    const onOpenFile = vi.fn();
    renderWithProviders(<WorkspaceContextMenu
      events={[]}
      userInput={{ attachments: [{ filename: "ledger.csv" }, { filename: "notes.txt" }] }}
      groundingSources={[
        {kind: "doc", title: "ledger.csv", path: "batch-a/ledger.csv"},
        {kind: "doc", title: "ledger.csv", path: "batch-b/ledger.csv"},
      ]}
      onOpenDiff={vi.fn()} onOpenFile={onOpenFile}
    />, {locale: "en-US"});
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", {name: "Environment and sources"}));
    const files = screen.getAllByRole("menuitem", {name: "ledger.csv"});
    expect(files).toHaveLength(2);
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
    await user.click(files[1]);
    expect(onOpenFile).toHaveBeenCalledWith("batch-b/ledger.csv");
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
    events: Parameters<typeof WorkspaceContextMenu>[0]["events"] = [],
    allEvents?: Parameters<typeof WorkspaceContextMenu>[0]["allEvents"],
  ) {
    const onOpenFile = vi.fn();
    const onCompressContext = vi.fn();
    const onOpenAllOutputs = vi.fn();
    renderWithProviders(
      <WorkspaceContextMenu
        workDir={null}
        events={events}
        allEvents={allEvents}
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

  it("keeps a linked WorkBuddy balance in the header and menu when the selected engine is Codex", async () => {
    const credits = vi.spyOn(codeBuddyStatus, "fetchCodeBuddyCredits").mockResolvedValue({
      status: "ready", balance: 12.75, source: "workbuddy_desktop", desktop_account: "Test account",
    });
    try {
      const { user, trigger } = setupStatus({}, { engine: "codex" });
      await waitFor(() => expect(trigger).toHaveTextContent("12.75"));
      await user.click(trigger);
      expect(await within(screen.getByRole("menu")).findByText("12.75")).toBeVisible();
      expect(screen.getByRole("menu")).toHaveTextContent("Test account");
    } finally {
      credits.mockRestore();
    }
  });

  it("shows the distinct folder environment, the context breakdown and compresses in place without duplicating engine or model", async () => {
    const { user, trigger, onCompressContext } = setupStatus();
    await user.click(trigger);
    const menu = screen.getByRole("menu");
    for (const text of [
      "Environment",
      "Local",
      "E:/projects/demo-app",
    ]) {
      expect(menu).toHaveTextContent(text);
    }
    expect(menu).not.toHaveTextContent("OpenCode");
    expect(menu).not.toHaveTextContent("GPT-5.5");
    const disclosure = screen.getByRole("menuitem", { name: /Context has room/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("session-status-context")).toBeNull();
    await user.click(disclosure);
    const context = screen.getByTestId("session-status-context");
    expect(context).toHaveTextContent("20K / 100K tokens");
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
      fireEvent.click(screen.getByRole("menuitem", { name: /High context usage/ }));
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

  it("omits the outputs section when nothing has been produced", async () => {
    const { user, trigger } = setupStatus();
    await user.click(trigger);
    const menu = screen.getByRole("menu");
    expect(menu).not.toHaveTextContent("Outputs");
    expect(menu).not.toHaveTextContent("None");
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
    await user.click(screen.getByRole("menuitem", { name: /Context has room/ }));
    expect(screen.queryByTestId("session-status-compress")).toBeNull();
    expect(screen.getByTestId("session-status-context")).toHaveTextContent(
      "Turn 3/8 · Available after 8 turns",
    );
    expect(onCompressContext).not.toHaveBeenCalled();
  });

  it("surfaces created and updated files from completed file_change events in Outputs", async () => {
    const { user, trigger, onOpenFile } = setupStatus({}, {}, [
      {
        id: "fc-1",
        name: "file_change",
        status: "done",
        startedAt: 1,
        iteration: 0,
        input: {
          changes: [
            { op: "create", path: "E:/tmp/echo-demo-lru/ttl_lru.py" },
            { op: "delete", path: "E:/tmp/echo-demo-lru/removed.py" },
          ],
        },
      },
      {
        id: "dyn-write",
        name: "dynamic__write_text_file",
        status: "done",
        startedAt: 2,
        iteration: 1,
        input: { arguments: { path: "E:/tmp/echo-demo-lru/test_ttl_lru.py" } },
      },
      {
        id: "dyn-append",
        name: "dynamic__append_text_file",
        status: "done",
        startedAt: 3,
        iteration: 2,
        input: { arguments: { path: "E:\\tmp\\echo-demo-lru\\notes.md" } },
      },
    ]);
    await user.click(trigger);
    expect(screen.getByText("Outputs")).toBeInTheDocument();
    const createdItem = screen.getByRole("menuitem", { name: "ttl_lru.py" });
    expect(createdItem).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "test_ttl_lru.py" })).toBeInTheDocument();
    const winItem = screen.getByRole("menuitem", { name: "notes.md" });
    expect(winItem).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "removed.py" })).toBeNull();
    await user.click(winItem);
    expect(onOpenFile).toHaveBeenCalledWith("E:\\tmp\\echo-demo-lru\\notes.md");
  });

  it("uses allEvents when provided so earlier turns stay listed in Outputs", async () => {
    const earlierTurnEvent = {
      id: "turn1-write",
      name: "dynamic__write_text_file",
      status: "done" as const,
      startedAt: 1,
      iteration: 0,
      input: { arguments: { path: "E:\\tmp\\echo-demo-lru\\ttl_lru.py" } },
    };
    const latestTurnEvent = {
      id: "turn2-write",
      name: "dynamic__write_text_file",
      status: "done" as const,
      startedAt: 2,
      iteration: 0,
      input: { arguments: { path: "E:\\tmp\\echo-demo-lru\\bench_ttl_lru.py" } },
    };
    const { user, trigger } = setupStatus(
      {},
      {},
      [latestTurnEvent],
      [earlierTurnEvent, latestTurnEvent],
    );
    await user.click(trigger);
    expect(screen.getByRole("menuitem", { name: "ttl_lru.py" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "bench_ttl_lru.py" })).toBeInTheDocument();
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
    expect(screen.getByRole("menu")).toHaveTextContent("<1% used");
    await user.click(screen.getByRole("menuitem", { name: /Context has room/ }));
    const context = screen.getByTestId("session-status-context");
    expect(context).not.toHaveTextContent("Free space");
    expect(context).not.toHaveTextContent("Messages");
  });

  it("omits redundant environment rows in default local personal space", async () => {
    const { user, trigger } = setupStatus(
      { modelLabel: "codex/gpt-6-astra" },
      { folder: "", engine: "codex", modelLabel: "codex/gpt-6-astra" },
    );
    await user.click(trigger);
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByText("Environment")).toBeNull();
    expect(within(menu).queryByText("Workspace")).toBeNull();
    expect(within(menu).queryByText("Engine")).toBeNull();
    expect(within(menu).queryByText("Model")).toBeNull();
    expect(within(menu).queryByText("gpt-6-astra")).toBeNull();
    expect(within(menu).getByText("Context has room")).toBeInTheDocument();
    expect(within(menu).queryByText("Outputs")).toBeNull();
  });

  it("keeps non-local work location in Environment without duplicating engine or model", async () => {
    const { user, trigger } = setupStatus(
      { modelLabel: "antigravity/gemini-4-neon" },
      {
        workLocation: { kind: "remote", transport: "ssh", label: "Build box" },
        folder: "",
        engine: "antigravity",
        modelLabel: "antigravity/gemini-4-neon",
      },
    );
    await user.click(trigger);
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Environment")).toBeInTheDocument();
    expect(within(menu).getByText("Workspace")).toBeInTheDocument();
    expect(within(menu).getByText("Build box · Personal space")).toBeInTheDocument();
    expect(within(menu).queryByText("Engine")).toBeNull();
    expect(within(menu).queryByText("Model")).toBeNull();
    expect(within(menu).queryByText("gemini-4-neon")).toBeNull();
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
    expect(screen.getByText("Est. 20% used")).toBeInTheDocument();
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
    expect(screen.getByRole("menuitem", { name: /Context has room/ })).toHaveFocus();
    await user.keyboard("{Enter}{ArrowDown}");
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
    width = 1440,
  }: { hasSecondaryPanel?: boolean; width?: number } = {}) {
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-chat-page-layout-root")
        ? new DOMRect(0, 0, width, 900)
        : originalRect.call(this);
    });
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
    measure.mockRestore();
    return {
      user: userEvent.setup(),
      onCompressContext,
      trigger: screen.getByRole("button", { name: "Session status" }),
    };
  }

  it("renders expanded by default as a 268px floating rounded card without a rail header bar", async () => {
    renderDocked();
    const rail = await screen.findByLabelText("Session status", {
      selector: "aside[data-slot='session-status-rail']",
    });
    expect(rail).toHaveStyle({ width: "268px" });
    expect(rail).toHaveAttribute("data-presentation", "floating");
    expect(rail).toHaveClass("absolute", "rounded-2xl");
    expect(rail.querySelector("[data-session-status-rail-header]")).toBeNull();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(within(rail).queryByText("Environment")).toBeNull();
    expect(within(rail).queryByText("Workspace")).toBeNull();
    expect(within(rail).queryByText("gemini-4-neon")).toBeNull();
    expect(within(rail).getByRole("button", { name: /Context/ })).toHaveAttribute("aria-expanded", "false");
    expect(within(rail).queryByText("Outputs")).toBeNull();
    expect(within(rail).queryByText("None")).toBeNull();
    expect(within(rail).getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("reserves right chat clearance only when container width would overlap the floating card", () => {
    expect(computeSessionStatusChatReservePx(1380)).toBe(0);
    expect(computeSessionStatusChatReservePx(1200)).toBe(180);
    expect(computeSessionStatusChatReservePx(815)).toBe(300);
    expect(computeSessionStatusChatReservePx(Number.NaN)).toBe(0);
  });

  it("keeps the rail closed at the annotated width despite a saved open preference", async () => {
    window.localStorage.setItem(SESSION_STATUS_RAIL_STORAGE_KEY, "1");
    const { user, trigger } = renderDocked({ width: 978 });
    expect(screen.queryByRole("complementary", {name: "Session status"})).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    expect(await screen.findByRole("menu", {name: "Session status"})).toBeVisible();
  });

  it("toggles collapse/expand cleanly and compresses inline from the rail", async () => {
    const { user, trigger, onCompressContext } = renderDocked();
    const rail = await screen.findByLabelText("Session status", {
      selector: "aside[data-slot='session-status-rail']",
    });
    await user.click(within(rail).getByRole("button", { name: /Context/ }));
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

  it("deduplicates cross-area and absolute contextArtifacts in Outputs", async () => {
    artifactsState.artifacts = [
      "workspace-output:final:r4_demo.html",
      "workspace-output:output:r4_demo.html",
      "/mnt/user-data/outputs/r4_demo.html",
      "E:/workspaces/t1/output/r4_demo.html",
    ];
    try {
      renderWithProviders(
        <WorkspaceContextMenu
          workDir="E:/workspaces/t1"
          events={[]}
          onOpenDiff={vi.fn()}
          onOpenFile={vi.fn()}
          environment={{
            workLocation: { kind: "local" },
            folder: "E:/workspaces/t1",
            engine: "opencode",
            modelLabel: "GPT-5.5",
          }}
        />,
        { locale: "en-US" },
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "Session status" }));
      expect(screen.getAllByRole("menuitem", { name: "r4_demo.html" })).toHaveLength(1);
    } finally {
      artifactsState.artifacts = [];
    }
  });
});
