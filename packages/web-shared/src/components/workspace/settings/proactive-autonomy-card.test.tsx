import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listProactiveRules = vi.fn();
const upsertProactiveRule = vi.fn();
const patchProactiveRule = vi.fn();
const deleteProactiveRule = vi.fn();
const emitProactiveEvent = vi.fn();

vi.mock("@/core/assistant/proactive-events-api", () => ({
  listProactiveRules: () => listProactiveRules(),
  upsertProactiveRule: (input: Record<string, unknown>) => upsertProactiveRule(input),
  patchProactiveRule: (id: string, patch: Record<string, unknown>) => patchProactiveRule(id, patch),
  deleteProactiveRule: (id: string) => deleteProactiveRule(id),
  emitProactiveEvent: (input: Record<string, unknown>) => emitProactiveEvent(input),
}));

import { ProactiveAutonomyCard } from "./proactive-autonomy-card";

describe("ProactiveAutonomyCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listProactiveRules.mockResolvedValue([]);
    upsertProactiveRule.mockResolvedValue({
      id: "rule_1",
      title: "NAS 新资料归档",
      source: "file",
      autonomy_level: "A3",
      instruction: "",
      topic_pattern: "*",
      space_id: "",
      paused: false,
      cooldown_seconds: 0,
      last_triggered_at: "",
    });
    patchProactiveRule.mockResolvedValue({
      id: "rule_1",
      title: "NAS 新资料归档",
      source: "file",
      autonomy_level: "A4",
      instruction: "",
      topic_pattern: "*",
      space_id: "",
      paused: false,
      cooldown_seconds: 0,
      last_triggered_at: "",
    });
    emitProactiveEvent.mockResolvedValue({
      matched_rules: 1,
      actions: [
        {
          rule_id: "rule_1",
          autonomy_level: "A4",
          action: "executed_verified",
          verified: true,
          escalated: false,
        },
      ],
      suppressed: [],
    });
  });

  it("creates A3 rule, switches to A4, and shows simulated trigger result", async () => {
    render(<ProactiveAutonomyCard />);

    fireEvent.change(screen.getByLabelText("主动规则名称"), {
      target: { value: "NAS 新资料归档" },
    });
    fireEvent.change(screen.getByLabelText("自主权等级"), {
      target: { value: "A3" },
    });
    fireEvent.click(screen.getByTestId("btn-create-proactive-rule"));

    await waitFor(() => {
      expect(upsertProactiveRule).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "NAS 新资料归档",
          source: "file",
          autonomy_level: "A3",
        }),
      );
      expect(screen.getByText("NAS 新资料归档")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("NAS 新资料归档 自主权"), {
      target: { value: "A4" },
    });
    await waitFor(() => {
      expect(patchProactiveRule).toHaveBeenCalledWith("rule_1", {
        autonomy_level: "A4",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "模拟触发" }));
    await waitFor(() => {
      expect(screen.getByTestId("proactive-last-outcome")).toHaveTextContent(
        "executed_verified（已验证）",
      );
    });
  });
});
