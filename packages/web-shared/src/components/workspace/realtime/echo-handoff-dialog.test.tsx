import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  buildEchoHandoffBrief,
  EchoHandoffDialog,
} from "./echo-handoff-dialog";
import { renderWithProviders } from "@/test/harness";

const mockNav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => mockNav.navigate };
});

const presetSpy = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock("@/core/collaboration/task-collaborator-preset", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/core/collaboration/task-collaborator-preset")>();
  return { ...actual, writeTaskCollaboratorPreset: presetSpy.write };
});

vi.mock("@/core/agents", () => ({
  useAgents: () => ({
    agents: [
      { name: "eve", display_name: "Eve", description: "首席助理", model: "auto", tool_groups: null },
      { name: "kane", display_name: "Kane", description: "系统工程", model: "auto", tool_groups: null },
      { name: "zero", display_name: "Zero", description: "研究主任", model: "auto", tool_groups: null },
    ],
    isLoading: false,
  }),
}));

describe("EchoHandoffDialog", () => {
  it("formats concise handoff briefs and supports single-role and squad handoffs", () => {
    mockNav.navigate.mockReset();
    presetSpy.write.mockReset();

    const brief = buildEchoHandoffBrief(
      [
        { role: "human", text: "帮我排查登录超时的问题" },
        { role: "ai", text: "已梳理了前端与后端鉴权链路" },
      ],
      "登录超时排查",
    );
    expect(brief).toContain("【来自 Echo 小怪兽的交接单】");
    expect(brief).toContain("用户: 帮我排查登录超时的问题");
    expect(brief).toContain("小怪兽: 已梳理了前端与后端鉴权链路");

    const onOpenChange = vi.fn();
    renderWithProviders(
      <EchoHandoffDialog
        open
        onOpenChange={onOpenChange}
        seedMessages={[{ role: "human", text: "请把接口文档和前端联调做好" }]}
        fallbackTitle="接口联调"
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByTestId("echo-handoff-dialog")).toBeInTheDocument();

    // Single role handoff
    fireEvent.change(screen.getByLabelText("选择接手角色"), {
      target: { value: "kane" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确认转交" }));
    expect(mockNav.navigate).toHaveBeenCalledWith(
      expect.stringContaining("agent=kane"),
    );

    // Squad handoff
    fireEvent.click(screen.getByRole("button", { name: "拉起专项小组" }));
    fireEvent.change(screen.getByPlaceholderText("如：发布前排障专项组"), {
      target: { value: "联调攻坚组" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Zero \(@zero\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "拉起小组并交接" }));

    expect(presetSpy.write).toHaveBeenCalledWith(
      expect.objectContaining({
        leaderId: "eve",
        collaboratorIds: expect.arrayContaining(["kane", "zero"]),
        mode: "cluster",
        label: "联调攻坚组",
      }),
    );
    expect(mockNav.navigate).toHaveBeenLastCalledWith(
      expect.stringContaining("/workspace/realtime/new?prompt="),
    );
  });
});
