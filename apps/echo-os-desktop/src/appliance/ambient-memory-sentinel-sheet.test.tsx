import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FAMILY_SHARED_CATEGORY } from "@/core/ambient";
import type { MemoryConfig, MemoryData, MemoryFact } from "@/core/memory/types";
import {
  DEFAULT_LOCAL_SETTINGS,
  saveLocalSettings,
} from "@/core/settings/local";

import { AmbientMemorySentinelSheet } from "./ambient-memory-sentinel-sheet";
import { captureApprovalConsent } from "./task-approval-consent";
import { TaskApprovalDialog } from "./task-approval-dialog";
import type { EchoTaskProjection } from "./task-space";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

const authState = vi.hoisted(() => ({ actor: "alice" }));
vi.mock("@/core/auth/api", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, currentActorId: () => authState.actor };
});

const memoryMocks = vi.hoisted(() => ({
  memory: null as MemoryData | null,
  config: null as MemoryConfig | null,
  isLoading: false,
  memoryError: null as Error | null,
  configError: null as Error | null,
  refetchMemory: vi.fn(),
  refetchConfig: vi.fn(),
  updateConfigMutate: vi.fn(),
  createFactMutateAsync: vi.fn(),
  updateFactMutate: vi.fn(),
  deleteFactMutate: vi.fn(),
}));

vi.mock("@/core/memory/hooks", () => ({
  useMemory: () => ({
    memory: memoryMocks.memory,
    isLoading: memoryMocks.isLoading,
    error: memoryMocks.memoryError,
    refetch: memoryMocks.refetchMemory,
    isRefreshing: false,
  }),
  useMemoryConfig: () => ({
    config: memoryMocks.config,
    isLoading: false,
    error: memoryMocks.configError,
    refetch: memoryMocks.refetchConfig,
    isRefreshing: false,
  }),
  useUpdateMemoryConfig: () => ({
    mutate: memoryMocks.updateConfigMutate,
    isPending: false,
  }),
  useCreateMemoryFact: () => ({
    mutateAsync: memoryMocks.createFactMutateAsync,
    isPending: false,
  }),
  useUpdateMemoryFact: () => ({
    mutate: memoryMocks.updateFactMutate,
    isPending: false,
  }),
  useDeleteMemoryFact: () => ({
    mutate: memoryMocks.deleteFactMutate,
    isPending: false,
  }),
}));

function makeFact(overrides: Partial<MemoryFact>): MemoryFact {
  return {
    id: "fact-1",
    content: "代码缩进默认使用 2 个空格",
    category: "preference",
    confidence: 1,
    createdAt: "2026-10-10T10:00:00Z",
    source: "user",
    scope: "global",
    ...overrides,
  };
}

function makeTask(overrides: Partial<EchoTaskProjection>): EchoTaskProjection {
  return {
    id: "task-1",
    source: "echo-agent",
    threadId: "thread-1",
    parentTaskId: null,
    kind: "agent",
    title: "测试任务",
    summary: null,
    status: "waiting_approval",
    displayStatus: "waiting_approval",
    progressPercent: null,
    mode: "agent",
    agentId: "general",
    runtimeCapabilityGroups: [],
    capabilityDecisions: [],
    approval: {
      required: true,
      version: "v1",
      tool: "write_file",
      action: "write",
      reason: "需要写入本地文件",
    },
    activity: [],
    startedAt: "2026-10-10T10:00:00Z",
    updatedAt: "2026-10-10T10:05:00Z",
    completedAt: null,
    terminalReason: null,
    latestCheckpointId: null,
    ...overrides,
  };
}

describe("AmbientMemorySentinelSheet", () => {
  beforeEach(() => {
    localStorage.clear();
    authState.actor = "alice";
    vi.clearAllMocks();

    memoryMocks.isLoading = false;
    memoryMocks.memoryError = null;
    memoryMocks.configError = null;
    memoryMocks.config = {
      enabled: true,
      storage_path: "/data/memory",
      auto_capture_enabled: true,
      debounce_seconds: 5,
      max_facts: 200,
      fact_confidence_threshold: 0.7,
      injection_enabled: false,
      max_injection_tokens: 1024,
    };
    memoryMocks.memory = {
      version: "1",
      lastUpdated: "2026-10-10T10:00:00Z",
      user: {
        workContext: { summary: "", updatedAt: "" },
        personalContext: { summary: "", updatedAt: "" },
        topOfMind: { summary: "", updatedAt: "" },
      },
      history: {
        recentMonths: { summary: "", updatedAt: "" },
        earlierContext: { summary: "", updatedAt: "" },
        longTermBackground: { summary: "", updatedAt: "" },
      },
      facts: [
        makeFact({
          id: "f-personal",
          content: "个人工资单存放在加密目录",
          category: "preference",
        }),
        makeFact({
          id: "f-family",
          content: "[家庭共享] 周五晚上全家人一起看纪录片",
          category: FAMILY_SHARED_CATEGORY,
        }),
      ],
    };
    memoryMocks.createFactMutateAsync.mockResolvedValue(memoryMocks.memory);
  });

  it("separates personal vs family-shared memories and supports config switches, creation, tier toggle, and deletion", async () => {
    const onClose = vi.fn();
    render(<AmbientMemorySentinelSheet open onClose={onClose} />);

    // Switches reflect config and mutate on click.
    const autoCaptureSwitch = screen.getByRole("switch", {
      name: "自动记忆捕获",
    });
    const injectionSwitch = screen.getByRole("switch", {
      name: "上下文记忆注入",
    });
    expect(autoCaptureSwitch).toHaveAttribute("aria-checked", "true");
    expect(injectionSwitch).toHaveAttribute("aria-checked", "false");

    fireEvent.click(injectionSwitch);
    expect(memoryMocks.updateConfigMutate).toHaveBeenCalledWith({
      injection_enabled: true,
    });

    // Personal vs Family lists are strictly isolated.
    const personalList = screen.getByTestId("personal-memory-list");
    const familyList = screen.getByTestId("family-memory-list");

    expect(
      within(personalList).getByText("个人工资单存放在加密目录"),
    ).toBeInTheDocument();
    expect(
      within(familyList).queryByText("个人工资单存放在加密目录"),
    ).not.toBeInTheDocument();
    expect(
      within(familyList).getByText("周五晚上全家人一起看纪录片"),
    ).toBeInTheDocument();

    // 1-click tier promotion & demotion.
    fireEvent.click(
      within(personalList).getByRole("button", { name: "共享到客厅" }),
    );
    expect(memoryMocks.updateFactMutate).toHaveBeenCalledWith({
      factId: "f-personal",
      input: {
        content: "个人工资单存放在加密目录",
        category: FAMILY_SHARED_CATEGORY,
        visibility: "team",
      },
    });

    fireEvent.click(
      within(familyList).getByRole("button", { name: "设为仅个人" }),
    );
    expect(memoryMocks.updateFactMutate).toHaveBeenCalledWith({
      factId: "f-family",
      input: {
        content: "周五晚上全家人一起看纪录片",
        category: "preference",
        visibility: "private",
      },
    });

    // 1-click delete.
    fireEvent.click(
      within(personalList).getByRole("button", {
        name: "删除 个人工资单存放在加密目录",
      }),
    );
    expect(memoryMocks.deleteFactMutate).toHaveBeenCalledWith("f-personal");

    // Add a new family-shared memory fact.
    fireEvent.click(screen.getByRole("radio", { name: /家庭共享 · 客厅可用/ }));
    fireEvent.change(screen.getByLabelText("新增记忆内容"), {
      target: { value: "客厅电视音量默认不超过 35%" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加记忆" }));

    await waitFor(() =>
      expect(memoryMocks.createFactMutateAsync).toHaveBeenCalledWith({
        content: "客厅电视音量默认不超过 35%",
        category: FAMILY_SHARED_CATEGORY,
        scope: "global",
        visibility: "team",
        confidence: 1,
      }),
    );
  });

  it("degrades gracefully with a retry banner when /api/memory is unavailable", () => {
    memoryMocks.memory = null;
    memoryMocks.config = null;
    memoryMocks.memoryError = new Error("503 Service Unavailable");

    render(<AmbientMemorySentinelSheet open onClose={vi.fn()} />);

    const errorBanner = screen.getByTestId("memory-service-error");
    expect(errorBanner).toHaveTextContent("记忆服务暂不可用");
    fireEvent.click(within(errorBanner).getByRole("button", { name: "重试" }));
    expect(memoryMocks.refetchMemory).toHaveBeenCalledTimes(1);
    expect(memoryMocks.refetchConfig).toHaveBeenCalledTimes(1);
  });

  it("renders Sentinel telemetry and manages Surrogate Credential handles without raw secrets", () => {
    saveLocalSettings({
      ...DEFAULT_LOCAL_SETTINGS,
      context: {
        ...DEFAULT_LOCAL_SETTINGS.context,
        permission_mode: "default",
        network_access: "deny",
      },
    });

    const onInsertCredentialHandle = vi.fn();
    render(
      <AmbientMemorySentinelSheet
        open
        initialTab="sentinel"
        onClose={vi.fn()}
        auditIntegrity={{ available: true, ok: true, entriesChecked: 128 }}
        trustedMcpCount={4}
        onInsertCredentialHandle={onInsertCredentialHandle}
      />,
    );

    expect(screen.getByTestId("sentinel-audit-status")).toHaveTextContent(
      "校验通过",
    );
    expect(screen.getByTestId("sentinel-audit-status")).toHaveTextContent(
      "已核验 128 条审计链记录",
    );
    expect(screen.getByTestId("sentinel-policy-status")).toHaveTextContent(
      "按需询问（沙箱写保护）",
    );
    expect(screen.getByTestId("sentinel-policy-status")).toHaveTextContent(
      "外网隔离（仅模型推理）",
    );
    expect(screen.getByTestId("sentinel-mcp-status")).toHaveTextContent(
      "4 个协议节点",
    );

    // Invalid slug shows inline alert.
    fireEvent.change(screen.getByLabelText("代号"), {
      target: { value: "INVALID SLUG!" },
    });
    fireEvent.change(screen.getByLabelText("用途说明"), {
      target: { value: "测试无效代号" },
    });
    fireEvent.click(screen.getByTestId("register-surrogate-handle"));
    expect(screen.getByRole("alert")).toHaveTextContent("凭证代号仅允许");

    // Valid surrogate handle registration.
    fireEvent.change(screen.getByLabelText("代号"), {
      target: { value: "nas_media" },
    });
    fireEvent.change(screen.getByLabelText("用途说明"), {
      target: { value: "家庭影音库只读挂载" },
    });
    fireEvent.change(screen.getByLabelText("授权域"), {
      target: { value: "192.168.1.10" },
    });
    fireEvent.click(screen.getByTestId("register-surrogate-handle"));

    const row = screen.getByTestId("surrogate-handle-row");
    expect(row).toHaveTextContent("cred://nas_media");
    expect(row).toHaveTextContent("家庭影音库只读挂载");
    expect(row).toHaveTextContent("192.168.1.10");

    fireEvent.click(within(row).getByRole("button", { name: "插入意图框" }));
    expect(onInsertCredentialHandle).toHaveBeenCalledWith("@cred://nas_media");

    fireEvent.click(within(row).getByRole("button", { name: "移除" }));
    expect(
      screen.queryByTestId("surrogate-handle-row"),
    ).not.toBeInTheDocument();
  });
});

describe("TaskApprovalDialog Sentinel taint warning", () => {
  it("highlights web prompt-injection taint in breach tones when external web content meets a local sensitive sink", () => {
    const taintedTask = makeTask({
      title: "总结外网邮件并修改本地脚本",
      runtimeCapabilityGroups: ["web_search"],
      activity: [
        {
          id: "act-1",
          at: "2026-10-10T10:01:00Z",
          kind: "execution",
          action: "fetch",
          capabilityId: "browser.fetch",
          target: "https://untrusted.example/page",
          outcome: "ok",
          reasonCode: null,
          risk: "low",
        },
      ],
      approval: {
        required: true,
        version: "v2",
        tool: "bash",
        action: "exec",
        reason: "准备执行本地 shell 命令",
      },
    });

    const { rerender } = render(
      <TaskApprovalDialog
        consent={captureApprovalConsent(taintedTask, true)}
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const badge = screen.getByTestId("sentinel-approval-badge");
    expect(badge).toHaveTextContent("Sentinel 污点守卫");
    expect(badge).toHaveTextContent("以防网页提示词注入");
    expect(badge.className).toContain("text-breach");

    // Local-only sensitive operation shows guarded warning without web taint breach.
    const guardedTask = makeTask({
      title: "仅本地文件整理",
      runtimeCapabilityGroups: ["filesystem"],
      activity: [],
      approval: {
        required: true,
        version: "v3",
        tool: "write_file",
        action: "write",
        reason: "写入归档清单",
      },
    });
    rerender(
      <TaskApprovalDialog
        consent={captureApprovalConsent(guardedTask, true)}
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const guardedBadge = screen.getByTestId("sentinel-approval-badge");
    expect(guardedBadge).toHaveTextContent("本地写保护");
    expect(guardedBadge.className).toContain("text-warning");

    // Purely clean read-only task omits the warning badge.
    const cleanTask = makeTask({
      title: "只读健康查询",
      status: "running",
      displayStatus: "running",
      runtimeCapabilityGroups: ["diagnostics.read"],
      approval: null,
      activity: [],
    });
    rerender(
      <TaskApprovalDialog
        consent={captureApprovalConsent(cleanTask, true)}
        busy={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("sentinel-approval-badge"),
    ).not.toBeInTheDocument();
  });
});
