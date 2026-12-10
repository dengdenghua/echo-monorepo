import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PhotosPanel } from "@/appliance/photos-panel";
import {
  cleanupPlan,
  deferred,
  emptyIndexedStatus,
  emptyIndexFetch,
  indexJob,
  indexPolling,
  initialFetch,
  json,
  library,
  readiness,
  searchResult,
  status,
  submitQuery,
} from "./photos-panel.test-helpers";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("hands a previewed photo to the existing Agent entry", async () => {
  vi.stubGlobal("fetch", initialFetch());
  const onAskAgent = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<PhotosPanel open onClose={onClose} onAskAgent={onAskAgent} />);
  await user.click(
    await screen.findByRole("button", { name: "查看 海边.jpg" }),
  );
  await user.click(screen.getByRole("button", { name: "交给 Agent" }));
  expect(onAskAgent).toHaveBeenCalledExactlyOnceWith({
    app: "photos",
    kind: "photo",
    path: "旅行/海边.jpg",
    query: "",
  });
  expect(onClose).toHaveBeenCalledOnce();
});

describe("PhotosPanel", () => {
  it("restores the search and previews only the exact requested photo", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/search") ? searchResult(library.items[0]!) : null,
      ),
    );
    render(
      <PhotosPanel
        open
        searchRequest={{ query: "海边", selectedPath: "旅行/海边.jpg" }}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "关闭照片预览" });
    expect(
      screen
        .getAllByRole("img", { name: "海边.jpg", exact: true })
        .some(
          (image) =>
            image.getAttribute("src") ===
            `/api/appliance/photos/original?path=${encodeURIComponent("旅行/海边.jpg")}`,
        ),
    ).toBe(true);
  });
  it("reports a missing requested photo instead of previewing another result", async () => {
    vi.stubGlobal("fetch", initialFetch());
    render(
      <PhotosPanel
        open
        searchRequest={{ query: "", selectedPath: "已移动.jpg" }}
        onClose={vi.fn()}
      />,
    );
    await screen.findByText(
      "已恢复相册视图，但当前结果中没有这张照片，可能已移动或不在当前页。",
    );
    expect(
      screen.queryByRole("button", { name: "关闭照片预览" }),
    ).not.toBeInTheDocument();
  });
  it("shows an Agent search in the photo window without a second submission", async () => {
    const fetch = initialFetch((url) =>
      url.endsWith("/search") ? searchResult(library.items[0]!) : null,
    );
    vi.stubGlobal("fetch", fetch);
    const request = { query: "海边" };
    const view = render(
      <PhotosPanel open searchRequest={request} onClose={vi.fn()} />,
    );
    await screen.findByText("海边.jpg");
    expect(screen.getByRole("textbox", { name: "搜索照片" })).toHaveValue(
      "海边",
    );
    expect(screen.queryByText("晚餐.png")).not.toBeInTheDocument();
    view.rerender(
      <PhotosPanel open searchRequest={request} onClose={vi.fn()} />,
    );
    expect(
      fetch.mock.calls.filter(([url]) => String(url).endsWith("/search")),
    ).toHaveLength(1);
  });
  it("previews residual annotations even when no photo or face rows remain", async () => {
    const current = emptyIndexedStatus();
    current.index.indexed = 0;
    current.index.faces = 0;
    const plan = {
      ...cleanupPlan,
      changes: [
        { field: "indexedPhotos", before: 0, after: 0 },
        { field: "faceRecords", before: 0, after: 0 },
        { field: "derivedRecords", before: 3, after: 0 },
      ],
    };
    const fetchMock = emptyIndexFetch((url) => {
      if (url.endsWith("/status")) return json(current);
      if (url.endsWith("/plans/index")) return json(plan);
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhotosPanel open onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "清理旧索引" }));
    await screen.findByRole("alertdialog", { name: "清理旧照片索引？" });
    expect(
      screen.getByText(/0 条旧照片索引和 0 条人脸记录，共 3 条关联索引记录/),
    ).toHaveTextContent("不删除、修改、移动或上传原图");
    expect(screen.getByRole("button", { name: "确认清理索引" })).toBeDisabled();
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/plans/index/apply"),
      ),
    ).toHaveLength(0);
  });

  it("previews empty-library cleanup counts and requires bound approval without model readiness", async () => {
    const poll = indexPolling();
    let current = emptyIndexedStatus();
    const fetchMock = emptyIndexFetch((url) => {
      if (url.endsWith("/status")) return json(current);
      if (url.endsWith("/approvals"))
        return json({ approvalToken: "cleanup-once", expiresIn: 60 });
      if (url.endsWith("/plans/index/apply")) {
        current = emptyIndexedStatus({
          ...indexJob("running", "cleanup-job"),
          cleanupOnly: true,
          planId: cleanupPlan.planId,
        });
        return json({ schema: "echo.photos.index-job.v1", job: current.job });
      }
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<PhotosPanel open onClose={vi.fn()} />);
    const cleanup = await screen.findByRole("button", { name: "清理旧索引" });
    expect(cleanup).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "人物聚类" })).toBeDisabled();
    await user.click(cleanup);
    expect(
      await screen.findByRole("alertdialog", { name: "清理旧照片索引？" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/2 条旧照片索引和 4 条人脸记录，共 9 条关联索引记录/),
    ).toHaveTextContent("不删除、修改、移动或上传原图");
    expect(screen.getByText(/人物名称和类别设置会保留/)).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/plans/index/apply"),
      ),
    ).toHaveLength(0);
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认清理索引" }));
    expect(
      await screen.findByRole("button", { name: "后台清理旧索引中" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "停止清理" })).toBeEnabled();
    const approvalRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/approvals"),
    );
    expect(JSON.parse(String(approvalRequest?.[1]?.body))).toEqual({
      action: "photos.index.build",
      target: cleanupPlan.planId,
      password: "device-password",
    });
    const applyRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/plans/index/apply"),
    );
    expect(JSON.parse(String(applyRequest?.[1]?.body))).toEqual({
      planId: cleanupPlan.planId,
      includeFaces: false,
    });
    expect(applyRequest?.[1]?.headers).toMatchObject({
      "X-Echo-Approval": "cleanup-once",
    });
    current = {
      ...current,
      index: {
        ...current.index,
        cleanupAvailable: false,
        indexed: 0,
        faces: 0,
      },
      job: {
        ...current.job,
        state: "succeeded",
        result: { indexed: 0, faces: 0, removed: 2, embedded: 0, reused: 0 },
      },
    };
    await act(async () => poll());
    expect(
      screen.getByText(/旧照片索引及关联记录已清理，原图未被删除/),
    ).toHaveTextContent("当前剩余 0 条照片索引");
    expect(
      screen.queryByRole("button", { name: "清理旧索引" }),
    ).not.toBeInTheDocument();
  });

  it("restores a cleanup job after reopening, stops it, and allows a fresh plan after cancellation", async () => {
    const poll = indexPolling();
    let currentJob = {
      ...indexJob("running", "cleanup-job"),
      cleanupOnly: true,
    };
    const fetchMock = emptyIndexFetch((url) => {
      if (url.endsWith("/status")) return json(emptyIndexedStatus(currentJob));
      if (url.endsWith("/cancel")) {
        currentJob = { ...currentJob, state: "cancelling" };
        return json({ schema: "echo.photos.index-job.v1", job: currentJob });
      }
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "停止清理" });
    view.rerender(<PhotosPanel open={false} onClose={vi.fn()} />);
    view.rerender(<PhotosPanel open onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "停止清理" }));
    await screen.findByRole("button", { name: "正在停止索引清理" });
    currentJob = { ...currentJob, state: "cancelled" };
    await act(async () => poll());
    expect(
      screen.getByText(/本次索引清理已取消，可以重新预览后清理/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清理旧索引" }));
    await screen.findByRole("alertdialog", { name: "清理旧照片索引？" });
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/plans/index/apply"),
      ),
    ).toHaveLength(0);
  });

  it("discards a stale cleanup confirmation and requires a fresh plan after an apply conflict", async () => {
    let planned = 0;
    const fetchMock = emptyIndexFetch((url) => {
      if (url.endsWith("/plans/index")) {
        planned += 1;
        return json({
          ...cleanupPlan,
          planId: planned === 1 ? cleanupPlan.planId : "d".repeat(64),
        });
      }
      if (url.endsWith("/approvals"))
        return json({ approvalToken: "cleanup-once", expiresIn: 60 });
      if (url.endsWith("/plans/index/apply"))
        return new Response(
          JSON.stringify({ detail: "照片索引计划已变化，请重新确认" }),
          { status: 409 },
        );
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<PhotosPanel open onClose={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: "清理旧索引" }));
    await screen.findByRole("alertdialog", { name: "清理旧照片索引？" });
    await user.type(screen.getByLabelText("设备管理员密码"), "device-password");
    await user.click(screen.getByRole("button", { name: "确认清理索引" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "清理旧索引" }));
    await screen.findByRole("alertdialog", { name: "清理旧照片索引？" });
    expect(planned).toBe(2);
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).endsWith("/approvals"),
      ),
    ).toHaveLength(1);
  });

  it("reports interrupted cleanup honestly and re-previews instead of claiming automatic recovery", async () => {
    vi.stubGlobal(
      "fetch",
      emptyIndexFetch((url) =>
        url.endsWith("/status")
          ? json(
              emptyIndexedStatus({
                ...indexJob("failed"),
                cleanupOnly: true,
                error: "service_restart_interrupted",
              }),
            )
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "清理因服务重启而中断，请重新预览清理计划",
    );
    fireEvent.click(screen.getByRole("button", { name: "清理旧索引" }));
    await screen.findByRole("alertdialog", { name: "清理旧照片索引？" });
  });

  it.each(["unavailable", "member", "scan-errors"])(
    "does not invent cleanup permission when %s",
    async (reason) => {
      const current = emptyIndexedStatus();
      if (reason === "member") current.index.canManage = false;
      else current.index.cleanupAvailable = false;
      if (reason === "scan-errors") current.library.scanErrors = 1;
      const fetchMock = emptyIndexFetch((url) =>
        url.endsWith("/status") ? json(current) : null,
      );
      vi.stubGlobal("fetch", fetchMock);
      render(<PhotosPanel open onClose={vi.fn()} />);
      await screen.findByRole("button", { name: "更新智能索引" });
      expect(
        screen.queryByRole("button", { name: "清理旧索引" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "更新智能索引" }),
      ).toBeDisabled();
      if (reason === "scan-errors")
        expect(screen.getByRole("alert")).toHaveTextContent(
          "部分照片目录未能读取",
        );
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).endsWith("/plans/index"),
        ),
      ).toHaveLength(0);
    },
  );

  it.each(["missing-counts", "blocked"])(
    "does not request approval for an unsafe cleanup plan: %s",
    async (reason) => {
      const plan =
        reason === "blocked"
          ? {
              ...cleanupPlan,
              ready: false,
              blockers: [{ code: "NO_IMAGES", message: "请重新扫描" }],
            }
          : { ...cleanupPlan, changes: [] };
      const fetchMock = emptyIndexFetch((url) =>
        url.endsWith("/plans/index") ? json(plan) : null,
      );
      vi.stubGlobal("fetch", fetchMock);
      render(<PhotosPanel open onClose={vi.fn()} />);
      fireEvent.click(
        await screen.findByRole("button", { name: "清理旧索引" }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "清理旧索引" }),
        ).toBeEnabled(),
      );
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).endsWith("/approvals"),
        ),
      ).toHaveLength(0);
    },
  );
  it("offers cancellation only after explicit management permission is reported", async () => {
    vi.stubGlobal(
      "fetch",
      initialFetch((url) =>
        url.endsWith("/status")
          ? json({
              ...status,
              index: { ...status.index, canManage: undefined },
              job: indexJob("running"),
            })
          : null,
      ),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "查看 海边.jpg" });
    expect(
      screen.queryByRole("button", { name: "停止索引" }),
    ).not.toBeInTheDocument();
  });

  it("locks duplicate cancellation requests and polls until cancelled without replacing search results", async () => {
    const poll = indexPolling();
    const cancellation = deferred<Response>();
    let currentJob = indexJob("running");
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/status")) return json({ ...status, job: currentJob });
      if (url.endsWith("/cancel")) return cancellation.promise;
      if (url.endsWith("/search")) return searchResult(library.items[1]);
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhotosPanel open onClose={vi.fn()} />);
    const stop = await screen.findByRole("button", { name: "停止索引" });
    act(() => {
      fireEvent.click(stop);
      fireEvent.click(stop);
    });
    expect(screen.getByRole("button", { name: "正在请求停止" })).toBeDisabled();
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/cancel")),
    ).toHaveLength(1);
    currentJob = indexJob("cancelling");
    await act(async () =>
      cancellation.resolve(
        json({ schema: "echo.photos.index-job.v1", job: currentJob }),
      ),
    );
    expect(screen.getByRole("button", { name: "正在停止" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "正在停止索引" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "人物聚类" })).toBeDisabled();
    submitQuery("晚餐");
    await screen.findByText("本地语义结果 · 1 张");
    currentJob = indexJob("cancelled");
    await act(async () => poll());
    expect(
      screen.getByText("本次索引已取消，可以重新更新。"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更新智能索引" })).toBeEnabled();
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

  it("discards a status read started before an accepted cancellation", async () => {
    const poll = indexPolling();
    const oldPoll = deferred<Response>();
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.endsWith("/status")) {
          reads += 1;
          return reads === 2
            ? oldPoll.promise
            : json({
                ...status,
                job: indexJob(reads === 1 ? "running" : "cancelled"),
              });
        }
        if (url.endsWith("/cancel"))
          return json({
            schema: "echo.photos.index-job.v1",
            job: indexJob("cancelling"),
          });
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    await screen.findByRole("button", { name: "停止索引" });
    act(() => poll());
    fireEvent.click(screen.getByRole("button", { name: "停止索引" }));
    await screen.findByRole("button", { name: "正在停止索引" });
    // An old read may remain stalled. Cancellation polling must still advance.
    await act(async () => poll());
    expect(await screen.findByText(/本次索引已取消/)).toBeInTheDocument();
    await act(async () =>
      oldPoll.resolve(json({ ...status, job: indexJob("running") })),
    );
    expect(
      screen.queryByRole("button", { name: "停止索引" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/本次索引已取消/)).toBeInTheDocument();
  });

  it("accepts an already committed result returned by cancellation", async () => {
    const finished = {
      ...indexJob("succeeded"),
      result: { indexed: 12, reused: 10, embedded: 2, removed: 3 },
    };
    let cancelled = false;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.endsWith("/status"))
          return json({
            ...status,
            job: cancelled ? finished : indexJob("running"),
          });
        if (url.endsWith("/cancel")) {
          cancelled = true;
          return json({ schema: "echo.photos.index-job.v1", job: finished });
        }
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "停止索引" }));
    await screen.findByText("智能索引已更新，当前共 12 张照片。");
    expect(
      screen.getByText("复用 10 张 · 更新 2 张 · 移除 3 条旧索引"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/本次索引已取消/)).not.toBeInTheDocument();
  });

  it("does not regress a completed job when its cancellation response arrives last", async () => {
    const poll = indexPolling();
    const cancellation = deferred<Response>();
    let reads = 0;
    vi.stubGlobal(
      "fetch",
      initialFetch((url) => {
        if (url.endsWith("/status"))
          return json({
            ...status,
            job:
              ++reads === 1
                ? indexJob("running")
                : {
                    ...indexJob("succeeded"),
                    result: { indexed: 2, reused: 2, embedded: 0, removed: 0 },
                  },
          });
        if (url.endsWith("/cancel")) return cancellation.promise;
        return null;
      }),
    );
    render(<PhotosPanel open onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "停止索引" }));
    await act(async () => poll());
    await screen.findByText("智能索引已更新，当前共 2 张照片。");
    await act(async () =>
      cancellation.resolve(
        json({
          schema: "echo.photos.index-job.v1",
          job: indexJob("cancelling"),
        }),
      ),
    );
    expect(
      screen.getByText("复用 2 张 · 更新 0 张 · 移除 0 条旧索引"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/正在停止索引/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更新智能索引" })).toBeEnabled();
  });

  it("keeps a conflict visible and refreshes status before allowing a retry", async () => {
    let reads = 0;
    const fetchMock = initialFetch((url) => {
      if (url.endsWith("/status")) {
        reads += 1;
        return json({ ...status, job: indexJob("running") });
      }
      if (url.endsWith("/cancel"))
        return new Response(
          JSON.stringify({
            detail: {
              error: "photo_index_not_owner",
              message: "任务由另一服务执行，请在该服务停止索引。",
            },
          }),
          { status: 409 },
        );
      return null;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<PhotosPanel open onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "停止索引" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "当前连接无法停止该任务，请刷新状态后重试。",
    );
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.getByRole("button", { name: "停止索引" })).toBeEnabled();
    expect(screen.queryByText(/本次索引已取消/)).not.toBeInTheDocument();
  });

  it.each([200, 409])(
    "ignores a cancellation response (%s) from a closed panel session",
    async (httpStatus) => {
      const cancellation = deferred<Response>();
      let reopened = false;
      vi.stubGlobal(
        "fetch",
        initialFetch((url) => {
          if (url.endsWith("/status"))
            return json({
              ...status,
              job: indexJob("running", reopened ? "new-job" : "old-job"),
            });
          if (url.endsWith("/cancel")) return cancellation.promise;
          return null;
        }),
      );
      const { rerender } = render(<PhotosPanel open onClose={vi.fn()} />);
      fireEvent.click(await screen.findByRole("button", { name: "停止索引" }));
      rerender(<PhotosPanel open={false} onClose={vi.fn()} />);
      reopened = true;
      rerender(<PhotosPanel open onClose={vi.fn()} />);
      await screen.findByRole("button", { name: "停止索引" });
      await act(async () =>
        cancellation.resolve(
          new Response(
            JSON.stringify(
              httpStatus === 200
                ? {
                    schema: "echo.photos.index-job.v1",
                    job: indexJob("cancelled", "old-job"),
                  }
                : {
                    detail: {
                      error: "photo_index_job_changed",
                      message: "旧任务已失效",
                    },
                  },
            ),
            { status: httpStatus },
          ),
        ),
      );
      expect(screen.getByRole("button", { name: "停止索引" })).toBeEnabled();
      expect(
        screen.queryByText(/本次索引已取消|旧任务已失效/),
      ).not.toBeInTheDocument();
    },
  );
});
