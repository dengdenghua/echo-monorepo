import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { ComputerCopilotBar } from "./computer-copilot-bar";

const api = vi.hoisted(() => ({
  fetchComputerCopilotStatus: vi.fn(),
  sendComputerCopilotSteer: vi.fn(),
  triggerComputerCopilotTakeover: vi.fn(),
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

describe("低成本同屏共驾控制条", () => {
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

    api.fetchComputerCopilotStatus.mockResolvedValue({
      ok: true,
      active_count: 1,
      active_run: {
        run_id: "run-1",
        goal: "导出报表",
        guide_only: false,
        iteration: 2,
        uia_fast_steps: 2,
        vision_steps: 0,
        redacted_regions: 1,
        last_intent: "点击导出按钮",
        queued_steering: 0,
        takeover_requested: false,
      },
      privacy_mask: {
        enabled: true,
        always_sensitive_count: 14,
        context_sensitive_count: 18,
      },
      features: {
        uia_fast_path: true,
        privacy_blackout: true,
        human_takeover: true,
        guide_mode: true,
        live_barge_in: true,
      },
    });
  });

  afterEach(() => {
    delete (window as unknown as { SpeechRecognition?: unknown })
      .SpeechRecognition;
  });

  test("displays capabilities, active run telemetry, and dispatches steering + takeover", async () => {
    api.sendComputerCopilotSteer.mockResolvedValue({
      ok: true,
      accepted: true,
      run_id: "run-1",
      queued: 1,
      takeover_triggered: false,
    });
    api.triggerComputerCopilotTakeover.mockResolvedValue({
      ok: true,
      active: true,
      run_id: "run-1",
      reason: "ui_button",
    });

    renderWithProviders(<ComputerCopilotBar />);

    expect(screen.getByText("UIA 零图快路径")).toBeInTheDocument();
    expect(screen.getByText("本地隐私遮罩")).toBeInTheDocument();
    expect(screen.getByText("动鼠标 / Esc×2 硬接管")).toBeInTheDocument();
    expect(screen.getByText("意图叠层指引")).toBeInTheDocument();

    expect(await screen.findByText("UIA 快路径 2 步")).toBeInTheDocument();
    expect(screen.getByText(/已本地遮罩 1 处敏感区域/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("实时插话纠偏"), {
      target: { value: "先只框选不提交" },
    });
    fireEvent.click(screen.getByRole("button", { name: "插话纠偏" }));

    await waitFor(() =>
      expect(api.sendComputerCopilotSteer).toHaveBeenCalledWith(
        "先只框选不提交",
        { runId: "run-1", source: "text" },
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "已注入纠偏指令",
    );

    fireEvent.click(screen.getByRole("button", { name: "立即接管 (Esc×2)" }));
    await waitFor(() =>
      expect(api.triggerComputerCopilotTakeover).toHaveBeenCalledWith(
        "ui_button",
        "run-1",
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "已触发立即接管",
    );
  });

  test("retired microphone callbacks cannot steer the next run or stop its recognition", async () => {
    vi.useFakeTimers();
    try {
      renderWithProviders(<ComputerCopilotBar />);
      await act(async () => {
        await Promise.resolve();
      });
      fireEvent.click(screen.getByRole("button", { name: "语音插话" }));
      const old = latestRecognition as FakeSpeechRecognition | null;
      expect(old).toBeTruthy();
      api.fetchComputerCopilotStatus.mockResolvedValue({
        ok: true,
        active_run: { run_id: "run-2", goal: "New", uia_fast_steps: 9 },
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });
      expect(screen.getByText("UIA 快路径 9 步")).toBeInTheDocument();
      expect(old?.stop).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole("button", { name: "语音插话" }));
      expect(latestRecognition).not.toBe(old);
      act(() => {
        old?.onresult?.({
          resultIndex: 0,
          results: [{ isFinal: true, 0: { transcript: "停下。" } }],
        });
        old?.onerror?.({ error: "network" });
        old?.onend?.();
      });
      expect(api.sendComputerCopilotSteer).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "停止语音插话" }),
      ).toBeEnabled();
      api.sendComputerCopilotSteer.mockResolvedValue({
        ok: true,
        accepted: true,
        run_id: "run-2",
      });
      await act(async () => {
        latestRecognition?.onresult?.({
          resultIndex: 0,
          results: [{ isFinal: true, 0: { transcript: "加上标题" } }],
        });
      });
      expect(api.sendComputerCopilotSteer).toHaveBeenCalledWith("加上标题", {
        runId: "run-2",
        source: "voice",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("dispatches voice barge-in steer when speech recognition finalizes during active run", async () => {
    api.sendComputerCopilotSteer.mockResolvedValue({
      ok: true,
      accepted: true,
      run_id: "run-1",
      queued: 1,
      takeover_triggered: false,
    });

    renderWithProviders(<ComputerCopilotBar />);
    await screen.findByText("UIA 快路径 2 步");

    fireEvent.click(screen.getByRole("button", { name: "语音插话" }));
    expect(latestRecognition).not.toBeNull();

    act(() => {
      latestRecognition?.onresult?.({
        resultIndex: 0,
        results: [
          Object.assign([{ transcript: "改点右上角保存" }], { isFinal: true }),
        ],
      });
    });

    await waitFor(() =>
      expect(api.sendComputerCopilotSteer).toHaveBeenCalledWith(
        "改点右上角保存",
        { runId: "run-1", source: "voice" },
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "已注入语音纠偏",
    );
  });
});
