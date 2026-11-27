import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { setAssistantDisplayName } from "@/core/agents/assistant-naming";
import { renderWithProviders } from "@/test/harness";

import { ChatHeaderAgentBadge } from "./chat-header-agent-badge";

describe("ChatHeaderAgentBadge", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("renders the synced Echo pet portrait and updates live on nickname changes", () => {
    const { container } = renderWithProviders(
      <ChatHeaderAgentBadge
        agent={null}
        agentId="echo"
        petMood="thinking"
      />,
    );

    expect(container.querySelector('[data-echo-pet="echo-imp"]')).toHaveAttribute(
      "data-mood",
      "thinking",
    );
    expect(screen.getByTitle("Echo")).toBeInTheDocument();

    act(() => {
      setAssistantDisplayName("小怪兽");
    });

    expect(screen.getByTitle("小怪兽")).toBeInTheDocument();
  });

  it("renders identity as static information without button-like hover styling", () => {
    renderWithProviders(
      <ChatHeaderAgentBadge agent={null} agentId="planner" />,
    );

    const identity = screen.getByTitle("planner");
    expect(identity).not.toHaveClass("hover:bg-muted/45");
    expect(identity).not.toHaveClass("transition-colors");
    expect(identity).not.toHaveAttribute("role", "button");
  });

  it("keeps multi-agent identity static too", () => {
    renderWithProviders(
      <ChatHeaderAgentBadge
        agent={null}
        agentId="planner"
        collaborators={[
          {
            agent_id: "planner",
            name: "planner",
            display_name: "小章",
            role: "tl",
          },
          {
            agent_id: "researcher",
            name: "researcher",
            display_name: "研究员",
            role: "member",
          },
        ]}
      />,
    );

    const identity = screen.getByTitle("小章、研究员");
    expect(identity).not.toHaveClass("hover:bg-muted/45");
    expect(identity).not.toHaveClass("transition-colors");
    expect(identity).not.toHaveAttribute("role", "button");
  });
});
