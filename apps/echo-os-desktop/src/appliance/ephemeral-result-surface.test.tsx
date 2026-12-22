import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createLocalEphemeralTask,
  dismissEphemeralResult,
  isEphemeralResultDismissed,
  parseEphemeralResult,
  selectReadyEphemeralTask,
} from "./ephemeral-result-parser";
import { EphemeralResultSurface } from "./ephemeral-result-surface";
import { taskHeadline } from "./task-presentation";
import type { EchoTaskProjection } from "./task-space";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

const NOW = Date.parse("2026-11-26T10:00:00Z");

function makeCompletedTask(
  overrides: Partial<EchoTaskProjection> = {},
): EchoTaskProjection {
  return {
    id: "task-1",
    source: "echo-agent",
    threadId: "thread-1",
    parentTaskId: null,
    kind: "agent",
    title: "整理酒店方案",
    summary: null,
    status: "completed",
    displayStatus: "completed",
    progressPercent: 100,
    mode: "agent",
    agentId: "general",
    runtimeCapabilityGroups: [],
    capabilityDecisions: [],
    approval: null,
    activity: [],
    startedAt: "2026-11-26T09:50:00Z",
    updatedAt: "2026-11-26T09:55:00Z",
    completedAt: "2026-11-26T09:55:00Z",
    terminalReason: null,
    latestCheckpointId: null,
    ...overrides,
  };
}

describe("ephemeral-result-parser", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("parses markdown tables into a comparison surface model", () => {
    const task = makeCompletedTask({
      summary: [
        "已为你对比三家京都酒店：",
        "",
        "| 酒店名称 | 每晚价格 | 步行到地铁 |",
        "| --- | --- | --- |",
        "| 四条乌丸庭院酒店 | ¥890 | 3 分钟 |",
        "| 鸭川畔精品民宿 | ¥1120 | 6 分钟 |",
      ].join("\n"),
    });

    const model = parseEphemeralResult(task);
    expect(model?.kind).toBe("comparison");
    if (model?.kind === "comparison") {
      expect(model.headers).toEqual(["酒店名称", "每晚价格", "步行到地铁"]);
      expect(model.rows).toHaveLength(2);
      expect(model.rows[1]).toEqual(["鸭川畔精品民宿", "¥1120", "6 分钟"]);
    }
  });

  it("parses markdown checkboxes into an interactive checklist model", () => {
    const task = makeCompletedTask({
      title: "上线前核查清单",
      summary: [
        "共梳理 2 项待确认事项：",
        "- [x] 核对数据库连接池阈值",
        "- [ ] 开启生产环境只读备份窗口",
      ].join("\n"),
    });

    const model = parseEphemeralResult(task);
    expect(model?.kind).toBe("checklist");
    if (model?.kind === "checklist") {
      expect(model.items).toHaveLength(2);
      expect(model.items[0]).toMatchObject({
        text: "核对数据库连接池阈值",
        checked: true,
      });
      expect(model.items[1]).toMatchObject({
        text: "开启生产环境只读备份窗口",
        checked: false,
      });
    }
  });

  it("parses file-heavy completions as artifacts and suppresses non-completed tasks", () => {
    const artifactTask = makeCompletedTask({
      title: "生成财务对账包",
      summary: "已完成导出。",
      resultArtifacts: [
        {
          resourceId: "res-xlsx",
          area: "final",
          relativePath: "finance/q4.xlsx",
          name: "q4.xlsx",
          size: 4096,
        },
      ],
    });
    const model = parseEphemeralResult(artifactTask);
    expect(model?.kind).toBe("artifacts");

    const runningTask = makeCompletedTask({
      displayStatus: "running",
      summary: "| A | B |\n| - | - |\n| 1 | 2 |",
    });
    expect(parseEphemeralResult(runningTask)).toBeNull();
  });

  it("selects recent ready tasks and scopes '阅后即散' dismissal per actor", () => {
    const older = makeCompletedTask({
      id: "task-old",
      title: "旧任务",
      summary: "一段旧摘要内容",
      completedAt: "2026-11-26T09:10:00Z",
    });
    const newer = makeCompletedTask({
      id: "task-new",
      title: "新任务",
      summary: "一段新摘要内容",
      completedAt: "2026-11-26T09:58:00Z",
    });
    const stale = makeCompletedTask({
      id: "task-stale",
      title: "超期任务",
      summary: "七小时前的任务结果",
      completedAt: "2026-11-26T02:00:00Z",
    });

    expect(selectReadyEphemeralTask([older, newer, stale], "alice", NOW)?.id).toBe(
      "task-new",
    );

    dismissEphemeralResult("alice", "task-new");
    expect(isEphemeralResultDismissed("alice", "task-new")).toBe(true);
    expect(isEphemeralResultDismissed("bob", "task-new")).toBe(false);
    expect(selectReadyEphemeralTask([older, newer], "alice", NOW)?.id).toBe(
      "task-old",
    );
    expect(selectReadyEphemeralTask([older, newer], "bob", NOW)?.id).toBe(
      "task-new",
    );
  });
});

describe("EphemeralResultSurface", () => {
  it("supports row selection and follow-up from comparison tables", () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    const onOpenWorkbench = vi.fn();
    const onFollowUp = vi.fn();
    const task = makeCompletedTask({
      summary: [
        "| 方案 | 预算 |",
        "| --- | --- |",
        "| 经济型 | ¥500 |",
        "| 舒适型 | ¥900 |",
      ].join("\n"),
    });

    render(
      <EphemeralResultSurface
        task={task}
        onClose={onClose}
        onDismiss={onDismiss}
        onOpenWorkbench={onOpenWorkbench}
        onFollowUp={onFollowUp}
      />,
    );

    expect(screen.getByTestId("ephemeral-result-surface")).toBeTruthy();
    fireEvent.click(screen.getByText("舒适型"));
    fireEvent.click(screen.getByTestId("ephemeral-comparison-proceed"));

    expect(onFollowUp).toHaveBeenCalledTimes(1);
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("舒适型");
    expect(onClose).toHaveBeenCalled();
  });

  it("supports toggling checklist items, '阅后即散', and Escape close", () => {
    const onClose = vi.fn();
    const onDismiss = vi.fn();
    const onOpenWorkbench = vi.fn();
    const onFollowUp = vi.fn();
    const task = makeCompletedTask({
      title: "清理建议",
      summary: "- [ ] 删除旧构建缓存\n- [ ] 归档季度截图",
    });

    render(
      <EphemeralResultSurface
        task={task}
        onClose={onClose}
        onDismiss={onDismiss}
        onOpenWorkbench={onOpenWorkbench}
        onFollowUp={onFollowUp}
      />,
    );

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    fireEvent.click(checkboxes[0]!);
    expect(screen.getByText(/已勾选 1 \/ 2 项/)).toBeTruthy();

    fireEvent.click(screen.getByTestId("ephemeral-checklist-proceed"));
    expect(onFollowUp).toHaveBeenCalledTimes(1);
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("删除旧构建缓存");

    fireEvent.click(screen.getByTestId("ephemeral-dismiss-btn"));
    expect(onDismiss).toHaveBeenCalledWith(task);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("renders structured echo-ui metrics dashboard with proportional bars and drill-down follow-up", () => {
    const onClose = vi.fn();
    const onFollowUp = vi.fn();
    const task = makeCompletedTask({
      title: "本周系统运营指标",
      summary: [
        "```echo-ui",
        JSON.stringify({
          kind: "metrics",
          title: "本周资源与任务指标看板",
          intro: "已汇总真实主机与后台任务核心指标：",
          items: [
            {
              id: "latency",
              label: "平均响应耗时",
              value: "420",
              unit: "ms",
              delta: "-18%",
              tone: "up",
              numeric: 420,
            },
            {
              id: "success",
              label: "自动化成功率",
              value: "96.5%",
              delta: "+3.2%",
              tone: "up",
              numeric: 965,
            },
          ],
        }),
        "```",
      ].join("\n"),
    });

    render(
      <EphemeralResultSurface
        task={task}
        onClose={onClose}
        onDismiss={vi.fn()}
        onOpenWorkbench={vi.fn()}
        onFollowUp={onFollowUp}
      />,
    );

    expect(screen.getByTestId("ephemeral-metrics-view")).toBeTruthy();
    expect(screen.getByText("本周资源与任务指标看板")).toBeTruthy();
    expect(screen.getByTestId("metric-bar-success").style.width).toBe("100%");
    expect(screen.getByTestId("metric-bar-latency").style.width).toBe("44%");

    fireEvent.click(screen.getByText("自动化成功率"));
    fireEvent.click(screen.getByTestId("ephemeral-metrics-proceed"));

    expect(onFollowUp).toHaveBeenCalledTimes(1);
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("自动化成功率");
    expect(onClose).toHaveBeenCalled();
  });

  it("renders structured echo-ui interactive form with validation and submits field values", () => {
    const onClose = vi.fn();
    const onFollowUp = vi.fn();
    const task = makeCompletedTask({
      title: "部署与巡检配置",
      summary: [
        "```echo-ui",
        JSON.stringify({
          kind: "form",
          title: "巡检策略配置表单",
          intro: "确认参数后将直接生效。",
          submitLabel: "应用并启动巡检",
          fields: [
            {
              name: "targetEnv",
              label: "目标环境",
              type: "text",
              required: true,
              defaultValue: "",
              placeholder: "例如 prod-nas",
            },
            {
              name: "frequency",
              label: "执行周期",
              type: "select",
              options: ["每日 09:00", "每周一 08:30"],
              defaultValue: "每日 09:00",
            },
            {
              name: "autoFix",
              label: "自动隔离异常容器",
              type: "toggle",
              defaultValue: false,
            },
          ],
        }),
        "```",
      ].join("\n"),
    });

    render(
      <EphemeralResultSurface
        task={task}
        onClose={onClose}
        onDismiss={vi.fn()}
        onOpenWorkbench={vi.fn()}
        onFollowUp={onFollowUp}
      />,
    );

    expect(screen.getByTestId("ephemeral-form-view")).toBeTruthy();
    const submitBtn = screen.getByTestId("ephemeral-form-submit");
    expect(submitBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/目标环境/), {
      target: { value: "home-nas-01" },
    });
    fireEvent.change(screen.getByLabelText("执行周期"), {
      target: { value: "每周一 08:30" },
    });
    fireEvent.click(screen.getByRole("switch", { name: "自动隔离异常容器" }));

    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    expect(onFollowUp).toHaveBeenCalledTimes(1);
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("home-nas-01");
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("每周一 08:30");
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("是");
    expect(onClose).toHaveBeenCalled();
  });

  it("renders structured echo-ui timeline and gracefully falls back on malformed echo-ui blocks", () => {
    const onClose = vi.fn();
    const onFollowUp = vi.fn();
    const timelineTask = makeCompletedTask({
      title: "版本发布推进",
      summary: [
        "```echo-ui",
        JSON.stringify({
          kind: "timeline",
          title: "灰度发布里程碑",
          intro: "已追踪三个发布阶段：",
          steps: [
            { id: "s1", title: "预检与镜像构建", status: "done", time: "09:10" },
            {
              id: "s2",
              title: "金丝雀放量 10%",
              status: "current",
              time: "09:40",
              detail: "观察 P99 延迟中",
            },
            { id: "s3", title: "全量切流", status: "upcoming", time: "10:30" },
          ],
        }),
        "```",
      ].join("\n"),
    });

    const { rerender } = render(
      <EphemeralResultSurface
        task={timelineTask}
        onClose={onClose}
        onDismiss={vi.fn()}
        onOpenWorkbench={vi.fn()}
        onFollowUp={onFollowUp}
      />,
    );

    expect(screen.getByTestId("ephemeral-timeline-view")).toBeTruthy();
    fireEvent.click(screen.getByText("全量切流"));
    fireEvent.click(screen.getByTestId("ephemeral-timeline-proceed"));
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("全量切流");

    const malformedTask = makeCompletedTask({
      title: "损坏块回退",
      summary: [
        "```echo-ui",
        "{ not valid json !!!",
        "```",
        "",
        "| 节点 | 状态 |",
        "| --- | --- |",
        "| web-1 | 正常 |",
      ].join("\n"),
    });

    rerender(
      <EphemeralResultSurface
        task={malformedTask}
        onClose={onClose}
        onDismiss={vi.fn()}
        onOpenWorkbench={vi.fn()}
        onFollowUp={onFollowUp}
      />,
    );

    expect(screen.getByText("web-1")).toBeTruthy();
    expect(screen.queryByTestId("ephemeral-metrics-view")).toBeNull();
  });

  it("extracts readable headlines without leaking raw echo-ui JSON on task cards", () => {
    const metricsTask = makeCompletedTask({
      title: "运营巡检",
      summary: [
        "```echo-ui",
        JSON.stringify({
          kind: "metrics",
          title: "周报关键指标",
          intro: "近 7 日系统可用性与吞吐稳定。",
          items: [{ label: "SLA", value: "99.9%" }],
        }),
        "```",
      ].join("\n"),
    });

    expect(taskHeadline(metricsTask)).toBe("近 7 日系统可用性与吞吐稳定。");
    expect(taskHeadline(metricsTask)).not.toContain("echo-ui");

    const brokenJsonOnly = makeCompletedTask({
      title: "损坏任务",
      summary: "```echo-ui\n{ broken\n```",
    });
    expect(taskHeadline(brokenJsonOnly)).toBeNull();
  });

  it("renders structured decision micro-UI with quickActions and createLocalEphemeralTask", () => {
    const onClose = vi.fn();
    const onFollowUp = vi.fn();
    const task = createLocalEphemeralTask({
      title: "三份供应商报价对比",
      summary: [
        "```echo-ui",
        JSON.stringify({
          kind: "decision",
          title: "采购报价异常处理决策台",
          intro: "检测到 2 号报价存在异常加价，请直接选择处置策略：",
          options: [
            {
              id: "opt-a",
              title: "锁定供应商 A（标准条款）",
              summary: "单价稳定且含一年维保",
              recommended: true,
              risk: "low",
              pros: ["交货期 5 天", "无隐藏附加费"],
              actionLabel: "确认采用供应商 A",
              actionPrompt: "生成供应商 A 的确认邮件草稿并归档报价单",
            },
            {
              id: "opt-b",
              title: "向供应商 B 发起异常项核减问询",
              summary: "运费项高出均值 34%",
              risk: "medium",
              cons: ["需等待对方重新报价"],
            },
          ],
          quickActions: [
            {
              id: "reply-all",
              label: "一键起草回复邮件",
              prompt: "围绕当前三份报价起草回复邮件",
              tone: "primary",
            },
          ],
        }),
        "```",
      ].join("\n"),
    });

    render(
      <EphemeralResultSurface
        task={task}
        onClose={onClose}
        onDismiss={vi.fn()}
        onOpenWorkbench={vi.fn()}
        onFollowUp={onFollowUp}
      />,
    );

    expect(screen.getByTestId("ephemeral-decision-view")).toBeTruthy();
    expect(screen.getByTestId("ephemeral-quick-actions")).toBeTruthy();
    expect(screen.getByText("推荐方案")).toBeTruthy();

    fireEvent.click(screen.getByTestId("ephemeral-decision-proceed"));
    expect(onFollowUp).toHaveBeenCalledWith(
      task,
      "生成供应商 A 的确认邮件草稿并归档报价单",
    );
    expect(onClose).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("ephemeral-qa-reply-all"));
    expect(onFollowUp).toHaveBeenCalledWith(
      task,
      "围绕当前三份报价起草回复邮件",
    );
  });

  it("supports multi-row batch selection in comparison tables", () => {
    const onClose = vi.fn();
    const onFollowUp = vi.fn();
    const task = makeCompletedTask({
      title: "异常账单核对",
      summary: [
        "| 供应商 | 异常金额 |",
        "| --- | --- |",
        "| 华云存储 | +¥1,200 |",
        "| 极速带宽 | +¥800 |",
      ].join("\n"),
    });

    render(
      <EphemeralResultSurface
        task={task}
        onClose={onClose}
        onDismiss={vi.fn()}
        onOpenWorkbench={vi.fn()}
        onFollowUp={onFollowUp}
      />,
    );

    fireEvent.click(screen.getByTestId("comparison-row-check-0"));
    fireEvent.click(screen.getByTestId("comparison-row-check-1"));
    const batchBtn = screen.getByTestId("ephemeral-comparison-batch");
    expect(batchBtn.textContent).toContain("(2)");
    fireEvent.click(batchBtn);
    expect(onFollowUp).toHaveBeenCalledTimes(1);
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("华云存储");
    expect(onFollowUp.mock.calls[0]?.[1]).toContain("极速带宽");
    expect(onClose).toHaveBeenCalled();
  });

  it("strips raw markdown markers and file:/// URIs from brief and artifact summaries", () => {
    const briefTask = makeCompletedTask({
      title: "季度汇总",
      summary:
        "### **核心结论**\n已导出 [季度报告](file:///C:/Users/demo/q4-report.pdf) 与 `raw.csv`，详见 file:///C:/Users/demo/notes.txt",
    });
    const brief = parseEphemeralResult(briefTask);
    expect(brief?.kind).toBe("brief");
    if (brief?.kind === "brief") {
      const joined = brief.bullets.join(" ");
      expect(joined).not.toContain("**");
      expect(joined).not.toContain("file:///");
      expect(joined).not.toContain("`");
      expect(joined).toContain("核心结论");
      expect(joined).toContain("季度报告");
      expect(joined).toContain("notes.txt");
    }
  });
});
