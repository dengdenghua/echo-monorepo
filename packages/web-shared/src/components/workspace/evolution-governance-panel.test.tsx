import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  getAutoTriggerStatus,
  getDualHelixShadowStatus,
  updateAutoTriggerSettings,
} from "@/core/evolution/api";
import { renderWithProviders } from "@/test/harness";

import { EvolutionGovernancePanel } from "./evolution-governance-panel";

vi.mock("@/core/evolution/api", () => ({
  getDualHelixShadowStatus: vi.fn(async () => ({
    ok: true,
    enabled: false,
    isolation: "bounded_snapshot_read_only",
    runs: [],
  })),
  setDualHelixShadowEnabled: vi.fn(async (enabled: boolean) => ({
    ok: true,
    enabled,
    isolation: "bounded_snapshot_read_only",
    runs: [],
  })),
  getAutoTriggerStatus: vi.fn(async () => ({
    ok: true,
    background_model_calls: true,
    running: true,
    tick_count: 2,
    auto_propose_candidates: false,
    config: {
      enabled: true,
      check_interval_sec: 120,
      fitness_threshold: 0.5,
      agent_ids: [],
      evolve_dry_run: true,
      auto_propose_candidates: false,
    },
  })),
  updateAutoTriggerSettings: vi.fn(
    async ({ auto_propose_candidates }: { auto_propose_candidates?: boolean }) => ({
      ok: true,
      background_model_calls: true,
      running: true,
      tick_count: 2,
      auto_propose_candidates: Boolean(auto_propose_candidates),
      config: {
        enabled: true,
        check_interval_sec: 120,
        fitness_threshold: 0.5,
        agent_ids: [],
        evolve_dry_run: !auto_propose_candidates,
        auto_propose_candidates: Boolean(auto_propose_candidates),
      },
    }),
  ),
  triggerAutoTriggerTick: vi.fn(async () => ({
    ok: true,
    ran: true,
    background_model_calls: true,
    running: true,
    tick_count: 3,
    auto_propose_candidates: false,
    config: {
      enabled: true,
      check_interval_sec: 120,
      fitness_threshold: 0.5,
      agent_ids: [],
      evolve_dry_run: true,
      auto_propose_candidates: false,
    },
  })),
}));

describe("EvolutionGovernancePanel", () => {
  it("distinguishes an unavailable protection status from the disabled state", async () => {
    const user = userEvent.setup();
    vi.mocked(getDualHelixShadowStatus).mockRejectedValueOnce(
      new TypeError("Failed to fetch"),
    );

    renderWithProviders(<EvolutionGovernancePanel />, { locale: "zh-CN" });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "状态暂时无法加载；原有设置没有改变。",
    );
    expect(screen.getByText("状态不可用")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "开启或关闭双引擎只读复核" }),
    ).toBeDisabled();
    expect(screen.queryByText(/当前关闭/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(
      await screen.findByText(/当前关闭，不会调用第二引擎/),
    ).toBeInTheDocument();
  });

  it("toggles governed auto-propose mode via a simple switch", async () => {
    const user = userEvent.setup();
    renderWithProviders(<EvolutionGovernancePanel />, { locale: "zh-CN" });

    const toggle = await screen.findByRole("switch", {
      name: "开启或关闭自动草拟改进建议",
    });
    await user.click(toggle);
    expect(updateAutoTriggerSettings).toHaveBeenCalledWith({
      auto_propose_candidates: true,
    });
    expect(await screen.findByText("已开启")).toBeInTheDocument();
  });

  it("explains when background model policy disables auto-trigger polling", async () => {
    vi.mocked(getAutoTriggerStatus).mockResolvedValueOnce({
      ok: true,
      background_model_calls: false,
      running: false,
      tick_count: 0,
      auto_propose_candidates: false,
      config: {
        enabled: true,
        check_interval_sec: 120,
        fitness_threshold: 0.5,
        agent_ids: [],
        evolve_dry_run: true,
        auto_propose_candidates: false,
      },
    });

    renderWithProviders(<EvolutionGovernancePanel />, { locale: "zh-CN" });

    expect(
      await screen.findByTestId("auto-trigger-policy-notice"),
    ).toHaveTextContent("后台模型调用策略未开启");
    expect(screen.getByRole("button", { name: "立即检查" })).toBeDisabled();
    expect(
      screen.getByRole("switch", { name: "开启或关闭自动草拟改进建议" }),
    ).toBeEnabled();
  });

  it("collapses advanced developer tools by default and expands on click", async () => {
    const user = userEvent.setup();
    renderWithProviders(<EvolutionGovernancePanel />, { locale: "zh-CN" });

    const toggle = await screen.findByTestId("evolution-advanced-tools-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("tab", { name: "双引擎对照实验" }),
    ).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      await screen.findByRole("tab", { name: "双引擎对照实验" }),
    ).toBeInTheDocument();
  });
});
