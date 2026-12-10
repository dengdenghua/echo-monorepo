import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileOrganizationPanel } from "./file-organization-panel";
import { downloadFile } from "./files";
import {
  baseUrl,
  deferred,
  jsonResponse,
  organizationPlan,
  organizationResult,
  planId,
  undoId,
} from "./file-organization.test-support";
import {
  approve,
  preview,
  receiptStorageKey as key,
  server,
} from "./file-organization-panel.test-helpers";

vi.mock("./files", () => ({
  downloadFile: vi.fn().mockResolvedValue(undefined),
}));

beforeEach(() => {
  localStorage.clear();
  vi.mocked(downloadFile).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

vi.setConfig({ testTimeout: 20_000 });

describe("NAS document organization flow · results, recovery & cancellation", () => {
  it("shows conflicts and retries the same plan only after a fresh approval", async () => {
    let attempts = 0;
    const mixed = organizationResult({
      state: "partial",
      counts: {
        moved: 0,
        conflicts: 1,
        failed: 0,
        pending: 0,
        uncertain: 0,
        skipped: 0,
      },
      results: [
        {
          ...organizationResult().results[0]!,
          status: "conflict",
          committed: false,
          reason: "destination_exists",
          actualPath: "receipts/invoice.txt",
        },
      ],
    });
    const fetch = server((url) =>
      url.endsWith("/apply")
        ? jsonResponse(++attempts === 1 ? mixed : organizationResult())
        : undefined,
    );
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    const user = await preview();
    await approve(user);
    await screen.findByText("目标已有同名文件，未覆盖");
    expect(screen.queryByText("本次整理已完成")).not.toBeInTheDocument();
    await approve(user, "重试未完成项");
    await screen.findByText("可确认的文件已处理，其余文件待确认");
    expect(
      fetch.mock.calls.filter(([url]) => url === "/api/appliance/approvals"),
    ).toHaveLength(2);
    expect(
      fetch.mock.calls
        .filter(([url]) => url.endsWith("/apply"))
        .map(([url]) => url),
    ).toEqual([`${baseUrl}/${planId}/apply`, `${baseUrl}/${planId}/apply`]);
  });

  it("does not invent original links or offer retries for uncertain locations", async () => {
    server((url) =>
      url.endsWith("/apply")
        ? jsonResponse(
            organizationResult({
              state: "uncertain",
              counts: {
                moved: 0,
                conflicts: 0,
                failed: 0,
                pending: 0,
                uncertain: 1,
                skipped: 0,
              },
              results: [
                {
                  ...organizationResult().results[0]!,
                  status: "uncertain",
                  committed: null,
                  actualPath: null,
                  recoveryPaths: ["receipts/.pending-recovery"],
                  reason: "recovery_required",
                },
              ],
            }),
          )
        : undefined,
    );
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    await approve(await preview());
    await screen.findByText("部分结果待核实");
    expect(
      screen.queryByRole("button", { name: "下载原件" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "重试未完成项" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("保留的恢复副本：receipts/.pending-recovery"),
    ).toBeInTheDocument();
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("recovers a committed result after the apply response is lost", async () => {
    server((url) => {
      if (url.endsWith("/apply"))
        return Promise.reject(new TypeError("connection closed"));
      if (url.endsWith("/result")) return jsonResponse(organizationResult());
    });
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    await approve(await preview());
    await screen.findByText("可确认的文件已处理，其余文件待确认");
    expect(
      screen.queryByRole("button", { name: "重试未完成项" }),
    ).not.toBeInTheDocument();
    expect(localStorage.getItem(key)).toBe(planId);
  });

  it("preserves an explicit apply conflict and permits confirmation again when no receipt exists", async () => {
    server((url) =>
      url.endsWith("/apply")
        ? jsonResponse(
            {
              detail: {
                error: "plan_busy",
                message: "计划正在被其他请求检查，请稍后重试",
              },
            },
            409,
          )
        : undefined,
    );
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    await approve(await preview());
    await screen.findByText("计划正在被其他请求检查，请稍后重试");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "确认整理计划" }),
      ).toBeEnabled(),
    );
    expect(screen.queryByText("本次整理已完成")).not.toBeInTheDocument();
  });

  it("reopens with server-authorized receipts, storing only the plan ID", async () => {
    localStorage.setItem(key, planId);
    const fetch = server((url) => {
      if (url === `${baseUrl}/${planId}`)
        return jsonResponse(organizationPlan());
      if (url.endsWith("/result")) return jsonResponse(organizationResult());
    });
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    await screen.findByText("可确认的文件已处理，其余文件待确认");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}?path=receipts`,
      `${baseUrl}/${planId}`,
      `${baseUrl}/${planId}/result`,
    ]);
    expect(localStorage.getItem(key)).toBe(planId);
    expect(fetch.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it("does not treat a local discovery pointer as permission to read another member's files", async () => {
    localStorage.setItem(key, planId);
    server((url) =>
      url === `${baseUrl}/${planId}`
        ? jsonResponse({ detail: "forbidden" }, 403)
        : undefined,
    );
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    await screen.findByText("当前账户无权执行此操作，请重新检查目录权限");
    expect(screen.queryByText("receipts/invoice.txt")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "确认整理计划" }),
    ).not.toBeInTheDocument();
  });

  it("ignores old directory preview responses after navigation", async () => {
    const old = deferred<Response>();
    server((url, init) =>
      url === baseUrl
        ? JSON.parse(String(init?.body)).path === "receipts"
          ? old.promise
          : jsonResponse(
              organizationPlan({
                path: "new",
                planId: undoId,
                approval: { action: "files.organize.apply", target: undoId },
                entries: [],
              }),
            )
        : undefined,
    );
    const view = render(
      <FileOrganizationPanel path="receipts" onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "生成整理预览" }));
    view.rerender(<FileOrganizationPanel path="new" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "生成整理预览" }));
    await screen.findByText("此目录没有可整理文件");
    await act(async () => {
      old.resolve(jsonResponse(organizationPlan()));
    });
    expect(screen.queryByText("receipts/invoice.txt")).not.toBeInTheDocument();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("does not execute a late approval after the panel is closed", async () => {
    const approval = deferred<Response>();
    const fetch = server((url) =>
      url === "/api/appliance/approvals" ? approval.promise : undefined,
    );
    const view = render(
      <FileOrganizationPanel path="receipts" onClose={vi.fn()} />,
    );
    await approve(await preview());
    view.unmount();
    await act(async () => {
      approval.resolve(
        jsonResponse({ approvalToken: "late-token", expiresIn: 90 }),
      );
    });
    expect(fetch.mock.calls.some(([url]) => url.endsWith("/apply"))).toBe(
      false,
    );
  });

  it("cancels only future work and keeps committed moves; duplicate cancellation is disabled", async () => {
    const applied = deferred<Response>();
    const stopped = deferred<Response>();
    const fetch = server((url) => {
      if (url.endsWith("/apply")) return applied.promise;
      if (url.endsWith("/cancel")) return stopped.promise;
    });
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    const user = await preview();
    await approve(user);
    const cancel = await screen.findByRole("button", { name: "停止后续处理" });
    await user.dblClick(cancel);
    expect(
      fetch.mock.calls.filter(([url]) => url.endsWith("/cancel")),
    ).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "正在请求停止…" }),
    ).toBeDisabled();
    await act(async () => {
      stopped.resolve(
        jsonResponse(
          organizationResult({
            state: "cancelled",
            counts: { ...organizationResult().counts, pending: 1 },
          }),
        ),
      );
    });
    await screen.findByText("已停止后续处理");
    expect(screen.getByText(/已完成的移动保留/)).toBeInTheDocument();
    await act(async () => {
      applied.resolve(
        jsonResponse(
          organizationResult({ state: "running", executionComplete: false }),
        ),
      );
    });
    expect(screen.getByText("已停止后续处理")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "停止后续处理" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "预览撤销本次操作" }),
    ).toBeEnabled();
  });

  it("does not let an old in-flight status read overwrite the final apply receipt", async () => {
    const applied = deferred<Response>();
    const poll = deferred<Response>();
    const fetch = server((url) => {
      if (url.endsWith("/apply")) return applied.promise;
      if (url.endsWith("/result")) return poll.promise;
    });
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    const user = await preview();
    await approve(user);
    await user.click(screen.getByRole("button", { name: "刷新结果" }));
    expect(fetch.mock.calls.some(([url]) => url.endsWith("/result"))).toBe(
      true,
    );
    await act(async () => {
      applied.resolve(jsonResponse(organizationResult()));
    });
    await screen.findByText("可确认的文件已处理，其余文件待确认");
    await act(async () => {
      poll.resolve(
        jsonResponse(
          organizationResult({ state: "running", executionComplete: false }),
        ),
      );
    });
    expect(screen.queryByText("正在处理文件")).not.toBeInTheDocument();
    expect(
      screen.getByText("可确认的文件已处理，其余文件待确认"),
    ).toBeInTheDocument();
  });

  it("exports the actual result receipt without persisting it in browser storage", async () => {
    server();
    const create = vi.fn().mockReturnValue("blob:receipt");
    const revoke = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    const user = await preview();
    await approve(user);
    await screen.findByText("可确认的文件已处理，其余文件待确认");
    await user.click(screen.getByRole("button", { name: "下载结果清单" }));
    expect(create).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledOnce();
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem(key)).toBe(planId);
  });

  it("automatically polls running work until the authoritative terminal receipt arrives", async () => {
    const fetch = server((url) => {
      if (url.endsWith("/apply"))
        return jsonResponse(
          organizationResult({
            state: "running",
            executionComplete: false,
            counts: { ...organizationResult().counts, moved: 0, pending: 1 },
          }),
        );
      if (url.endsWith("/result")) return jsonResponse(organizationResult());
    });
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    await preview();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const user = userEvent.setup();
    await approve(user);
    expect(screen.getByText("正在处理文件")).toBeInTheDocument();
    expect(
      fetch.mock.calls.filter(([url]) => url.endsWith("/result")),
    ).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(
      screen.getByText("可确认的文件已处理，其余文件待确认"),
    ).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(
      fetch.mock.calls.filter(([url]) => url.endsWith("/result")),
    ).toHaveLength(1);
  });

  it("keeps a failed cancellation visible while running status is refreshed", async () => {
    server((url) => {
      if (url.endsWith("/apply") || url.endsWith("/result"))
        return jsonResponse(
          organizationResult({ state: "running", executionComplete: false }),
        );
      if (url.endsWith("/cancel"))
        return jsonResponse(
          {
            detail: {
              error: "cancel_unavailable",
              message: "当前执行暂时无法停止，请继续核实结果",
            },
          },
          409,
        );
    });
    render(<FileOrganizationPanel path="receipts" onClose={vi.fn()} />);
    const user = await preview();
    await approve(user);
    await user.click(screen.getByRole("button", { name: "停止后续处理" }));
    await screen.findByText("当前执行暂时无法停止，请继续核实结果");
    await user.click(screen.getByRole("button", { name: "刷新结果" }));
    expect(
      screen.getByText("当前执行暂时无法停止，请继续核实结果"),
    ).toBeInTheDocument();
    expect(screen.queryByText("已停止后续处理")).not.toBeInTheDocument();
  });
});
