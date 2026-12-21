import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EchoComposerToolbar } from "./echo-composer-toolbar";
import { renderWithProviders } from "@/test/harness";
import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline-types";

const companionMocks = vi.hoisted(() => ({
  toggle: vi.fn(() => true),
  interrupt: vi.fn(),
  stop: vi.fn(),
  speak: vi.fn(() => true),
  setDuplex: vi.fn(),
  captureScreen: vi.fn().mockResolvedValue(null),
  clearError: vi.fn(),
  startWatching: vi.fn().mockResolvedValue(true),
  stopWatching: vi.fn(),
  grabCurrentFrameFile: vi.fn().mockResolvedValue(null),
  askWithCurrentFrame: vi.fn().mockResolvedValue(null),
  listening: false,
  speaking: false,
  watching: false,
  thumbnailUrl: null as string | null,
  interimTranscript: "",
}));

vi.mock("@/core/ambient/use-voice-dictation", () => ({
  useVoiceDictation: () => ({
    supported: true,
    listening: companionMocks.listening,
    interimTranscript: companionMocks.interimTranscript,
    error: null,
    duplex: false,
    setDuplex: companionMocks.setDuplex,
    speaking: companionMocks.speaking,
    speak: companionMocks.speak,
    interrupt: companionMocks.interrupt,
    toggle: companionMocks.toggle,
    stop: companionMocks.stop,
  }),
}));

vi.mock("@/core/ambient/use-screen-snapshot", () => ({
  useScreenSnapshot: () => ({
    supported: true,
    capturing: false,
    error: null,
    captureScreen: companionMocks.captureScreen,
    clearError: companionMocks.clearError,
  }),
  useLiveScreenWatch: () => ({
    supported: true,
    watching: companionMocks.watching,
    starting: false,
    thumbnailUrl: companionMocks.thumbnailUrl,
    changeCount: 0,
    error: null,
    startWatching: companionMocks.startWatching,
    stopWatching: companionMocks.stopWatching,
    grabCurrentFrameFile: companionMocks.grabCurrentFrameFile,
    askWithCurrentFrame: companionMocks.askWithCurrentFrame,
    clearError: companionMocks.clearError,
  }),
}));

vi.mock("@/core/assistant/control", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/assistant/control")>();
  return {
    ...actual,
    useAssistantVoiceStatus: () => ({
      data: {
        schema: "echo.assistant_voice.v1",
        neural_tts_available: true,
        neural_stt_available: true,
        provider: "openai-compatible",
        default_voice: "nova",
        voices: [],
      },
    }),
  };
});

vi.mock("@/core/agents", () => ({
  useAgents: () => ({
    agents: [
      { name: "echo", display_name: "Echo", description: "self", model: "auto", tool_groups: null },
      { name: "eve", display_name: "Eve", description: "首席助理", model: "auto", tool_groups: null },
      { name: "kane", display_name: "Kane", description: "工程搭档", model: "auto", tool_groups: null },
      { name: "zero", display_name: "Zero", description: "学术研究", model: "auto", tool_groups: null },
    ],
    isLoading: false,
  }),
}));

describe("EchoComposerToolbar", () => {
  it("renders nothing when idle so the new-chat composer stays uncluttered", () => {
    const { container } = renderWithProviders(
      <EchoComposerToolbar isLoading={false} events={[]} onInsertMention={vi.fn()} />,
      { locale: "zh-CN" },
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByTestId("echo-quick-mention-bar")).not.toBeInTheDocument();
  });

  it("surfaces live coordination strip while running", () => {
    const onInsertMention = vi.fn();
    const onOpenTeamRoster = vi.fn();
    const runningEvents: LiveToolEvent[] = [
      {
        id: "run-1",
        name: "call_agent_parallel",
        status: "running",
        startedAt: 1000,
        iteration: 1,
        input: {
          specs: [
            { agent_id: "kane", prompt: "分析构建失败" },
            { agent_id: "zero", prompt: "汇总测试基线" },
          ],
        },
      },
    ];

    renderWithProviders(
      <EchoComposerToolbar
        isLoading
        events={runningEvents}
        onInsertMention={onInsertMention}
        onOpenTeamRoster={onOpenTeamRoster}
      />,
      { locale: "zh-CN" },
    );

    const strip = screen.getByTestId("echo-live-coordination-strip");
    expect(strip).toHaveTextContent("小怪兽正在协调 Kane、Zero 并行处理中（2 项）");

    fireEvent.click(screen.getByRole("button", { name: "团队值班表" }));
    expect(onOpenTeamRoster).toHaveBeenCalledTimes(1);
  });

  it("shows active listening strip when voice is listening", () => {
    companionMocks.listening = true;
    companionMocks.interimTranscript = "帮我看下屏幕上的报错";

    renderWithProviders(
      <EchoComposerToolbar isLoading={false} events={[]} onInsertMention={vi.fn()} />,
      { locale: "zh-CN" },
    );

    expect(screen.getByTestId("echo-live-companion-strip")).toHaveTextContent(
      "帮我看下屏幕上的报错",
    );

    companionMocks.listening = false;
    companionMocks.interimTranscript = "";
  });

  it("displays live screen watch strip with neural voice badge and quick frame actions", () => {
    companionMocks.watching = true;
    companionMocks.thumbnailUrl = "data:image/jpeg;base64,thumb";

    renderWithProviders(
      <EchoComposerToolbar isLoading={false} events={[]} onInsertMention={vi.fn()} />,
      { locale: "zh-CN" },
    );

    const strip = screen.getByTestId("echo-live-companion-strip");
    expect(strip).toHaveTextContent("持续看屏伴随已开启");
    expect(strip).toHaveTextContent("神经语音");
    expect(screen.getByAltText("实时看屏缩略图")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "带画面提问" }));
    expect(companionMocks.askWithCurrentFrame).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "停止看屏" }));
    expect(companionMocks.stopWatching).toHaveBeenCalledOnce();

    companionMocks.watching = false;
    companionMocks.thumbnailUrl = null;
  });

  it("suppresses generic thinking when an explicit step plan is shown, while keeping active delegation strips", () => {
    const { container, rerender } = renderWithProviders(
      <EchoComposerToolbar
        isLoading
        suppressGenericThinking
        events={[]}
        onInsertMention={vi.fn()}
      />,
      { locale: "zh-CN" },
    );
    expect(container.firstChild).toBeNull();

    const runningEvents: LiveToolEvent[] = [
      {
        id: "run-2",
        name: "call_agent_parallel",
        status: "running",
        startedAt: 1000,
        iteration: 1,
        input: { specs: [{ agent_id: "kane", prompt: "排查" }] },
      },
    ];
    rerender(
      <EchoComposerToolbar
        isLoading
        suppressGenericThinking
        events={runningEvents}
        onInsertMention={vi.fn()}
      />,
    );
    expect(screen.getByTestId("echo-live-coordination-strip")).toBeInTheDocument();
  });
});
