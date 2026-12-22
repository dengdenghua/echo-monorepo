import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import type * as UploadsApiModule from "@/core/uploads/api";
import type * as ComputerApiModule from "@/core/computer/api";

import { ChatInputBox } from "./chat-input-box";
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

describe("<ChatInputBox /> cowork materials", () => {
  it("opens the comparison tool on demand only for a personal thread and closes on switch", async () => {
    const fetchStub = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ thread_id: "draft-one", exists: false })),
    );
    vi.stubGlobal("fetch", fetchStub);
    try {
      const view = renderWithProviders(
        <ChatInputBox mode="react" threadId="draft-one" draftStorageKey="__new__" />,
      );
      await openToolsMenu();
      expect(fetchStub).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId("chat-compare-files"));
      await screen.findByTestId("file-comparison-dialog");
      await waitFor(() => expect(screen.getByTestId("comparison-upload")).toBeEnabled());
      expect(fetchStub).toHaveBeenCalledTimes(1);
      expect(fetchStub.mock.calls[0]?.[0]).toContain("/threads/draft-one/exists");
      view.rerender(<ChatInputBox mode="react" threadId="other" isGroupConversation />);
      expect(screen.queryByTestId("file-comparison-dialog")).not.toBeInTheDocument();
      await openToolsMenu();
      expect(screen.queryByTestId("chat-compare-files")).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lazily exposes plugins and skills as removable colored references", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-capability-menu"
        onSubmit={onSubmit}
      />,
    );

    expect(capabilityCatalog.pluginOptions.at(-1)).toEqual({ enabled: false });
    expect(capabilityCatalog.skillOptions.at(-1)).toEqual({ enabled: false });

    await openToolsMenu();
    expect(capabilityCatalog.pluginOptions.at(-1)).toEqual({ enabled: true });
    expect(capabilityCatalog.skillOptions.at(-1)).toEqual({ enabled: true });
    await user.hover(screen.getByTestId("chat-plugins-submenu"));
    fireEvent.click(await screen.findByText("Seedance"));

    expect(
      screen.getByTestId("composer-capability-plugin-seedance"),
    ).toHaveClass("text-core");
    expect(screen.getByTitle("Send")).toBeDisabled();

    fireEvent.change(textarea(), { target: { value: "Create launch clip" } });
    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-skills-submenu"));
    const search = await screen.findByTestId("chat-skill-search");
    fireEvent.change(search, { target: { value: "video" } });
    expect(screen.queryByText("disabled-skill")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText("video-generate"));

    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Browser"));
    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Chrome"));
    expect(
      screen.getByTestId("composer-capability-surface-chrome"),
    ).toHaveTextContent("Chrome");
    expect(
      screen.queryByTestId("composer-capability-surface-browser"),
    ).not.toBeInTheDocument();
    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Browser"));
    await openToolsMenu();
    await user.hover(screen.getByTestId("chat-commands-submenu"));
    fireEvent.click(await screen.findByText("Goal"));

    expect(
      screen.getByTestId("composer-capability-skill-video-generate"),
    ).toHaveClass("text-core");
    expect(
      screen.getByTestId("composer-capability-surface-browser"),
    ).toHaveClass("text-core");
    expect(screen.getByTestId("composer-command-prefix")).toHaveTextContent(
      "Goal",
    );

    fireEvent.click(screen.getByTitle("Send"));
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "/mode goal\n@plugin:seedance @skill:video-generate @Browser\nCreate launch clip",
      }),
    );
  });

  it("removes an empty highlighted command with Backspace", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        defaultValue={"/mode goal\n"}
      />,
    );

    fireEvent.keyDown(screen.getByTestId("chat-composer-input"), {
      key: "Backspace",
      isComposing: true,
    });
    expect(screen.getByTestId("composer-command-prefix")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByTestId("chat-composer-input"), {
      key: "Backspace",
    });

    expect(
      screen.queryByTestId("composer-command-prefix"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("chat-composer-input")).toHaveValue("");
  });

  it("sends default execution mode through the normal message path", async () => {
    const onSubmit = vi.fn();
    const onDeepResearch = vi.fn().mockResolvedValue(true);
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={onSubmit}
        onDeepResearch={onDeepResearch}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "Run the agent" } });
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ text: "Run the agent" }),
    );
    expect(onDeepResearch).not.toHaveBeenCalled();
  });

  it("sends vague tasks through so the model can decide whether to clarify", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="thread-1" onSubmit={onSubmit} />,
    );

    fireEvent.change(textarea(), {
      target: { value: "Research a promising niche market" },
    });
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "Research a promising niche market",
      }),
    );
    expect(textarea().value).toBe("");
  });

  it("suppresses duplicate submissions before the parent status updates", () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="thread-1" onSubmit={onSubmit} />,
    );

    fireEvent.change(textarea(), { target: { value: "Run once" } });
    const send = screen.getByTitle("Send");
    fireEvent.click(send);
    fireEvent.click(send);

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("allows sending a pasted image without typed text", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="thread-1" onSubmit={onSubmit} />,
    );

    const image = new File(["img"], "screen.png", { type: "image/png" });
    fireEvent.paste(textarea(), {
      clipboardData: {
        items: [
          {
            kind: "file",
            type: "image/png",
            getAsFile: () => image,
          },
        ],
      },
    });

    // Send stays blocked until the attachment finishes uploading.
    await waitFor(() => expect(screen.getByTitle("Send")).toBeEnabled());
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "",
        images: [image],
        uploaded: [uploadedInfo(image)],
      }),
    );
  });

  it("adds clicked workspace files to the composer and sends them as turn context", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        workDir="/repo/echo"
        onSubmit={onSubmit}
      />,
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:open-file", {
          detail: {
            threadId: "thread-1",
            path: "src/app.tsx",
            workDir: "/repo/echo",
          },
        }),
      );
    });

    expect(await screen.findByText("app.tsx")).toBeInTheDocument();
    expect(screen.getByTitle("Send")).toBeEnabled();
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: expect.stringContaining("path=src/app.tsx workspace=/repo/echo"),
      }),
    );
  });

  it("sends selected local files through the normal attachment path", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="thread-1" onSubmit={onSubmit} />,
    );

    const file = new File(["brief"], "brief.md", { type: "text/markdown" });
    const contextInput = screen.getByTestId(
      "chat-device-file-input",
    ) as HTMLInputElement;
    fireEvent.change(contextInput, {
      target: { files: [file] },
    });

    expect(await screen.findByText("brief.md")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTitle("Send")).toBeEnabled());
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: expect.stringContaining("upload=brief.md"),
        files: [file],
        uploaded: [uploadedInfo(file)],
      }),
    );
  });

  it("treats legacy deep Agent state as a normal message until research settings open", async () => {
    const onSubmit = vi.fn();
    const onDeepResearch = vi.fn().mockResolvedValue(true);
    renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="thread-1"
        onSubmit={onSubmit}
        onDeepResearch={onDeepResearch}
      />,
    );

    fireEvent.change(textarea(), {
      target: { value: "Continue in agent mode" },
    });
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        text: "Continue in agent mode",
      }),
    );
    expect(onDeepResearch).not.toHaveBeenCalled();
  });

  it("prefills the composer and switches to cowork from a thinking plan event", async () => {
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

    window.dispatchEvent(
      new CustomEvent("echo:start-deep-research", {
        detail: { threadId: "other-thread", topic: "wrong topic" },
      }),
    );
    expect(textarea().value).toBe("");

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("echo:start-deep-research", {
          detail: { threadId: "thread-1", topic: "NAS market research" },
        }),
      );
    });

    await waitFor(() => {
      expect(textarea().value).toBe("NAS market research");
    });
    expect(onModeChange).toHaveBeenCalledWith("deep");
  });

  it("keeps permissions separate from conversation mode", async () => {
    const onModeChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onModeChange={onModeChange}
        showInspirationToggle
        showWorkDirSelector
        onDeepResearch={vi.fn()}
      />,
    );

    window.dispatchEvent(
      new CustomEvent("echo:start-deep-research", {
        detail: { threadId: "thread-1", topic: "NAS market research" },
      }),
    );

    await waitFor(() => {
      expect(textarea().value).toBe("NAS market research");
    });
    expect(onModeChange).not.toHaveBeenCalled();

    expect(screen.queryByText("Swarm")).toBeNull();
    expect(screen.queryByText("Add Research Material")).toBeNull();
    expect(screen.queryByTestId("reasoning-mode-trigger")).toBeNull();

    expect(screen.queryByTestId("chat-mode-toggle")).toBeNull();
    const executionMode = screen.getByRole("button", {
      name: /Ask for approval/,
    });
    fireEvent.pointerDown(executionMode, { button: 0, ctrlKey: false });
    fireEvent.click(executionMode);

    await screen.findByTestId("permission-mode-option-default");
    expect(screen.queryByTestId("execution-mode-option-discussion")).toBeNull();
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(4);
    expect(onModeChange).not.toHaveBeenCalled();
  });

  it("shows permissions independently of a legacy chat mode", async () => {
    renderWithProviders(
      <ChatInputBox
        mode="chat"
        threadId="thread-1"
        showInspirationToggle
        showWorkDirSelector
        onModeChange={vi.fn()}
      />,
    );
    const trigger = screen.getByTestId("permission-mode-trigger");
    expect(trigger).toHaveTextContent("Ask for approval");
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    expect(
      await screen.findByTestId("permission-mode-option-default"),
    ).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByTestId("execution-mode-option-discussion")).toBeNull();
  });

  it("lets users select the reasoning effort", async () => {
    modelCatalog.current = modelCatalog.current.map((model) => ({
      ...model,
      reasoning_efforts: ["medium", "high", "xhigh"],
    }));
    const onReasoningEffortChange = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        modelName="test-model"
        reasoningEffort="medium"
        onReasoningEffortChange={onReasoningEffortChange}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Select Model" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    expect(
      await screen.findByRole("radiogroup", { name: "Reasoning effort" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Ultra" }));

    expect(onReasoningEffortChange).toHaveBeenCalledWith("xhigh");
  });

  it("shows the Claude-style context ring on the workspace status row", async () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-context-window"
        workDir="D:/pod-App"
        contextTokens={500}
        maxContextTokens={1_000_000}
        contextSegments={[
          { label: "Messages", tokens: 400, color: "bg-primary" },
          { label: "MCP tools", tokens: 60, color: "bg-chart-4" },
          { label: "Skills", tokens: 40, color: "bg-chart-2" },
        ]}
      />,
    );

    const strip = screen.getByTestId("chat-status-strip");
    const trigger = screen.getByTestId("chat-context-window-trigger");
    expect(strip).toContainElement(trigger);
    expect(trigger).toHaveAttribute(
      "aria-label",
      expect.stringMatching(/Context usage: 500 \/ 1M \(<1%\)/),
    );
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    expect(await screen.findByText("Messages")).toBeInTheDocument();
    expect(screen.getByText("MCP tools")).toBeInTheDocument();
    expect(screen.getByText("Skills")).toBeInTheDocument();
    expect(await screen.findByText(/Free space/i)).toBeInTheDocument();
  });

  it("submits only enabled URL/text materials", async () => {
    const onDeepResearch = vi.fn().mockResolvedValue(true);
    renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="thread-1"
        allowAgentModes
        onDeepResearch={onDeepResearch}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "Research NAS market" } });
    await openAgentSettings();
    fireEvent.change(
      screen.getByPlaceholderText("https://example.com, https://..."),
      {
        target: { value: "https://www.synology.com/" },
      },
    );
    fireEvent.change(screen.getByPlaceholderText("Material Note"), {
      target: { value: "official site" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^URL$/i }));

    fireEvent.change(screen.getByPlaceholderText("Text Title"), {
      target: { value: "Internal notes" },
    });
    fireEvent.change(screen.getByPlaceholderText("Paste text material"), {
      target: { value: "Users care about backup." },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Text$/i }));
    fireEvent.change(
      screen.getByPlaceholderText("https://example.com, https://..."),
      {
        target: { value: "https://old-thread.example/research" },
      },
    );
    fireEvent.change(screen.getByPlaceholderText("Text Title"), {
      target: { value: "old thread title" },
    });
    fireEvent.change(screen.getByPlaceholderText("Paste text material"), {
      target: { value: "unsaved old thread material" },
    });
    fireEvent.change(screen.getByPlaceholderText("Material Note"), {
      target: { value: "old thread note" },
    });

    fireEvent.click(screen.getAllByTitle("Toggle Material")[0]);
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() => expect(onDeepResearch).toHaveBeenCalledTimes(1));
    // Sending clears the optimistic draft asynchronously. Wait for that
    // contract before unmounting so the following test cannot observe a late
    // state write when the full suite is under load.
    await waitFor(() => expect(textarea().value).toBe(""));
    const [, options] = onDeepResearch.mock.calls[0];
    expect(options.materials).toEqual([
      expect.objectContaining({
        kind: "text",
        title: "Internal notes",
        text: "Users care about backup.",
      }),
    ]);
  });

  it("uploads files and submits them as file materials", async () => {
    uploadFilesMock.mockResolvedValue({
      success: true,
      message: "ok",
      files: [
        {
          filename: "brief.md",
          path: "F:/uploads/thread-1/brief.md",
          virtual_path: "/uploads/brief.md",
          artifact_url: "/api/artifacts/brief.md",
          size: 123,
          modified: 1,
          extension: ".md",
        },
      ],
    });
    const onDeepResearch = vi.fn().mockResolvedValue(true);
    renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="thread-1"
        allowAgentModes
        onDeepResearch={onDeepResearch}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "Research NAS market" } });
    await openAgentSettings();
    const fileInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [new File(["hello"], "brief.md", { type: "text/markdown" })],
      },
    });

    await screen.findByText("brief.md");
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() => expect(onDeepResearch).toHaveBeenCalledTimes(1));
    const [, options] = onDeepResearch.mock.calls[0];
    expect(uploadFilesMock).toHaveBeenCalledWith("thread-1", [
      expect.objectContaining({ name: "brief.md" }),
    ]);
    expect(options.materials).toEqual([
      expect.objectContaining({
        kind: "file",
        title: "brief.md",
        path: "F:/uploads/thread-1/brief.md",
      }),
    ]);
  });

  it("ignores an old research upload when the same filename is added in a new thread", async () => {
    const uploadResult = (owner: string) => ({
      success: true,
      message: owner,
      files: [
        {
          filename: "same.md",
          path: `/${owner}/same.md`,
          virtual_path: `/uploads/${owner}/same.md`,
          artifact_url: `/api/artifacts/${owner}/same.md`,
          size: 4,
          modified: 1,
          extension: ".md",
        },
      ],
    });
    type UploadResult = ReturnType<typeof uploadResult>;
    let finishOld!: (result: UploadResult) => void;
    let finishNew!: (result: UploadResult) => void;
    uploadFilesMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishNew = resolve;
          }),
      );
    const onDeepResearch = vi.fn().mockResolvedValue(true);
    const renderComposer = (threadId: string) => (
      <ChatInputBox
        mode="deep"
        threadId={threadId}
        allowAgentModes
        onDeepResearch={onDeepResearch}
      />
    );
    const { rerender } = renderWithProviders(
      renderComposer("research-thread-a"),
    );

    await openAgentSettings();
    const materialInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(materialInput, {
      target: {
        files: [new File(["same"], "same.md", { type: "text/markdown" })],
      },
    });
    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(1));

    rerender(renderComposer("research-thread-b"));
    await openAgentSettings();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Add files$/i }),
      ).toBeEnabled(),
    );
    const newMaterialInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(newMaterialInput, {
      target: {
        files: [new File(["same"], "same.md", { type: "text/markdown" })],
      },
    });
    await waitFor(() => expect(uploadFilesMock).toHaveBeenCalledTimes(2));

    await act(async () => {
      finishOld(uploadResult("old-thread"));
      await Promise.resolve();
    });
    expect(screen.queryByText("same.md")).toBeNull();
    expect(screen.getByRole("button", { name: /^Add files$/i })).toBeDisabled();

    await act(async () => {
      finishNew(uploadResult("new-thread"));
      await Promise.resolve();
    });
    expect(await screen.findByText("same.md")).toBeInTheDocument();

    fireEvent.change(textarea(), { target: { value: "Research new thread" } });
    fireEvent.click(screen.getByTitle("Send"));
    await waitFor(() => expect(onDeepResearch).toHaveBeenCalledTimes(1));
    expect(onDeepResearch.mock.calls[0][1].materials).toEqual([
      expect.objectContaining({ path: "/new-thread/same.md" }),
    ]);
  });

  it("does not expose raw upload errors in the composer", async () => {
    uploadFilesMock.mockRejectedValueOnce(
      new Error("S3 credential token leaked from upstream"),
    );
    renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="thread-1"
        allowAgentModes
        onDeepResearch={vi.fn()}
      />,
    );

    await openAgentSettings();
    const fileInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: {
        files: [new File(["hello"], "brief.md", { type: "text/markdown" })],
      },
    });

    expect(await screen.findByText("Upload failed")).toBeInTheDocument();
    expect(
      screen.queryByText("S3 credential token leaked from upstream"),
    ).not.toBeInTheDocument();
  });

  it("lets the planner choose research roles instead of sending a fixed template", async () => {
    const onDeepResearch = vi.fn().mockResolvedValue(true);
    renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="thread-1"
        allowAgentModes
        onDeepResearch={onDeepResearch}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "Research NAS market" } });
    await openAgentSettings();
    fireEvent.click(screen.getByTitle("Send"));

    await waitFor(() => expect(onDeepResearch).toHaveBeenCalledTimes(1));
    const [, options] = onDeepResearch.mock.calls[0];
    expect(options.roles).toBeUndefined();
    expect(options.maxSubagents).toBeUndefined();
  });
});
