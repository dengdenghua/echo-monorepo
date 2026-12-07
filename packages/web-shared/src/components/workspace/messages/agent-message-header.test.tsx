import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";

import { renderWithProviders } from "@/test/harness";
import { AGENT_WORKBENCH_FOCUS_EVENT } from "../agent-workbench-events";

vi.mock("@/core/config", () => ({
  getBackendBaseURL: () => "http://localhost:8001",
}));

import { AgentAvatar, AgentMessageHeader } from "./agent-message-header";

describe("AgentMessageHeader", () => {
  it("renders agent display name", () => {
    renderWithProviders(<AgentMessageHeader agentDisplayName="Coder" />);
    expect(screen.getByText("Coder")).toBeInTheDocument();
  });

  it("renders fallback initial when no avatar", () => {
    renderWithProviders(<AgentMessageHeader agentDisplayName="Coder" />);
    expect(screen.getByText("C")).toBeInTheDocument();
  });

  it("draws a monogram, never the emoji icon (ECHO brand)", () => {
    renderWithProviders(
      <AgentMessageHeader agentDisplayName="Coder" icon="💻" />,
    );
    expect(screen.queryByText("💻")).not.toBeInTheDocument();
    expect(screen.getByText("C")).toBeInTheDocument();
  });

  it("renders avatar image when avatarUrl is provided", () => {
    renderWithProviders(
      <AgentMessageHeader
        agentDisplayName="Coder"
        avatarUrl="/api/agents/coder/avatar"
      />,
    );
    const img = screen.getByRole("img", { name: "Coder" });
    expect(img).toBeInTheDocument();
    expect(img.getAttribute("src")).toBe(
      "http://localhost:8001/api/agents/coder/avatar",
    );
  });

  it("renders TL badge when role is tl", () => {
    renderWithProviders(
      <AgentMessageHeader agentDisplayName="Lead" role="tl" />,
    );
    expect(screen.getByText("TL")).toBeInTheDocument();
  });

  it("does not render TL badge when role is member", () => {
    renderWithProviders(
      <AgentMessageHeader agentDisplayName="Worker" role="member" />,
    );
    expect(screen.queryByText("TL")).not.toBeInTheDocument();
  });

  it("does not render TL badge when role is undefined", () => {
    renderWithProviders(<AgentMessageHeader agentDisplayName="Worker" />);
    expect(screen.queryByText("TL")).not.toBeInTheDocument();
  });

  it("renders the synced echo-imp little monster portrait for Echo and falls back to the ECHO mark on error", () => {
    const { container } = renderWithProviders(
      <AgentAvatar agentDisplayName="Echo" agentId="echo" icon="🤖" />,
    );
    expect(container.querySelector('[data-echo-pet="echo-imp"]')).toBeInTheDocument();
    const img = screen.getByRole("img", { name: "Echo" });
    expect(img).toHaveAttribute("src", "/companion-assets/droplet.png?v=5");
    expect(screen.queryByText("🤖")).not.toBeInTheDocument();

    fireEvent.error(img);
    expect(container.querySelector("[data-echo-core]")).toBeInTheDocument();
  });

  it("emits workbench focus when agentId is provided and header is clicked", () => {
    const events: CustomEvent[] = [];
    const listener = (event: Event) => events.push(event as CustomEvent);
    window.addEventListener(AGENT_WORKBENCH_FOCUS_EVENT, listener);
    try {
      renderWithProviders(
        <AgentMessageHeader agentDisplayName="Coder" agentId="coder" />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Coder" }));
      expect(events).toHaveLength(1);
      expect(events[0]?.detail).toMatchObject({
        agentId: "coder",
        tab: "agent",
        view: "screen",
      });
    } finally {
      window.removeEventListener(AGENT_WORKBENCH_FOCUS_EVENT, listener);
    }
  });
});
