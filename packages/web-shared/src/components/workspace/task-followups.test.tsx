import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TaskFollowups } from "./task-followups";
import type { Turn } from "@/core/realtime/items";
import {
  PAUSE_FOLLOWUPS_EVENT,
  STEER_RECEIPT_EVENT,
  queueFollowup,
  prepareFollowupRouteCommit,
} from "@/core/threads/task-interaction";
beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const base = { threadId: "a", running: true, ready: true, failed: false };
it("sends FIFO, one item per completed response, never on a rerender", () => {
  const send = vi.fn();
  const view = render(<TaskFollowups {...base} onSend={send} />);
  act(() => {
    expect(queueFollowup("a", "first")).toBe(true);
    queueFollowup("a", "second");
  });
  expect(send).not.toHaveBeenCalled();
  view.rerender(<TaskFollowups {...base} running={false} onSend={send} />);
  expect(send).toHaveBeenCalledExactlyOnceWith({ text: "first" });
  view.rerender(<TaskFollowups {...base} running={false} onSend={send} />);
  expect(send).toHaveBeenCalledTimes(1);
  view.rerender(<TaskFollowups {...base} onSend={send} />);
  view.rerender(<TaskFollowups {...base} running={false} onSend={send} />);
  expect(send).toHaveBeenLastCalledWith({ text: "second" });
});
it("retains queued work offline and resumes after reconciliation", () => {
  const send = vi.fn();
  const view = render(<TaskFollowups {...base} onSend={send} />);
  act(() => {
    queueFollowup("a", "later");
  });
  view.rerender(
    <TaskFollowups {...base} running={false} ready={false} onSend={send} />,
  );
  expect(send).not.toHaveBeenCalled();
  view.rerender(<TaskFollowups {...base} running={false} onSend={send} />);
  expect(send).toHaveBeenCalledOnce();
});
it.each(["failure", "stop"])(
  "pauses on %s, preserving explicit resume",
  (reason) => {
    const send = vi.fn();
    const view = render(<TaskFollowups {...base} onSend={send} />);
    act(() => {
      queueFollowup("a", "later");
    });
    if (reason === "stop")
      act(() => {
        window.dispatchEvent(
          new CustomEvent(PAUSE_FOLLOWUPS_EVENT, { detail: { threadId: "a" } }),
        );
      });
    view.rerender(
      <TaskFollowups
        {...base}
        running={false}
        failed={reason === "failure"}
        onSend={send}
      />,
    );
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("继续队列"));
    expect(send).toHaveBeenCalledOnce();
  },
);
it("restores paused, edits and removes without sending", () => {
  sessionStorage.setItem(
    "echo:followups:a",
    JSON.stringify([{ id: "x", text: "old" }]),
  );
  const send = vi.fn();
  render(<TaskFollowups {...base} running={false} onSend={send} />);
  fireEvent.click(screen.getByText("修改"));
  fireEvent.change(screen.getByLabelText("修改待执行消息"), {
    target: { value: "updated" },
  });
  fireEvent.click(screen.getByText("保存"));
  expect(sessionStorage.getItem("echo:followups:a")).toContain("updated");
  fireEvent.click(screen.getByText("移除"));
  expect(send).not.toHaveBeenCalled();
});
it("isolates thread queues and real service receipts", () => {
  const send = vi.fn();
  const view = render(<TaskFollowups {...base} onSend={send} />);
  act(() => {
    queueFollowup("a", "only a");
  });
  view.rerender(
    <TaskFollowups {...base} threadId="b" running={false} onSend={send} />,
  );
  expect(screen.queryByText("only a")).toBeNull();
  act(() => {
    window.dispatchEvent(
      new CustomEvent(STEER_RECEIPT_EVENT, { detail: { threadId: "a" } }),
    );
  });
  expect(screen.queryByRole("status")).toBeNull();
  act(() => {
    window.dispatchEvent(
      new CustomEvent(STEER_RECEIPT_EVENT, { detail: { threadId: "b" } }),
    );
  });
  expect(screen.getByRole("status")).toHaveTextContent("服务端接收");
  expect(send).not.toHaveBeenCalled();
});
it("continues an active queue across the first-turn route commit exactly once", () => {
  const send = vi.fn();
  const draft = render(<TaskFollowups {...base} onSend={send} />);
  act(() => { queueFollowup("a", "continue after save"); });
  prepareFollowupRouteCommit("a");
  draft.unmount();
  render(<TaskFollowups {...base} running={false} onSend={send} />);
  expect(send).toHaveBeenCalledExactlyOnceWith({ text: "continue after save" });
});

it("restores a message rejected by the send boundary", () => {
  const send = vi.fn(() => false);
  const view = render(<TaskFollowups {...base} onSend={send} />);
  act(() => {
    queueFollowup("a", "keep");
  });
  view.rerender(<TaskFollowups {...base} running={false} onSend={send} />);
  expect(screen.getByText("keep")).toBeInTheDocument();
  expect(screen.getByText("继续队列")).toBeInTheDocument();
});

const start = "2026-12-08T07:45:00.100200Z";
const end = "2026-12-08T07:45:00.900600Z";
const upstreamText = "保存到 output/final/reconcile/top18.csv";
const started: Turn = {
  id: "upstream", threadId: "a", status: "inProgress", startedAt: start,
  completedAt: null, items: [{ id: "user", type: "userMessage", status: "completed",
    text: upstreamText, createdAt: start }], error: null,
};
const completed: Turn = { ...started, status: "completed", completedAt: end, items: [
  ...started.items, { id: "write", type: "fileChange", status: "completed", createdAt: start, grantRoot: null,
    changes: [{ path: "output/final/reconcile/top18.csv", op: "update" }] },
] };
const fileAt = (microseconds: number) => new Response(null, {
  headers: { "X-Echo-Modified-Us": String(Date.parse("2026-12-08T07:45:00Z") * 1000 + microseconds) },
});

it("keeps a dependent message until its upstream file exists", async () => {
  const fetchFile = vi.fn().mockResolvedValueOnce({ ok: false, status: 404 }).mockResolvedValueOnce(fileAt(500000));
  vi.stubGlobal("fetch", fetchFile);
  const send = vi.fn();
  const props = { ...base, upstreamText, turns: [started] };
  const view = render(<TaskFollowups {...props} onSend={send} />);
  act(() => { queueFollowup("a", "读取刚生成的 top18.csv"); });
  view.rerender(<TaskFollowups {...props} turns={[completed]} running={false} onSend={send} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("等待上游生成文件");
  expect(send).not.toHaveBeenCalled();
  expect(fetchFile.mock.calls[0]?.[0]).toContain("/api/threads/a/outputs/reconcile/top18.csv?area=final");
  fireEvent.click(screen.getByText("继续队列"));
  await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ text: "读取刚生成的 top18.csv" }));
});

it.each([100199, 900601])("blocks a same-path version outside the producing turn (%i µs)", async (stamp) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fileAt(stamp)));
  const send = vi.fn();
  const view = render(<TaskFollowups {...base} upstreamText={upstreamText} turns={[started]} onSend={send} />);
  act(() => { queueFollowup("a", "请读取 top18.csv"); });
  view.unmount();
  const later: Turn = { ...completed, id: "unrelated", startedAt: end, completedAt: "2026-12-08T08:00:00Z" };
  render(<TaskFollowups {...base} running={false} turns={[completed, later]} onSend={send} />);
  fireEvent.click(screen.getByText("继续队列"));
  expect(await screen.findByRole("alert")).toHaveTextContent("未找到上游本轮发布的版本");
  expect(screen.getByText("继续队列")).toBeEnabled();
  expect(send).not.toHaveBeenCalled();
});

it("binds consecutive dependencies to their own producer when messages repeat", async () => {
  const first = "读取 top18.csv，写到 output/final/next.csv";
  const nextStart = "2026-12-08T07:45:01.000000Z";
  const producer: Turn = { ...started, id: "second", startedAt: nextStart, items: [
    { id: "u2", type: "userMessage", status: "completed", text: first, createdAt: nextStart },
  ] };
  const old: Turn = { ...producer, id: "older", status: "completed", completedAt: end };
  const fetchFile = vi.fn().mockResolvedValueOnce(fileAt(500000)).mockResolvedValueOnce(fileAt(1200000));
  vi.stubGlobal("fetch", fetchFile);
  const send = vi.fn();
  const view = render(<TaskFollowups {...base} upstreamText={upstreamText} turns={[old, started]} onSend={send} />);
  act(() => { queueFollowup("a", first); queueFollowup("a", "交付 next.csv"); });
  view.rerender(<TaskFollowups {...base} running={false} turns={[old, completed]} onSend={send} />);
  await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ text: first }));
  view.rerender(<TaskFollowups {...base} turns={[old, completed, producer]} onSend={send} />);
  expect(JSON.parse(sessionStorage.getItem("echo:followups:a")!)[0].producer).toEqual({ turnId: "second" });
  view.unmount();
  render(<TaskFollowups {...base} running={false} turns={[{
    ...producer, status: "completed", completedAt: "2026-12-08T07:45:02Z",
    items: [...producer.items, { id: "write2", type: "fileChange", status: "completed",
      createdAt: nextStart, grantRoot: null, changes: [{ path: "output/final/next.csv", op: "create" }] }],
  }]} onSend={send} />);
  fireEvent.click(screen.getByText("继续队列"));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send).toHaveBeenLastCalledWith({ text: "交付 next.csv" });
});

it("holds the queue if a file changed during a turn that performed no output action", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fileAt(500000)));
  const send = vi.fn();
  const view = render(<TaskFollowups {...base} upstreamText={upstreamText} turns={[started]} onSend={send} />);
  act(() => { queueFollowup("a", "请读取 top18.csv"); });
  view.rerender(<TaskFollowups {...base} running={false} turns={[{
    ...completed, items: started.items,
  }]} onSend={send} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("未找到上游本轮发布的版本");
  expect(send).not.toHaveBeenCalled();
});

it("starts a newly requested queue after its last paused entry was removed", () => {
  sessionStorage.setItem("echo:followups:a", JSON.stringify([{ id: "old", text: "discard" }]));
  const send = vi.fn();
  const view = render(<TaskFollowups {...base} onSend={send} />);
  fireEvent.click(screen.getByText("移除"));
  act(() => { queueFollowup("a", "new work"); });
  expect(screen.getByText("暂停队列")).toBeInTheDocument();
  view.rerender(<TaskFollowups {...base} running={false} onSend={send} />);
  expect(send).toHaveBeenCalledExactlyOnceWith({ text: "new work" });
});

it("requires a unique upstream or an explicit choice for a restored legacy dependency", async () => {
  const old = { ...completed, id: "old", completedAt: start };
  sessionStorage.setItem("echo:followups:a", JSON.stringify([{
    id: "v1", text: "读取 top18.csv", prerequisites: ["output/final/reconcile/top18.csv"],
  }]));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(fileAt(500000)));
  const send = vi.fn();
  render(<TaskFollowups {...base} running={false} turns={[old, completed]} onSend={send} />);
  fireEvent.click(screen.getByText("继续队列"));
  expect(await screen.findByRole("alert")).toHaveTextContent("无法确认");
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("修改"));
  fireEvent.change(screen.getByLabelText("核验文件所属的上游任务"), { target: { value: completed.id } });
  fireEvent.click(screen.getByText("保存"));
  fireEvent.click(screen.getByText("继续队列"));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
});
