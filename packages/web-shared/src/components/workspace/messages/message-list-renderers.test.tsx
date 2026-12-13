import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Message } from "@/core/api/types";
import { enUS } from "@/core/i18n/locales/en-US";
import { zhCN } from "@/core/i18n/locales/zh-CN";
import type { MessageGroup } from "@/core/messages/utils";
import { renderWithProviders } from "@/test/harness";

import { AGENT_WORKBENCH_FOCUS_EVENT } from "../agent-workbench-events";

import {
  createGroupRenderers,
  type GroupRendererContext,
} from "./message-list-renderers";
import { useTurnRenderInfo } from "./use-turn-render-info";

function frame(locale: "en-US" | "zh-CN" | "ja-JP") {
  const { renderAssistantFrame } = createGroupRenderers({
    ...({} as GroupRendererContext),
    t: locale === "zh-CN" ? zhCN : enUS,
    locale,
    showSenderName: true,
  });
  return renderAssistantFrame({
    key: "eve",
    agentName: "Eve",
    agentRole: "tl",
    replyTo: "Luna",
    children: <p>answer</p>,
  });
}

describe("assistant speaker frame", () => {
  it.each([
    ["zh-CN", "队长", "↪ 回应 @Luna", "Eve · 查看成员信息"],
    ["en-US", "Lead", "↪ replying to @Luna", "Eve · view member profile"],
    ["ja-JP", "リーダー", "↪ @Luna への返信", "Eve · メンバー情報を表示"],
  ] as const)(
    "names the lead and the reply target in %s",
    (locale, lead, reply, profile) => {
      renderWithProviders(frame(locale));
      expect(screen.getByText(lead)).toBeInTheDocument();
      expect(screen.getByText(reply)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: profile })).toBeInTheDocument();
    },
  );

  it("shows the speaker name and inline execution engine badge in 1-on-1 chat", () => {
    const { renderAssistantFrame } = createGroupRenderers({
      ...({} as GroupRendererContext),
      t: zhCN,
      locale: "zh-CN",
      showSenderName: false,
    });
    renderWithProviders(
      renderAssistantFrame({
        key: "echo-one-on-one",
        agentName: "echo",
        executionEngine: "codebuddy",
        children: <p>你好，我在。</p>,
      }),
      { locale: "zh-CN" },
    );
    expect(screen.getByText("Echo")).toBeInTheDocument();
    expect(screen.getByText("CodeBuddy 引擎")).toBeInTheDocument();
    expect(screen.getByTitle("实际执行引擎：CodeBuddy")).toBeInTheDocument();
  });

  it("renders quick actions when provided on the assistant frame", () => {
    const { renderAssistantFrame } = createGroupRenderers({
      ...({} as GroupRendererContext),
      t: zhCN,
      locale: "zh-CN",
      showSenderName: true,
    });
    renderWithProviders(
      renderAssistantFrame({
        key: "team-luna",
        agentName: "Luna",
        quickActions: (
          <div>
            <button type="button">@追问</button>
            <button type="button">换视角</button>
            <button type="button">钉选共识</button>
          </div>
        ),
        children: <p>对比评测如下</p>,
      }),
      { locale: "zh-CN" },
    );
    expect(screen.getByRole("button", { name: "@追问" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "换视角" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "钉选共识" })).toBeInTheDocument();
  });

  it("updates previousAssistantIdentity on every speaker so alternating Eve -> Luna -> Eve keeps Eve header", () => {
    const mkAi = (id: string, name: string): Message =>
      ({
        id,
        type: "ai",
        content: `${name} content`,
        additional_kwargs: { agent_name: name },
      }) as unknown as Message;
    const groupedMessages: MessageGroup[] = [
      { id: "g0", type: "assistant:processing", messages: [mkAi("m0", "Eve")] },
      { id: "g1", type: "assistant", messages: [mkAi("m1", "Luna")] },
      { id: "g2", type: "assistant", messages: [mkAi("m2", "Eve")] },
    ];
    let observedPrevForFinalEve: string | undefined;
    let observedCurrForFinalEve: string | null | undefined;
    function Probe() {
      const { groupTurnRenderInfo } = useTurnRenderInfo({
        groupedMessages,
        messageTurns: [{ startIndex: 0, endIndex: 2, groupIndexes: [0, 1, 2] }],
        resolveAgentIdentity: (msg) => ({
          name: (msg?.additional_kwargs?.agent_name as string | undefined) ?? "",
        }),
        agentRosterMap: new Map(),
      });
      const finalEve = groupTurnRenderInfo.get(2);
      observedPrevForFinalEve = finalEve?.previousAssistantIdentity;
      observedCurrForFinalEve = finalEve?.assistantIdentity;
      return null;
    }
    renderWithProviders(<Probe />);
    expect(observedPrevForFinalEve).toBe("name:luna");
    expect(observedCurrForFinalEve).toBe("name:eve");
  });

  it("focuses the member independent process when speaker name or popover action is clicked", async () => {
    const user = userEvent.setup();
    const focusSpy = vi.fn();
    window.addEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
    try {
      const { renderAssistantFrame } = createGroupRenderers({
        ...({} as GroupRendererContext),
        t: zhCN,
        locale: "zh-CN",
        showSenderName: true,
      });
      renderWithProviders(
        renderAssistantFrame({
          key: "team-luna-inspect",
          agentName: "luna",
          children: <p>分析完成</p>,
        }),
        { locale: "zh-CN" },
      );

      await user.click(screen.getByRole("button", { name: "Luna" }));
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect((focusSpy.mock.calls[0]?.[0] as CustomEvent).detail).toMatchObject({
        agentId: "luna",
        tab: "agent",
        view: "screen",
      });

      await user.click(
        screen.getByRole("button", { name: "Luna · 查看成员信息" }),
      );
      await user.click(
        screen.getByRole("button", { name: /查看独立进程/ }),
      );
      expect(focusSpy).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
    }
  });

  it("renders a subtle <time> element only when createdAt is provided", () => {
    const { renderAssistantFrame } = createGroupRenderers({
      ...({} as GroupRendererContext),
      t: zhCN,
      locale: "zh-CN",
      showSenderName: false,
    });
    const { container, rerender } = renderWithProviders(
      renderAssistantFrame({
        key: "no-time",
        agentName: "echo",
        children: <p>无时间戳</p>,
      }),
      { locale: "zh-CN" },
    );
    expect(container.querySelector("time")).toBeNull();

    rerender(
      renderAssistantFrame({
        key: "with-time",
        agentName: "echo",
        createdAt: "2026-12-11T08:15:00.000Z",
        children: <p>带时间戳</p>,
      }),
    );
    const timeEl = container.querySelector("time");
    expect(timeEl).not.toBeNull();
    expect(timeEl).toHaveAttribute("datetime", "2026-12-11T08:15:00.000Z");
  });
});
