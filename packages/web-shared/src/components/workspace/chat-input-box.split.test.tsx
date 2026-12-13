import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import type * as UploadsApiModule from "@/core/uploads/api";
import type * as AssistantControl from "@/core/assistant/control";

import { ChatInputBox } from "./chat-input-box";
import {
  ComposerChannelContext,
  useComposerChannel,
  useNewComposerChannel,
} from "./chat-input-box/composer-channel";
import { WorkspaceWindowFocusContext } from "./embedded-window-bridge";
import {
  ASSISTANT_CAPTURE_SCREEN_EVENT,
  ASSISTANT_TOGGLE_WATCH_EVENT,
  useEchoLiveCompanion,
} from "./realtime/echo-live-companion-controls";

vi.mock("@/core/assistant/control", async (importOriginal) => ({
  ...await importOriginal<typeof AssistantControl>(),
  useAssistantVoiceStatus: () => ({ data: undefined }),
}));

const uploadWithProgressMock = vi.fn();
const uploadFilesMock = vi.fn();

vi.mock("@/core/uploads/api", async (importOriginal) => {
  const actual = await importOriginal<UploadsApiModule>();
  return {
    ...actual,
    uploadFiles: (...args: unknown[]) => uploadFilesMock(...args),
    uploadFilesWithProgress: (...args: unknown[]) =>
      uploadWithProgressMock(...args),
  };
});

vi.mock("@/core/models/hooks", () => ({
  useModels: () => ({ models: [] }),
}));

vi.mock("@/core/plugins/hooks", () => ({
  usePlugins: () => ({
    plugins: [],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/core/skills/hooks", () => ({
  useSkills: () => ({
    skills: [],
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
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

vi.mock("./file-activity-indicator", () => ({
  FileActivityIndicator: () => null,
}));

vi.mock("./preview-refresh-indicator", () => ({
  PreviewRefreshIndicator: () => null,
}));

function textarea(): HTMLTextAreaElement {
  const el = document.querySelector("textarea");
  if (!el) throw new Error("textarea not found");
  return el as HTMLTextAreaElement;
}

function uploadedInfo(file: File) {
  return {
    filename: file.name,
    size: file.size,
    path: `/artifacts/${file.name}`,
    virtual_path: `uploads/${file.name}`,
    artifact_url: `https://example.test/${file.name}`,
    content_type: file.type,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  uploadFilesMock.mockReset();
  uploadWithProgressMock.mockReset();
  uploadWithProgressMock.mockImplementation(
    async (
      _threadId: string,
      files: File[],
      options?: { onProgress?: (p: number) => void },
    ) => {
      options?.onProgress?.(100);
      return { files: files.map(uploadedInfo) };
    },
  );
});

function CaptureControls() {
  const channel = useComposerChannel()!;
  const live = useEchoLiveCompanion({
    isLoading: false,
    onVoiceTranscript: (text) => channel.inject({ text }),
  });
  return (
    <>
      <button onClick={() => void live.liveWatch.askWithCurrentFrame()}>frame</button>
      <button onClick={live.liveWatch.stopWatching}>stop</button>
      <button onClick={live.toggleVoice}>speak</button>
    </>
  );
}

function DesktopChat({ id, focused = true }: { id: string; focused?: boolean }) {
  const channel = useNewComposerChannel(id, "actor");
  return (
    <WorkspaceWindowFocusContext.Provider value={focused}>
      <button onClick={() => channel.commands.dispatchEvent(new Event(ASSISTANT_CAPTURE_SCREEN_EVENT))}>capture</button>
      <button onClick={() => channel.commands.dispatchEvent(new Event(ASSISTANT_TOGGLE_WATCH_EVENT))}>watch</button>
      <ComposerChannelContext.Provider value={channel}>
        <CaptureControls key={channel.key} />
        <ChatInputBox mode="react" threadId={id} />
      </ComposerChannelContext.Provider>
    </WorkspaceWindowFocusContext.Provider>
  );
}

describe("screen capture with two mounted desktop composers", () => {
  const originalDevices = navigator.mediaDevices;
  const track = { stop: vi.fn(), onended: null };
  const stream = { getTracks: () => [track] };
  const getDisplayMedia = vi.fn(async () => stream);
  const encode = vi.fn((callback: BlobCallback) => {
    callback(new Blob(["mock frame"], { type: "image/png" }));
  });
  beforeEach(() => {
    track.stop.mockClear();
    getDisplayMedia.mockClear();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getDisplayMedia },
    });
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(2);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA==");
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(encode);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: originalDevices,
    });
  });

  it.each(["thread-b", "thread-a", "new"])(
    "only uploads to the original window while another window shows %s",
    async (otherId) => {
      const firstId = otherId === "new" ? "new" : "thread-a";
      const chats = (focused: boolean) => (
        <>
          <DesktopChat id={firstId} focused={focused} />
          <DesktopChat id={otherId} focused={!focused} />
        </>
      );
      let grant!: (result: typeof stream) => void;
      getDisplayMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
      const { rerender } = renderWithProviders(chats(true));
      fireEvent.click(screen.getAllByText("capture")[0]!);
      expect(getDisplayMedia).toHaveBeenCalledOnce();
      rerender(chats(false));
      await act(async () => grant(stream));
      expect(track.stop).toHaveBeenCalledOnce();
      expect(uploadWithProgressMock).toHaveBeenCalledExactlyOnceWith(
        firstId, [expect.any(File)], expect.anything(),
      );
      const inputs = screen.getAllByTestId("chat-composer-input");
      expect(inputs[0]).toHaveValue("Please inspect my current screen and help me with:");
      expect(inputs[1]).toHaveValue("");
    },
  );

  it("routes a text-only onboarding prompt to the focused composer without uploading", async () => {
    renderWithProviders(<><DesktopChat id="first" focused={false} /><DesktopChat id="second" /></>);
    await act(async () => {
      window.dispatchEvent(new CustomEvent("echo:inject-composer-images", {
        detail: { text: "Plan my week" },
      }));
    });
    const inputs = screen.getAllByTestId("chat-composer-input");
    expect(inputs[0]).toHaveValue("");
    expect(inputs[1]).toHaveValue("Plan my week");
    expect(uploadWithProgressMock).not.toHaveBeenCalled();
  });

  it("requires a recipient for host images and delivers targeted ones just once", async () => {
    renderWithProviders(<><DesktopChat id="same" focused={false} /><DesktopChat id="same" /></>);
    const images = [new File(["test"], "host.png", { type: "image/png" })];
    const inject = (threadId?: string) => window.dispatchEvent(
      new CustomEvent("echo:inject-composer-images", { detail: { threadId, images } }),
    );
    await act(async () => { inject(); inject("other"); });
    expect(uploadWithProgressMock).not.toHaveBeenCalled();
    await act(async () => { inject("same"); });
    expect(uploadWithProgressMock).toHaveBeenCalledExactlyOnceWith(
      "same", images, expect.anything(),
    );
  });

  it("discards a delayed capture after switching away and back to the same thread", async () => {
    let grant!: (result: typeof stream) => void;
    getDisplayMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const chats = (id: string) => <><DesktopChat id={id} /><DesktopChat id="thread-b" /></>;
    const { rerender } = renderWithProviders(chats("thread-a"));
    fireEvent.click(screen.getAllByText("capture")[0]!);
    rerender(chats("thread-c"));
    rerender(chats("thread-a"));
    await act(async () => grant(stream));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(uploadWithProgressMock).not.toHaveBeenCalled();
  });

  it("attaches a live frame only to the issuing window and cancels pending frames on stop", async () => {
    renderWithProviders(<><DesktopChat id="thread-a" /><DesktopChat id="thread-b" /></>);
    await act(async () => { fireEvent.click(screen.getAllByText("watch")[1]!); });
    await act(async () => { fireEvent.click(screen.getAllByText("frame")[1]!); });
    expect(uploadWithProgressMock).toHaveBeenCalledExactlyOnceWith(
      "thread-b", [expect.any(File)], expect.anything(),
    );
    let finish!: BlobCallback;
    encode.mockImplementationOnce((callback) => { finish = callback; });
    fireEvent.click(screen.getAllByText("frame")[1]!);
    fireEvent.click(screen.getAllByText("stop")[1]!);
    await act(async () => finish(new Blob(["cancelled"])));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(uploadWithProgressMock).toHaveBeenCalledOnce();
  });

  it("keeps voice transcripts and their live frame in the initiating composer", async () => {
    let dictate!: () => void;
    vi.stubGlobal("SpeechRecognition", class {
      onresult?: (event: unknown) => void;
      abort() {}
      start() {
        dictate = () => this.onresult?.({
          resultIndex: 0,
          results: [{ isFinal: true, 0: { transcript: "inspect this" } }],
        });
      }
    });
    renderWithProviders(<><DesktopChat id="thread-a" /><DesktopChat id="thread-b" /></>);
    await act(async () => { fireEvent.click(screen.getAllByText("watch")[0]!); });
    fireEvent.click(screen.getAllByText("speak")[0]!);
    await act(async () => dictate());
    expect(uploadWithProgressMock).toHaveBeenCalledExactlyOnceWith(
      "thread-a", [expect.any(File)], expect.anything(),
    );
    const inputs = screen.getAllByTestId("chat-composer-input");
    expect(inputs[0]).toHaveValue("inspect this");
    expect(inputs[1]).toHaveValue("");
  });
});

describe("<ChatInputBox /> upload on attach", () => {
  /** aria-label is stable; the title explains *why* send is blocked. */
  const sendButton = () => screen.getByLabelText("Send");

  function pasteImage(name = "shot.png") {
    const image = new File(["img"], name, { type: "image/png" });
    fireEvent.paste(textarea(), {
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => image }],
      },
    });
    return image;
  }

  /** A transport whose completion and progress the test drives by hand. */
  function deferredTransport() {
    let resolve!: (value: { files: ReturnType<typeof uploadedInfo>[] }) => void;
    let reject!: (err: Error) => void;
    let emit: ((percent: number) => void) | undefined;
    uploadWithProgressMock.mockImplementation(
      (
        _threadId: string,
        _files: File[],
        options?: { onProgress?: (p: number) => void },
      ) => {
        emit = options?.onProgress;
        return new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        });
      },
    );
    return {
      progress: (percent: number) => act(() => emit?.(percent)),
      finish: (files: File[]) =>
        act(async () => resolve({ files: files.map(uploadedInfo) })),
      fail: async (message: string) => {
        await act(async () => {
          reject(new Error(message));
        });
      },
    };
  }

  it("starts uploading as soon as an image is attached", async () => {
    renderWithProviders(<ChatInputBox mode="react" threadId="thread-1" />);
    const image = pasteImage();

    await waitFor(() =>
      expect(uploadWithProgressMock).toHaveBeenCalledTimes(1),
    );
    expect(uploadWithProgressMock.mock.calls[0][0]).toBe("thread-1");
    expect(uploadWithProgressMock.mock.calls[0][1]).toEqual([image]);
  });

  it("shows byte progress on the chip while the upload runs", async () => {
    const transport = deferredTransport();
    renderWithProviders(<ChatInputBox mode="react" threadId="thread-1" />);
    pasteImage();

    await waitFor(() => expect(uploadWithProgressMock).toHaveBeenCalled());
    transport.progress(42);

    const bar = await screen.findByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    expect(bar).toHaveAttribute("data-upload-status", "uploading");
    expect(screen.getByText("42%")).toBeInTheDocument();
  });

  it("blocks send until the progress bar completes", async () => {
    const transport = deferredTransport();
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="thread-1" onSubmit={onSubmit} />,
    );
    const image = pasteImage();

    await waitFor(() => expect(uploadWithProgressMock).toHaveBeenCalled());
    transport.progress(70);
    expect(sendButton()).toBeDisabled();
    // A disabled button that says nothing looks broken.
    expect(sendButton()).toHaveAttribute(
      "title",
      "Waiting for attachments to finish uploading",
    );
    fireEvent.click(sendButton());
    expect(onSubmit).not.toHaveBeenCalled();

    await transport.finish([image]);
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("carries the server-side upload info into the sent message", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(
      <ChatInputBox mode="react" threadId="thread-1" onSubmit={onSubmit} />,
    );
    const image = pasteImage("into-chat.png");

    await waitFor(() => expect(sendButton()).toBeEnabled());
    fireEvent.click(sendButton());

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          images: [image],
          uploaded: [uploadedInfo(image)],
        }),
      ),
    );
  });

  it("marks a failed attachment and keeps send blocked", async () => {
    const transport = deferredTransport();
    renderWithProviders(<ChatInputBox mode="react" threadId="thread-1" />);
    const image = pasteImage("broken.png");

    await waitFor(() => expect(uploadWithProgressMock).toHaveBeenCalled());
    await transport.fail("disk full");

    const bar = await screen.findByRole("progressbar");
    expect(bar).toHaveAttribute("data-upload-status", "error");
    expect(sendButton()).toBeDisabled();
    expect(screen.getByLabelText("Retry upload")).toBeInTheDocument();
    expect(bar).toHaveAttribute("aria-label", "Upload failed");
    expect(screen.getByTestId("chat-send-button")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    expect(
      screen.getByTestId("chat-send-button").querySelector(".animate-spin"),
    ).toBeNull();
    expect(image.name).toBe("broken.png");
  });

  it("retries a failed upload from the chip", async () => {
    const transport = deferredTransport();
    renderWithProviders(<ChatInputBox mode="react" threadId="thread-1" />);
    const image = pasteImage("retry-me.png");

    await waitFor(() => expect(uploadWithProgressMock).toHaveBeenCalled());
    await transport.fail("network down");
    const retry = await screen.findByLabelText("Retry upload");
    expect(image.name).toBe("retry-me.png");

    uploadWithProgressMock.mockResolvedValue({ files: [uploadedInfo(image)] });
    fireEvent.click(retry);

    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(uploadWithProgressMock).toHaveBeenCalledTimes(2);
  });

  it("stops tracking an attachment that is removed mid-upload", async () => {
    deferredTransport();
    // Own thread id: the composer persists drafts per thread, and a leaked
    // draft from another test would keep Send enabled for the wrong reason.
    renderWithProviders(<ChatInputBox mode="react" threadId="thread-remove" />);
    pasteImage("discarded.png");

    await waitFor(() => expect(uploadWithProgressMock).toHaveBeenCalled());
    fireEvent.click(screen.getByTitle("Remove"));

    // Removing the chip must also clear its upload, or an abandoned transfer
    // would keep the send button disabled forever.
    await waitFor(() => expect(sendButton()).toBeDisabled());
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});

it("keeps global permission selection distinct from an active task", () => {
  const { rerender } = renderWithProviders(
    <ChatInputBox status="streaming" permissionMode="bypassPermissions" />,
  );
  expect(screen.getByTestId("permission-mode-trigger")).toHaveAccessibleName(
    "Next task permissions: Full access",
  );
  rerender(<ChatInputBox status="ready" permissionMode="bypassPermissions" />);
  expect(screen.getByTestId("permission-mode-trigger")).toHaveAccessibleName(
    "Permissions: Full access",
  );
});
