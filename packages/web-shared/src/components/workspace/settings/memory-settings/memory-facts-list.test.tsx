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
  it.each([
    ["ja-JP", /目標と約束/, "ルールを固定："],
    ["ko-KR", /목표와 약속/, "규칙 고정: "],
    ["en-US", /Goals & Commitments/, "Pin rule: "],
  ] as const)("localizes %s filters and pin announcements", (locale, tier, prefix) => {
    renderWithProviders(
      <MemoryFactsList
        facts={SAMPLE_FACTS}
        emptyText="empty"
        deleteDisabled={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={vi.fn()}
      />,
      { locale },
    );
    expect(screen.getByRole("button", { name: tier })).toBeInTheDocument();
    expect(screen.getByTestId("btn-pin-fact-f-goal")).toHaveAccessibleName(
      prefix + SAMPLE_FACTS[0]!.content,
    );
  });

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
    expect(screen.queryByText(/范围：\s*:/)).toBeNull();

    await user.click(screen.getByRole("button", { name: /目标与承诺/ }));
    expect(screen.getByText("每周五下午整理周报并发送团队进度")).toBeInTheDocument();
    expect(screen.queryByText("产品负责人张敏主要对接 Q4 项目评审")).toBeNull();
    expect(screen.queryByText("回复代码评审时优先给出可执行最小改动")).toBeNull();

    await user.click(screen.getByRole("button", { name: /长期偏好/ }));
    expect(screen.getByText("回复代码评审时优先给出可执行最小改动")).toBeInTheDocument();
    expect(screen.queryByText("每周五下午整理周报并发送团队进度")).toBeNull();
  });

  it("renders L0 pinned & superseded badges and triggers onTogglePin", async () => {
    const user = userEvent.setup();
    const onTogglePin = vi.fn();
    renderWithProviders(
      <MemoryFactsList
        facts={[
          {
            id: "f-l0",
            content: "禁止直接 push main",
            category: "rule",
            confidence: 1.0,
            createdAt: "2026-12-07T00:00:00Z",
            source: "manual",
            pinned: true,
            layer: "L0",
            hit_count: 5,
            status: "active",
          },
          {
            id: "f-old",
            content: "旧方案使用 Electron",
            category: "architecture",
            confidence: 0.85,
            createdAt: "2026-12-07T00:00:00Z",
            source: "manual",
            status: "superseded",
          },
        ]}
        emptyText="empty"
        deleteDisabled={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={onTogglePin}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("L0 铁律")).toBeInTheDocument();
    expect(screen.getByText("引用 5 次")).toBeInTheDocument();
    expect(screen.getByText("已被新记忆替代")).toBeInTheDocument();

    await user.click(screen.getByTestId("btn-pin-fact-f-l0"));
    expect(onTogglePin).toHaveBeenCalledTimes(1);
    expect(onTogglePin.mock.calls[0]?.[0]?.id).toBe("f-l0");

    expect(screen.getByTestId("btn-pin-fact-f-old")).toBeDisabled();
  });
});
