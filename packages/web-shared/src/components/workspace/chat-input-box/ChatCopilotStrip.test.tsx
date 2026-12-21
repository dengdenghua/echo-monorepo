import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { ChatCopilotStrip } from "./ChatCopilotStrip";

const api = vi.hoisted(() => ({
  fetchComputerCopilotStatus: vi.fn(),
  sendComputerCopilotSteer: vi.fn(),
  triggerComputerCopilotTakeover: vi.fn(),
  clearComputerAnnotations: vi.fn(),
}));

vi.mock("@/core/computer/api", () => api);

interface FakeSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onresult:
    | ((e: {
        resultIndex: number;
        results: Array<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

describe("ChatCopilotStrip", () => {
  let latestRecognition: FakeSpeechRecognition | null = null;

  beforeEach(() => {
    vi.resetAllMocks();
    latestRecognition = null;
    class MockSpeechRecognition implements FakeSpeechRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      onstart = null;
      onend = null;
      onerror = null;
      onresult = null;
      constructor() {
        latestRecognition = this;
      }
      start = vi.fn(() => this.onstart?.());
      stop = vi.fn(() => this.onend?.());
      abort = vi.fn();
    }
    (
      window as unknown as { SpeechRecognition: typeof MockSpeechRecognition }
    ).SpeechRecognition = MockSpeechRecognition;
  });

  afterEach(() => {
    delete (window as unknown as { SpeechRecognition?: unknown })
      .SpeechRecognition;
  });

  test("stays hidden when idle and no desktop surface is selected", () => {
    const { container } = renderWithProviders(
      <ChatCopilotStrip
        activeSurface={null}
        isStreaming={false}
        onSelectSurface={vi.fn()}
        onVoiceDraft={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  test("allows toggling guide/computer mode and dictating voice draft when idle", async () => {
    api.fetchComputerCopilotStatus.mockResolvedValue({
      ok: true,
      active_run: null,
      active_count: 0,
    });
    const onSelectSurface = vi.fn();
    const onVoiceDraft = vi.fn();

    renderWithProviders(
      <ChatCopilotStrip
        activeSurface="guide"
        isStreaming={false}
        onSelectSurface={onSelectSurface}
        onVoiceDraft={onVoiceDraft}
      />,
    );

    expect(screen.getByText(/仅高亮画框与意图/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "同屏共驾" }));
    expect(onSelectSurface).toHaveBeenCalledWith("computer");

    fireEvent.click(screen.getByRole("button", { name: "语音插话" }));
    act(() => {
      latestRecognition?.onresult?.({
        resultIndex: 0,
        results: [
          Object.assign([{ transcript: "帮我打开设置" }], { isFinal: true }),
        ],
      });
    });

    await waitFor(() =>
      expect(onVoiceDraft).toHaveBeenCalledWith("帮我打开设置"),
    );
  });

  test("supports live voice/text steer and immediate takeover during an active streaming run", async () => {
    api.fetchComputerCopilotStatus.mockResolvedValue({
      ok: true,
      active_count: 1,
      active_run: {
        run_id: "run-live",
        goal: "导出财务报表",
        guide_only: false,
        iteration: 1,
        uia_fast_steps: 1,
        vision_steps: 0,
        redacted_regions: 2,
        last_intent: "点击导出",
        queued_steering: 0,
        takeover_requested: false,
      },
    });
    api.sendComputerCopilotSteer.mockResolvedValue({
      ok: true,
      accepted: true,
      run_id: "run-live",
      queued: 1,
      takeover_triggered: false,
    });
    api.triggerComputerCopilotTakeover.mockResolvedValue({
      ok: true,
      active: true,
      run_id: "run-live",
      reason: "chat_strip",
    });

    renderWithProviders(
      <ChatCopilotStrip
        activeSurface="computer"
        isStreaming={true}
        onSelectSurface={vi.fn()}
        onVoiceDraft={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(/UIA 快路径 1 步 · 视觉 0 步 · 已遮罩 2 处/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "语音插话" }));
    act(() => {
      latestRecognition?.onresult?.({
        resultIndex: 0,
        results: [
          Object.assign([{ transcript: "等一下先保存" }], { isFinal: true }),
        ],
      });
    });

    await waitFor(() =>
      expect(api.sendComputerCopilotSteer).toHaveBeenCalledWith(
        "等一下先保存",
        { runId: "run-live", source: "voice" },
      ),
    );

    fireEvent.change(screen.getByLabelText("对话页实时插话纠偏"), {
      target: { value: "改点关闭" },
    });
    fireEvent.click(screen.getByRole("button", { name: "纠偏" }));
    await waitFor(() =>
      expect(api.sendComputerCopilotSteer).toHaveBeenCalledWith("改点关闭", {
        runId: "run-live",
        source: "text",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "立即接管 (Esc×2)" }));
    await waitFor(() =>
      expect(api.triggerComputerCopilotTakeover).toHaveBeenCalledWith(
        "chat_strip",
        "run-live",
      ),
    );

    api.clearComputerAnnotations.mockResolvedValue({
      ok: true,
      cleared: 2,
      active_count: 0,
    });
    fireEvent.click(screen.getByTestId("chat-copilot-clear-marks"));
    await waitFor(() => expect(api.clearComputerAnnotations).toHaveBeenCalledOnce());
    expect(await screen.findByText(/已清除 2 处屏幕标注/)).toBeInTheDocument();
  });
});
