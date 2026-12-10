import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { queueComposerImageEntry } from "@/core/composer-image-inbox";

import type * as UploadsApiModule from "@/core/uploads/api";
import type * as ComputerApiModule from "@/core/computer/api";

import { ChatInputBox } from "./chat-input-box";
import { dataUrlToFile } from "./chat-input-box/helpers";
import { DesktopShellContext } from "./desktop-shell-context";
import type { GroupTaskStrategy } from "./group-task-strategy";
import type { AgentModeName } from "./mode-selector";


import {
  openAgentSettings,
  openToolsMenu,
  setupChatInputBoxBeforeEach,
  textarea,
  uploadedInfo,
} from "./chat-input-box.test-helpers";

vi.mock("./chat-input-box/helpers", { spy: true });

const uploadFilesMock = vi.fn();
const uploadWithProgressMock = vi.fn();
const captureComputerAppshotMock = vi.hoisted(() => vi.fn());
const modelCatalog = vi.hoisted(() => ({
  current: [] as Array<Record<string, unknown>>,
}));
const capabilityCatalog = vi.hoisted(() => ({
  pluginOptions: [] as Array<{ enabled?: boolean } | undefined>,
  skillOptions: [] as Array<{ enabled?: boolean } | undefined>,
  plugins: [
    {
      id: "seedance",
      name: "Seedance",
      description: "Generate videos",
      enabled: true,
      state: "running",
    },
    {
      id: "disabled-plugin",
      name: "Disabled plugin",
      description: "Hidden",
      enabled: false,
      state: "stopped",
    },
  ],
  skills: [
    {
      name: "video-generate",
      description: "Generate a video from a prompt",
      enabled: true,
      category: "media",
    },
    {
      name: "disabled-skill",
      description: "Hidden",
      enabled: false,
      category: "other",
    },
  ],
}));

// Only the transport is stubbed — ``useAttachmentUploads`` runs for real so the
// progress/gating tests exercise the actual state machine. The hook imports
// from ``./api`` directly, so that module is what has to be mocked; the barrel
// re-exports it.
vi.mock("@/core/uploads/api", async (importOriginal) => {
  const actual = await importOriginal<UploadsApiModule>();
  return {
    ...actual,
    uploadFiles: (...args: unknown[]) => uploadFilesMock(...args),
    uploadFilesWithProgress: (...args: unknown[]) =>
      uploadWithProgressMock(...args),
  };
});

vi.mock("@/core/computer/api", async (importOriginal) => {
  const actual = await importOriginal<ComputerApiModule>();
  return {
    ...actual,
    captureComputerAppshot: captureComputerAppshotMock,
  };
});

vi.mock("@/core/models/hooks", () => ({
  useModels: () => ({
    models: modelCatalog.current,
  }),
}));

vi.mock("@/core/plugins/hooks", () => ({
  usePlugins: (options?: { enabled?: boolean }) => {
    capabilityCatalog.pluginOptions.push(options);
    return {
      plugins: capabilityCatalog.plugins,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    };
  },
}));

vi.mock("@/core/skills/hooks", () => ({
  useSkills: (options?: { enabled?: boolean }) => {
    capabilityCatalog.skillOptions.push(options);
    return {
      skills: capabilityCatalog.skills,
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: vi.fn(),
    };
  },
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    isLoading: false,
    authStatus: { enabled: false, allow_registration: false },
    user: null,
    isAuthenticated: false,
    login: vi.fn(),
    smsLogin: vi.fn(),
    guestLogin: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("./evolution-indicator", () => ({
  EvolutionIndicator: () => null,
}));

vi.mock("./file-activity-indicator", () => ({
  FileActivityIndicator: () => null,
}));

vi.mock("./preview-refresh-indicator", () => ({
  PreviewRefreshIndicator: () => null,
}));


beforeEach(() =>
  setupChatInputBoxBeforeEach({
    modelCatalog,
    uploadFilesMock,
    uploadWithProgressMock,
    captureComputerAppshotMock,
    capabilityCatalog,
  }),
);

it("keeps desktop workspace controls below the editor and preserves their actions", () => {
  const pick = vi.fn();
  renderWithProviders(
    <DesktopShellContext.Provider value={true}>
      <ChatInputBox
        threadId="desktop-context"
        workspaceControl={<button onClick={pick}>Choose workspace</button>}
      />
    </DesktopShellContext.Provider>,
  );
  const composer = screen.getByTestId("chat-composer");
  expect(within(composer).queryByTestId("chat-status-strip")).toBeNull();
  expect(composer.nextElementSibling).toBe(
    screen.getByTestId("chat-status-strip"),
  );
  expect(
    screen.getAllByRole("button", { name: "Choose workspace" }),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Choose workspace" }));
  expect(pick).toHaveBeenCalledOnce();
});
it("resumes an interrupted task directly from the empty composer", () => {
  const resume = vi.fn();
  const submit = vi.fn();
  renderWithProviders(
    <ChatInputBox
      mode="react"
      threadId="resume-test"
      onResume={resume}
      onSubmit={submit}
    />,
  );
  fireEvent.click(screen.getByTestId("chat-resume-button"));
  expect(resume).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
});
it("keeps normal draft submission when a resumable task has typed input", () => {
  renderWithProviders(
    <ChatInputBox
      mode="react"
      threadId="resume-draft"
      defaultValue="new direction"
      onResume={vi.fn()}
    />,
  );
  expect(screen.queryByTestId("chat-resume-button")).toBeNull();
  expect(screen.getByTestId("chat-send-button")).toBeInTheDocument();
});

it("keeps the plus entry visually lightweight when focused", () => {
  renderWithProviders(<ChatInputBox mode="react" threadId="thread-plus" />);

  expect(screen.getByTestId("chat-tools-trigger")).toHaveClass(
    "focus-visible:outline-none",
    // Lightweight, but keyboard focus still needs a visible core ring.
    "focus-visible:ring-2",
    "focus-visible:ring-ring/30",
  );
});

it("keeps an accepted mode suggestion reflected in the status strip", async () => {
  window.localStorage.setItem(
    "echo:modeOverride",
    JSON.stringify({ "/workspace/mode-suggestion": { mode: "develop" } }),
  );
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/agent-modes/detect")) {
        return new Response(
          JSON.stringify({
            recommended_mode: "coder",
            confidence: 0.9,
            reason: "test",
            signals: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ modes: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

  function Harness() {
    const [projectMode, setProjectMode] = useState<AgentModeName>("develop");
    return (
      <ChatInputBox
        mode="code"
        threadId="thread-mode-suggestion"
        workDir="/workspace/mode-suggestion"
        showWorkDirSelector
        projectAgentMode={projectMode}
        onProjectAgentModeChange={setProjectMode}
        modeIntentSuggestion={{ mode: "uxui", label: "Design" }}
        onAcceptModeIntent={async (next) => setProjectMode(next)}
      />
    );
  }

  const user = userEvent.setup();
  renderWithProviders(<Harness />);
  await user.click(screen.getByTestId("mode-intent-accept"));

  await waitFor(() =>
    expect(screen.getByTestId("chat-status-strip")).toHaveTextContent(
      /Design|设计|UX\/UI/,
    ),
  );
  fetchSpy.mockRestore();
});

describe("<ChatInputBox /> cowork materials", () => {
  it("places the automation target picker inside the plus menu", async () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-target-menu"
        automationTarget={{
          kind: "desktop_window",
          source: "computer",
          id: "window-7",
          title: "Project notes",
          app_name: "Notes",
        }}
        onAutomationTargetChange={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("automation-target-trigger")).toBeNull();
    expect(
      screen.getByTestId("automation-target-active-indicator"),
    ).toBeInTheDocument();

    const menu = await openToolsMenu();
    expect(
      within(menu).getByTestId("automation-target-submenu-trigger"),
    ).toHaveTextContent("Window · Project notes");
    expect(within(menu).queryByTestId("chat-add-appshot")).toBeNull();
  });

  it("renders the shared model profile control independently of agent role", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-unified-model-control"
        modelProfileControl
      />,
    );

    expect(screen.getByTestId("coder-engine-trigger")).toBeInTheDocument();
    expect(screen.queryByTestId("model-picker-trigger")).toBeNull();
  });

  it("replaces Inspiration with the response strategy in collaboration", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-response-mode"
        showInspirationToggle
        responseModeControl={
          <div data-testid="response-mode-control">Conversation type</div>
        }
      />,
    );

    const control = screen.getByTestId("response-mode-control");
    expect(control.closest(".composer-footer")).toBeInTheDocument();
    expect(control.closest(".composer-footer__response")).toBeInTheDocument();
    expect(
      screen
        .getByTestId("model-picker-trigger")
        .closest(".composer-footer__model"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("chat-mode-toggle")).toBeNull();
    expect(screen.getByTestId("chat-send-button")).toBeInTheDocument();
  });

  it("uses the same two-mode selector in personal group space", async () => {
    const onStrategyChange = vi.fn();
    const onSubmit = vi.fn();

    function ControlledGroupComposer() {
      const [strategy, setStrategy] = useState<GroupTaskStrategy>("auto");
      return (
        <ChatInputBox
          mode="react"
          threadId="thread-group-strategy"
          isGroupConversation
          showWorkDirSelector
          groupTaskStrategy={strategy}
          onGroupTaskStrategyChange={(next) => {
            onStrategyChange(next);
            setStrategy(next);
          }}
          onSubmit={onSubmit}
        />
      );
    }

    renderWithProviders(<ControlledGroupComposer />);

    expect(
      screen.getByRole("button", { name: "Add content" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.click(screen.getByRole("option", { name: /Design/ }));

    await waitFor(() =>
      expect(onStrategyChange).toHaveBeenLastCalledWith("uxui"),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByTestId("group-task-strategy-chip")).toBeNull();
    expect(screen.queryByTestId("group-task-strategy-indicator")).toBeNull();
    expect(screen.getByRole("button", { name: /^Design/ })).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /^Design/ })).toBeInTheDocument();
  });

  it("offers the same general and design modes with or without a folder", async () => {
    const first = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-personal"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    expect(screen.getByRole("option", { name: /General/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Design/ })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(2);
    first.unmount();

    renderWithProviders(
      <ChatInputBox
        mode="code"
        threadId="thread-group-project"
        workDir="/workspace/project"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    expect(screen.getByRole("option", { name: /General/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Design/ })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("shows the mode selector without a folder inside Design Canvas", () => {
    renderWithProviders(
      <ChatInputBox
        mode="code"
        threadId="thread-embedded-design"
        showModeSelector
        showWorkDirSelector={false}
        projectAgentMode="uxui"
        onProjectAgentModeChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("chat-status-strip")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Design/ })).toBeInTheDocument();
    expect(screen.queryByTestId("workdir-selector")).toBeNull();
  });

  it("keeps project planning separate from the per-turn task strategy", async () => {
    const onProjectCapabilityAction = vi.fn();
    const onStrategyChange = vi.fn();
    const unbound = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-project-plan"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={onStrategyChange}
        onProjectCapabilityAction={onProjectCapabilityAction}
      />,
    );

    let menu = await openToolsMenu();
    fireEvent.click(
      within(menu).getByTestId("group-project-capability-action"),
    );
    expect(onProjectCapabilityAction).toHaveBeenCalledTimes(1);
    expect(onStrategyChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("group-task-strategy-chip")).toBeNull();
    unbound.unmount();

    const onBoundStrategyChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="code"
        threadId="thread-group-bound-project"
        workDir="/workspace/project"
        isGroupConversation
        showWorkDirSelector
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={onBoundStrategyChange}
        projectCapabilityEnabled
        onProjectCapabilityAction={onProjectCapabilityAction}
        responseModeControl={
          <div data-testid="bound-project-response-mode">AI participation</div>
        }
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    fireEvent.click(screen.getByRole("option", { name: /Design/ }));
    menu = await openToolsMenu();
    expect(
      within(menu).getByText("Open project workbench"),
    ).toBeInTheDocument();
    expect(within(menu).queryByText("Create project plan")).toBeNull();
    expect(within(menu).queryByTestId("group-task-strategy-audit")).toBeNull();
    expect(onBoundStrategyChange).toHaveBeenCalledWith("uxui");
    expect(onProjectCapabilityAction).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId("bound-project-response-mode"),
    ).toBeInTheDocument();
  });

  it("keeps personal/project status visible in groups and hides only default permission chrome", async () => {
    const onGroupTaskStrategyChange = vi.fn();
    const group = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-clean-footer"
        isGroupConversation
        groupTaskStrategy="auto"
        onGroupTaskStrategyChange={onGroupTaskStrategyChange}
        showWorkDirSelector
        statusTrailing={<span data-testid="group-roster-inline">avatars</span>}
        permissionMode="default"
      />,
    );

    expect(screen.getByTestId("chat-status-strip")).toBeInTheDocument();
    expect(
      screen
        .getByTestId("chat-status-strip")
        .contains(screen.getByTestId("group-roster-inline")),
    ).toBe(true);
    expect(screen.getByTitle("Personal space")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^General/ }));
    fireEvent.click(screen.getByRole("option", { name: /Design/ }));
    await waitFor(() =>
      expect(onGroupTaskStrategyChange).toHaveBeenCalledWith("uxui"),
    );
    expect(screen.queryByTestId("permission-mode-trigger")).toBeNull();
    group.unmount();

    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-group-risk-warning"
        isGroupConversation
        permissionMode="bypassPermissions"
      />,
    );

    expect(screen.getByTestId("permission-mode-trigger")).toHaveAccessibleName(
      "Permissions: Full access",
    );
  });

  it("keeps the existing private composer controls unchanged", async () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-private-controls"
        showWorkDirSelector
        permissionMode="default"
      />,
    );

    expect(screen.getByTestId("chat-status-strip")).toBeInTheDocument();
    expect(screen.getByTestId("permission-mode-trigger")).toHaveAccessibleName(
      "Permissions: Ask for approval",
    );
    expect(
      screen.getByRole("button", { name: "Insert into input" }),
    ).toBeInTheDocument();

    const menu = await openToolsMenu();
    expect(within(menu).queryByText("Start a task")).toBeNull();
    expect(within(menu).queryByTestId("group-task-strategy-auto")).toBeNull();
  });

  it("returns the selected row id when two endpoints share one wire model", async () => {
    modelCatalog.current = [
      {
        id: "deepseek-v4-flash",
        name: "deepseek-v4-flash",
        model: "deepseek-v4-flash",
        display_name: "DeepSeek primary",
        entry_id: "deepseek-primary",
        selection_id: "selection-deepseek-primary-default",
        reasoning_efforts: ["off", "high"],
        context_window: 256_000,
        context_profile: "default",
        supports_thinking: true,
        supports_vision: false,
        supports_tool_use: true,
      },
      {
        id: "deepseek-v4-flash",
        name: "deepseek-v4-flash",
        model: "deepseek-v4-flash",
        display_name: "DeepSeek backup",
        entry_id: "deepseek-backup",
        selection_id: "selection-deepseek-backup-default",
        reasoning_efforts: ["off", "high", "xhigh"],
        context_window: 128_000,
        context_profile: "default",
        supports_thinking: true,
        supports_vision: true,
        supports_tool_use: false,
      },
    ];
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-duplicate-models"
        modelName="selection-deepseek-primary-default"
        onModelChange={onModelChange}
      />,
    );

    await user.click(screen.getByTestId("model-picker-trigger"));
    const menu = await screen.findByTestId("model-picker-menu");
    await user.click(
      within(menu).getByText("DeepSeek backup").closest("button")!,
    );

    expect(onModelChange).toHaveBeenCalledWith(
      "selection-deepseek-backup-default",
    );
  });

  it("gives the composer a persistent accessible name", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-accessible-name"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    expect(screen.getByTestId("chat-composer-input")).toHaveAttribute(
      "aria-label",
      "Describe what you need — @ to cite a file, / for skills",
    );
  });

  it("keeps the add menu focused on user-facing context and task controls", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="thread-1"
        allowAgentModes
        onDeepResearch={vi.fn()}
      />,
    );

    // Scope the negative assertions to the menu: the composer status strip
    // always renders a permission-mode label ("Default"), so a document-wide
    // queryByText would fail on chrome that has nothing to do with the menu.
    const menu = await openToolsMenu();
    const inMenu = within(menu);

    expect(screen.getByText("Research settings")).toBeInTheDocument();
    expect(screen.getByText("Upload images")).toBeInTheDocument();
    expect(screen.getByText("Project files")).toBeInTheDocument();
    expect(screen.getByText("Commands")).toBeInTheDocument();
    expect(screen.getByText("Plugins")).toBeInTheDocument();
    expect(screen.getByText("Skills")).toBeInTheDocument();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    expect(await screen.findByText("Spec")).toBeInTheDocument();
    expect(screen.getByText("Plan")).toBeInTheDocument();
    expect(screen.getByText("Goal").closest('[role="menuitem"]')).toContainHTML(
      "lucide-target",
    );
    expect(screen.getByText("Milestone")).toBeInTheDocument();
    expect(screen.getByText("Browser")).toBeInTheDocument();
    expect(screen.getByText("Chrome")).toBeInTheDocument();
    expect(screen.queryByText("Add material")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Add image (paste / drag / select)"),
    ).not.toBeInTheDocument();
    expect(inMenu.queryByText("Default")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Web search")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Create PPT")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Create page")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Format table")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Generate image")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Scheduled Task")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Project Files")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Research context")).not.toBeInTheDocument();
    expect(inMenu.queryByText("Web Search Research")).not.toBeInTheDocument();
  });

  it("inserts user-facing plan and goal modes without switching the model mode", async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        allowAgentModes
        onModeChange={onModeChange}
        onDeepResearch={vi.fn()}
      />,
    );

    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Plan"));

    expect(textarea().value).toBe("");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Plan",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveClass(
      "font-bold",
      "text-core",
    );
    expect(onModeChange).not.toHaveBeenCalled();

    fireEvent.change(textarea(), {
      target: { value: "Audit this repo" },
    });
    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Goal"));

    expect(textarea().value).toBe("Audit this repo");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Goal",
    );
    expect(screen.getByTestId("composer-command-prefix")).toContainHTML(
      "lucide-target",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveClass(
      "font-bold",
      "text-core",
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toHaveAttribute(
      "aria-label",
      "Goal mode · click to leave",
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toHaveClass(
      "text-muted-foreground",
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toContainHTML(
      "lucide-target",
    );
    const longTaskIndicator = screen.getByTestId(
      "composer-long-task-indicator",
    );
    const permissionTrigger = screen.getByTestId("permission-mode-trigger");
    expect(longTaskIndicator.closest(".ml-auto")).toBeNull();
    expect(
      permissionTrigger.compareDocumentPosition(longTaskIndicator) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(onModeChange).not.toHaveBeenCalled();
  });

  it("keeps marker-only Codex drafts unsent until the task is written", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={onSubmit}
        onDeepResearch={vi.fn()}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "/mode plan\n" } });

    expect(screen.getByTitle("Send")).toBeDisabled();
    fireEvent.click(screen.getByTitle("Send"));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea().value).toBe("");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Plan",
    );
  });

  it("shows Milestone as a mode and sends through the Project OS command", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-project-mode"
        onSubmit={onSubmit}
      />,
    );

    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Milestone"));

    expect(textarea()).toHaveValue("");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Milestone",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveClass(
      "font-bold",
      "text-core",
    );
    expect(textarea()).toHaveClass("pl-[7.5rem]");
    expect(screen.getByTitle("Send")).toBeDisabled();

    fireEvent.change(textarea(), { target: { value: "Ship the release" } });
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "/project run\nShip the release",
      }),
    );
    expect(screen.getByTestId("composer-long-task-indicator")).toHaveAttribute(
      "aria-label",
      "Milestone mode · click to leave",
    );
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Milestone",
    );
    expect(textarea()).toHaveValue("");

    fireEvent.click(screen.getByTestId("composer-long-task-indicator"));
    expect(screen.queryByTestId("composer-long-task-indicator")).toBeNull();
    expect(screen.queryByTestId("composer-command-prefix")).toBeNull();
  });

  it("suggests Project OS for project-creation drafts", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-project-intent"
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(textarea(), {
      target: { value: "开一个智能床笠项目" },
    });
    expect(screen.getByTestId("project-intent-suggestion")).toBeInTheDocument();

    await user.click(screen.getByTestId("project-intent-accept"));
    expect(screen.queryByTestId("project-intent-suggestion")).toBeNull();
    expect(textarea()).toHaveValue("开一个智能床笠项目");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Milestone",
    );

    fireEvent.click(screen.getByTitle("Send"));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "/project run\n开一个智能床笠项目",
      }),
    );
  });

});
