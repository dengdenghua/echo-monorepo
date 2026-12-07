import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AGENT_WORKBENCH_FOCUS_EVENT } from "@/components/workspace/agent-workbench-events";
import { renderWithProviders } from "@/test/harness";
import { MemberDeliveryBubbles } from "./member-delivery-bubbles";

describe("MemberDeliveryBubbles", () => {
  it("renders per-member delivery cards and focuses the member independent process on click", async () => {
    const user = userEvent.setup();
    const focusSpy = vi.fn();
    window.addEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
    try {
      renderWithProviders(
        <MemberDeliveryBubbles
          members={[
            { id: "kane", name: "Kane" },
            { id: "luna", name: "Luna" },
          ]}
          tasks={[
            {
              id: "t-1",
              member_id: "kane",
              actor_id: "u1",
              title: "架构分析",
              status: "done",
              result: "1. 保持统一对话入口\n2. 桌面连续操作串行互斥",
              dependencies: [],
              waiting_for: [],
              background: true,
            },
            {
              id: "t-2",
              member_id: "luna",
              actor_id: "u1",
              title: "交互方案",
              status: "done",
              result: "卡片状态明确展示等待原因",
              dependencies: [],
              waiting_for: [],
              background: true,
            },
          ]}
        />,
      );

      expect(screen.getByTestId("member-delivery-bubbles")).toBeVisible();
      expect(screen.getByText("Kane")).toBeVisible();
      expect(screen.getByText("Luna")).toBeVisible();
      expect(screen.getByText(/保持统一对话入口/)).toBeVisible();
      const images = Array.from(
        screen.getByTestId("member-delivery-bubbles").querySelectorAll("img"),
      ).map((img) => img.getAttribute("src") ?? "");
      expect(images.some((src) => src.includes("/api/agents/kane/avatar"))).toBe(
        true,
      );
      expect(images.some((src) => src.includes("/api/agents/luna/avatar"))).toBe(
        true,
      );

      await user.click(screen.getByRole("button", { name: "查看 Kane 独立进程" }));
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect((focusSpy.mock.calls[0]?.[0] as CustomEvent).detail).toMatchObject({
        agentId: "kane",
        tab: "agent",
        view: "screen",
      });
    } finally {
      window.removeEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
    }
  });
});
