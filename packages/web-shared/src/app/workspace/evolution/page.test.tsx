import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import EvolutionPage from "./page";

vi.mock("@/components/workspace/dual-helix-evolution-panel", () => ({
  DualHelixEvolutionPanel: ({ view }: { view: string }) => (
    <div>evolution-view-{view}</div>
  ),
}));

vi.mock("@/components/workspace/evolution-governance-panel", () => ({
  EvolutionGovernancePanel: ({ initialTool }: { initialTool?: string }) => (
    <div>governance-panel-{initialTool ?? "default"}</div>
  ),
}));

describe("EvolutionPage", () => {
  it("consolidates evolution into growth overview, review, and settings tabs", async () => {
    const user = userEvent.setup();
    renderWithProviders(<EvolutionPage />, {
      locale: "zh-CN",
      initialRoute: "/workspace/evolution",
    });

    expect(screen.getByTestId("evolution-page")).toBeInTheDocument();
    expect(screen.getByText("evolution-view-overview")).toBeInTheDocument();
    expect(screen.queryByText("游戏化")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "双引擎实验" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "改进审核" }));
    expect(screen.getByText("evolution-view-candidates")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "开关与设置" }));
    expect(
      await screen.findByText("governance-panel-default"),
    ).toBeInTheDocument();
  });

  it("maps ?section=deployments directly to the deployments candidate filter", () => {
    renderWithProviders(<EvolutionPage />, {
      locale: "zh-CN",
      initialRoute: "/workspace/evolution?section=deployments",
    });

    expect(screen.getByText("evolution-view-deployments")).toBeInTheDocument();
  });

  it("maps legacy ?section=experiments into settings advanced tools", async () => {
    renderWithProviders(<EvolutionPage />, {
      locale: "zh-CN",
      initialRoute: "/workspace/evolution?section=experiments",
    });

    expect(
      await screen.findByText("governance-panel-experiments"),
    ).toBeInTheDocument();
  });
});
