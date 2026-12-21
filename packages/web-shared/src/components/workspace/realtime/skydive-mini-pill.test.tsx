import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { eventBus } from "@/core/events/event-bus";
import { renderWithProviders } from "@/test/harness";

import {
  OPEN_SKYDIVE_MINI_EVENT,
  SkydiveMiniPill,
} from "./skydive-mini-pill";

const mocks = vi.hoisted(() => ({
  voiceStatus: undefined as
    | undefined
    | {
        schema: string;
        neural_tts_available: boolean;
        neural_stt_available: boolean;
        realtime_webrtc_available?: boolean;
        realtime_live_available?: boolean;
        provider: string;
        default_voice: string;
        voices: Array<{ id: string; label: string; language: string }>;
      },
  connect: vi.fn().mockResolvedValue(true),
  disconnect: vi.fn(),
  bargeIn: vi.fn(),
  sendScreenFrame: vi.fn(() => true),
  connected: false,
  speaking: false,
  audioLevel: 0,
  fetchStatus: vi.fn(),
  takeover: vi.fn(),
  clearAnnotations: vi.fn(),
  captureScreen: vi.fn(),
  startWatching: vi.fn(),
  fetchProactiveContext: vi.fn(),
}));

vi.mock("@/core/assistant/control", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/assistant/control")>();
  return {
    ...actual,
    useAssistantVoiceStatus: () => ({ data: mocks.voiceStatus, isLoading: false }),
    fetchProactiveContext: (...args: unknown[]) => mocks.fetchProactiveContext(...args),
  };
});

vi.mock("@/core/ambient/use-realtime-voice-webrtc", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/core/ambient/use-realtime-voice-webrtc")
  >();
  return {
    ...actual,
    useRealtimeVoiceWebRtc: () => ({
      phase: mocks.speaking ? "speaking" : mocks.connected ? "connected" : "idle",
      connected: mocks.connected,
      speaking: mocks.speaking,
      connecting: false,
      error: null,
      liveTranscript: "",
      audioLevel: mocks.audioLevel,
      connect: mocks.connect,
      disconnect: mocks.disconnect,
      bargeIn: mocks.bargeIn,
      sendScreenFrame: mocks.sendScreenFrame,
    }),
  };
});

vi.mock("@/core/ambient/use-screen-snapshot", () => ({
  useLiveScreenWatch: () => ({
    supported: true,
    watching: false,
    changeCount: 0,
    error: null,
    startWatching: mocks.startWatching,
    stopWatching: vi.fn(),
    clearError: vi.fn(),
    grabRealtimeKeyframe: vi.fn(() => null),
  }),
}));

vi.mock("@/core/computer/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/computer/api")>();
  return {
    ...actual,
    captureComputerScreen: (...args: unknown[]) => mocks.captureScreen(...args),
    fetchComputerCopilotStatus: (...args: unknown[]) => mocks.fetchStatus(...args),
    triggerComputerCopilotTakeover: (...args: unknown[]) => mocks.takeover(...args),
    clearComputerAnnotations: (...args: unknown[]) => mocks.clearAnnotations(...args),
  };
});

describe("SkydiveMiniPill", () => {
  beforeEach(() => {
    mocks.connect.mockClear();
    mocks.disconnect.mockClear();
    mocks.bargeIn.mockClear();
    mocks.sendScreenFrame.mockClear();
    mocks.connected = false;
    mocks.speaking = false;
    mocks.audioLevel = 0;
    mocks.startWatching.mockClear();
    mocks.captureScreen.mockReset();
    mocks.captureScreen.mockResolvedValue({
      ok: true,
      data_url: "data:image/jpeg;base64," + "A".repeat(120),
    });
    mocks.fetchStatus.mockReset();
    mocks.fetchStatus.mockResolvedValue({ ok: true, active_run: null, active_count: 0 });
    mocks.takeover.mockReset();
    mocks.clearAnnotations.mockReset();
    mocks.clearAnnotations.mockResolvedValue({ ok: true, cleared: 2, active_count: 0 });
    mocks.fetchProactiveContext.mockReset();
    mocks.fetchProactiveContext.mockResolvedValue({
      schema: "echo.proactive_context.v1",
      paused: false,
      privacy_redacted: false,
      local_only: true,
      active_app: "",
      active_title: "",
      suggestions: [],
      elapsed_ms: 0.4,
    });
    mocks.voiceStatus = {
      schema: "echo.assistant_voice.v1",
      neural_tts_available: true,
      neural_stt_available: true,
      realtime_webrtc_available: false,
      realtime_live_available: true,
      provider: "gemini",
      default_voice: "nova",
      voices: [{ id: "nova", label: "Nova", language: "multi" }],
    };
  });

  it("opens on Alt+V with minimalist Gemini Live capsule and closes on Escape", () => {
    renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });
    expect(screen.queryByTestId("skydive-mini-pill")).toBeNull();

    fireEvent.keyDown(window, { altKey: true, key: "v" });
    expect(screen.getByTestId("skydive-mini-pill")).toBeInTheDocument();
    expect(screen.getByText("Gemini Live")).toBeInTheDocument();
    expect(screen.queryByTestId("skydive-mini-clear-marks-btn")).toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("skydive-mini-pill")).toBeNull();
  });

  it("auto-connects Gemini Live when opened with autoStart", async () => {
    renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });

    act(() => {
      window.dispatchEvent(
        new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, { detail: { autoStart: true } }),
      );
    });
    expect(screen.getByTestId("skydive-mini-pill")).toBeInTheDocument();
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce());
  });

  it("surfaces a 1-step setup button when voice is unconfigured", () => {
    mocks.voiceStatus = {
      schema: "echo.assistant_voice.v1",
      neural_tts_available: false,
      neural_stt_available: false,
      realtime_webrtc_available: false,
      realtime_live_available: false,
      provider: "browser",
      default_voice: "nova",
      voices: [],
    };
    const settingsListener = vi.fn();
    const unsub = eventBus.on("ui:open-settings", settingsListener);

    renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });
    fireEvent.keyDown(window, { altKey: true, key: "v" });
    fireEvent.click(screen.getByTestId("skydive-mini-setup-btn"));

    expect(settingsListener).toHaveBeenCalledOnce();
    expect(settingsListener).toHaveBeenCalledWith({ tab: "models" });
    unsub();
  });

  it("supports instant Co-Pilot STOP takeover and reveals Clear Marks on demand", async () => {
    mocks.fetchStatus.mockResolvedValue({
      ok: true,
      active_count: 1,
      active_run: {
        run_id: "run-99",
        goal: "整理桌面文件",
        guide_only: false,
        iteration: 1,
        uia_fast_steps: 1,
        vision_steps: 0,
        redacted_regions: 0,
        last_intent: "scan",
        queued_steering: 0,
        takeover_requested: false,
      },
    });
    mocks.takeover.mockResolvedValue({ ok: true, active: true, run_id: "run-99" });

    renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });
    fireEvent.keyDown(window, { altKey: true, key: "v" });

    await waitFor(() => expect(screen.getByTestId("skydive-mini-active-run")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("skydive-mini-stop-btn"));
    await waitFor(() =>
      expect(mocks.takeover).toHaveBeenCalledWith("skydive_mini_stop", "run-99"),
    );

    fireEvent.click(screen.getByTestId("skydive-mini-clear-marks-btn"));
    await waitFor(() => expect(mocks.clearAnnotations).toHaveBeenCalledOnce());
  });

  it("uses zero-popup native desktop capture when toggling watch", async () => {
    const sampleUrl = "data:image/jpeg;base64," + "A".repeat(120);
    mocks.captureScreen.mockResolvedValue({ ok: true, data_url: sampleUrl });

    renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });
    fireEvent.keyDown(window, { altKey: true, key: "v" });

    fireEvent.click(screen.getByTestId("skydive-mini-watch-btn"));
    await waitFor(() => expect(mocks.captureScreen).toHaveBeenCalledOnce());
    expect(mocks.sendScreenFrame).toHaveBeenCalledWith(
      sampleUrl,
      expect.objectContaining({ minIntervalMs: 0, force: true }),
    );
    expect(mocks.startWatching).not.toHaveBeenCalled();
    expect(screen.getByText(/原生看屏中/)).toBeInTheDocument();
  });

  it("auto-starts and closes the standalone floating window via Echo Shell IPC", async () => {
    const closeVoicePill = vi.fn().mockResolvedValue({ ok: true, open: false });
    const prevEcho = window.echo;
    window.echo = {
      shell: { closeVoicePill },
    } as unknown as typeof window.echo;
    try {
      renderWithProviders(<SkydiveMiniPill standalone />, {
        initialRoute: "/voice-pill?autoStart=1",
        locale: "zh-CN",
      });
      expect(screen.getByTestId("skydive-mini-pill")).toBeInTheDocument();
      await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce());

      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(closeVoicePill).toHaveBeenCalledOnce());
    } finally {
      if (prevEcho === undefined) delete window.echo;
      else window.echo = prevEcho;
    }
  });

  it("delegates to Echo Shell native floating pill when running inside echo_shell", () => {
    const openVoicePill = vi.fn().mockResolvedValue({ ok: true, open: true });
    const prevEcho = window.echo;
    window.echo = {
      shell: { openVoicePill },
    } as unknown as typeof window.echo;
    try {
      renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });

      act(() => {
        window.dispatchEvent(
          new CustomEvent(OPEN_SKYDIVE_MINI_EVENT, { detail: { autoStart: true } }),
        );
      });
      expect(openVoicePill).toHaveBeenCalledWith({ autoStart: true });
      expect(screen.queryByTestId("skydive-mini-pill")).toBeNull();
    } finally {
      if (prevEcho === undefined) delete window.echo;
      else window.echo = prevEcho;
    }
  });

  it("shows a whisper-quiet proactive context suggestion and dismisses on click", async () => {
    mocks.fetchProactiveContext.mockResolvedValue({
      schema: "echo.proactive_context.v1",
      paused: false,
      privacy_redacted: false,
      local_only: true,
      active_app: "Code.exe",
      active_title: "main.py - Visual Studio Code",
      suggestions: [
        {
          id: "ctx-code",
          category: "code",
          title: "排查当前报错或解释代码",
          prompt: "帮我看下当前屏幕里的报错或代码逻辑",
          confidence: 0.86,
          app_name: "Code.exe",
          local_only: true,
        },
      ],
      elapsed_ms: 0.5,
    });

    renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });
    fireEvent.keyDown(window, { altKey: true, key: "v" });

    const whisper = await screen.findByTestId("skydive-mini-whisper");
    expect(whisper).toHaveTextContent("排查当前报错或解释代码");
    fireEvent.click(screen.getByText("排查当前报错或解释代码"));
    expect(screen.queryByTestId("skydive-mini-whisper")).toBeNull();
  });

  it("drives the living waveform directly from real-time audioLevel", () => {
    mocks.connected = true;
    mocks.audioLevel = 0.65;

    renderWithProviders(<SkydiveMiniPill />, { locale: "zh-CN" });
    fireEvent.keyDown(window, { altKey: true, key: "v" });

    const waveform = screen.getByTestId("skydive-waveform");
    expect(waveform).toHaveAttribute("data-audio-reactive", "true");
    expect(waveform.children).toHaveLength(5);
  });
});
