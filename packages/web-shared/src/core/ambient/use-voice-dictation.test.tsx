import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectVoiceControlCommand,
  useVoiceDictation,
} from "./use-voice-dictation";

interface FakeRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onresult: ((e: { resultIndex: number; results: unknown[] }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

describe("useVoiceDictation (full-duplex + barge-in)", () => {
  let latestInstance: FakeRecognition | null = null;
  let cancelSpy: ReturnType<typeof vi.fn>;
  let speakSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    latestInstance = null;
    class MockSpeechRecognition implements FakeRecognition {
      lang = "";
      continuous = false;
      interimResults = false;
      onstart = null;
      onend = null;
      onerror = null;
      onresult = null;
      constructor() {
        latestInstance = this;
      }
      start = vi.fn(() => this.onstart?.());
      stop = vi.fn(() => this.onend?.());
      abort = vi.fn();
    }
    (
      window as unknown as { SpeechRecognition: typeof MockSpeechRecognition }
    ).SpeechRecognition = MockSpeechRecognition;

    cancelSpy = vi.fn();
    speakSpy = vi.fn();
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        cancel: cancelSpy,
        speak: speakSpy,
      },
    });
    (
      globalThis as unknown as {
        SpeechSynthesisUtterance: new (text: string) => Record<string, unknown>;
      }
    ).SpeechSynthesisUtterance = class {
      text: string;
      lang = "";
      constructor(text: string) {
        this.text = text;
      }
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as unknown as { SpeechRecognition?: unknown })
      .SpeechRecognition;
  });

  it.each([
    ["en-US", "No microphone detected."],
    ["ja-JP", "使用できるマイクが見つかりません。"],
    ["ko-KR", "사용 가능한 마이크를 찾을 수 없습니다."],
    ["zh-CN", "未检测到可用麦克风设备"],
  ])("uses the active locale for recognition and errors in %s", (lang, message) => {
    const { result } = renderHook(() => useVoiceDictation({ lang, onTranscript: vi.fn() }));
    act(() => { result.current.toggle(); });
    expect(latestInstance?.lang).toBe(lang);
    act(() => latestInstance?.onerror?.({ error: "audio-capture" }));
    expect(result.current.error).toBe(message);
  });

  it("detects voice control commands", () => {
    expect(detectVoiceControlCommand("圈选屏幕。")).toBe("region_capture");
    expect(detectVoiceControlCommand("停止聆听")).toBe("stop");
    expect(detectVoiceControlCommand("打开中转站")).toBe("open_superhub");
    expect(detectVoiceControlCommand("打开任务")).toBe("open_tasks");
    expect(detectVoiceControlCommand("整理下载文件夹")).toBeNull();
  });

  it("supports duplex continuous recognition, auto-submit debounce, and TTS barge-in", () => {
    const onTranscript = vi.fn();
    const onUtteranceComplete = vi.fn();
    const onVoiceCommand = vi.fn(() => true);

    const { result } = renderHook(() =>
      useVoiceDictation({
        duplex: true,
        autoSubmitDelayMs: 1000,
        onTranscript,
        onUtteranceComplete,
        onVoiceCommand,
      }),
    );

    act(() => {
      expect(result.current.speak("正在为你读取")).toBe(true);
    });
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(result.current.speaking).toBe(true);

    act(() => {
      expect(result.current.toggle()).toBe(true);
    });
    expect(cancelSpy).toHaveBeenCalled();
    expect(latestInstance?.continuous).toBe(true);
    expect(result.current.listening).toBe(true);

    act(() => {
      latestInstance?.onresult?.({
        resultIndex: 0,
        results: [
          Object.assign([{ transcript: "对比这三份报价单" }], {
            isFinal: true,
          }),
        ],
      });
    });

    expect(onTranscript).toHaveBeenCalledWith("对比这三份报价单");
    expect(onUtteranceComplete).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onUtteranceComplete).toHaveBeenCalledWith("对比这三份报价单");

    act(() => {
      latestInstance?.onresult?.({
        resultIndex: 0,
        results: [
          Object.assign([{ transcript: "圈选屏幕" }], {
            isFinal: true,
          }),
        ],
      });
    });
    expect(onVoiceCommand).toHaveBeenCalledWith("region_capture");

    act(() => {
      result.current.interrupt();
    });
    expect(result.current.listening).toBe(false);
    expect(result.current.speaking).toBe(false);
  });
});
