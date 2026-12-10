import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Agent } from "@/core/agents";
import { eventBus } from "@/core/events/event-bus";
import { renderWithProviders } from "@/test/harness";
import { AGENT_WORKBENCH_FOCUS_EVENT } from "@/components/workspace/agent-workbench-events";

import { TaskCollaboratorControl } from "./task-collaborator-control";

vi.mock("@/components/workspace/sidebar-footer", () => ({
  AgentAvatar: ({ agent }: { agent?: Agent }) => (
    <span aria-hidden="true">{agent?.display_name ?? agent?.name}</span>
  ),
}));

const agents: Agent[] = [
  {
    name: "coder",
    display_name: "Kane",
    description: "白幽灵主控",
    model: null,
    tool_groups: [],
  },
  {
    name: "general",
    display_name: "Eve",
    description: "白幽灵协调员",
    model: null,
    tool_groups: [],
  },
  {
    name: "research-advisor",
    display_name: "研究顾问",
    description: "WorkBuddy 专家",
    model: null,
    tool_groups: [],
  },
  {
    name: "installed_code_reviewer",
    display_name: "Code Reviewer",
    description: "已安装专家",
    model: null,
    tool_groups: [],
  },
];

describe("TaskCollaboratorControl", () => {
  it("labels online participants independently from the AI member count", () => {
    renderWithProviders(
      <TaskCollaboratorControl
        agents={agents}
        selectedAgents={[]}
        selectedAgentIds={[]}
        teamMode="chat"
        onSelectedAgentIdsChange={vi.fn()}
        onTeamModeChange={vi.fn()}
        roster={[]}
        onlineCount={2}
        labelPrefix="AI"
      />,
      { locale: "zh-CN" },
    );
    const button = screen.getByRole("button", { name: "AI 成员 1 · 2 人在线" });
    expect(button).toHaveTextContent("2 人在线");
    expect(button).not.toHaveTextContent("2/1");
  });

  it("discards staged selections on cancel and preserves existing members", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    const mode = vi.fn();
    renderWithProviders(<TaskCollaboratorControl agents={agents} selectedAgents={[agents[1]!]} selectedAgentIds={["general"]} currentAgentName="coder" teamMode="cluster" onSelectedAgentIdsChange={save} onTeamModeChange={mode} roster={[]} />, { locale: "zh-CN" });
    await user.click(screen.getByRole("button", { name: /成员|协作/ }));
    await user.click(screen.getByRole("button", { name: /研究顾问/ }));
    expect(screen.getByText("已选 2 位成员")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /成员|协作/ }));
    expect(screen.getByText("已选 1 位成员")).toBeVisible();
    expect(screen.getByRole("button", { name: "确认成员" })).toBeDisabled();
    expect(mode).not.toHaveBeenCalled();
  });
  it("separates fixed personas from on-demand capabilities", async () => {
    const user = userEvent.setup();
    const onSelectedAgentIdsChange = vi.fn();
    const onTeamModeChange = vi.fn();

    renderWithProviders(
      <TaskCollaboratorControl
        agents={agents}
        selectedAgents={[]}
        selectedAgentIds={[]}
        currentAgentName="coder"
        teamMode="chat"
        open
        onOpenChange={vi.fn()}
        onSelectedAgentIdsChange={onSelectedAgentIdsChange}
        onTeamModeChange={onTeamModeChange}
        roster={[]}
        onlineCount={0}
        humanInviteAction={<button type="button">邀请真人</button>}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByRole("region", { name: "白幽灵小队" })).toBeVisible();
    expect(screen.getByRole("region", { name: "按需能力" })).toBeVisible();
    expect(
      screen.getByText(
        "专家、数位分身和已安装能力只加入当前对话，不会切换你的主身份。",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /研究顾问/ })).toHaveAttribute(
      "data-capability-kind",
      "on-demand",
    );
    expect(screen.getByRole("button", { name: /Eve/ })).toHaveAttribute(
      "data-capability-kind",
      "primary",
    );
    expect(screen.getByTestId("collaborator-remote-invite")).toContainElement(
      screen.getByRole("button", { name: "邀请真人" }),
    );

    await user.click(screen.getByRole("button", { name: /研究顾问/ }));

    expect(onTeamModeChange).not.toHaveBeenCalled();
    expect(onSelectedAgentIdsChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Eve/ }));
    expect(screen.getByText("已选 2 位成员")).toBeVisible();
    expect(onSelectedAgentIdsChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "创建群聊" }));
    expect(onTeamModeChange).toHaveBeenCalledWith("cluster");
    expect(onSelectedAgentIdsChange).toHaveBeenCalledWith(["research-advisor", "general"]);
  });

  it("lets users jump from a roster member to its independent process or remove it", async () => {
    const user = userEvent.setup();
    const onSelectedAgentIdsChange = vi.fn();
    const focusSpy = vi.fn();
    window.addEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
    try {
      renderWithProviders(
        <TaskCollaboratorControl
          agents={agents}
          selectedAgents={[agents[0]!]}
          selectedAgentIds={["coder"]}
          currentAgentName="general"
          teamMode="cluster"
          open
          onOpenChange={vi.fn()}
          onSelectedAgentIdsChange={onSelectedAgentIdsChange}
          onTeamModeChange={vi.fn()}
          roster={[
            {
              agent_id: "general",
              name: "general",
              display_name: "Eve",
              role: "tl",
            },
            {
              agent_id: "coder",
              name: "coder",
              display_name: "Kane",
              role: "member",
            },
          ]}
        />,
        { locale: "zh-CN" },
      );

      await user.click(
        screen.getByRole("button", { name: "查看 Kane 独立进程" }),
      );
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect((focusSpy.mock.calls[0]?.[0] as CustomEvent).detail).toMatchObject({
        agentId: "coder",
        tab: "agent",
        view: "screen",
      });

      await user.click(
        screen.getByRole("button", { name: "查看 Eve 独立进程" }),
      );
      expect(focusSpy).toHaveBeenCalledTimes(2);
      expect((focusSpy.mock.calls[1]?.[0] as CustomEvent).detail).toMatchObject({
        agentId: "general",
        tab: "agent",
        view: "screen",
      });

      await user.click(screen.getByRole("button", { name: "移除 Kane" }));
      await user.click(screen.getByRole("button", { name: "确认成员" }));
      expect(onSelectedAgentIdsChange).toHaveBeenCalledWith([]);
      expect(focusSpy).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
    }
  });

  it("renders inline header avatars in multi-member mode so users can inspect processes or @mention without opening the dropdown", async () => {
    const user = userEvent.setup();
    const focusSpy = vi.fn();
    const mentionSpy = vi.fn();
    window.addEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
    const unsubMention = eventBus.on("composer:insert-mention", mentionSpy);
    try {
      renderWithProviders(
        <TaskCollaboratorControl
          agents={agents}
          selectedAgents={[agents[0]!]}
          selectedAgentIds={["coder"]}
          currentAgentName="general"
          teamMode="cluster"
          onSelectedAgentIdsChange={vi.fn()}
          onTeamModeChange={vi.fn()}
          roster={[
            {
              agent_id: "general",
              name: "general",
              display_name: "Eve",
              role: "tl",
            },
            {
              agent_id: "coder",
              name: "coder",
              display_name: "Kane",
              role: "member",
            },
          ]}
        />,
        { locale: "zh-CN" },
      );

      expect(screen.getByTestId("header-member-avatar-strip")).toBeVisible();
      const kaneAvatar = screen.getByTestId("header-member-avatar-coder");
      await user.click(kaneAvatar);
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect((focusSpy.mock.calls[0]?.[0] as CustomEvent).detail).toMatchObject({
        agentId: "coder",
        tab: "agent",
        view: "screen",
      });

      fireEvent.contextMenu(kaneAvatar);
      expect(mentionSpy).toHaveBeenCalledTimes(1);
      expect(mentionSpy).toHaveBeenLastCalledWith({ text: "@Kane" });
      expect(focusSpy).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(kaneAvatar, { key: "Enter", shiftKey: true });
      expect(mentionSpy).toHaveBeenCalledTimes(2);
      expect(mentionSpy).toHaveBeenLastCalledWith({ text: "@Kane" });
      expect(focusSpy).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(AGENT_WORKBENCH_FOCUS_EVENT, focusSpy);
      unsubMention();
    }
  });

  it("hides inline header avatars in single-member mode and renders all 5+ members without truncation", () => {
    const { rerender } = renderWithProviders(
      <TaskCollaboratorControl
        agents={agents}
        selectedAgents={[]}
        selectedAgentIds={[]}
        currentAgentName="general"
        teamMode="chat"
        onSelectedAgentIdsChange={vi.fn()}
        onTeamModeChange={vi.fn()}
        roster={[
          {
            agent_id: "general",
            name: "general",
            display_name: "Eve",
            role: "tl",
          },
        ]}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.queryByTestId("header-member-avatar-strip")).toBeNull();

    const sixMembers = [
      { agent_id: "general", name: "general", display_name: "Eve", role: "tl" as const },
      { agent_id: "coder", name: "coder", display_name: "Kane", role: "member" as const },
      { agent_id: "zero", name: "zero", display_name: "Zero", role: "member" as const },
      { agent_id: "aria", name: "aria", display_name: "Aria", role: "member" as const },
      { agent_id: "milo", name: "milo", display_name: "Milo", role: "member" as const },
      { agent_id: "luna", name: "luna", display_name: "Luna", role: "member" as const },
    ];

    rerender(
      <TaskCollaboratorControl
        agents={agents}
        selectedAgents={[agents[0]!]}
        selectedAgentIds={["coder", "zero", "aria", "milo", "luna"]}
        currentAgentName="general"
        teamMode="cluster"
        open
        onOpenChange={vi.fn()}
        onSelectedAgentIdsChange={vi.fn()}
        onTeamModeChange={vi.fn()}
        roster={sixMembers}
      />,
    );

    expect(screen.getByTestId("header-member-avatar-strip")).toBeVisible();
    expect(screen.getByTestId("header-member-avatar-overflow")).toHaveTextContent("+1");
    expect(screen.queryByTestId("header-member-avatar-luna")).toBeNull();
    expect(screen.getByRole("button", { name: "查看 Milo 独立进程" })).toBeVisible();
    expect(screen.getByRole("button", { name: "查看 Luna 独立进程" })).toBeVisible();
  });
});
