import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PhotosPanel } from "@/appliance/photos-panel";
import {
  deferred,
  indexJob,
  indexPolling,
  initialFetch,
  json,
  library,
  pendingIndexPlan,
  readiness,
  searchResult,
  status,
  submitQuery,
} from "./photos-panel.test-helpers";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("PhotosPanel · permissions & race conditions", () => {
  it("does not disclose a late cancellation result after management permission is lost", async () => {
    const cancellation = deferred<Response>();
    let member = false;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.endsWith("/status"))
          return json({
            ...status,
            index: { ...status.index, canManage: !member },
            job: member ? status.job : indexJob("running"),
          });
        if (url.endsWith("/cancel")) return cancellation.promise;
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "停止索引" }));
    member = true;
    fireEvent.click(screen.getByRole("button", { name: "刷新照片库" }));
    await screen.findByText(/当前账户可浏览和搜索照片/);
    await act(async () =>
      cancellation.resolve(
        json({
          schema: "echo.photos.index-job.v1",
          job: {
            ...indexJob("succeeded"),
            result: { indexed: 999, reused: 995, embedded: 4, removed: 5 },
          },
        }),
      ),
    );
    expect(
      screen.queryByText(/999|995|智能索引已更新/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "停止索引" }),
    ).not.toBeInTheDocument();
  });

  it.each(["running", "cancelling", "cancelled", "succeeded"] as const)(
    "does not expose global %s job controls or results to a member",
    async (state) => {
      vi.stubGlobal(
        "fetch",
        initialFetch((url) =>
          url.endsWith("/status")
            ? json({
                ...status,
                index: { ...status.index, canManage: false },
                job: {
                  ...indexJob(state),
                  result: {
                    indexed: 999,
                    reused: 998,
                    embedded: 1,
                    removed: 2,
                  },
                },
              })
            : null,
        ),
      );
      render(<PhotosPanel open onClose={vi.fn()} />);
      await screen.findByRole("button", { name: "查看 海边.jpg" });
      expect(
        screen.queryByText(
          /999|998|智能索引已更新|本次索引已取消|正在停止索引|后台索引中/,
        ),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "停止索引" }),
      ).not.toBeInTheDocument();
    },
  );

  it("does not invent incremental counts for an older completed-job response", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? json({
              ...status,
              job: { ...indexJob("succeeded"), result: { indexed: 4 } },
            })
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByText("智能索引已更新，当前共 4 张照片。");
    expect(screen.queryByText(/复用|条旧索引/)).not.toBeInTheDocument();
  });

  it("lets members browse and search while explaining the administrator-only index controls", async () => {
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/status"))
        return json({
          ...status,
          index: { ...status.index, canManage: false },
        });
      if (url.endsWith("/search")) return searchResult(library.items[0]);
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    expect(screen.getByRole("checkbox", { name: "人物聚类" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "更新智能索引" })).toBeDisabled();
    expect(
      screen.getByText("当前账户可浏览和搜索照片，建立索引需设备管理员操作。"),
    ).toBeInTheDocument();
    submitQuery("海边");
    await screen.findByText("本地语义结果 · 1 张");
    expect(screen.getByRole("button", { name: "查看 海边.jpg" })).toBeEnabled();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes("/plans/index"),
      ),
    ).toBe(false);
  });

  it("keeps the latest query when earlier search responses arrive last", async () => {
    const earlier = deferred<Response>();
    const later = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      initialFetch((url, init) => {
        if (!url.endsWith("/search")) return null;
        return JSON.parse(String(init?.body)).query === "海边"
          ? earlier.promise
          : later.promise;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    submitQuery("海边");
    submitQuery("晚餐");
    await act(async () => later.resolve(searchResult(library.items[1])));
    expect(
      screen.queryByRole("button", { name: "查看 海边.jpg" }),
    ).not.toBeInTheDocument();
    await act(async () => earlier.resolve(searchResult(library.items[0])));
    expect(
      screen.getByRole("button", { name: "查看 晚餐.png" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "查看 海边.jpg" }),
    ).not.toBeInTheDocument();
  });

  it("does not let a late refresh replace a newer search", async () => {
    const refresh = deferred<Response>();
    let libraryCalls = 0;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.includes("/library?"))
          return ++libraryCalls === 1 ? null : refresh.promise;
        if (url.endsWith("/search")) return searchResult(library.items[1]);
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    fireEvent.click(screen.getByRole("button", { name: "刷新照片库" }));
    submitQuery("晚餐");
    await screen.findByText("本地语义结果 · 1 张");
    await act(async () => refresh.resolve(json(library)));
    expect(
      screen.getByRole("button", { name: "查看 晚餐.png" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "查看 海边.jpg" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("本地语义结果 · 1 张")).toBeInTheDocument();
  });

  it("keeps the restored library when a cleared search returns late", async () => {
    const search = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => (url.endsWith("/search") ? search.promise : null)),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    submitQuery("海边");
    fireEvent.click(screen.getByRole("button", { name: "清除照片搜索" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "刷新照片库" })).toBeEnabled(),
    );
    await act(async () => search.resolve(searchResult(library.items[0])));
    expect(
      screen.getByRole("button", { name: "查看 晚餐.png" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("本地语义结果 · 1 张")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "搜索照片" })).toHaveValue("");
  });

  it.each(["search", "refresh"])(
    "discards a pending page after switching to %s",
    async (destination) => {
      const page = deferred<Response>();
      let firstPageCalls = 0;
      vi.stubGlobal(
        "fetch",
        initialFetch((url) => {
          if (url.includes("/library?")) {
            if (
              new URL(url, "http://echo.local").searchParams.get("offset") ===
              "1"
            )
              return page.promise;
            firstPageCalls += 1;
            return json({
              ...library,
              total: 2,
              items: [library.items[firstPageCalls === 1 ? 0 : 1]],
            });
          }
          return url.endsWith("/search")
            ? searchResult(library.items[1])
            : null;
        }),
      );
      render(<PhotosPanel open onClose={vi.fn()} />);
      fireEvent.click(
        await screen.findByRole("button", { name: "加载更多 · 1 / 2" }),
      );
      if (destination === "search") submitQuery("晚餐");
      else fireEvent.click(screen.getByRole("button", { name: "刷新照片库" }));
      await screen.findByRole("button", { name: "查看 晚餐.png" });
      await act(async () =>
        page.resolve(
          json({ ...library, offset: 1, items: [library.items[0]] }),
        ),
      );
      expect(
        screen.queryByRole("button", { name: "查看 海边.jpg" }),
      ).not.toBeInTheDocument();
    },
  );

  it("ignores library and readiness responses from a previously closed panel", async () => {
    const previousLibrary = deferred<Response>();
    const previousStatus = deferred<Response>();
    let libraries = 0;
    let statuses = 0;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.includes("/library?"))
          return ++libraries === 1
            ? previousLibrary.promise
            : json({ ...library, total: 1, items: [library.items[1]] });
        if (url.endsWith("/status") && ++statuses === 1)
          return previousStatus.promise;
        return null;
      }),
    );
    const { rerender } = render(<PhotosPanel open onClose={vi.fn()} />);
    rerender(<PhotosPanel open={false} onClose={vi.fn()} />);
    rerender(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 晚餐.png" });
    await act(async () => {
      previousStatus.resolve(
        json({
          ...status,
          index: { ...status.index, backendAvailable: false },
        }),
      );
      previousLibrary.resolve(json(library));
    });
    expect(
      screen.queryByRole("button", { name: "查看 海边.jpg" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更新智能索引" })).toBeEnabled();
  });

  it("ignores a search completed after closing and reopening the panel", async () => {
    const previousSearch = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/search") ? previousSearch.promise : null,
      ),
    );
    const { rerender } = render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    submitQuery("海边");
    rerender(<PhotosPanel open={false} onClose={vi.fn()} />);
    rerender(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 晚餐.png" });
    await act(async () =>
      previousSearch.resolve(searchResult(library.items[0])),
    );
    expect(
      screen.getByRole("button", { name: "查看 晚餐.png" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "搜索照片" })).toHaveValue("");
  });

  it("does not replace an active query when an index-completion poll returns", async () => {
    const poll = deferred<Response>();
    const search = deferred<Response>();
    let tick: (() => void) | undefined;
    const setInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation(
      (handler, delay, ...args) => {
        if (delay === 2_000) {
          tick = handler as () => void;
          return 1_000_000;
        }
        return setInterval(handler, delay, ...args);
      },
    );
    let statusCalls = 0;
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/status"))
        return ++statusCalls === 1
          ? json({
              ...status,
              job: { ...status.job, state: "running", jobId: "current" },
            })
          : poll.promise;
      return url.endsWith("/search") ? search.promise : null;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    await waitFor(() => expect(tick).toBeDefined());
    act(() => {
      tick?.();
      tick?.();
    });
    expect(statusCalls).toBe(2); // Slow polling requests never overlap.
    submitQuery("晚餐");
    await act(async () =>
      poll.resolve(
        json({ ...status, job: { ...status.job, state: "succeeded" } }),
      ),
    );
    await act(async () => search.resolve(searchResult(library.items[1])));
    expect(
      screen.getByRole("button", { name: "查看 晚餐.png" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "查看 海边.jpg" }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes("/library?")),
    ).toHaveLength(1);
  });

  it("refreshes the unchanged browsing view after a completed index", async () => {
    const poll = deferred<Response>();
    let tick: (() => void) | undefined;
    const setInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation(
      (handler, delay, ...args) => {
        if (delay === 2_000) {
          tick = handler as () => void;
          return 1_000_000;
        }
        return setInterval(handler, delay, ...args);
      },
    );
    let statuses = 0;
    let libraries = 0;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.endsWith("/status"))
          return ++statuses === 1
            ? json({
                ...status,
                job: { ...status.job, state: "running", jobId: "current" },
              })
            : poll.promise;
        if (url.includes("/library?"))
          return json({
            ...library,
            total: 1,
            items: [library.items[libraries++ === 0 ? 0 : 1]],
          });
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    await waitFor(() => expect(tick).toBeDefined());
    act(() => tick?.());
    await act(async () =>
      poll.resolve(
        json({ ...status, job: { ...status.job, state: "succeeded" } }),
      ),
    );
    await screen.findByRole("button", { name: "查看 晚餐.png" });
    expect(libraries).toBe(2);
    expect(
      screen.queryByRole("button", { name: "查看 海边.jpg" }),
    ).not.toBeInTheDocument();
  });

  it("discards an index plan returned after closing the panel", async () => {
    const plan = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/plans/index") ? plan.promise : null,
      ),
    );
    const { rerender } = render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    fireEvent.click(screen.getByRole("button", { name: "更新智能索引" }));
    rerender(<PhotosPanel open={false} onClose={vi.fn()} />);
    rerender(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    await act(async () => plan.resolve(json(pendingIndexPlan)));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("does not execute an approved index after its panel session was closed", async () => {
    const approval = deferred<Response>();
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/plans/index")) return json(pendingIndexPlan);
      if (url.endsWith("/approvals")) return approval.promise;
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    fireEvent.click(screen.getByRole("button", { name: "更新智能索引" }));
    await screen.findByRole("alertdialog");
    fireEvent.change(screen.getByLabelText("设备管理员密码"), {
      target: { value: "password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始建立" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) =>
          String(url).endsWith("/approvals"),
        ),
      ).toBe(true),
    );
    rerender(<PhotosPanel open={false} onClose={vi.fn()} />);
    await act(async () =>
      approval.resolve(
        json({ approvalToken: "previous-session", expiresIn: 60 }),
      ),
    );
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).endsWith("/plans/index/apply"),
      ),
    ).toBe(false);
  });

  it("restores browsing pagination after the latest search fails", async () => {
    const search = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.endsWith("/search")) return search.promise;
        if (url.includes("/library?")) {
          const offset = Number(
            new URL(url, "http://echo.local").searchParams.get("offset"),
          );
          return json({
            ...library,
            total: 2,
            offset,
            items: [library.items[offset === 0 ? 0 : 1]],
          });
        }
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "加载更多 · 1 / 2" });
    submitQuery("暂时失败的搜索");
    expect(
      screen.getByRole("button", { name: "加载更多 · 1 / 2" }),
    ).toBeDisabled();
    await act(async () =>
      search.resolve(
        new Response(JSON.stringify({ detail: "try again" }), { status: 503 }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "加载更多 · 1 / 2" }));
    await screen.findByRole("button", { name: "查看 晚餐.png" });
  });

  it("does not replace an accepted index job with an older refresh status", async () => {
    // Keep the next polling interval independent of how long the approval UI takes.
    const tick = indexPolling();
    const oldStatus = deferred<Response>();
    const accepted = {
      ...indexJob("running", "new-job"),
      planId: pendingIndexPlan.planId,
    };
    let statuses = 0;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.endsWith("/status")) {
          statuses++;
          if (statuses === 2) return oldStatus.promise;
          if (statuses > 2)
            return json({ ...status, job: { ...accepted, state: "paused" } });
        }
        if (url.endsWith("/plans/index")) return json(pendingIndexPlan);
        if (url.endsWith("/approvals"))
          return json({ approvalToken: "once", expiresIn: 60 });
        if (url.endsWith("/plans/index/apply"))
          return json({ schema: "echo.photos.index-job.v1", job: accepted });
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    fireEvent.click(screen.getByRole("button", { name: "刷新照片库" }));
    expect(statuses).toBe(2);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "更新智能索引" }));
    });
    expect(screen.getByRole("alertdialog")).toBeVisible();
    fireEvent.change(screen.getByLabelText("设备管理员密码"), {
      target: { value: "password" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始建立" }));
    });
    expect(screen.getByRole("button", { name: "后台索引中" })).toBeDisabled();
    await act(async () =>
      oldStatus.resolve(
        json({
          ...status,
          index: { ...status.index, backendAvailable: false },
        }),
      ),
    );
    expect(screen.getByRole("button", { name: "后台索引中" })).toBeDisabled();
    expect(screen.queryByText(/智能索引组件尚未就绪/)).not.toBeInTheDocument();
    // A genuinely newer status must still update the accepted job.
    await act(async () => {
      tick();
    });
    expect(statuses).toBe(3);
    expect(screen.getByRole("button", { name: "索引已暂停" })).toBeDisabled();
  });
});
