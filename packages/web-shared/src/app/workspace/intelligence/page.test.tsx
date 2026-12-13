import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ensureDefaultPanels } from "@/core/panels/default-panels";
import { resetPanelsForTests } from "@/core/panels/panel-manifest";
import { renderWithProviders } from "@/test/harness";

import IntelligencePage from "./page";

vi.mock("@/components/workspace/automation/agent-automations-tab", () => ({
  AgentAutomationsTab: () => <div>agent-automations-stub</div>,
}));

vi.mock("@/components/workspace/automation/agent-automation-dialog", () => ({
  AgentAutomationDialog: () => null,
}));

vi.mock("@/components/workspace/automation/automation-configured-tab", () => ({
  AutomationConfiguredTab: () => <div>configured-stub</div>,
}));

vi.mock("@/components/workspace/automation/automation-history-tab", () => ({
  AutomationHistoryTab: () => <div>history-stub</div>,
}));

vi.mock("@/components/workspace/automation/automation-templates-tab", () => ({
  AutomationTemplatesTab: () => <div>templates-stub</div>,
}));

vi.mock("@/components/workspace/automation/automation-create-dialog", () => ({
  AutomationCreateDialog: () => null,
}));

vi.mock("@/components/workspace/workspace-container", () => ({
  WorkspaceContainer: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  WorkspaceBody: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

describe("IntelligencePage", () => {
  beforeEach(() => {
    // The reference workspace panel is registered by default-panels.tsx
    // through the usePanels import chain; reset to a known state, then
    // re-register the defaults (the module-level ensure runs only once).
    resetPanelsForTests();
    ensureDefaultPanels();
  });

  it("renders the composition-layer PanelHost tab with registered panels", async () => {
    const user = userEvent.setup();
    renderWithProviders(<IntelligencePage />, {
      locale: "zh-CN",
      initialRoute: "/workspace/intelligence",
    });

    const panelTab = screen.getByRole("tab", { name: "面板" });
    await user.click(panelTab);

    // The reference workspace panel renders through PanelHost — the
    // "register-and-render" contract in a real page.
    expect(screen.getByTestId("panel-workbench.system-status")).toBeTruthy();
    // PanelHost renders the title once ("运行诊断"), without repeating it inside the card body.
    expect(screen.getAllByText("运行诊断")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "前往运行监控" })).toHaveAttribute(
      "href",
      "/workspace/observability",
    );

    // Computer Use, Swarm, and Subagent consoles belong to chat/workbench & Agents hub, not IntelligencePage.
    expect(screen.queryByRole("tab", { name: "电脑操控" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Swarm 蜂群" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Subagent 子代理" })).toBeNull();
  });

  it("moves active tab state cleanly when clicking 执行历史 from 情报订阅", async () => {
    const user = userEvent.setup();
    renderWithProviders(<IntelligencePage />, {
      locale: "zh-CN",
      initialRoute: "/workspace/intelligence",
    });

    const subscriptionsTab = screen.getByRole("tab", { name: /情报订阅/ });
    const historyTab = screen.getByRole("tab", { name: /执行历史/ });

    await user.click(subscriptionsTab);
    expect(subscriptionsTab).toHaveAttribute("data-state", "active");
    expect(historyTab).toHaveAttribute("data-state", "inactive");

    await user.click(historyTab);
    expect(historyTab).toHaveAttribute("data-state", "active");
    expect(subscriptionsTab).toHaveAttribute("data-state", "inactive");
  });

  it("hides the empty panels tab when no workspace panels exist and unifies creation in one menu", async () => {
    const user = userEvent.setup();
    resetPanelsForTests();
    renderWithProviders(<IntelligencePage />, {
      locale: "zh-CN",
      initialRoute: "/workspace/intelligence",
    });

    expect(screen.queryByRole("tab", { name: "面板" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /新建自动化/ }));
    expect(
      await screen.findByRole("menuitem", { name: /新建 Agent 自动化/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("menuitem", { name: /新建情报订阅/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("menuitem", { name: /在对话中创建/ }),
    ).toBeVisible();
  });

  it("localizes headers and tabs cleanly in English", () => {
    renderWithProviders(<IntelligencePage />, {
      locale: "en-US",
      initialRoute: "/workspace/intelligence",
    });
    expect(screen.getByText("Automation")).toBeVisible();
    expect(screen.getByRole("button", { name: /New Automation/ })).toBeVisible();
    expect(screen.getByRole("tab", { name: /Agent Tasks/ })).toBeVisible();
  });
});
