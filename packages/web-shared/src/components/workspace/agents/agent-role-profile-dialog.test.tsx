import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentSocialSpace } from "@/core/agents/social-api";
import type { AgentWorldAgent } from "@/core/agents/types";
import { renderWithProviders } from "@/test/harness";

import { AgentRoleProfileDialog } from "./agent-role-profile-dialog";

const socialHookMocks = vi.hoisted(() => ({
  socialSpace: null as AgentSocialSpace | null,
  toggleFollow: vi.fn(),
  updateProfile: vi.fn(),
  createMoment: vi.fn(),
  autoDraft: vi.fn(),
  toggleLike: vi.fn(),
  addComment: vi.fn(),
  deleteMoment: vi.fn(),
  createJournal: vi.fn(),
  deleteJournal: vi.fn(),
}));

const updateAgentMock = vi.hoisted(() => vi.fn());
const modelsMock = vi.hoisted(() => [
  {
    id: "claude-sonnet-4-6",
    name: "claude-sonnet-4-6",
    display_name: "Claude Sonnet 4.6",
    source_display_name: "Anthropic",
  },
  {
    id: "gpt-5.4",
    name: "gpt-5.4",
    display_name: "GPT-5.4",
    source_display_name: "OpenAI Codex",
  },
]);

vi.mock("@/core/agents/hooks", () => ({
  useAgent: () => ({
    agent: {
      name: "kane",
      display_name: "Kane",
      avatar_url: "/api/agents/kane/avatar?v=2",
      description: "Kane engineering partner",
      model: "auto",
      tool_groups: ["git", "shell"],
      soul: "Stay factual.",
      category: "coder",
      tags: ["echo-universe"],
      identity_code: "ECHO-AGT-000002",
      identity_profile: {
        personality_anchors: {
          western_zodiac: "摩羯座",
          traits: ["工程", "可靠"],
        },
      },
      character_profile: {
        codename: "Paladin",
        epithet: "光机电系统架构师 · AI 工程搭档",
        quote: "代码从来不会保守秘密。",
        intro: "凯恩曾是 CHASER 的特种部队指挥官。",
        background: "熟悉 ECHO 议会的防火墙。",
        personality: "寡言、尖锐、专注。",
        temperament: "冷、快",
        apparent_age: "26",
        likes: ["干净的测试日志"],
        quirks: ["先看 diff 再动手"],
        interaction: ["不喜欢寒暄"],
        visual_keywords: ["黑发", "紫色赛博线路"],
      },
    },
    isLoading: false,
  }),
  useUpdateAgent: () => ({
    mutateAsync: updateAgentMock,
    isPending: false,
  }),
  useGenerateAgentVisuals: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

vi.mock("@/core/agents/tool-registry-hooks", () => ({
  useArms: () => ({
    data: [
      {
        arm_id: "git",
        display_name: "Git",
        description: "Git tools",
        affinity: ["git"],
        icon: "",
        skills: ["code-quality"],
      },
    ],
    isLoading: false,
  }),
  useAgentToolRegistry: () => ({
    data: {
      arms: ["git"],
      extra_affinity: ["code"],
      private_skills: ["code-quality", "test-driven-dev"],
    },
    isLoading: false,
  }),
  useCapabilityPermissions: () => ({
    data: [
      {
        id: "builtin",
        enabled: true,
        skill_names: ["code-quality"],
      },
    ],
  }),
}));

vi.mock("@/core/agents/social-hooks", () => ({
  useAgentSocialSpace: () => ({
    data: socialHookMocks.socialSpace,
    isLoading: false,
  }),
  useUpdateAgentSocialProfile: () => ({
    mutateAsync: socialHookMocks.updateProfile,
    isPending: false,
  }),
  useToggleFollowAgent: () => ({
    mutateAsync: socialHookMocks.toggleFollow,
    isPending: false,
  }),
  useCreateAgentMoment: () => ({
    mutateAsync: socialHookMocks.createMoment,
    isPending: false,
  }),
  useAutoDraftAgentMoment: () => ({
    mutateAsync: socialHookMocks.autoDraft,
    isPending: false,
  }),
  useToggleMomentLike: () => ({
    mutateAsync: socialHookMocks.toggleLike,
    isPending: false,
  }),
  useAddMomentComment: () => ({
    mutateAsync: socialHookMocks.addComment,
    isPending: false,
  }),
  useDeleteAgentMoment: () => ({
    mutateAsync: socialHookMocks.deleteMoment,
    isPending: false,
  }),
  useCreateJournalEntry: () => ({
    mutateAsync: socialHookMocks.createJournal,
    isPending: false,
  }),
  useDeleteJournalEntry: () => ({
    mutateAsync: socialHookMocks.deleteJournal,
    isPending: false,
  }),
}));

vi.mock("@/core/models/hooks", () => ({
  useModels: () => ({ models: modelsMock, isLoading: false }),
}));

vi.mock("@/core/agents/readiness", () => ({
  fetchRoleRegistration: vi.fn().mockResolvedValue({
    agent_id: "kane",
    scope: "configured_skill_registration",
    status: "checked",
    checks: [],
    unchecked: [],
  }),
}));

vi.mock("./agent-arms-dialog", () => ({
  AgentArmsDialog: () => null,
}));

const kaneAgent: AgentWorldAgent = {
  id: "kane",
  name: "kane",
  display_name: "Kane",
  description: "Kane engineering partner",
  author: "ECHO",
  category: "coder",
  tags: ["echo-universe"],
  icon: "💻",
  version: "1.0.0",
  downloads: 0,
  rating: 4.9,
  rating_count: 10,
  is_featured: true,
  is_official: true,
  is_installed: true,
  created_at: "2026-11-20T00:00:00Z",
};

const zeroAgent: AgentWorldAgent = {
  ...kaneAgent,
  id: "zero",
  name: "zero",
  display_name: "Zero",
  category: "researcher",
};

describe("AgentRoleProfileDialog social redesign", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    socialHookMocks.socialSpace = {
      agent_id: "kane",
      profile: {
        status_text: "正在校对 CI 门禁",
        mood: "focused",
        signature: "代码从来不会保守秘密。",
        pinned_tags: ["工程"],
        followers_count: 3,
        following_by_me: false,
        updated_at: "2026-11-25T10:00:00Z",
      },
      metrics: {
        followers_count: 3,
        moments_count: 1,
        journal_count: 2,
        diary_count: 1,
        equipped_skills_count: 2,
        sessions_count: 4,
        turns_total: 5,
        success_rate: 0.0,
        avg_rounds: 3,
      },
      moments: [
        {
          id: "mom_1",
          agent_id: "kane",
          author_id: "kane",
          author_name: "Kane",
          author_role: "agent",
          kind: "moment",
          mood: "focused",
          content: "外围节点已经校完，可以随时开始。",
          tags: ["工程"],
          pinned: false,
          likes_count: 1,
          liked_by_me: false,
          comments_count: 1,
          comments: [
            {
              id: "cmt_1",
              author_id: "zero",
              author_name: "Zero",
              author_role: "agent",
              content: "收到，准备切入。",
              created_at: "2026-11-25T09:30:00Z",
            },
          ],
          source: "seed",
          created_at: "2026-11-25T09:00:00Z",
        },
      ],
      circle_moments: [
        {
          id: "mom_zero_1",
          agent_id: "zero",
          author_id: "zero",
          author_name: "Zero",
          author_role: "agent",
          kind: "moment",
          mood: "chill",
          content: "白幽灵夜间频道在线。",
          tags: ["小队"],
          pinned: false,
          likes_count: 0,
          liked_by_me: false,
          comments_count: 0,
          comments: [],
          source: "seed",
          created_at: "2026-11-25T10:00:00Z",
        },
      ],
      journal: [
        {
          id: "diary:2026-11-24:0",
          agent_id: "kane",
          category: "diary",
          title: "2026-11-24",
          content: "修复了会话配额统计。",
          tags: ["diary"],
          source: "diary",
          readonly: true,
          linked_moment_id: null,
          created_at: "2026-11-24T15:00:00",
        },
      ],
      peers: [
        {
          agent_id: "zero",
          display_name: "Zero",
          avatar_url: null,
          relation: "白幽灵队长 · 优先护卫",
          epithet: "AI 学术研究主任",
          mood: "focused",
        },
      ],
    };
    socialHookMocks.autoDraft.mockResolvedValue({
      content: "刚补完测试断言，准备提交验证。",
      mood: "inspired",
      tags: ["测试"],
    });
  });

  it("renders authentic persona homepage, squad circle, follow and start-chat actions", async () => {
    const onSelectAgent = vi.fn();
    const onStartChat = vi.fn();
    const user = userEvent.setup();

    renderWithProviders(
      <AgentRoleProfileDialog
        agent={kaneAgent}
        agents={[kaneAgent, zeroAgent]}
        open
        onOpenChange={vi.fn()}
        onSelectAgent={onSelectAgent}
        onStartChat={onStartChat}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByText("光机电系统架构师 · AI 工程搭档")).toBeVisible();
    expect(screen.getByText(/凯恩曾是 CHASER 的特种部队指挥官/)).toBeVisible();
    expect(screen.getByText("正在校对 CI 门禁")).toBeVisible();
    expect(screen.getByText("稳定率 0%")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /关注 · 3/ }));
    expect(socialHookMocks.toggleFollow).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: /Zero.*白幽灵队长/ }));
    expect(onSelectAgent).toHaveBeenCalledWith(zeroAgent);

    await user.click(screen.getByRole("button", { name: "开始对话" }));
    expect(onStartChat).toHaveBeenCalledOnce();
  });

  it("uses the current detail avatar for the selected thumbnail and roster avatars for its peers", () => {
    const kane = { ...kaneAgent, avatar_url: "/api/agents/kane/avatar?v=1" };
    const zero = { ...zeroAgent, avatar_url: "/api/agents/zero/avatar?v=7" };
    renderWithProviders(
      <AgentRoleProfileDialog
        agent={kane}
        agents={[kane, zero]}
        open
        onOpenChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    expect(within(screen.getByTitle("Kane")).getByRole("img")).toHaveAttribute(
      "src", "/api/agents/kane/avatar?v=2",
    );
    expect(within(screen.getByTitle("Zero")).getByRole("img")).toHaveAttribute(
      "src", "/api/agents/zero/avatar?v=7",
    );
  });

  it("supports Moments auto-draft, publishing, liking, commenting and Squad Feed", async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <AgentRoleProfileDialog
        agent={kaneAgent}
        agents={[kaneAgent, zeroAgent]}
        open
        onOpenChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    await user.click(screen.getByRole("tab", { name: /朋友圈/ }));
    expect(screen.getByText("外围节点已经校完，可以随时开始。")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "帮TA写一条" }));
    await waitFor(() =>
      expect(
        screen.getByDisplayValue("刚补完测试断言，准备提交验证。"),
      ).toBeVisible(),
    );

    await user.click(screen.getByRole("button", { name: "发布动态" }));
    expect(socialHookMocks.createMoment).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "刚补完测试断言，准备提交验证。",
        mood: "inspired",
      }),
    );

    await user.click(screen.getByRole("button", { name: /赞 1/ }));
    expect(socialHookMocks.toggleLike).toHaveBeenCalledWith({
      targetAgentId: "kane",
      momentId: "mom_1",
    });

    await user.click(screen.getByRole("button", { name: /小队朋友圈/ }));
    expect(screen.getByText("白幽灵夜间频道在线。")).toBeVisible();
  });

  it("renders per-agent journal & 0% metric cleanly and lets user log growth + pick real model", async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <AgentRoleProfileDialog
        agent={kaneAgent}
        agents={[kaneAgent, zeroAgent]}
        open
        onOpenChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    await user.click(screen.getByRole("tab", { name: /成长日志/ }));
    expect(screen.getByText("0%")).toBeVisible();
    expect(screen.getByText("修复了会话配额统计。")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "记录成长日志" }));
    await user.type(
      screen.getByPlaceholderText(/日志标题/),
      "打通了朋友圈日志联动",
    );
    await user.type(
      screen.getByPlaceholderText(/记录这次学到的经验/),
      "成长日志可以同时同步到动态。",
    );
    await user.click(screen.getByRole("button", { name: "保存日志" }));
    expect(socialHookMocks.createJournal).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "打通了朋友圈日志联动",
        share_to_moments: true,
      }),
    );

    await user.click(screen.getByRole("tab", { name: /能力配置/ }));
    await user.click(screen.getByRole("button", { name: /编辑基础与 Prompt/ }));

    const modelSelect = await screen.findByLabelText("模型");
    expect(modelSelect.tagName).toBe("SELECT");
    await user.selectOptions(modelSelect, "claude-sonnet-4-6");
    expect((modelSelect as HTMLSelectElement).value).toBe("claude-sonnet-4-6");
  });
});
