import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasCrossScreenHandoff } from "@/core/ambient/ambient-os";
import { tvRequest } from "@/core/tv/api";
import { startTVCommandChannel } from "./command-channel";
import { validateTVActionObject } from "./tv-os";
import {
  deliverWorkspaceHandoff,
  HANDOFF_COMMAND,
  receiveWorkspaceHandoff,
} from "./workspace-handoff";

vi.mock("@/core/tv/api", () => ({ tvRequest: vi.fn() }));
const request = vi.mocked(tvRequest);
const input = { title: "评审", threadId: "thread-a", summary: "private", prompt: "private prompt" };
const payload = { title: input.title, threadId: input.threadId, handoffId: "card" };
const command = { id: "cmd", type: HANDOFF_COMMAND, payload };
const accepted = { ok: true, command };
const received = { ok: true, received: true };
const actor = "alice";

describe("desktop to TV invitations", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    request.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not expose local summaries or interpret a queued command as delivery", async () => {
    request.mockResolvedValueOnce(accepted).mockResolvedValueOnce({ ok: true, received: false })
      .mockResolvedValueOnce(received);
    const notify = vi.fn();
    const delivery = deliverWorkspaceHandoff(input, actor, new AbortController().signal, notify);
    await vi.advanceTimersByTimeAsync(305);
    expect(request.mock.calls[0]?.[2]).toEqual({ ...payload, handoffId: expect.any(String) });
    expect(notify.mock.calls).toEqual([["queued"]]);
    await vi.advanceTimersByTimeAsync(605);
    await delivery;
    expect(notify.mock.calls).toEqual([["queued"], ["received"]]);
  });

  it("keeps a local invitation when offline and does not claim a remote receipt", async () => {
    request.mockRejectedValueOnce(new Error("offline"));
    const notify = vi.fn();
    await deliverWorkspaceHandoff(input, actor, new AbortController().signal, notify);
    expect(notify.mock.calls).toEqual([["local-only"]]);
    const body = request.mock.calls[0]?.[2] as typeof payload;
    expect(hasCrossScreenHandoff(body.handoffId, actor)).toBe(true);
    expect(hasCrossScreenHandoff(body.handoffId, "other")).toBe(false);
  });

  it("ends unconfirmed after a bounded wait and stops polling on account change", async () => {
    const notify = vi.fn();
    request.mockResolvedValueOnce(accepted).mockResolvedValue({ ok: true, received: false });
    const delivery = deliverWorkspaceHandoff(input, actor, new AbortController().signal, notify);
    await vi.advanceTimersByTimeAsync(9000);
    await delivery;
    expect(notify.mock.calls).toEqual([["queued"], ["unconfirmed"]]);
    const controller = new AbortController();
    request.mockReset().mockResolvedValueOnce(accepted);
    const next = deliverWorkspaceHandoff(input, actor, controller.signal, notify);
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();
    await next;
    expect(request).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith("queued");
  });

  it("withholds the receipt if storage rejects the write or the payload is unusable", async () => {
    const signal = new AbortController().signal;
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(await receiveWorkspaceHandoff("cmd", payload, actor, signal)).toBe(false);
    expect(await receiveWorkspaceHandoff("cmd", { ...payload, threadId: null }, actor, signal)).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(validateTVActionObject(command)).toBeNull();
    expect(validateTVActionObject({ type: "remote.agent_prompt", prompt: "ignored" })).toBeNull();
  });

  it("catches up on SSE ready, deduplicates SSE and HTTP, and never runs an invitation", async () => {
    const action = vi.fn();
    request.mockResolvedValueOnce({ commands: [command] }).mockResolvedValue(received);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          'event: ready\ndata: {}\n\nevent: command\ndata: ' + JSON.stringify({ command }) + '\n\n',
        ));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream)));
    const stop = startTVCommandChannel(actor, action, vi.fn());
    try {
      await vi.advanceTimersByTimeAsync(20);
      expect(hasCrossScreenHandoff(payload.handoffId, actor)).toBe(true);
      expect(action).not.toHaveBeenCalled();
      expect(request.mock.calls.map(([path, method]) => [path, method])).toEqual([
        ["/api/appliance/tv-os/commands/pending?since_seq=0", "GET"],
        ["/api/appliance/tv-os/commands/cmd/receipt", "POST"],
      ]);
    } finally {
      stop();
    }
  });
});
