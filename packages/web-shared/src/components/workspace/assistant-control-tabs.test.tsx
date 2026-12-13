import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";
import {
  AssistantBriefingStrip,
  AssistantDutiesAndTeachView,
  AssistantGlobalPauseBar,
  AssistantPrivacyCenterView,
} from "./assistant-control-tabs";
import { AssistantMobileCompanion } from "./assistant-mobile-companion";

const toggleMutate = vi.fn();
const resolveMutate = vi.fn();
const saveJobMutate = vi.fn();
const runDutyNowMutate = vi.fn();
const approveSkillMutate = vi.fn();
const replaySkillMutate = vi.fn();
const importRelayMutate = vi.fn();
const deleteFactMutate = vi.fn();
const applyPresetMutate = vi.fn();
const startRecMutate = vi.fn();
const appendStepMutate = vi.fn();
const stopRecMutate = vi.fn();
const upsertPushMutate = vi.fn();
const testPushMutate = vi.fn();

vi.mock("@/core/assistant/control", () => ({
  useAssistantDuties: () => ({
    data: {
      schema: "echo.assistant_duties.v1",
      global_paused: false,
      job_description: "每天 9 点生成工作简报",
      duties: [
        {
          id: "duty-1",
          title: "邮件早报",
          instruction: "整理重要未读邮件并起草回复",
          schedule: "0 9 * * *",
          approval_policy: "draft_for_approval",
          enabled: true,
          paused: false,
        },
      ],
      briefing_items: [
        {
          id: "brf-1",
          kind: "email_draft",
          title: "待批复邮件草稿：发票核对",
          summary: "[urgent] 来自 alice@client.com",
          action_payload: {
            account_id: "acc_1",
            to: "alice@client.com",
            subject: "Re: 发票核对",
            body: "原草稿内容",
          },
          status: "unread",
          created_at: "2026-12-09T09:00:00Z",
        },
      ],
      updated_at: "2026-12-09T09:00:00Z",
    },
  }),
  useToggleAssistantPause: () => ({ mutate: toggleMutate, isPending: false }),
  useResolveBriefing: () => ({ mutate: resolveMutate, mutateAsync: resolveMutate, isPending: false }),
  useUpdateJobDescription: () => ({ mutate: saveJobMutate, isPending: false }),
  useUpsertDuty: () => ({ mutate: vi.fn(), isPending: false }),
  usePatchDuty: () => ({ mutate: vi.fn(), isPending: false }),
  useRunDutyNow: () => ({ mutate: runDutyNowMutate, isPending: false }),
  useDeleteDuty: () => ({ mutate: vi.fn(), isPending: false }),
  useTaughtSkills: () => ({
    data: {
      skills: [
        {
          id: "expense-submit-1",
          name: "expense-submit-1",
          title: "报销流程",
          description: "desc",
          parameters: ["amount"],
          vault_handles: [],
          steps: [{ action: "click", selector: "#submit" }],
          skill_md: "# 报销流程",
          status: "quarantined",
          created_at: "2026-12-09T09:00:00Z",
        },
        {
          id: "approved-portal-1",
          name: "approved-portal-1",
          title: "已批准打卡",
          description: "desc",
          parameters: ["dept"],
          vault_handles: [],
          steps: [{ action: "click", selector: "#checkin" }],
          skill_md: "# 已批准打卡",
          status: "approved",
          created_at: "2026-12-09T09:00:00Z",
        },
      ],
    },
  }),
  useCompileTaughtSkill: () => ({ mutate: vi.fn(), isPending: false }),
  useApproveTaughtSkill: () => ({ mutate: approveSkillMutate, isPending: false }),
  useReplayTaughtSkill: () => ({ mutate: replaySkillMutate, isPending: false }),
  useImportRelayRecording: () => ({ mutate: importRelayMutate, isPending: false }),
  useDeleteTaughtSkill: () => ({ mutate: vi.fn(), isPending: false }),
  useAssistantPrivacy: () => ({
    data: {
      schema: "echo.assistant_privacy.v1",
      facts: [
        {
          id: "fact-1",
          title: "语言偏好",
          content: "默认用中文回复",
          category: "preference",
          created_at: "2026-12-09T09:00:00Z",
        },
      ],
      preferences: [],
      vault: { entry_count: 1, entries: [] },
      sentinel: { preset: "strict_sentinel", rules: [] },
    },
  }),
  useDeleteMemoryFact: () => ({ mutate: deleteFactMutate, isPending: false }),
  useApplySentinelPreset: () => ({ mutate: applyPresetMutate, isPending: false }),
  useTeachRecorderSession: () => ({
    data: {
      schema: "echo.teach_recorder.v1",
      session_id: "rec_1",
      status: "recording",
      title: "报销流程",
      start_url: "https://erp.example.com",
      steps: [
        {
          id: "stp_1",
          action: "type",
          selector: "#amount",
          value: "120",
          parameterize: false,
        },
      ],
      updated_at: "2026-12-09T09:00:00Z",
    },
  }),
  useStartTeachRecorder: () => ({ mutate: startRecMutate, isPending: false }),
  useAppendTeachStep: () => ({ mutate: appendStepMutate, isPending: false }),
  useUpdateTeachStep: () => ({ mutate: vi.fn(), isPending: false }),
  useRemoveTeachStep: () => ({ mutate: vi.fn(), isPending: false }),
  useStopTeachRecorder: () => ({ mutate: stopRecMutate, isPending: false }),
  useAssistantPushTargets: () => ({
    data: {
      targets: [
        {
          id: "psh_1",
          kind: "ntfy",
          label: "我的手机 ntfy",
          enabled: true,
          events: ["briefing", "email_draft"],
          config: { topic: "echo-test" },
          created_at: "2026-12-09T09:00:00Z",
          updated_at: "2026-12-09T09:00:00Z",
        },
      ],
      deliveries: [
        {
          id: "dlv_1",
          target_id: "psh_1",
          kind: "ntfy",
          event_kind: "test",
          title: "测试",
          status: "sent",
          created_at: "2026-12-09T09:00:00Z",
        },
      ],
    },
  }),
  useUpsertPushTarget: () => ({ mutate: upsertPushMutate, isPending: false }),
  useDeletePushTarget: () => ({ mutate: vi.fn(), isPending: false }),
  useTestAssistantPush: () => ({ mutate: testPushMutate, isPending: false }),
}));

describe("AssistantControlTabs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders global pause kill switch and triggers pause mutation", () => {
    renderWithProviders(<AssistantGlobalPauseBar open />);
    expect(screen.getByText("助理后台守护运行中")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /一键暂停/ }));
    expect(toggleMutate).toHaveBeenCalledWith(true);
  });

  it("only opens a draft for review and cancels without sending", () => {
    renderWithProviders(<AssistantBriefingStrip open />);
    expect(screen.getByText(/待批复邮件草稿：发票核对/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^批准 / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review draft" }));
    expect(screen.getByDisplayValue("alice@client.com")).toBeVisible();
    expect(screen.getByDisplayValue("原草稿内容")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(resolveMutate).not.toHaveBeenCalled();
  });

  it("renders duties, job description, and approves quarantined taught skill", () => {
    renderWithProviders(<AssistantDutiesAndTeachView open />);
    expect(screen.getByDisplayValue("每天 9 点生成工作简报")).toBeInTheDocument();
    expect(screen.getByText("邮件早报")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "批准入库" }));
    expect(approveSkillMutate).toHaveBeenCalledWith("expense-submit-1");
  });

  it("renders privacy facts, sentinel presets, and deletes a memory fact", () => {
    renderWithProviders(<AssistantPrivacyCenterView open />);
    expect(screen.getByText("默认用中文回复")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "删除记忆 fact-1" }));
    expect(deleteFactMutate).toHaveBeenCalledWith("fact-1");
    fireEvent.click(screen.getByRole("button", { name: /平衡模式/ }));
    expect(applyPresetMutate).toHaveBeenCalledWith("balanced");
  });

  it("supports live Teach-a-Task step capture, SKILL.md preview, and compile", () => {
    renderWithProviders(<AssistantDutiesAndTeachView open />);
    expect(screen.getByText("录制中 · 1 步")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("动作选择器或URL"), {
      target: { value: "#submit" },
    });
    fireEvent.click(screen.getByRole("button", { name: /记录步骤/ }));
    expect(appendStepMutate).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "预览剧本 报销流程" }));
    expect(screen.getByText("# 报销流程")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /停止并编译入隔离区/ }));
    expect(stopRecMutate).toHaveBeenCalled();
  });

  it("renders multi-channel push manager and binds/tests ntfy target", () => {
    renderWithProviders(<AssistantPrivacyCenterView open />);
    expect(screen.getByText("我的手机 ntfy")).toBeInTheDocument();
    expect(screen.getByText(/最近投递：ntfy · sent/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /测试/ }));
    expect(testPushMutate).toHaveBeenCalledWith({ target_id: "psh_1" });

    fireEvent.change(screen.getByLabelText("推送通道名称"), {
      target: { value: "工作手机" },
    });
    fireEvent.change(screen.getByLabelText("推送通道地址或主题"), {
      target: { value: "echo-work" },
    });
    fireEvent.click(screen.getByRole("button", { name: /绑定/ }));
    expect(upsertPushMutate).toHaveBeenCalledWith(
      {
        kind: "ntfy",
        label: "工作手机",
        config: { topic: "echo-work" },
      },
      expect.any(Object),
    );
  });

  it("supports editable email draft send, duty run-now, relay import, skill replay, and PWA mobile view", () => {
    renderWithProviders(<AssistantBriefingStrip open />, { locale: "zh-CN" });
    resolveMutate.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "审核草稿" }));
    fireEvent.change(screen.getByLabelText("正文"), {
      target: { value: "已核对，请安排打款" },
    });
    const send = screen.getByRole("button", { name: "批准并发送" });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(resolveMutate).toHaveBeenCalledTimes(1);
    expect(resolveMutate).toHaveBeenCalledWith({
      itemId: "brf-1",
      status: "approved",
      send_now: true,
      draft_override: {
        account_id: "acc_1",
        to: "alice@client.com",
        subject: "Re: 发票核对",
        body: "已核对，请安排打款",
      },
    });

    renderWithProviders(<AssistantDutiesAndTeachView open />);
    fireEvent.click(screen.getByRole("button", { name: "立即运行 邮件早报" }));
    expect(runDutyNowMutate).toHaveBeenCalledWith("duty-1");

    fireEvent.click(screen.getByRole("button", { name: /从浏览器最近操作导入/ }));
    expect(importRelayMutate).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "回放技能 已批准打卡" }));
    fireEvent.change(screen.getByLabelText("回放参数 dept"), {
      target: { value: "eng" },
    });
    fireEvent.click(screen.getByRole("button", { name: "预演校验" }));
    expect(replaySkillMutate).toHaveBeenCalledWith({
      skillId: "approved-portal-1",
      params: { dept: "eng" },
      dry_run: true,
    });

    renderWithProviders(<AssistantMobileCompanion />);
    expect(screen.getByText("Echo 个人助理 · 随身审批")).toBeInTheDocument();
  });
});
