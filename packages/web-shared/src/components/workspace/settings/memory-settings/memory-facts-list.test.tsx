import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import type { MemoryFact } from "./memory-helpers";
import { MemoryFactsList } from "./memory-facts-list";

const SAMPLE_FACTS: MemoryFact[] = [
  {
    id: "f-goal",
    content: "每周五下午整理周报并发送团队进度",
    category: "goal",
    confidence: 0.9,
    createdAt: "2026-12-07T00:00:00Z",
    source: "manual",
  },
  {
    id: "f-rel",
    content: "产品负责人张敏主要对接 Q4 项目评审",
    category: "project",
    confidence: 0.85,
    createdAt: "2026-12-07T00:00:00Z",
    source: "manual",
  },
  {
    id: "f-pref",
    content: "回复代码评审时优先给出可执行最小改动",
    category: "preference",
    confidence: 0.92,
    createdAt: "2026-12-07T00:00:00Z",
    source: "manual",
  },
];

describe("<MemoryFactsList /> 3-tier filtering", () => {
  it("classifies facts into semantic tiers and filters interactively", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <MemoryFactsList
        facts={SAMPLE_FACTS}
        emptyText="empty"
        deleteDisabled={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("每周五下午整理周报并发送团队进度")).toBeInTheDocument();
    expect(screen.getByText("产品负责人张敏主要对接 Q4 项目评审")).toBeInTheDocument();
    expect(screen.getByText("回复代码评审时优先给出可执行最小改动")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /目标与承诺/ }));
    expect(screen.getByText("每周五下午整理周报并发送团队进度")).toBeInTheDocument();
    expect(screen.queryByText("产品负责人张敏主要对接 Q4 项目评审")).toBeNull();
    expect(screen.queryByText("回复代码评审时优先给出可执行最小改动")).toBeNull();

    await user.click(screen.getByRole("button", { name: /长期偏好/ }));
    expect(screen.getByText("回复代码评审时优先给出可执行最小改动")).toBeInTheDocument();
    expect(screen.queryByText("每周五下午整理周报并发送团队进度")).toBeNull();
  });
});
