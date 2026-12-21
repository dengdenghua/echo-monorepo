import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";
import { TVComputer } from "./computer";

const start = vi.hoisted(() => vi.fn());
vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: () => ({
    projection: { tasks: [] },
    refresh: vi.fn(),
  }),
  startEchoTask: start,
}));
let current: {
  running: boolean;
  controller: string;
  generation: string;
  threads: string[];
  activity: unknown[];
};
let calls: { path: string; body: Record<string, unknown> }[];
let focusedEditable = false;
beforeEach(() => {
  current = {
    running: true,
    controller: "agent",
    generation: "a",
    threads: [],
    activity: [],
  };
  calls = [];
  focusedEditable = false;
  start.mockReset().mockResolvedValue({ thread_id: "t1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || "{}"));
      if (init?.method === "POST") {
        calls.push({ path: url, body });
        if (url.endsWith("/start"))
          current = { ...current, running: true, controller: "paused" };
        if (url.endsWith("/stop")) current = { ...current, running: false };
        if (url.endsWith("/control"))
          current = {
            ...current,
            controller: body.controller,
            generation: "b",
          };
      }
      return {
        ok: true,
        json: async () => ({ ...current, focusedEditable }),
        blob: async () => new Blob(),
      };
    }),
  );
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

it("opening and minimizing only observes; never takes control or stops the task", async () => {
  const close = vi.fn();
  renderWithProviders(<TVComputer onClose={close} onThread={vi.fn()} />);
  await screen.findByText("Echo 可操作");
  expect(calls).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "更多电脑操作" }));
  fireEvent.click(screen.getByRole("button", { name: "收起电脑窗口" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Echo 的电脑/ }));
  await screen.findByRole("dialog");
  fireEvent.click(screen.getByRole("button", { name: "关闭电脑窗口" }));
  expect(close).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(0);
});

it("requires explicit takeover and stamps Chinese input with the current generation", async () => {
  renderWithProviders(<TVComputer onClose={vi.fn()} onThread={vi.fn()} />);
  expect(
    screen.queryByRole("textbox", { name: "输入到电脑" }),
  ).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "我来接管" }));
  fireEvent.click(screen.getByRole("button", { name: "更多电脑操作" }));
  fireEvent.click(await screen.findByRole("button", { name: "电脑键盘" }));
  const text = await screen.findByRole("textbox", { name: "输入到电脑" });
  fireEvent.change(text, { target: { value: "中文交接" } });
  fireEvent.click(screen.getByRole("button", { name: "输入", exact: true }));
  await waitFor(() =>
    expect(
      calls.some(
        (c) => c.body.text === "中文交接" && c.body.generation === "b",
      ),
    ).toBe(true),
  );
});

it("starts work through the existing Agent with the computer binding flag", async () => {
  renderWithProviders(<TVComputer onClose={vi.fn()} onThread={vi.fn()} />);
  await screen.findByText("Echo 可操作");
  fireEvent.click(screen.getByRole("button", { name: "更多电脑操作" }));
  fireEvent.click(screen.getByRole("button", { name: "任务", exact: true }));
  fireEvent.change(screen.getByRole("textbox", { name: "交给 Echo" }), {
    target: { value: "整理笔记" },
  });
  fireEvent.click(screen.getByRole("button", { name: "开始任务" }));
  await waitFor(() =>
    expect(start).toHaveBeenCalledWith("整理笔记", undefined, true),
  );
});

it("opens the computer automatically once but never silently takes control", async () => {
  current.running = false;
  renderWithProviders(<TVComputer onClose={vi.fn()} onThread={vi.fn()} />);
  await screen.findByText("电脑已就绪");
  expect(calls.filter((c) => c.path.endsWith("/start"))).toHaveLength(1);
  expect(calls.some((c) => c.path.endsWith("/control"))).toBe(false);
  expect(screen.getByRole("button", { name: "我来接管" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "交还 Echo" }),
  ).not.toBeInTheDocument();
});

it("shows only one primary control and reveals typing after clicking an editable field", async () => {
  current.controller = "human";
  focusedEditable = true;
  const view = renderWithProviders(
    <TVComputer onClose={vi.fn()} onThread={vi.fn()} />,
  );
  await screen.findByText("你正在操作");
  expect(
    within(
      view.container.querySelector(".tv-computer-toolbar") as HTMLElement,
    ).getAllByRole("button"),
  ).toHaveLength(1);
  expect(
    screen.queryByRole("button", { name: "停止会话" }),
  ).not.toBeInTheDocument();
  const frame = screen.getByRole("button", {
    name: "电脑画面，确认后操作指针",
  });
  fireEvent.click(frame, { detail: 1, clientX: 50, clientY: 50 });
  expect(
    await screen.findByRole("textbox", { name: "输入到电脑" }),
  ).toHaveFocus();
});

it("does not undo an explicit stop with another automatic start", async () => {
  vi.useFakeTimers();
  try {
    renderWithProviders(<TVComputer onClose={vi.fn()} onThread={vi.fn()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Echo 可操作")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "更多电脑操作" }));
    fireEvent.click(screen.getByRole("button", { name: "停止会话" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("电脑未打开")).toBeVisible();

    const statusCalls = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => String(url).endsWith("/status")).length;
    const stopped = statusCalls();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(statusCalls()).toBeGreaterThanOrEqual(stopped + 2);
    expect(screen.getByText("电脑未打开")).toBeVisible();
    expect(calls.filter((c) => c.path.endsWith("/stop"))).toHaveLength(1);
    expect(calls.filter((c) => c.path.endsWith("/start"))).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

it("falls back cleanly to unified desktop live preview when work-computer session returns 404", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ detail: "Not Found" }),
    })),
  );
  const close = vi.fn();
  const openDesktop = vi.fn();
  const view = renderWithProviders(
    <TVComputer
      onClose={close}
      onThread={vi.fn()}
      onOpenDesktop={openDesktop}
    />,
  );

  await screen.findByText("工作模式预览 · 已就绪");
  expect(screen.queryByText("Not Found")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  const iframe = view.container.querySelector(
    "iframe.tv-computer-preview-frame",
  );
  expect(iframe).toBeInTheDocument();
  expect(iframe?.getAttribute("src")).toContain("#/desktop?tv_preview=1");

  const toolbar = view.container.querySelector(
    ".tv-computer-toolbar",
  ) as HTMLElement;
  expect(within(toolbar).getAllByRole("button")).toHaveLength(1);

  fireEvent.click(
    within(toolbar).getByRole("button", { name: "打开工作模式" }),
  );
  expect(close).toHaveBeenCalledTimes(1);
  expect(openDesktop).toHaveBeenCalledTimes(1);

  const previewButton = screen.getByRole("button", {
    name: "Echo 工作模式桌面实时预览，点击或按确认进入工作模式",
  });
  fireEvent.click(previewButton);
  expect(close).toHaveBeenCalledTimes(2);
  expect(openDesktop).toHaveBeenCalledTimes(2);

  fireEvent.keyDown(previewButton, { key: "Enter" });
  expect(close).toHaveBeenCalledTimes(3);
  expect(openDesktop).toHaveBeenCalledTimes(3);
});

it("starts Echo tasks in unified preview mode without calling work-computer start", async () => {
  const fetchSpy = vi.fn(async () => ({
    ok: false,
    status: 404,
    json: async () => ({ detail: "Not Found" }),
  }));
  vi.stubGlobal("fetch", fetchSpy);

  renderWithProviders(
    <TVComputer onClose={vi.fn()} onThread={vi.fn()} onOpenDesktop={vi.fn()} />,
  );
  await screen.findByText("工作模式预览 · 已就绪");
  const initialFetches = fetchSpy.mock.calls.length;

  fireEvent.click(screen.getByRole("button", { name: "更多电脑操作" }));
  fireEvent.click(screen.getByRole("button", { name: "任务", exact: true }));
  fireEvent.change(screen.getByRole("textbox", { name: "交给 Echo" }), {
    target: { value: "整理本周文档" },
  });
  fireEvent.click(screen.getByRole("button", { name: "开始任务" }));

  await waitFor(() =>
    expect(start).toHaveBeenCalledWith("整理本周文档", undefined, true),
  );
  expect(fetchSpy.mock.calls).toHaveLength(initialFetches);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
