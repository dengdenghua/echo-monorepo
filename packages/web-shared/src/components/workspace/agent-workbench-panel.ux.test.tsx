import { fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { AgentWorkbenchPanel } from "./agent-workbench-panel";

vi.mock("@/components/workspace/artifacts/context", () => ({
  useOptionalArtifacts: () => ({ artifacts: [] }),
  useArtifacts: () => ({
    artifacts: [],
    selectedArtifact: null,
    select: () => undefined,
  }),
}));

vi.mock("@/components/workspace/terminal-panel", () => ({
  TerminalPanel: () => <div data-testid="mock-terminal-panel" />,
}));

vi.mock("@/components/ai-elements/streamdown-host", () => ({
  default: ({ children }: { children?: ReactNode }) => <>{children}</>,
  LocalizedStreamdown: ({ children }: { children?: ReactNode }) => (
    <>{children}</>
  ),
}));

describe("<AgentWorkbenchPanel /> conversation workbench UX", () => {
  it("shows all core operational tabs, localized Diff empty actions, and restores closed tabs", () => {
    const onSelectTab = vi.fn();
    const { rerender } = renderWithProviders(
      <AgentWorkbenchPanel
        hideMainOverview
        activeTab="diff"
        onSelectTab={onSelectTab}
        events={[]}
        isLoading
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByRole("tab", { name: "产物" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "预览" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "差异" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "终端" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /当前对话 ·/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("workbench-run-status-dot")).toBeInTheDocument();
    expect(screen.getByText("差异", { selector: "div" })).toBeInTheDocument();
    expect(screen.queryByText("Diff")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "打开终端" }));
    expect(onSelectTab).toHaveBeenCalledWith("terminal");

    fireEvent.click(screen.getByRole("button", { name: "关闭标签页：差异" }));
    expect(screen.queryByRole("tab", { name: "差异" })).not.toBeInTheDocument();

    rerender(
      <AgentWorkbenchPanel
        hideMainOverview
        activeTab="artifacts"
        onSelectTab={onSelectTab}
        events={[]}
      />,
    );
    fireEvent.pointerDown(screen.getByRole("button", { name: "标签页列表" }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(screen.getByTestId("workbench-restore-all-tabs"));
    expect(screen.getByRole("tab", { name: "差异" })).toBeInTheDocument();
  });
});
