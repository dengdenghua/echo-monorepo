import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/harness";

import type { PendingApproval, Turn } from "@/core/realtime/items";
import { EchoTaskSticker, plainSummaryLine } from "./echo-task-sticker";

const turn: Turn = {
  id: "turn-1",
  threadId: "assistant-1",
  status: "inProgress",
  startedAt: "2026-12-09T09:00:00Z",
  completedAt: null,
  error: null,
  items: [],
};
const approval: PendingApproval = {
  requestId: 1,
  method: "item/commandExecution/requestApproval",
  params: { threadId: turn.threadId, turnId: turn.id },
  createdAt: turn.startedAt,
};
const finished: Turn = {
  ...turn,
  status: "completed",
  items: [
    {
      type: "agentMessage",
      id: "answer",
      status: "completed",
      createdAt: turn.startedAt,
      text: "Meeting at 15:00",
    },
  ],
};

describe("EchoTaskSticker", () => {
  it.each([
    ["zh-CN", "接住了", "等你拍板", "搞定"],
    ["en-US", "On it!", "Ready for your approval", "All done!"],
    ["ja-JP", "任せて！", "承認をお願いします", "できたよ！"],
    ["ko-KR", "맡겨 주세요!", "승인해 주세요", "다 됐어요!"],
  ])(
    "follows the active turn and renders captions in %s",
    (locale, received, waiting, done) => {
      const props = {
        locale,
        turn,
        completed: false,
        approvals: [],
        onReviewApproval: vi.fn(),
      };
      const { rerender } = renderWithProviders(<EchoTaskSticker {...props} />);
      expect(screen.getByRole("status")).toHaveTextContent(received);
      rerender(<EchoTaskSticker {...props} approvals={[approval]} />);
      expect(screen.getByRole("status")).toHaveTextContent(waiting);
      rerender(
        <EchoTaskSticker
          {...props}
          approvals={[{ ...approval, params: { turnId: "previous" } }]}
        />,
      );
      expect(screen.getByRole("status")).toHaveTextContent(received);
      rerender(<EchoTaskSticker {...props} turn={finished} completed />);
      expect(screen.getByRole("status")).toHaveTextContent(done);
    },
  );

  it("keeps failure, interruption and unfinished work free of success stickers", () => {
    const props = {
      locale: "en-US",
      approvals: [approval],
      completed: false,
      onReviewApproval: vi.fn(),
    };
    const { rerender } = render(<EchoTaskSticker {...props} />);
    expect(screen.queryByRole("status")).toBeNull();
    for (const status of [
      "failed",
      "interrupted",
      "cancelled",
      "completed",
    ] as const) {
      rerender(<EchoTaskSticker {...props} turn={{ ...turn, status }} />);
      expect(screen.queryByRole("status")).toBeNull();
    }
    const refused: Turn = {
      ...turn,
      status: "completed",
      items: [
        {
          id: "approval-1",
          type: "approval",
          status: "completed",
          createdAt: turn.startedAt,
          requestId: "1",
          method: approval.method,
          params: approval.params,
          targetItemId: null,
          decision: "declined",
          resolvedAt: turn.startedAt,
        },
      ],
    };
    rerender(<EchoTaskSticker {...props} turn={refused} completed />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("strips markdown markers from the sticker summary line", () => {
    expect(
      plainSummaryLine(
        "---\n**结论：本次巡检在 `e:\\AGENT\\echo-monorepo` 处拦截**\n后续",
      ),
    ).toBe("结论：本次巡检在 e:\\AGENT\\echo-monorepo 处拦截");
    expect(plainSummaryLine("### [报告](https://example.com) 已就绪")).toBe(
      "报告 已就绪",
    );
  });

  it("reviews the matching request and opens the completed turn's own answer", () => {
    const review = vi.fn();
    const props = {
      locale: "en-US",
      turn,
      completed: false,
      onReviewApproval: review,
      approvals: [
        { ...approval, requestId: 2, params: { turnId: "other" } },
        approval,
      ],
    };
    const { rerender } = renderWithProviders(<EchoTaskSticker {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: /Ready for your approval/ }),
    );
    expect(review).toHaveBeenCalledWith(approval);
    rerender(<EchoTaskSticker {...props} turn={finished} completed />);
    fireEvent.click(screen.getByRole("button", { name: /All done!/ }));
    expect(
      screen.getByRole("dialog", { name: "Task result" }),
    ).toHaveTextContent("Meeting at 15:00");
  });
});
