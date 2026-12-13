import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskApprovalDialog } from "./task-approval-dialog";
import type { EchoTaskProjection } from "./task-space";
import type { ApprovalConsent } from "./task-approval-consent";
import {
  captureComputerScreen,
  captureComputerWindowPreview,
  getComputerStatus,
} from "@/core/computer/api";

vi.mock("@/appliance/auth", () => ({
  authHeader: () => ({ Authorization: "Bearer test" }),
}));

vi.mock("@/core/computer/api", () => ({
  getComputerStatus: vi.fn(),
  captureComputerScreen: vi.fn(),
  captureComputerWindowPreview: vi.fn(),
}));

function buildConsent(
  overrides?: Partial<EchoTaskProjection["approval"]>,
): ApprovalConsent {
  const task: EchoTaskProjection = {
    id: "task-1",
    source: "echo-agent",
    threadId: "thr-1",
    parentTaskId: null,
    kind: "task",
    title: "提交企业报销单",
    summary: null,
    status: "waiting_approval",
    displayStatus: "waiting_approval",
    progressPercent: 50,
    mode: "code",
    agentId: "operator",
    runtimeCapabilityGroups: [],
    capabilityDecisions: [],
    approval: {
      required: true,
      version: "v1",
      tool: "computer_click",
      action: "click",
      reason: "将在订单系统点击“提交订单”按钮",
      ...overrides,
    },
    activity: [],
    startedAt: null,
    updatedAt: null,
    completedAt: null,
    terminalReason: null,
    latestCheckpointId: null,
  };
  return {
    task,
    approved: true,
    actor: "local",
    credential: null,
    sessionRevision: 0,
  };
}

describe("TaskApprovalDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getComputerStatus).mockResolvedValue({
      ok: true,
      ready: true,
      pyautogui_available: true,
      uia_available: true,
      screen: { width: 1000, height: 500 },
      skills: [],
      mode: "preview-confirm-execute-with-lease",
    });
    vi.mocked(captureComputerWindowPreview).mockResolvedValue({
      ok: true,
      data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
      target: { title: "订单 ERP" },
    } as never);
    vi.mocked(captureComputerScreen).mockResolvedValue({
      ok: true,
      data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("blocks a request at its precise deadline while review is still open", () => {
    vi.useFakeTimers();
    render(
      <TaskApprovalDialog
        consent={buildConsent({
          tool: "files",
          action: "list",
          expiresAt: new Date(Date.now() + 3200).toISOString(),
        })}
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    const confirm = screen.getByRole("button", { name: "确认" });
    act(() => vi.advanceTimersByTime(3199));
    expect(confirm).toBeEnabled();
    act(() => vi.advanceTimersByTime(1));
    expect(confirm).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("已到任务时限");
    expect(screen.getByRole("button", { name: "取消" })).toBeEnabled();
  });

  it.each(
    [
      [{ action: { action: "click" } }, { action: { action: "click" } }],
      [{ action: { action: "type" } }],
    ].map((actions) => ({ actions })),
  )(
    "does not capture a screen for ambiguous or unrelated device actions",
    async ({ actions }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ pending_actions: actions })),
      );
      await act(async () => {
        render(
          <TaskApprovalDialog
            consent={buildConsent()}
            busy={false}
            onCancel={vi.fn()}
            onConfirm={vi.fn()}
          />,
        );
      });
      expect(getComputerStatus).toHaveBeenCalledOnce();
      expect(captureComputerScreen).not.toHaveBeenCalled();
      expect(captureComputerWindowPreview).not.toHaveBeenCalled();
      expect(screen.queryByTestId("approval-visual-preview")).toBeNull();
    },
  );

  it("renders standard non-GUI approval without visual preview", () => {
    render(
      <TaskApprovalDialog
        consent={buildConsent({ tool: "bash", action: "run command" })}
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(screen.getByText("批准这个操作？")).toBeInTheDocument();
    expect(screen.queryByTestId("approval-visual-preview")).toBeNull();
  });

  it("renders visual red-box grounding preview and target reticle for pending GUI actions", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            pending_actions: [
              {
                action: {
                  action: "click",
                  x: 500,
                  y: 250,
                  matched_control: {
                    name: "提交订单",
                    control_type: "Button",
                    rect: { left: 450, top: 220, right: 550, bottom: 280 },
                  },
                  automation_target: {
                    kind: "desktop_window",
                    source: "computer",
                    id: "win32:100:2",
                    title: "订单 ERP",
                    app_name: "ERP.exe",
                  },
                },
                risk: { level: "medium", reason: "clicks submit button" },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <TaskApprovalDialog
        consent={buildConsent()}
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const preview = await screen.findByTestId("approval-visual-preview");
    expect(preview).toHaveTextContent("ERP.exe · 订单 ERP");
    expect(preview).toHaveTextContent("提交订单 (Button)");
    expect(preview).toHaveTextContent("(500, 250)");

    const reticle = screen.getByTestId("approval-target-reticle");
    expect(reticle).toHaveStyle({ left: "50%", top: "50%" });
    await waitFor(() => {
      expect(captureComputerWindowPreview).toHaveBeenCalledOnce();
    });
  });
});
