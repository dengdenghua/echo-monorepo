import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ComposerChannelContext,
  useNewComposerChannel,
} from "@/components/workspace/chat-input-box/composer-channel";
import { AllProviders } from "@/test/harness";
import {
  ASSISTANT_TOGGLE_VOICE_EVENT,
  PENDING_AUTO_VOICE_KEY,
  useEchoLiveCompanion,
} from "./echo-live-companion-controls";

const mocks = vi.hoisted(() => ({
  dictationOptions: null as null | {
    onTranscript: (text: string) => void;
    onUtteranceComplete?: (text: string) => void | Promise<void>;
  },
  voiceSupported: true,
  voiceError: null as string | null,
  voiceDuplex: true,
  voiceStatus: undefined as
    | undefined
    | {
        schema: string;
        neural_tts_available: boolean;
        neural_stt_available: boolean;
        provider: string;
        default_voice: string;
        voices: Array<{ id: string; label: string; language: string }>;
      },
  requestNeuralTranscription: vi.fn(),
  watching: false,
  grabCurrentFrameFile: vi.fn(),
  askWithCurrentFrame: vi.fn(),
  voiceListening: false,
  voiceInterim: "",
  fetchCopilotStatus: vi.fn(),
  sendCopilotSteer: vi.fn(),
  triggerCopilotTakeover: vi.fn(),
  voiceToggle: vi.fn(() => true),
}));

vi.mock("@/core/computer/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/computer/api")>();
  return {
    ...actual,
    fetchComputerCopilotStatus: (...args: unknown[]) => mocks.fetchCopilotStatus(...args),
    sendComputerCopilotSteer: (...args: unknown[]) => mocks.sendCopilotSteer(...args),
    triggerComputerCopilotTakeover: (...args: unknown[]) =>
      mocks.triggerCopilotTakeover(...args),
  };
});

vi.mock("@/core/ambient/use-voice-dictation", () => ({
  useVoiceDictation: (options: typeof mocks.dictationOptions) => {
    mocks.dictationOptions = options;
    return {
      supported: mocks.voiceSupported,
      listening: mocks.voiceListening,
      interimTranscript: mocks.voiceInterim,
      error: mocks.voiceError,
      duplex: mocks.voiceDuplex,
      setDuplex: vi.fn(),
      speaking: false,
      speak: vi.fn(() => true),
      interrupt: vi.fn(),
      toggle: mocks.voiceToggle,
      stop: vi.fn(),
    };
  },
}));

vi.mock("@/core/ambient/use-screen-snapshot", () => ({
  useScreenSnapshot: () => ({
    supported: true,
    capturing: false,
    error: null,
    captureScreen: vi.fn(),
    clearError: vi.fn(),
  }),
  useLiveScreenWatch: () => ({
    supported: true,
    watching: mocks.watching,
    starting: false,
    thumbnailUrl: null,
    changeCount: 0,
    error: null,
    startWatching: vi.fn(),
    stopWatching: vi.fn(),
    grabCurrentFrameFile: mocks.grabCurrentFrameFile,
    askWithCurrentFrame: mocks.askWithCurrentFrame,
    clearError: vi.fn(),
  }),
}));

vi.mock("@/core/assistant/control", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/assistant/control")>();
  return {
    ...actual,
    useAssistantVoiceStatus: () => ({ data: mocks.voiceStatus }),
    requestNeuralTranscription: (...args: unknown[]) =>
      mocks.requestNeuralTranscription(...args),
  };
});

function ChannelWrapper({ children }: { children: ReactNode }) {
  const channel = useNewComposerChannel("thread-1", "session-1");
  return (
    <ComposerChannelContext.Provider value={channel}>
      {children}
    </ComposerChannelContext.Provider>
  );
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AllProviders locale="zh-CN">
      <ChannelWrapper>{children}</ChannelWrapper>
    </AllProviders>
  );
}

describe("useEchoLiveCompanion hands-free send", () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalMediaRecorder = globalThis.MediaRecorder;

  beforeEach(() => {
    window.localStorage.clear();
    mocks.dictationOptions = null;
    mocks.voiceSupported = true;
    mocks.voiceError = null;
    mocks.voiceDuplex = true;
    mocks.voiceStatus = undefined;
    mocks.requestNeuralTranscription.mockReset();
    mocks.watching = false;
    mocks.grabCurrentFrameFile.mockReset();
    mocks.askWithCurrentFrame.mockReset();
    mocks.voiceListening = false;
    mocks.voiceInterim = "";
    mocks.fetchCopilotStatus.mockReset();
    mocks.fetchCopilotStatus.mockResolvedValue({ ok: true, active_run: null, active_count: 0 });
    mocks.sendCopilotSteer.mockReset();
    mocks.triggerCopilotTakeover.mockReset();
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: originalMediaDevices,
    });
    if (originalMediaRecorder) {
      globalThis.MediaRecorder = originalMediaRecorder;
    } else {
      delete (globalThis as { MediaRecorder?: unknown }).MediaRecorder;
    }
  });

  it("sends the live screen frame with the spoken message instead of leaving it in the composer", async () => {
    const frame = new File(["png"], "voice-live-screen.png", { type: "image/png" });
    mocks.watching = true;
    mocks.grabCurrentFrameFile.mockResolvedValue(frame);
    const onVoiceAutoSend = vi.fn();
    const onVoiceTranscript = vi.fn();

    renderHook(
      () =>
        useEchoLiveCompanion({
          isLoading: false,
          onVoiceTranscript,
          onVoiceAutoSend,
        }),
      { wrapper: Wrapper },
    );

    await act(async () => {
      await mocks.dictationOptions?.onUtteranceComplete?.("帮我看下这个报错");
    });

    expect(mocks.grabCurrentFrameFile).toHaveBeenCalledOnce();
    expect(onVoiceAutoSend).toHaveBeenCalledWith({
      text: "帮我看下这个报错",
      images: [frame],
    });
    // The frame must not also be parked in the composer for the next message.
    expect(mocks.askWithCurrentFrame).not.toHaveBeenCalled();
    expect(onVoiceTranscript).not.toHaveBeenCalled();
  });

  it("sends text only when live screen watch is off", async () => {
    const onVoiceAutoSend = vi.fn();

    renderHook(
      () =>
        useEchoLiveCompanion({
          isLoading: false,
          onVoiceTranscript: vi.fn(),
          onVoiceAutoSend,
        }),
      { wrapper: Wrapper },
    );

    await act(async () => {
      await mocks.dictationOptions?.onUtteranceComplete?.("总结今天的邮件");
    });

    expect(mocks.grabCurrentFrameFile).not.toHaveBeenCalled();
    expect(onVoiceAutoSend).toHaveBeenCalledWith({ text: "总结今天的邮件" });
  });

  it("falls back to MediaRecorder + Whisper transcription when browser SpeechRecognition is unavailable and persists neural voice choice", async () => {
    const trackStop = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: trackStop }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      state: "inactive" | "recording" = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["fake-audio"], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }

    globalThis.MediaRecorder = FakeMediaRecorder as unknown as typeof MediaRecorder;

    mocks.voiceSupported = false;
    mocks.voiceDuplex = false;
    mocks.voiceStatus = {
      schema: "echo.assistant_voice.v1",
      neural_tts_available: true,
      neural_stt_available: true,
      provider: "openai-compatible",
      default_voice: "nova",
      voices: [
        { id: "nova", label: "Nova（自然女声）", language: "multi" },
        { id: "onyx", label: "Onyx（低沉男声）", language: "multi" },
      ],
    };
    mocks.requestNeuralTranscription.mockResolvedValue("打开今天的工作简报");

    const onVoiceTranscript = vi.fn();
    const { result } = renderHook(
      () =>
        useEchoLiveCompanion({
          isLoading: false,
          onVoiceTranscript,
        }),
      { wrapper: Wrapper },
    );

    // Persists neural voice selection
    act(() => {
      result.current.selectNeuralVoice("onyx");
    });
    expect(result.current.selectedVoice).toBe("onyx");
    expect(window.localStorage.getItem("echo:assistant-neural-voice:v1")).toBe("onyx");

    // First click starts MediaRecorder fallback
    await act(async () => {
      result.current.toggleVoice();
    });
    await waitFor(() => expect(result.current.neuralRecording).toBe(true));

    // Second click stops recording, cleans tracks, calls Whisper, and injects transcript
    await act(async () => {
      result.current.toggleVoice();
    });
    await waitFor(() => expect(mocks.requestNeuralTranscription).toHaveBeenCalledOnce());
    await waitFor(() => expect(onVoiceTranscript).toHaveBeenCalledWith("打开今天的工作简报"));
    expect(trackStop).toHaveBeenCalledOnce();
  });

  it("routes spoken corrections to the active Computer Co-Pilot run instead of a new chat turn", async () => {
    mocks.voiceListening = true;
    mocks.fetchCopilotStatus.mockResolvedValue({
      ok: true,
      active_count: 1,
      active_run: { run_id: "run-7", goal: "改图表", takeover_requested: false },
    });
    mocks.sendCopilotSteer.mockResolvedValue({ ok: true, accepted: true, run_id: "run-7" });
    mocks.triggerCopilotTakeover.mockResolvedValue({ ok: true, active: true, run_id: "run-7" });
    const onVoiceAutoSend = vi.fn();
    const onVoiceTranscript = vi.fn();

    renderHook(
      () => useEchoLiveCompanion({ isLoading: false, onVoiceTranscript, onVoiceAutoSend }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(mocks.fetchCopilotStatus).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await mocks.dictationOptions?.onUtteranceComplete?.("图例放右边");
    });
    expect(mocks.sendCopilotSteer).toHaveBeenCalledWith("图例放右边", {
      runId: "run-7",
      source: "voice",
    });

    await act(async () => {
      await mocks.dictationOptions?.onUtteranceComplete?.("停下");
    });
    expect(mocks.triggerCopilotTakeover).toHaveBeenCalledWith("live_stop:voice", "run-7");
    expect(onVoiceAutoSend).not.toHaveBeenCalled();
    expect(onVoiceTranscript).not.toHaveBeenCalled();
  });

  it("keeps rejected steering in the composer without starting a chat turn", async () => {
    mocks.voiceListening = true;
    mocks.fetchCopilotStatus.mockResolvedValue({
      ok: true,
      active_count: 1,
      active_run: { run_id: "run-8", goal: "x", takeover_requested: false },
    });
    mocks.sendCopilotSteer.mockResolvedValue({ ok: false, accepted: false, reason: "no_active_run" });
    const onVoiceTranscript = vi.fn();
    const onVoiceAutoSend = vi.fn();

    renderHook(
      () => useEchoLiveCompanion({ isLoading: false, onVoiceTranscript, onVoiceAutoSend }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(mocks.fetchCopilotStatus).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await mocks.dictationOptions?.onUtteranceComplete?.("打开邮件");
    });
    await waitFor(() => expect(onVoiceTranscript).toHaveBeenCalledWith("打开邮件"));
    expect(onVoiceAutoSend).not.toHaveBeenCalled();
  });

  it("triggers immediate takeover on interim stop phrase before end-of-speech", async () => {
    mocks.voiceListening = true;
    mocks.fetchCopilotStatus.mockResolvedValue({
      ok: true,
      active_count: 1,
      active_run: { run_id: "run-9", goal: "导出表格", takeover_requested: false },
    });
    mocks.triggerCopilotTakeover.mockResolvedValue({ ok: true, active: true, run_id: "run-9" });

    const onVoiceTranscript = vi.fn();
    const { rerender } = renderHook(
      () => useEchoLiveCompanion({ isLoading: false, onVoiceTranscript }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(mocks.fetchCopilotStatus).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });

    mocks.voiceInterim = "停下";
    rerender();
    await waitFor(() =>
      expect(mocks.triggerCopilotTakeover).toHaveBeenCalledWith("live_stop:voice", "run-9"),
    );
    await act(async () => {
      await mocks.dictationOptions?.onUtteranceComplete?.("停下。");
    });
    expect(mocks.triggerCopilotTakeover).toHaveBeenCalledTimes(1);
    expect(onVoiceTranscript).not.toHaveBeenCalled();
  });

  it("handles window ASSISTANT_TOGGLE_VOICE_EVENT and PENDING_AUTO_VOICE_KEY seams", async () => {
    mocks.voiceToggle.mockClear();
    window.sessionStorage.setItem(PENDING_AUTO_VOICE_KEY, "1");

    renderHook(
      () => useEchoLiveCompanion({ isLoading: false, onVoiceTranscript: vi.fn() }),
      { wrapper: Wrapper },
    );

    await waitFor(() => expect(mocks.voiceToggle).toHaveBeenCalledTimes(1));
    expect(window.sessionStorage.getItem(PENDING_AUTO_VOICE_KEY)).toBeNull();

    act(() => {
      window.dispatchEvent(new CustomEvent(ASSISTANT_TOGGLE_VOICE_EVENT));
    });
    expect(mocks.voiceToggle).toHaveBeenCalledTimes(2);
  });

  it("auto-falls back to Neural STT recording when browser Web Speech reports a network error", async () => {
    const trackStop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: trackStop }],
        }),
      },
    });
    class FakeMediaRecorder {
      state: "inactive" | "recording" = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      static isTypeSupported() {
        return true;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    globalThis.MediaRecorder = FakeMediaRecorder as unknown as typeof MediaRecorder;

    mocks.voiceSupported = true;
    mocks.voiceListening = false;
    mocks.voiceError = null;
    mocks.voiceStatus = {
      schema: "echo.assistant_voice.v1",
      neural_tts_available: true,
      neural_stt_available: true,
      provider: "gemini",
      default_voice: "nova",
      voices: [{ id: "nova", label: "Nova（自然女声）", language: "multi" }],
    };

    const { result, rerender } = renderHook(
      () => useEchoLiveCompanion({ isLoading: false, onVoiceTranscript: vi.fn() }),
      { wrapper: Wrapper },
    );

    act(() => {
      result.current.toggleVoice();
    });
    mocks.voiceError = result.current.copy.network;
    rerender();

    await waitFor(() => expect(result.current.neuralRecording).toBe(true));
  });
});
