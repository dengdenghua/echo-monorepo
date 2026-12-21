import { act, renderHook } from "@testing-library/react";
import type { FormEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useCopilotRun } from "./use-copilot-run";

const api = vi.hoisted(() => ({
  fetchComputerCopilotStatus: vi.fn(),
  sendComputerCopilotSteer: vi.fn(),
  triggerComputerCopilotTakeover: vi.fn(),
}));
vi.mock("./api", () => api);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

function status(id: string, stopped = false) {
  return {
    ok: true,
    active_run: id
      ? { run_id: id, goal: id, takeover_requested: stopped }
      : null,
  };
}

const submit = () => ({ preventDefault: vi.fn() }) as unknown as FormEvent;
const accepted = { ok: true, accepted: true, run_id: "alpha" };

async function start() {
  const view = renderHook(() =>
    useCopilotRun({ reason: "chat_strip", lang: "zh-CN" }),
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

async function tick() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2500);
  });
}

describe("steering while a planner or status request is pending", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    api.fetchComputerCopilotStatus.mockResolvedValue(status("alpha"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("serializes polls and discards a status that arrives after unmount", async () => {
    const first = deferred<ReturnType<typeof status>>();
    api.fetchComputerCopilotStatus.mockReturnValueOnce(first.promise);
    const { result, unmount } = await start();
    await tick();
    await tick();
    expect(api.fetchComputerCopilotStatus).toHaveBeenCalledTimes(1);
    expect(result.current.activeRun).toBeNull();
    unmount();
    first.resolve(status("retired"));
    await tick();
    expect(api.fetchComputerCopilotStatus).toHaveBeenCalledTimes(1);
  });

  it("requires review and a separate submit after switching runs, including idle drafts", async () => {
    const { result } = await start();
    act(() => result.current.edit("只预览"));
    expect(result.current.canSend).toBe(true);
    api.fetchComputerCopilotStatus.mockResolvedValue(status(""));
    await tick();
    expect(result.current.canSend).toBe(false);
    act(() => result.current.edit("不执行"));
    api.fetchComputerCopilotStatus.mockResolvedValue(status("beta"));
    await tick();
    expect(result.current.needsReview).toBe(true);
    act(() => result.current.handleSteer(submit()));
    expect(api.sendComputerCopilotSteer).not.toHaveBeenCalled();
    act(() => result.current.review());
    expect(api.sendComputerCopilotSteer).not.toHaveBeenCalled();
    api.sendComputerCopilotSteer.mockResolvedValue({
      ...accepted,
      run_id: "beta",
    });
    await act(async () => result.current.handleSteer(submit()));
    expect(api.sendComputerCopilotSteer).toHaveBeenCalledWith("不执行", {
      runId: "beta",
      source: "text",
    });
    expect(result.current.text).toBe("");
  });

  it("ignores an old acknowledgement and fences the new target from the old draft", async () => {
    const reply = deferred<typeof accepted>();
    api.sendComputerCopilotSteer.mockReturnValue(reply.promise);
    const { result } = await start();
    act(() => result.current.edit("关闭窗口"));
    act(() => result.current.handleSteer(submit()));
    api.fetchComputerCopilotStatus.mockResolvedValue(status("beta"));
    await tick();
    await act(async () => reply.resolve(accepted));
    expect(result.current.needsReview).toBe(true);
    expect(result.current.canSend).toBe(false);
    expect(result.current.text).toBe("关闭窗口");
    expect(result.current.notice).toBeNull();
  });

  it("keeps newly typed text even if an earlier instruction was accepted", async () => {
    const reply = deferred<typeof accepted>();
    api.sendComputerCopilotSteer.mockReturnValue(reply.promise);
    const { result } = await start();
    act(() => result.current.edit("先不用表格"));
    act(() => result.current.handleSteer(submit()));
    act(() => result.current.edit("加标题"));
    await act(async () => reply.resolve(accepted));
    expect(result.current.text).toBe("加标题");
    expect(result.current.canSend).toBe(true);
  });

  it("prioritizes takeover while an instruction is in flight and latches the stop", async () => {
    const reply = deferred<typeof accepted>();
    api.sendComputerCopilotSteer.mockReturnValue(reply.promise);
    api.triggerComputerCopilotTakeover.mockResolvedValue({
      ok: true,
      active: true,
      run_id: "alpha",
    });
    const { result } = await start();
    act(() => result.current.edit("继续"));
    act(() => result.current.handleSteer(submit()));
    await act(async () => result.current.handleTakeover());
    expect(api.triggerComputerCopilotTakeover).toHaveBeenCalledWith(
      "chat_strip",
      "alpha",
    );
    await act(async () => reply.resolve(accepted));
    await tick();
    expect(result.current.notice).toContain("接管");
    expect(result.current.stopping).toBe(true);
    expect(result.current.canSend).toBe(false);
    act(() => result.current.handleSteer(submit()));
    expect(api.sendComputerCopilotSteer).toHaveBeenCalledTimes(1);
  });

  it("never confirms acceptance or takeover from an unrelated reply", async () => {
    const { result } = await start();
    api.sendComputerCopilotSteer.mockResolvedValue({
      ...accepted,
      run_id: "beta",
    });
    act(() => result.current.edit("生成图表"));
    await act(async () => result.current.handleSteer(submit()));
    expect(result.current.notice).toContain("未确认");
    expect(result.current.text).toBe("生成图表");
    api.triggerComputerCopilotTakeover.mockResolvedValue({
      ok: false,
      reason: "stale_run",
    });
    await act(async () => result.current.handleTakeover());
    expect(result.current.notice).toContain("接管未确认");
  });
});
