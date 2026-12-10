import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import { queueComposerImageEntry } from "@/core/composer-image-inbox";

import type * as UploadsApiModule from "@/core/uploads/api";
import type * as ComputerApiModule from "@/core/computer/api";

import { ChatInputBox } from "./chat-input-box";
import { dataUrlToFile } from "./chat-input-box/helpers";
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

describe("composer autofocus around application menus", () => {
  it("keeps keyboard focus in an open menu when the composer loads late", () => {
    const menu = document.createElement("div");
    menu.setAttribute("role", "dialog");
    const pin = document.createElement("button");
    pin.textContent = "Pin app";
    menu.append(pin);
    document.body.append(menu);
    pin.focus();
    try {
      renderWithProviders(
        <ChatInputBox mode="react" threadId="new" autoFocus />,
      );
      expect(pin).toHaveFocus();
    } finally {
      menu.remove();
    }
  });
  it("focuses a new composer when no application menu is active", () => {
    renderWithProviders(<ChatInputBox mode="react" threadId="new" autoFocus />);
    expect(screen.getByTestId("chat-composer-input")).toHaveFocus();
  });
});

describe("<ChatInputBox /> live steering", () => {
  it("keeps text input sendable while a turn is streaming", () => {
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-live"
        status="streaming"
        onSubmit={onSubmit}
        onStop={onStop}
      />,
    );

    const input = screen.getByTestId("chat-composer-input");
    expect(input).not.toBeDisabled();
    fireEvent.change(input, { target: { value: "先暂停修改，核对根因" } });
    fireEvent.click(screen.getByTestId("chat-steer-button"));

    expect(onSubmit).toHaveBeenCalledWith({
      text: "先暂停修改，核对根因",
      images: undefined,
      files: undefined,
    });
  });

  it("disables the stop action while a stop request is pending", () => {
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    const { rerender } = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-live"
        status="streaming"
        onSubmit={onSubmit}
        onStop={onStop}
      />,
    );

    fireEvent.change(screen.getByTestId("chat-composer-input"), {
      target: { value: "do not steer after stop starts" },
    });
    rerender(
      <ChatInputBox
        mode="react"
        threadId="thread-live"
        status="streaming"
        onSubmit={onSubmit}
        onStop={onStop}
        isStopping
      />,
    );
    const steerButton = screen.getByTestId("chat-steer-button");
    expect(steerButton).toBeDisabled();
    expect(steerButton).not.toHaveAttribute("aria-busy");
    fireEvent.click(steerButton);
    expect(onSubmit).not.toHaveBeenCalled();

    const stopButton = screen.getByTitle("Stopping…");
    expect(stopButton).toBeDisabled();
    expect(stopButton).toHaveAttribute("aria-busy", "true");
    fireEvent.click(stopButton);
    expect(onStop).not.toHaveBeenCalled();
  });
});

describe("<ChatInputBox /> connection recovery", () => {
  it("quotes only this conversation while keeping the existing draft unsent", () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="quote-target" onSubmit={onSubmit} />,
    );
    const input = screen.getByTestId("chat-composer-input");
    fireEvent.change(input, { target: { value: "my unfinished reply" } });
    fireEvent(
      window,
      new CustomEvent("echo:quote-message", {
        detail: { threadId: "another", text: "private" },
      }),
    );
    expect(input).toHaveValue("my unfinished reply");
    fireEvent(
      window,
      new CustomEvent("echo:quote-message", {
        detail: { threadId: "quote-target", text: "line one\nline two" },
      }),
    );
    expect(input).toHaveValue("my unfinished reply");
    expect(screen.getByTestId("composer-quote")).toHaveTextContent("line one");
    fireEvent.click(screen.getByTestId("composer-remove-quote"));
    expect(screen.queryByTestId("composer-quote")).toBeNull();
    expect(input).toHaveValue("my unfinished reply");
    fireEvent(
      window,
      new CustomEvent("echo:quote-message", {
        detail: { threadId: "quote-target", text: "line one\nline two" },
      }),
    );
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("chat-send-button"));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "my unfinished reply\n\n> line one\n> line two",
      }),
    );
    expect(screen.queryByTestId("composer-quote")).toBeNull();
  });

  it("shows an actual reconnect immediately while preserving editing", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-disconnected"
        readyForMutations={false}
        connectionPhase="reconnecting"
      />,
    );

    expect(screen.getByTestId("chat-connection-status")).toHaveTextContent(
      "Restoring connection… Your draft is safe.",
    );
    const input = screen.getByTestId("chat-composer-input");
    fireEvent.change(input, { target: { value: "edit while reconnecting" } });
    expect(input).toHaveValue("edit while reconnecting");
    expect(input).not.toBeDisabled();
    expect(screen.getByTestId("chat-send-button")).toBeDisabled();
  });

  it("keeps the draft editable and unsent until the thread is ready", async () => {
    const onSubmit = vi.fn();
    const { rerender } = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-recovering"
        readyForMutations={false}
        connectionPhase="resuming"
        onSubmit={onSubmit}
      />,
    );

    const input = screen.getByTestId("chat-composer-input");
    fireEvent.change(input, { target: { value: "keep this draft" } });

    expect(input).not.toBeDisabled();
    expect(screen.queryByTestId("chat-connection-status")).toBeNull();
    expect(
      await screen.findByTestId("chat-connection-status"),
    ).toHaveTextContent("Syncing conversation… You can keep editing.");
    expect(screen.getByTestId("chat-send-button")).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(input).toHaveValue("keep this draft");

    rerender(
      <ChatInputBox
        mode="react"
        threadId="thread-recovering"
        readyForMutations
        connectionPhase="ready"
        onSubmit={onSubmit}
      />,
    );

    expect(screen.queryByTestId("chat-connection-status")).toBeNull();
    expect(screen.getByTestId("chat-send-button")).toBeEnabled();
    fireEvent.click(screen.getByTestId("chat-send-button"));
    expect(onSubmit).toHaveBeenCalledWith({
      text: "keep this draft",
      images: undefined,
      files: undefined,
    });
    expect(input).toHaveValue("");
  });

  it("keeps the draft when the mutation boundary detects a reconnect race", () => {
    const onSubmit = vi.fn(() => false);
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-reconnect-race"
        readyForMutations
        connectionPhase="ready"
        onSubmit={onSubmit}
      />,
    );

    const input = screen.getByTestId("chat-composer-input");
    fireEvent.change(input, { target: { value: "do not lose this" } });
    fireEvent.click(screen.getByTestId("chat-send-button"));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("do not lose this");
  });

  it("offers a retry after recovery fails without clearing the draft", () => {
    const onRetryConnection = vi.fn();
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-recovery-error"
        readyForMutations={false}
        connectionPhase="recovery_error"
        onRetryConnection={onRetryConnection}
      />,
    );

    const input = screen.getByTestId("chat-composer-input");
    fireEvent.change(input, { target: { value: "still here" } });
    expect(screen.getByTestId("chat-connection-status")).toHaveTextContent(
      "Couldn't restore the connection.",
    );
    fireEvent.click(screen.getByTestId("chat-connection-retry"));

    expect(onRetryConnection).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("still here");
  });

  it("contains synchronous retry failures", () => {
    const onRetryConnection = vi.fn(() => {
      throw new Error("retry failed");
    });
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-recovery-error"
        readyForMutations={false}
        connectionPhase="recovery_error"
        onRetryConnection={onRetryConnection}
      />,
    );

    expect(() =>
      fireEvent.click(screen.getByTestId("chat-connection-retry")),
    ).not.toThrow();
    expect(onRetryConnection).toHaveBeenCalledTimes(1);
  });
});

describe("<ChatInputBox /> thread-scoped composer state", () => {
  it("restores an unsent new-task draft after its provisional ID changes", () => {
    const first = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="provisional-a"
        draftStorageKey="__new__"
      />,
    );
    fireEvent.change(textarea(), { target: { value: "new task draft" } });
    first.unmount();
    const second = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="provisional-b"
        draftStorageKey="__new__"
      />,
    );
    expect(textarea()).toHaveValue("new task draft");
    second.rerender(
      <ChatInputBox mode="react" threadId="existing-conversation" />,
    );
    expect(textarea()).toHaveValue("");
  });

  it("flushes the final keystrokes on pagehide and unmount", () => {
    const { unmount } = renderWithProviders(
      <ChatInputBox mode="react" threadId="draft-fast-exit" />,
    );
    fireEvent.change(textarea(), { target: { value: "before hiding" } });
    fireEvent(window, new Event("pagehide"));
    expect(
      localStorage.getItem("echo:composer-draft:v2:anonymous:draft-fast-exit"),
    ).toContain("before hiding");
    fireEvent.change(textarea(), { target: { value: "before leaving" } });
    unmount();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="draft-fast-exit" />,
    );
    expect(textarea()).toHaveValue("before leaving");
  });

  it("does not resurrect a sent draft on immediate unmount", () => {
    const onSubmit = vi.fn();
    const { unmount } = renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="draft-sent-exit"
        onSubmit={onSubmit}
      />,
    );
    fireEvent.change(textarea(), { target: { value: "send once" } });
    fireEvent(window, new Event("pagehide"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    unmount();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="draft-sent-exit" />,
    );
    expect(textarea()).toHaveValue("");
  });

  it("leaves IME confirmation to the input method", () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="ime-confirm" onSubmit={onSubmit} />,
    );
    fireEvent.change(textarea(), { target: { value: "中文" } });
    fireEvent.keyDown(textarea(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(textarea(), { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea()).toHaveValue("中文");
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("flushes the previous draft before a sub-300ms thread switch", async () => {
    const { rerender } = renderWithProviders(
      <ChatInputBox mode="react" threadId="draft-thread-a" />,
    );

    fireEvent.change(textarea(), {
      target: { value: "unsaved final keystrokes" },
    });
    rerender(<ChatInputBox mode="react" threadId="draft-thread-b" />);
    await waitFor(() => expect(textarea()).toHaveValue(""));

    rerender(<ChatInputBox mode="react" threadId="draft-thread-a" />);
    await waitFor(() =>
      expect(textarea()).toHaveValue("unsaved final keystrokes"),
    );
  });

  it("clears images, files, and research materials when the thread changes", async () => {
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL");
    const { rerender } = renderWithProviders(
      <ChatInputBox
        mode="deep"
        threadId="attachment-thread-a"
        allowAgentModes
        onDeepResearch={vi.fn()}
      />,
    );

    const image = new File(["image"], "thread-a.png", { type: "image/png" });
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
    const contextFile = new File(["notes"], "thread-a.md", {
      type: "text/markdown",
    });
    fireEvent.change(screen.getByTestId("chat-device-file-input"), {
      target: { files: [contextFile] },
    });
    await openAgentSettings();
    fireEvent.change(screen.getByPlaceholderText("Paste text material"), {
      target: { value: "thread A research context" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Text$/i }));

    expect(document.querySelector('img[alt="thread-a.png"]')).toBeTruthy();
    expect(screen.getByText("thread-a.md")).toBeInTheDocument();
    expect(screen.getByText("thread A research context")).toBeInTheDocument();

    rerender(
      <ChatInputBox
        mode="deep"
        threadId="attachment-thread-b"
        allowAgentModes
        onDeepResearch={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('img[alt="thread-a.png"]')).toBeNull();
      expect(screen.queryByText("thread-a.md")).toBeNull();
      expect(screen.queryByText("thread A research context")).toBeNull();
    });
    await openAgentSettings();
    expect(
      screen.getByPlaceholderText("https://example.com, https://..."),
    ).toHaveValue("");
    expect(screen.getByPlaceholderText("Text Title")).toHaveValue("");
    expect(screen.getByPlaceholderText("Paste text material")).toHaveValue("");
    expect(screen.getByPlaceholderText("Material Note")).toHaveValue("");
    expect(revokeObjectURL).toHaveBeenCalled();
    revokeObjectURL.mockRestore();
  });

  it("does not attach an appshot that finishes after switching threads", async () => {
    let finishCapture!: (value: ComputerApiModule.ComputerAppshot) => void;
    captureComputerAppshotMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishCapture = resolve;
        }),
    );
    const { rerender } = renderWithProviders(
      <ChatInputBox mode="react" threadId="appshot-thread-a" />,
    );

    await openToolsMenu();
    fireEvent.click(screen.getByTestId("chat-add-appshot"));
    await waitFor(() =>
      expect(captureComputerAppshotMock).toHaveBeenCalledWith({
        controlSessionId: "thread:appshot-thread-a",
      }),
    );

    rerender(<ChatInputBox mode="react" threadId="appshot-thread-b" />);
    await act(async () => {
      finishCapture({
        schema: "echo.appshot.v1",
        ok: true,
        snapshot_id: "old-snapshot",
        created_at: 1,
        target: {
          kind: "desktop_window",
          source: "computer",
          id: "window-1",
          title: "Old window",
          app_name: "OldApp",
        },
        screenshot: {
          ok: true,
          data_url: "data:image/png;base64,aW1n",
        },
        accessibility: { available: true },
      });
      await Promise.resolve();
    });

    expect(document.querySelector('img[alt^="Appshot-"]')).toBeNull();
    expect(uploadWithProgressMock).not.toHaveBeenCalled();
  });

  it("does not attach a queued image decoded after switching threads", async () => {
    const dataUrl = "data:image/png;base64,cXVldWVkLW9sZC10aHJlYWQ=";
    let finishDecode!: (file: File | null) => void;
    const decodeSpy = vi.mocked(dataUrlToFile).mockImplementationOnce(
      () =>
        new Promise<File | null>((resolve) => {
          finishDecode = resolve;
        }),
    );
    queueComposerImageEntry({
      threadId: "queue-thread-a",
      dataUrl,
      filename: "queued-old-thread.png",
      sourceLabel: "Old browser capture",
    });
    const { rerender } = renderWithProviders(
      <ChatInputBox mode="react" threadId="queue-thread-a" />,
    );
    await waitFor(() =>
      expect(decodeSpy).toHaveBeenCalledWith(dataUrl, "queued-old-thread.png"),
    );

    rerender(<ChatInputBox mode="react" threadId="queue-thread-b" />);
    await act(async () => {
      finishDecode(
        new File(["image"], "queued-old-thread.png", { type: "image/png" }),
      );
      await Promise.resolve();
    });

    expect(
      document.querySelector('img[alt="queued-old-thread.png"]'),
    ).toBeNull();
    expect(uploadWithProgressMock).not.toHaveBeenCalled();
  });
});

describe("<ChatInputBox /> send-failure draft restore", () => {
  function dispatchSendFailed(detail: {
    threadId?: string | null;
    text?: string | null;
    images?: File[] | null;
    sourceLabel?: string | null;
  }) {
    act(() => {
      window.dispatchEvent(new CustomEvent("echo:send-failed", { detail }));
    });
  }

  it("restores the draft when a send fails after optimistic clear", async () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "hello agent" } });
    fireEvent.click(screen.getByTitle("Send"));
    await waitFor(() => expect(textarea().value).toBe(""));

    dispatchSendFailed({ threadId: "thread-1", text: "hello agent" });

    await waitFor(() => expect(textarea().value).toBe("hello agent"));
  });

  it("ignores failures from other threads", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    dispatchSendFailed({ threadId: "thread-other", text: "not mine" });

    expect(textarea().value).toBe("");
  });

  it("does not clobber text the user already retyped", () => {
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    fireEvent.change(textarea(), { target: { value: "new attempt" } });
    dispatchSendFailed({ threadId: "thread-1", text: "old failed text" });

    expect(textarea().value).toBe("new attempt");
  });

  it("restores failed screenshots when the composer had been cleared", async () => {
    const image = new File(["img"], "failed-shot.png", { type: "image/png" });
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    dispatchSendFailed({
      threadId: "thread-1",
      images: [image],
      sourceLabel: "浏览器截图",
    });

    await waitFor(() =>
      expect(
        document.querySelector('img[alt="failed-shot.png"]'),
      ).toBeInTheDocument(),
    );
    expect(screen.getByTitle("Send")).toBeEnabled();
    expect(screen.getByText("浏览器截图")).toBeInTheDocument();
  });

  it("accepts externally injected browser screenshots for the active thread", async () => {
    const image = new File(["img"], "browser-shot.png", { type: "image/png" });
    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:inject-composer-images", {
          detail: {
            threadId: "thread-1",
            images: [image],
            sourceLabel: "浏览器截图",
          },
        }),
      );
    });

    await waitFor(() =>
      expect(
        document.querySelector('img[alt="browser-shot.png"]'),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("浏览器截图")).toBeInTheDocument();
  });

  it("hydrates queued browser screenshots when the composer mounts", async () => {
    const pngDataUrl =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WnR5WQAAAAASUVORK5CYII=";
    queueComposerImageEntry({
      dataUrl: pngDataUrl,
      filename: "queued-browser-shot.png",
      sourceLabel: "浏览器截图",
    });

    renderWithProviders(
      <ChatInputBox
        mode="react"
        threadId="thread-1"
        onSubmit={vi.fn()}
        onDeepResearch={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(
        document.querySelector('img[alt="queued-browser-shot.png"]'),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("浏览器截图")).toBeInTheDocument();
  });
});
