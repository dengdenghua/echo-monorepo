import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { useLocation } from "react-router-dom";
import { computerDraftKey } from "@/core/computer/task-composer";
import { currentActorScope } from "@/core/auth/api";
import {
  loadComposerDraft,
  saveComposerDraft,
} from "@/core/threads/composer-draft";

import { renderWithProviders } from "@/test/harness";

import { ComputerUseV2Panel } from "./computer-use-v2-panel";
import { DesktopGoalDraft } from "./desktop-file-plan";

const api = vi.hoisted(() => ({
  fetchComputerUseV2Benchmark: vi.fn(),
  runComputerUseV2Benchmark: vi.fn(),
  previewComputerUseRoute: vi.fn(),
  previewComputerModelChoice: vi.fn(),
  previewDesktopFilePlan: vi.fn(),
  previewDesktopFileDraft: vi.fn(),
  previewResearchDraft: vi.fn(),
}));

vi.mock("@/core/computer/api", () => api);
const copyTextToClipboard = vi.hoisted(() => vi.fn());
vi.mock("@/core/clipboard", () => ({ copyTextToClipboard }));

const report = {
  scope: "scripted_local",
  skipped: 0,
  failed: 0,
  duration_ms: 1012,
  ran_at: 1_800_000_000,
  metrics: { false_successes: 0, negative_trials: 5, correct_rejections: 5 },
  scenarios: [
    {
      id: "outcome",
      title: "回读",
      scope: "component",
      passed: true,
      status: "passed",
      detail: "已核对",
    },
  ],
};

describe("电脑操作诊断", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.fetchComputerUseV2Benchmark.mockResolvedValue(report);
  });

  test("opens an unsent task draft and invalidates the handoff on an edit", async () => {
    function Location() {
      const loc = useLocation();
      return (
        <output data-testid="destination">{loc.pathname + loc.search}</output>
      );
    }
    const task = "https://docs.test/ 找出海拔最高的 3 座山峰。";
    api.previewComputerUseRoute.mockResolvedValue({
      label: "已分析公开页面",
      preferred_tools: ["browser_research"],
    });
    const closed = vi.fn();
    window.addEventListener("echo:close-settings", closed, { once: true });
    try {
      renderWithProviders(
        <>
          <ComputerUseV2Panel currentGoal={task} />
          <Location />
        </>,
      );
      await screen.findByText("反例误报");
      const preview = () =>
        fireEvent.click(screen.getByRole("button", { name: "预览" }));
      const next = () => screen.queryByRole("button", { name: "带到新对话" });
      expect(next()).toBeNull();
      preview();
      await screen.findByText("已分析公开页面");
      expect(next()).toBeEnabled();
      fireEvent.change(screen.getByLabelText("待分析的任务"), {
        target: { value: task + " 核对来源。" },
      });
      expect(next()).toBeNull();
      preview();
      await screen.findByText("已分析公开页面");
      fireEvent.click(next()!);
      await waitFor(() =>
        expect(screen.getByTestId("destination")).toHaveTextContent(
          "/workspace/realtime/new?agent=eve",
        ),
      );
      const route = screen.getByTestId("destination").textContent ?? "";
      expect(route).not.toContain("docs.test");
      const slot = computerDraftKey(
        new URL(route, "https://app.test").searchParams,
      );
      expect(slot).toBeDefined();
      expect(loadComposerDraft(slot, currentActorScope())).toBe(
        task + " 核对来源。",
      );
      saveComposerDraft(slot, "", currentActorScope());
      expect(closed).toHaveBeenCalledOnce();
      expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
      expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
      expect(copyTextToClipboard).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("echo:close-settings", closed);
    }
  });

  test("catalog preview preserves the item limit, fields and page count", async () => {
    const task =
      "https://books.toscrape.com/ 在“Fiction”栏目，比较前 3 页，选出价格最低的 5 本书。逐一打开详情页，核对“UPC”、“Availability”、“Number of reviews”，保留来源。";
    const ranking = {
      scope: "catalog" as const,
      pages: 3,
      entity: "Fiction",
      measure: "Price",
      count: 5,
      order: "lowest" as const,
      detail_fields: ["UPC", "Availability", "Number of reviews"],
    };
    api.previewResearchDraft.mockResolvedValueOnce({
      ...ranking,
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 318,
      task,
      hosts: ["books.toscrape.com"],
      can_report: true,
      reduction: "",
      rank_gap: false,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "核对详情",
      preferred_tools: ["browser_research"],
      metric_request: ranking,
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("跨页比价");
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    click("拟定调研计划");
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "待核对字段" })).toHaveTextContent(
      "UPCAvailabilityNumber of reviews",
    );
    expect(screen.queryByText("只读取当前页的表格")).not.toBeInTheDocument();
    expect(screen.getByText(/合并前 3 页的商品/)).toBeInTheDocument();
    click("编辑并预览");
    expect(
      await screen.findByRole("list", { name: "详情页核对字段" }),
    ).toHaveTextContent("UPCAvailabilityNumber of reviews");
    expect(
      screen.getByText(/仅从入选商品打开 5 个同站详情页/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/不跟随链接/)).not.toBeInTheDocument();
  });

  test("ranked detail links remain visible in both previews before sending", async () => {
    const task =
      "https://directory.test/ 在本页找出人口最多的 3 个国家。逐一打开详情页，核对“Currency”和“ISO code”，保留来源。";
    const ranking = {
      scope: "page" as const,
      entity: "国家",
      measure: "人口",
      count: 3,
      order: "highest" as const,
      detail_fields: ["Currency", "ISO code"],
    };
    api.previewResearchDraft.mockResolvedValueOnce({
      ...ranking,
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 318,
      task,
      hosts: ["directory.test"],
      can_report: true,
      reduction: "",
      rank_gap: false,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "核对详情",
      preferred_tools: ["browser_research"],
      metric_request: ranking,
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("逐项查详情");
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    click("拟定调研计划");
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "待核对字段" })).toHaveTextContent(
      "CurrencyISO code",
    );
    expect(screen.queryByText("只读取当前页的表格")).not.toBeInTheDocument();
    click("编辑并预览");
    expect(
      await screen.findByRole("list", { name: "详情页核对字段" }),
    ).toHaveTextContent("CurrencyISO code");
    expect(
      screen.getByText(/仅从入选行打开 3 个同站详情页/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/不跟随链接/)).not.toBeInTheDocument();
  });

  test("research drafts stay read only until the user appends an explicit Windows delivery", async () => {
    const goal = "https://public.test/ 哪 3 条河流长度最长？";
    const task = "https://public.test/ 找出长度最长的 3 条河流。";
    api.previewResearchDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      model_calls: 2,
      duration_ms: 92,
      task,
      hosts: ["public.test"],
      scope: "page",
      can_report: true,
      entity: "河流",
      measure: "长度",
      count: 3,
      order: "highest",
      reduction: "",
      rank_gap: false,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "计划已核对",
      preferred_tools: ["browser_office_report"],
    });
    renderWithProviders(<ComputerUseV2Panel currentGoal={goal} />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    expect(screen.getByLabelText("调研目标")).toHaveValue(goal);
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    click("拟定调研计划");
    expect(await screen.findByText(task)).toBeInTheDocument();
    expect(api.previewResearchDraft).toHaveBeenCalledWith(goal);
    expect(screen.queryByLabelText("新文件夹")).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "拟定步骤" })).toHaveTextContent(
      "河流的长度",
    );
    click("含 VS Code 校对");
    const confirm = () =>
      screen.getByRole("checkbox", { name: "确认后再生成文件" });
    expect(confirm()).not.toBeChecked();
    fireEvent.click(confirm());
    expect(
      screen.getByText(/先展示核对结果，等我回复「确认生成文件」再写入。$/),
    ).toBeInTheDocument();
    const recover = () =>
      screen.getByRole("checkbox", { name: "加密暂存已核验文件" });
    expect(recover()).not.toBeChecked();
    fireEvent.click(recover());
    expect(
      screen.getByText(
        /允许在此工作区加密暂存已核验文件 30 分钟，重启后重新确认。$/,
      ),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("新文件夹"), {
      target: { value: "other" },
    });
    expect(recover()).not.toBeChecked();
    fireEvent.click(recover());
    fireEvent.click(confirm());
    expect(
      screen.queryByLabelText("加密暂存已核验文件"),
    ).not.toBeInTheDocument();
    fireEvent.click(confirm());
    expect(recover()).not.toBeChecked();
    click("只读结果");
    expect(
      screen.queryByText(/先展示核对结果，等我回复「确认生成文件」再写入。$/),
    ).not.toBeInTheDocument();
    expect(screen.getByText(task)).toBeInTheDocument();
    click("含 VS Code 校对");
    expect(confirm()).not.toBeChecked();
    const folder = screen.getByLabelText("新文件夹");
    for (const bad of ["../outside", "NUL", "folder/other", "bad."]) {
      fireEvent.change(folder, { target: { value: bad } });
      expect(screen.getByRole("button", { name: "编辑并预览" })).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "复制调研任务" }),
      ).toBeDisabled();
    }
    fireEvent.change(folder, { target: { value: "调研_阶段一" } });
    expect(api.previewComputerUseRoute).not.toHaveBeenCalled();
    click("编辑并预览");
    const full =
      task +
      " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「调研_阶段一」文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。";
    await screen.findByText("计划已核对");
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(full);
    expect(screen.getByLabelText("待分析的任务")).toHaveValue(full);
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test("a study preview keeps suggestions separate from the task the user sends", async () => {
    const objective = "用 uv 管理 Python 项目";
    const task =
      "https://docs.astral.sh/uv/ 从这个文档目录，围绕“用 uv 管理 Python 项目”规划一条学习路线，逐页核对标题，保留来源。";
    api.previewResearchDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 20,
      scope: "study",
      objective,
      topics: ["Project layout", "Managing dependencies"],
      count: 0,
      hosts: ["docs.astral.sh"],
      can_report: true,
      task,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页浏览",
      preferred_tools: ["browser_research"],
      reading_list: { topics: [objective], sections: 0, steps: 0 },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("学习路线");
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    click("拟定调研计划");
    await screen.findByText(task);
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("还没访问网站");
    expect(steps).toHaveTextContent("Project layout");
    expect(steps).toHaveTextContent("3–5 篇文档");
    click("编辑并预览");
    expect(await screen.findByText("学习路线 · 3–5 步")).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(task);
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("shows the specific section choice in both the draft and route review", async () => {
    const objective = "安装 Pelican 并撰写博客上线";
    const task =
      "https://docs.getpelican.com/en/latest/ 从这个文档目录，围绕“安装 Pelican 并撰写博客上线”规划 3 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。";
    api.previewResearchDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 20,
      scope: "study",
      objective,
      topics: ["Install Pelican", "Write a post", "Publish"],
      count: 3,
      focus_section: true,
      hosts: ["docs.getpelican.com"],
      can_report: true,
      task,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页浏览",
      preferred_tools: ["browser_research"],
      reading_list: { topics: [objective], sections: 1, steps: 3 },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("重点小节");
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    click("拟定调研计划");
    await screen.findByText(task);
    expect(screen.getByRole("list", { name: "拟定步骤" })).toHaveTextContent(
      "每步选一个重点小节",
    );
    click("编辑并预览");
    expect(
      await screen.findByText(/核对小节原名、页面标题和来源/),
    ).toBeVisible();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(task);
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("a parameter search binds the purpose and leaves the names to the visible manual", async () => {
    const objective = "连接池容量和保活";
    const task =
      "https://www.python-httpx.org/ 我想评估连接池容量和保活，帮我挑 3 个关键参数，核对默认值，附原文依据和来源。";
    api.previewResearchDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 32,
      scope: "parameters",
      objective,
      topics: ["connection capacity", "keep-alive"],
      count: 3,
      hosts: ["www.python-httpx.org"],
      can_report: true,
      task,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页浏览",
      preferred_tools: ["browser_research"],
      reading_list: {
        topics: [objective],
        sections: 0,
        numbers: true,
        discover: 3,
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("自选参数");
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    click("拟定调研计划");
    await screen.findByText(task);
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("connection capacity");
    expect(steps).toHaveTextContent("3 个相关参数");
    expect(task).not.toContain("keep-alive");
    click("编辑并预览");
    expect(
      await screen.findByText("自选参数 · 3 项默认值"),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(task);
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("numeric research retains the exact qualifications through route preview", async () => {
    const topics = ["网络无活动的默认超时时间", "最大连接数的默认值"];
    const task =
      "https://www.python-httpx.org/ 在本站查证“网络无活动的默认超时时间”和“最大连接数的默认值”，逐项给出数值、原文依据和来源。";
    api.previewResearchDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 20,
      scope: "numbers",
      topics,
      count: 2,
      hosts: ["www.python-httpx.org"],
      can_report: true,
      task,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页浏览",
      preferred_tools: ["browser_research"],
      reading_list: { topics, sections: 0, numbers: true },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("核对数值");
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    click("拟定调研计划");
    await screen.findByText(task);
    const steps = screen.getByRole("list", { name: "拟定步骤" });
    expect(steps).toHaveTextContent("依据不足或数值冲突时暂停");
    expect(steps).toHaveTextContent("最多查阅 8 页");
    click("编辑并预览");
    const items = await screen.findByRole("list", { name: "待核对数值" });
    for (const t of topics) expect(items).toHaveTextContent(t);
    expect(screen.getByText(/数值、原句与来源/)).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(task);
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("the title-only sample keeps the explicit scope through route preview", async () => {
    const topics = ["钢笔工具", "对齐和分布", "创建渐变"];
    const task =
      "https://inkscape-manuals.readthedocs.io/en/latest/ 从这个文档目录为“钢笔工具”、“对齐和分布”、“创建渐变”各找一页，逐页核对标题，保留来源。";
    api.previewResearchDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 10,
      scope: "reading",
      topics,
      can_report: true,
      hosts: ["inkscape-manuals.readthedocs.io"],
      count: 0,
      task,
    });
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页浏览",
      preferred_tools: ["browser_research"],
      reading_list: { topics, sections: 0 },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("标题与来源");
    expect(screen.getByLabelText("调研目标")).toHaveValue(
      "https://inkscape-manuals.readthedocs.io/en/latest/ 从手册中查“钢笔工具”、“对齐和分布”、“创建渐变”，只核对标题和来源。",
    );
    click("拟定调研计划");
    await screen.findByText(task);
    expect(screen.getByRole("list", { name: "拟定步骤" })).toHaveTextContent(
      "逐页核对标题和来源，不提取小节",
    );
    click("编辑并预览");
    expect(
      await screen.findByText("3 个主题 · 标题与来源"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/每个主题从目录选一个站内链接/),
    ).not.toHaveTextContent("小节");
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(task);
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("reading draft discards stale replies and hides all local output for a read-only goal", async () => {
    let resolveFirst: (v: unknown) => void = () => undefined;
    const base = {
      ok: true,
      executed: false,
      model_calls: 1,
      duration_ms: 10,
      scope: "reading",
      topics: ["导出音频", "录音"],
      can_report: false,
      hosts: ["manual.test"],
      count: 2,
      task: "当前手册",
    };
    api.previewResearchDraft
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
      )
      .mockResolvedValueOnce(base)
      .mockResolvedValueOnce({
        ok: false,
        executed: false,
        reason: "one_count_required",
      });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟调研计划");
    click("拟定调研计划");
    click("读手册");
    click("拟定调研计划");
    expect(await screen.findByText("当前手册")).toBeInTheDocument();
    expect(screen.getByText("导出音频")).toBeInTheDocument();
    await act(async () =>
      resolveFirst({ ...base, task: "旧任务", can_report: true }),
    );
    expect(screen.queryByText("旧任务")).not.toBeInTheDocument();
    expect(screen.queryByText("交付方式")).not.toBeInTheDocument();
    click("单页排名");
    expect(screen.queryByText("当前手册")).not.toBeInTheDocument();
    click("拟定调研计划");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "排名取 1 到 10 项",
    );
    expect(api.previewComputerUseRoute).not.toHaveBeenCalled();
    click("返回预览");
    expect(screen.queryByLabelText("调研目标")).not.toBeInTheDocument();
  });

  test("a collapsed panel never reads the desktop or runs the browser", async () => {
    renderWithProviders(<ComputerUseV2Panel defaultExpanded={false} />);
    expect(api.fetchComputerUseV2Benchmark).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "展开高级诊断" }));
    expect(await screen.findByText("反例误报")).toHaveTextContent("0/5");
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(screen.queryByText(/S\+|Codex|75%/)).toBeNull();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("keeps expected rejections separate from completed tasks", async () => {
    api.runComputerUseV2Benchmark.mockResolvedValue({
      ...report,
      browser: {
        version: "159",
        trials: 3,
        passed: 3,
        completed: 1,
        positive_trials: 1,
        false_successes: 0,
        extra_submissions: 0,
        takeovers: 1,
        recovered_targets: 1,
        median_ms: 98,
        rows: [
          {
            case: "manual",
            code: "manual_input_required",
            duration_ms: 40,
            passed: true,
          },
        ],
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "浏览器实测" }));
    expect(await screen.findByText(/3\/3 符合预期/)).toBeInTheDocument();
    expect(api.runComputerUseV2Benchmark).toHaveBeenCalledWith("browser");
    expect(screen.getByText("有效任务完成").parentElement).toHaveTextContent(
      "1/1",
    );
    fireEvent.click(screen.getByText("逐项结果"));
    expect(screen.getByText("需手动输入")).toBeInTheDocument();
  });

  test("missing desktop evidence is not presented as a pass", async () => {
    api.runComputerUseV2Benchmark.mockResolvedValue({
      ...report,
      skipped: 1,
      scenarios: [
        ...report.scenarios,
        {
          id: "desktop",
          scope: "host",
          title: "当前桌面识别",
          status: "skipped",
          passed: false,
          detail: "无前台控件",
        },
      ],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "检查桌面" }));
    expect(await screen.findByText("未覆盖 1 项")).toBeInTheDocument();
    expect(api.runComputerUseV2Benchmark).toHaveBeenCalledWith("desktop");
    expect(screen.getByText("桌面检查 · 无前台控件")).toBeInTheDocument();
  });

  test("ignores stale route replies and only previews on user request", async () => {
    let reply: (v: unknown) => void = () => undefined;
    api.previewComputerUseRoute.mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页控件",
      preferred_tools: ["browser_state"],
    });
    renderWithProviders(<ComputerUseV2Panel currentGoal="initial task" />);
    await screen.findByText("反例误报");
    expect(api.previewComputerUseRoute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "画布" }));
    fireEvent.click(screen.getByRole("button", { name: "网页" }));
    expect(await screen.findByText("网页控件")).toBeInTheDocument();
    await act(async () => {
      reply({ label: "旧结果", preferred_tools: [] });
    });
    expect(screen.queryByText("旧结果")).toBeNull();
    fireEvent.change(screen.getByLabelText("待分析的任务"), {
      target: { value: "new task" },
    });
    expect(screen.queryByText("网页控件")).toBeNull();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("research and office presets only preview the proposed workflow", async () => {
    api.previewComputerUseRoute
      .mockResolvedValueOnce({
        label: "网页调研",
        preferred_tools: ["browser_research"],
      })
      .mockResolvedValueOnce({
        label: "本页表格",
        preferred_tools: ["browser_research"],
      })
      .mockResolvedValueOnce({
        label: "选项卡表格",
        preferred_tools: ["browser_research"],
      })
      .mockResolvedValueOnce({
        label: "本页按数值排名",
        preferred_tools: ["browser_research"],
      })
      .mockResolvedValueOnce({
        label: "跨应用简报",
        preferred_tools: ["browser_office_report"],
      })
      .mockResolvedValueOnce({
        label: "跨应用简报",
        rationale: "用 WPS 核验表格、简报、PDF 和 PPTX。",
        preferred_tools: ["browser_office_report"],
      })
      .mockResolvedValueOnce({
        label: "跨应用简报",
        rationale:
          "在隔离桌面用已安装的 VS Code 预览 Markdown 清单，逐格核对后一起交付五份文件。",
        preferred_tools: ["browser_office_report"],
      });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "跨页比价" }));
    expect(await screen.findByText(/前两页或前三页/)).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringContaining("比较前两页"),
    );
    fireEvent.click(screen.getByRole("button", { name: "网页表格" }));
    expect(await screen.findByText(/沿用跨行的首列标签/)).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenLastCalledWith(
      expect.stringContaining("提取前 2 行，保留全部列"),
    );
    fireEvent.click(screen.getByRole("button", { name: "切换选项卡" }));
    expect(await screen.findByText(/只读取对应面板的表格/)).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenLastCalledWith(
      expect.stringContaining("切换到“Past week”选项卡"),
    );
    fireEvent.click(screen.getByRole("button", { name: "按列排名" }));
    expect(await screen.findByText(/最多 300 行可见数据/)).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenLastCalledWith(
      expect.stringContaining("按 Wins 列从高到低排序，取前 4 行"),
    );
    fireEvent.click(screen.getByRole("button", { name: "WPS 简报" }));
    expect(await screen.findByText(/新的输出文件夹/)).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenLastCalledWith(
      expect.stringMatching(/用 WPS 生成表格.*reading 文件夹/),
    );
    fireEvent.click(screen.getByRole("button", { name: "WPS 演示" }));
    expect(
      await screen.findByText(/核验表格、简报、PDF 和 PPTX/),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenLastCalledWith(
      expect.stringMatching(
        /六个栏目的前三页.*PPTX 演示文稿.*reading_slides 文件夹/,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "VS Code 校对" }));
    expect(
      await screen.findByText(/逐格核对后一起交付五份文件/),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenLastCalledWith(
      expect.stringMatching(
        /六个栏目的前三页.*PPTX 演示文稿.*reading_review 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。$/,
      ),
    );
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("previews an exact filter before ranking without starting a model or browser", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "筛选后排名" }));
    expect(
      await screen.findByText(/只对完全匹配的行取数或排名/),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringMatching(/“Year”等于“1990”.*“Wins”从大到小.*3 行/),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test("can start discovery from a heading without a supplied destination", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "按表头找页面" }));
    expect(
      await screen.findByText(/从网站入口查找.*同页有多张匹配表时会暂停/),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringMatching(/\.com\/ 在站内.*“Account Check”列.*“Length”/),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test("distinguishes a directory entry from its eventual paged table", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "目录找表" }));
    expect(
      await screen.findByText(/最多跟随 4 次.*重新核对目录链接、分页/),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringMatching(/\.com\/ 找到“Hockey Teams.*页面.*“1991”.*5 行/),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test("keeps the two decisions scoped to their ordered sources", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      shortlist: {
        area: "pair",
        entity: "月份",
        purpose: "想尽量少碰到雨天",
        count: 3,
        hosts: ["first.example", "second.example"],
        sections: ["资料甲", "资料乙"],
        rank_gap: true,
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "两站自主选指标" }));
    expect(await screen.findByText("想尽量少碰到雨天")).toBeInTheDocument();
    for (const s of ["first.example", "second.example", "资料甲", "资料乙"])
      expect(screen.getByText(s)).toBeInTheDocument();
    expect(
      screen.getByText(/两站独立选取指标.*口径不一致时暂停.*并列项/),
    ).toBeInTheDocument();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
  });

  test("shows the requested purpose before a column has been selected", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      shortlist: {
        area: "page",
        entity: "国家",
        purpose: "我想让宣传覆盖更多居民",
        count: 4,
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "自主选指标" }));
    expect(
      await screen.findByText("我想让宣传覆盖更多居民"),
    ).toBeInTheDocument();
    expect(screen.getByText(/模型会先选一个指标/)).toBeInTheDocument();
    expect(screen.queryByText(/从高到低/)).toBeNull();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("states that card selection is limited to one page", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      recommendation_question: {
        area: "cards",
        text: "我想搭载更多乘客，你推荐哪 3 艘渡轮？",
        count: 3,
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const task = screen.getByLabelText("待分析的任务");
    fireEvent.change(task, {
      target: {
        value:
          "https://catalog.example.org/ 只比较本页显示的卡片，我想搭载更多乘客，你推荐哪 3 艘渡轮？",
      },
    });
    fireEvent.keyDown(task, { key: "Enter" });
    expect(await screen.findByText(/本页卡片 · 推荐 3 项/)).toBeInTheDocument();
    expect(screen.getByText(/不翻页或加载更多/)).toBeInTheDocument();
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
  });

  test("shows the exact page limit before ranking a directory", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      recommendation_question: {
        area: "site",
        text: "我更看重赢球次数，你推荐哪 3 支球队？",
        count: 3,
        pages: 3,
        criteria: "「年份」等于「1992」，「负场」小于 35",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "跨页推荐" }));
    expect(
      await screen.findByText(/逐页核对前 3 页的页码和表头/),
    ).toBeInTheDocument();
    expect(screen.getByText(/站内找表 · 推荐 3 项/)).toBeInTheDocument();
    expect(screen.getByText(/「负场」小于 35/)).toBeInTheDocument();
    expect(screen.queryByText(/只查当前页面/)).toBeNull();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
  });

  test("distinguishes a filtered site search from a page-only ranking", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      recommendation_question: {
        area: "site",
        text: "我希望携带时更轻，你推荐哪 3 款望远镜？",
        count: 3,
        criteria: "「类型」等于「Schmidt-Cassegrain」",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "站内筛选" }));
    expect(
      await screen.findByText("「类型」等于「Schmidt-Cassegrain」"),
    ).toBeInTheDocument();
    expect(screen.getByText(/站内找表 · 推荐 3 项/)).toBeInTheDocument();
    expect(screen.getByText(/最多跟随 4 个站内链接找表/)).toBeInTheDocument();
    expect(screen.queryByText(/只查当前页面/)).toBeNull();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
  });

  test("shows a spoken condition without inventing the ranking field", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      recommendation_question: {
        area: "page",
        text: "我想让宣传覆盖更多居民，你推荐哪 4 个国家？",
        count: 4,
        criteria: "「大洲」等于「EU」",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "带条件推荐" }));
    expect(await screen.findByText("「大洲」等于「EU」")).toBeInTheDocument();
    expect(screen.getByText(/当前页面 · 推荐 4 项/)).toBeInTheDocument();
    expect(screen.getByText(/模型会根据原问题选取指标/)).toBeInTheDocument();
    expect(screen.queryByText(/从高到低/)).toBeNull();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.previewResearchDraft).not.toHaveBeenCalled();
  });

  test("retains the filter in the route preview", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      metric_request: {
        scope: "page",
        entity: "国家",
        measure: "人口",
        count: 4,
        order: "highest",
        criteria: "「大洲」等于「EU」",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "先筛选再排名" }));
    expect(await screen.findByText(/「大洲」等于「EU」/)).toBeInTheDocument();
    expect(screen.getByText("人口从高到低")).toBeInTheDocument();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("shows the parsed ranking and page boundary without starting a browser or model", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      metric_request: {
        scope: "page",
        entity: "山峰",
        measure: "高度",
        count: 4,
        order: "highest",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "按问题排名" }));
    expect(
      await screen.findByText(/只查当前页面，不跟随链接/),
    ).toBeInTheDocument();
    expect(screen.getByText("山峰")).toBeInTheDocument();
    expect(screen.getByText("高度从高到低")).toBeInTheDocument();
    expect(screen.getByText("前 4 名")).toBeInTheDocument();
    expect(screen.queryByText(/默认只读首个列表页/)).not.toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringContaining("在本页找出高度最高的 4 座山峰。"),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test.each([
    ["sum", "楼层数合计从高到低", "求和"],
    ["mean", "楼层数平均值从高到低", "求平均值"],
  ])(
    "previews %s before ranking without calling the model",
    async (reduction, label, action) => {
      api.previewComputerUseRoute.mockResolvedValueOnce({
        label: "网页调研",
        preferred_tools: ["browser_research"],
        metric_request: {
          scope: "page",
          entity: "城市",
          measure: "楼层数",
          count: 5,
          order: "highest",
          reduction,
        },
      });
      renderWithProviders(<ComputerUseV2Panel />);
      await screen.findByText("反例误报");
      fireEvent.click(screen.getByRole("button", { name: "分组排名" }));
      expect(await screen.findByText(label)).toBeInTheDocument();
      expect(screen.getByText(/按城市分组/)).toHaveTextContent(
        `先${action}再排名`,
      );
      expect(screen.getByText(/样本数/)).toHaveTextContent("逐组核对");
      expect(screen.queryByText(/对象重名/)).not.toBeInTheDocument();
      expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
        expect.stringContaining(
          "在本页的「The 20 tallest completed buildings in the world」章节，按城市汇总楼层数，取前 5 名。",
        ),
      );
      expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
      expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    },
  );

  test("explains the two independent lists in the same order as the approved pages", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      metric_request: {
        scope: "pair",
        hosts: ["viewourplanet.com", "cv.cm"],
        rank_gap: true,
        entity: "岛屿",
        measure: "面积",
        count: 6,
        order: "highest",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "两站对照" }));
    expect(await screen.findByText("各取前 6 名")).toBeInTheDocument();
    expect(screen.getByText(/列出所有并列最大项/)).toBeInTheDocument();
    expect(
      screen.getByText("viewourplanet.com").closest("li"),
    ).toHaveTextContent("榜单 A");
    expect(screen.getByText("cv.cm").closest("li")).toHaveTextContent("榜单 B");
    expect(
      screen.getByText(/仅按完全相同的名称对照入选项/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/只查当前页面|默认只读首个列表页/),
    ).not.toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringMatching(
        /viewourplanet\.com\/islands https:\/\/cv\.cm\/.+按名称对照排名/,
      ),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("groups the examples and previews a linked reading list without opening a page", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页浏览",
      preferred_tools: ["browser_research"],
      reading_list: {
        topics: ["线性代数", "离散傅里叶变换", "统计学"],
        sections: 2,
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const sample = screen.getByRole("button", { name: "阅读清单" });
    expect(screen.getByRole("group", { name: "网页调研" })).toContainElement(
      sample,
    );
    fireEvent.click(sample);
    expect(
      await screen.findByText("3 个主题 · 每篇前 2 个小节标题"),
    ).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "阅读主题" })).toHaveTextContent(
      "离散傅里叶变换",
    );
    expect(screen.getByText(/每个主题从目录选一个站内链接/)).toHaveTextContent(
      "保留原文链接",
    );
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringContaining("numpy.org/doc/stable/reference/"),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("previews exactly the public queries and ranking without running a search", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      metric_request: {
        scope: "search",
        terms: ["Boston", "Chicago", "Montreal"],
        pages: 1,
        entity: "第一张数据表",
        measure: "Wins",
        count: 3,
        order: "highest",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "站内搜索" }));
    const terms = await screen.findByRole("list", { name: "公开搜索词" });
    expect([...terms.children].map((x) => x.textContent)).toEqual([
      "Boston",
      "Chicago",
      "Montreal",
    ]);
    expect(screen.getByText(/执行时仅向当前网站/)).toHaveTextContent(
      "每个词只查第一页，分别排名",
    );
    expect(screen.getByText("各取前 3 名")).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringContaining("分别搜索“Boston”、“Chicago”和“Montreal”"),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("only previews a profile grant on A and names the maximum number of additional pages", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      metric_request: {
        scope: "pair",
        hosts: ["f1pitwall.com", "www.f1historian.com"],
        profiles: true,
        rank_gap: true,
        entity: "车手",
        measure: "积分",
        count: 8,
        order: "highest",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "跨站核名" }));
    expect(
      await screen.findByText("2 张榜单 · 最多 8 个资料页"),
    ).toBeInTheDocument();
    expect(screen.getByText(/只跟随榜单 A/)).toHaveTextContent(
      "榜单 B 只读当前页",
    );
    expect(screen.getByText(/全名完全相同/)).toHaveTextContent(
      "保留原文和链接",
    );
    expect(screen.queryByText(/只读这两个页面/)).not.toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringContaining("用第一站的资料页核对全名。"),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("keeps a site-wide ranking visible alongside the Windows delivery scope", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研与办公报告",
      preferred_tools: ["browser_office_report"],
      metric_request: {
        scope: "site",
        entity: "城市",
        measure: "人口",
        count: 2,
        order: "lowest",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const task = screen.getByLabelText("待分析的任务");
    fireEvent.change(task, {
      target: {
        value:
          "https://catalog.test/ 在站内找出人口最少的两个城市。 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。",
      },
    });
    fireEvent.keyDown(task, { key: "Enter" });
    expect(
      await screen.findByText(/最多 4 个站内链接找表/),
    ).toBeInTheDocument();
    expect(screen.getByText("人口从低到高")).toBeInTheDocument();
    expect(screen.getByText("前 2 名")).toBeInTheDocument();
    expect(
      screen.getByText(/Windows 办公应用和新的输出文件夹/),
    ).toBeInTheDocument();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("displays the section specified in the request before opening the website", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
      metric_request: {
        scope: "page",
        section: "Europe",
        entity: "城市",
        measure: "人口",
        count: 2,
        order: "highest",
      },
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const input = screen.getByLabelText("待分析的任务");
    fireEvent.change(input, {
      target: {
        value:
          "https://catalog.test/ 在本页的“Europe”部分，找出人口最多的两个城市。",
      },
    });
    fireEvent.keyDown(input, { key: "Enter" });
    expect((await screen.findByText("Europe")).parentElement).toHaveTextContent(
      "只查本页的「Europe」章节。",
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("previews compound filters with a paged Windows handoff", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研与办公报告",
      preferred_tools: ["browser_office_report"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "多条件排名" }));
    expect(
      await screen.findByText(/先筛选.*3 个条件.*单位混用/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Windows 办公应用和新的输出文件夹/),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringMatching(
        /前 3 页.*“1991”且“Wins”不低于 30 且“Losses”至多 36.*PPTX.*hockey_report/,
      ),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test("previews exclusion of a labelled total without silently dropping any other row", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const box = screen.getByRole("textbox", { name: "待分析的任务" });
    const task =
      "https://catalog.test/ 在本页含有“Country”列的数据表中，筛选“Country”不等于“World”的行，按“2023”降序取前 3 行，保留全部列。";
    fireEvent.change(box, { target: { value: task } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText(/排除指定的汇总行/)).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(task);
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("shows the cross-page scope before ranking and only previews the route", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "跨页排名" }));
    expect(
      await screen.findByText(/合并前两页或前三页.*跨页记录重复/),
    ).toBeInTheDocument();
    expect(api.previewComputerUseRoute).toHaveBeenCalledWith(
      expect.stringMatching(/第一张数据表的前 3 页.*“1991”.*“Wins”降序/),
    );
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("copies a named table task only on request and never submits it", async () => {
    api.previewComputerUseRoute.mockResolvedValueOnce({
      label: "网页调研",
      preferred_tools: ["browser_research"],
    });
    copyTextToClipboard.mockResolvedValue(undefined);
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "按名称选表" }));
    expect(await screen.findByText(/先按列名或表题定位/)).toBeInTheDocument();
    expect(screen.getByText(/在对话里选择 Echo/)).toHaveTextContent(
      /选择 Echo 引擎.*「通用」.*允许访问目标网站/,
    );
    expect(copyTextToClipboard).not.toHaveBeenCalled();
    const button = () => screen.getByRole("button", { name: "复制任务" });
    await act(async () => {
      fireEvent.click(button());
    });
    expect(copyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining("包含“City”列的数据表"),
    );
    const input = screen.getByLabelText("待分析的任务");
    fireEvent.change(input, { target: { value: " edited task " } });
    await act(async () => {
      fireEvent.click(button());
    });
    expect(copyTextToClipboard).toHaveBeenLastCalledWith("edited task");
    fireEvent.change(input, { target: { value: " " } });
    expect(button()).toBeDisabled();
    expect(api.previewComputerUseRoute).toHaveBeenCalledTimes(1);
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
  });

  test("shares only the displayed task after explicit opt-in and discards stale model answers", async () => {
    let reply: (v: unknown) => void = () => undefined;
    api.previewComputerModelChoice
      .mockReturnValueOnce(
        new Promise((resolve) => {
          reply = resolve;
        }),
      )
      .mockResolvedValueOnce({
        tool: "browser_research",
        initial_tool: "browser_get",
        model_calls: 2,
        candidates: 43,
        duration_ms: 1340,
        executed: false,
      });
    renderWithProviders(<ComputerUseV2Panel currentGoal="初始任务" />);
    await screen.findByText("反例误报");
    expect(screen.getByText(/发给已配置的模型/)).toBeInTheDocument();
    const task = screen.getByLabelText("待分析的任务");
    fireEvent.change(task, { target: { value: "第一项" } });
    fireEvent.keyDown(task, { key: "Enter", shiftKey: true });
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.previewComputerUseRoute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "模型试选" }));
    expect(screen.getByRole("button", { name: "试选中…" })).toBeDisabled();
    expect(api.previewComputerModelChoice).toHaveBeenCalledWith("第一项");
    fireEvent.change(task, { target: { value: "第二项" } });
    await act(async () =>
      reply({ tool: "old_tool", candidates: 1, duration_ms: 550 }),
    );
    expect(screen.queryByText("old_tool")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "模型试选" }));
    expect(await screen.findByText("browser_research")).toBeInTheDocument();
    expect(screen.getByText("browser_get")).toBeInTheDocument();
    expect(screen.getByText(/已复核/)).toBeInTheDocument();
    expect(screen.getByText(/43 个候选/)).toHaveTextContent("1.3 秒 · 未执行");
    expect(api.previewComputerModelChoice).toHaveBeenLastCalledWith("第二项");
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(api.previewComputerUseRoute).not.toHaveBeenCalled();
  });

  test("never treats a missing or unavailable model decision as an action", async () => {
    api.previewComputerModelChoice
      .mockRejectedValueOnce(new Error("private provider failure"))
      .mockResolvedValueOnce({ tool: null, candidates: 10, duration_ms: 71 });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const task = screen.getByLabelText("待分析的任务");
    fireEvent.change(task, { target: { value: "x".repeat(1501) } });
    expect(screen.getByRole("button", { name: "模型试选" })).toBeDisabled();
    fireEvent.change(task, { target: { value: "  匹配任务  " } });
    fireEvent.click(screen.getByRole("button", { name: "模型试选" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法试选");
    expect(screen.queryByText(/private provider/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "模型试选" }));
    expect(await screen.findByText(/模型未选出可用工具/)).toHaveTextContent(
      "未执行",
    );
    expect(api.previewComputerModelChoice).toHaveBeenCalledWith("匹配任务");
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("desktop planning is opt-in and shows only the matching order", async () => {
    api.previewComputerUseRoute.mockResolvedValue({
      label: "桌面窗口与控件",
      rationale: "逐份核验",
      desktop_outputs: 5,
      preferred_tools: ["computer_use_loop"],
    });
    api.previewDesktopFilePlan
      .mockRejectedValueOnce(new Error("private reply"))
      .mockResolvedValueOnce({
        ok: true,
        executed: false,
        model_calls: 3,
        reordered: true,
        dependency_mode: "relations",
        duration_ms: 2700,
        steps: [
          { file: "华东.csv", requires: [] },
          { file: "华南.csv", requires: [] },
          { file: "汇总.xlsx", requires: [1, 2] },
          { file: "简报.docx", requires: [3] },
          { file: "简报.pdf", requires: [4] },
        ],
      });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "跨应用规划" }));
    const button = await screen.findByRole("button", { name: "试排文件顺序" });
    const task = screen.getByLabelText("待分析的任务");
    expect(task).toHaveValue(api.previewComputerUseRoute.mock.calls[0]![0]);
    expect(api.previewDesktopFilePlan).not.toHaveBeenCalled();
    expect(screen.getByText(/不会读取桌面或创建文件/)).toBeInTheDocument();
    expect(screen.getByText(/继续并切回原窗口/)).toBeInTheDocument();
    expect(screen.getByText(/在对话里选择 Echo/)).toHaveTextContent("「通用」");
    expect(screen.queryByText(/允许访问目标网站/)).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "未获得可用顺序",
    );
    expect(screen.queryByText(/private reply/)).toBeNull();
    fireEvent.click(button);
    const order = await screen.findByRole("list", { name: "建议文件顺序" });
    expect(screen.getByText(/4 条依赖/)).toHaveTextContent("最长 4 步");
    expect(screen.getByText(/模型已逐句推断依赖/)).toBeInTheDocument();
    expect(order).toHaveTextContent(
      /华东.csv.*华南.csv.*汇总.xlsx.*需先完成第 1、2 步/,
    );
    expect(order).toHaveTextContent(/简报.docx.*简报.pdf.*需先完成第 4 步/);
    const summary = screen.getByRole("button", { name: /汇总.xlsx/ });
    expect(summary).toHaveAttribute("type", "button");
    fireEvent.click(summary);
    const dependencies = screen.getByRole("status", { name: "直接依赖" });
    expect(dependencies).toHaveTextContent(/输入文件.*华东.csv、华南.csv/);
    expect(dependencies).toHaveTextContent(/用于生成.*简报.docx/);
    expect(dependencies).not.toHaveTextContent("简报.pdf");
    expect(screen.getAllByText("直接输入")).toHaveLength(2);
    expect(screen.getByText("直接产物")).toBeInTheDocument();
    expect(screen.getByText("间接产物")).toBeInTheDocument();
    expect(dependencies).toHaveTextContent("后续文件共 2 份");
    fireEvent.click(screen.getByRole("button", { name: /简报.pdf/ }));
    expect(screen.getAllByText("间接输入")).toHaveLength(3);
    expect(screen.queryByText("间接产物")).toBeNull();
    fireEvent.click(summary);
    expect(summary).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(summary);
    expect(screen.queryByRole("status", { name: "直接依赖" })).toBeNull();
    expect(api.previewDesktopFilePlan).toHaveBeenCalledTimes(2);
    expect(api.previewComputerUseRoute).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/已按明确依赖/)).toHaveTextContent(
      "2.7 秒 · 未执行",
    );
    expect(api.previewDesktopFilePlan).toHaveBeenCalledWith(
      expect.stringMatching(/已打开的 Windows .*\n.*区域报表/),
    );
    fireEvent.change(task, { target: { value: "换一个任务" } });
    expect(screen.queryByRole("list", { name: "建议文件顺序" })).toBeNull();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("shows the literal row checks before planning and clears them on edits", async () => {
    api.previewComputerUseRoute.mockResolvedValue({
      label: "桌面窗口与控件",
      rationale: "逐份核验",
      desktop_outputs: 3,
      desktop_table_dialogs: true,
      desktop_row_checks: [
        {
          target: "汇总.tsv",
          sources: ["华东.csv", "华南.csv"],
          columns: ["编号", "金额"],
        },
      ],
      preferred_tools: ["computer_use_loop"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const task = screen.getByLabelText("待分析的任务");
    fireEvent.change(task, {
      target: {
        value:
          "在 Windows 应用中创建文件：华东.csv、华南.csv、汇总.tsv。先做华东.csv 和华南.csv，再合并到汇总.tsv。\n通过系统文件对话框逐一导入核对来源表，再另存为目标文件。\n逐行核对：华东.csv、华南.csv → 汇总.tsv，列为“编号”和“金额”。",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "预览" }));
    const region = await screen.findByRole("region", { name: "逐行核对范围" });
    expect(region).toHaveTextContent("华东.csv、华南.csv → 汇总.tsv");
    expect(region).toHaveTextContent("编号、金额");
    expect(region).toHaveTextContent("通过系统对话框导入本次已核验的来源表");
    expect(api.previewDesktopFilePlan).not.toHaveBeenCalled();
    fireEvent.change(task, { target: { value: "修改任务" } });
    expect(screen.queryByRole("region", { name: "逐行核对范围" })).toBeNull();
  });

  test("desktop preview keeps the full manifest limit and identifies order-only results", async () => {
    api.previewComputerUseRoute.mockResolvedValue({
      label: "桌面窗口与控件",
      rationale: "逐份核验",
      desktop_outputs: 2,
      preferred_tools: ["computer_use_loop"],
    });
    api.previewDesktopFilePlan.mockResolvedValueOnce({
      ok: true,
      executed: false,
      model_calls: 1,
      dependency_mode: "order",
      reordered: false,
      duration_ms: 420,
      steps: [
        { file: "东.csv", requires: [] },
        { file: "西.csv", requires: [] },
      ],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const task = screen.getByLabelText("待分析的任务");
    const goal = "在 Windows 中制作东.csv 和西.csv。".padEnd(2399, "文") + "🌱";
    fireEvent.change(task, { target: { value: goal } });
    fireEvent.click(screen.getByRole("button", { name: "预览" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "试排文件顺序" }),
    );
    expect(await screen.findByText(/仅获得建议顺序/)).toBeInTheDocument();
    expect(api.previewDesktopFilePlan).toHaveBeenCalledWith(goal);
    fireEvent.change(task, { target: { value: goal + "字" } });
    fireEvent.click(screen.getByRole("button", { name: "预览" }));
    expect(
      await screen.findByRole("button", { name: "试排文件顺序" }),
    ).toBeDisabled();
    expect(screen.queryByText(/仅获得建议顺序/)).toBeNull();
    expect(api.previewDesktopFilePlan).toHaveBeenCalledTimes(1);
  });

  test("the annual sample previews twelve files and discloses its budget before requesting a plan", async () => {
    api.previewComputerUseRoute.mockResolvedValue({
      label: "桌面窗口与控件",
      rationale: "逐份核验",
      desktop_outputs: 12,
      preferred_tools: ["computer_use_loop"],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "全年汇总" }));
    await screen.findByRole("button", { name: "试排文件顺序" });
    expect(screen.getByText(/最多调用 16 次/)).toHaveTextContent(
      "不会读取桌面或创建文件",
    );
    const example = api.previewComputerUseRoute.mock.calls[0]![0] as string;
    const firstLine = example.split("\n")[0]!.split("：")[1]!;
    expect(new Set(firstLine.replace("。", "").split("、")).size).toBe(12);
    expect(example).toContain("全年.xlsx 依赖 上半年.xlsx 和 下半年.xlsx");
    expect(api.previewDesktopFilePlan).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("a goal-only file proposal is editable and never sent or executed", async () => {
    const goal = "先做两份 CSV，然后合成 XLSX，导出 PDF。";
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      adjusted_counts: true,
      generic_names: true,
      duration_ms: 2300,
      model_calls: 1,
      reordered: false,
      steps: [
        { file: "南.csv", requires: [] },
        { file: "北.csv", requires: [] },
        { file: "合计.xlsx", requires: [1] },
        { file: "简报.pdf", requires: [3] },
      ],
    });
    renderWithProviders(<ComputerUseV2Panel currentGoal={goal} />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "从目标拟计划" }));
    expect(screen.getByLabelText("交付目标")).toHaveValue(goal);
    expect(screen.getByText(/最多调用 3 次/)).toBeInTheDocument();
    expect(api.previewDesktopFileDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "拟定文件计划" }));
    await screen.findByText(/草稿 · 未执行/);
    expect(screen.getByText(/修正份数/)).toBeInTheDocument();
    expect(screen.getByText(/占位名/)).toBeInTheDocument();
    expect(api.previewDesktopFileDraft).toHaveBeenCalledWith(goal);
    fireEvent.click(screen.getByRole("button", { name: /合计\.xlsx/ }));
    const name = screen.getByLabelText("文件名");
    const copy = () => screen.getByRole("button", { name: "复制规划草稿" });
    const adopt = () => screen.getByRole("button", { name: "编辑为桌面任务" });
    for (const invalid of [
      "南.csv",
      "../out.xlsx",
      "CON.pdf",
      "sales and notes.xlsx",
      "save.cmd",
      "",
    ]) {
      fireEvent.change(name, { target: { value: invalid } });
      expect(copy()).toBeDisabled();
      expect(adopt()).toBeDisabled();
    }
    fireEvent.change(name, { target: { value: "全区.xlsx" } });
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: "北.csv" }));
    expect(screen.getByText(/3 条依赖/)).toBeInTheDocument();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(copy());
    });
    expect(copyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining("全区.xlsx（使用第 1、2 步的文件）"),
    );
    fireEvent.click(adopt());
    const text = (screen.getByLabelText("待分析的任务") as HTMLTextAreaElement)
      .value;
    expect(text).toContain(goal);
    expect(text).toContain("文件：南.csv、北.csv、全区.xlsx、简报.pdf。");
    expect(text).toContain("全区.xlsx 依赖 南.csv 和 北.csv。");
    expect(text).toContain("简报.pdf 依赖 全区.xlsx。");
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
    expect(api.previewComputerUseRoute).not.toHaveBeenCalled();
    expect(api.previewComputerModelChoice).not.toHaveBeenCalled();
    expect(api.previewDesktopFilePlan).not.toHaveBeenCalled();
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("review markers belong only to the original validated batch positions", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      adjusted_counts: true,
      adjusted_dependencies: true,
      retried_batches: true,
      batch_changes: [
        { first: 1, count: 2, proposed_count: 1 },
        { first: 3, count: 1, changed_inputs: true },
        { first: 5, count: 2, explicit_export: true },
      ],
      duration_ms: 950,
      model_calls: 2,
      reordered: false,
      steps: [
        { file: "东.csv", requires: [] },
        { file: "西.csv", requires: [] },
        { file: "合计.md", requires: [1, 2] },
        { file: "附注.md", requires: [3] },
        { file: "附注.pdf", requires: [4] },
        { file: "合计.pdf", requires: [3] },
      ],
    });
    renderWithProviders(<ComputerUseV2Panel currentGoal="汇总并分别导出" />);
    await screen.findByText("反例误报");
    const button = (name: string | RegExp) =>
      screen.getByRole("button", { name });
    const click = (name: string | RegExp) => fireEvent.click(button(name));
    click("从目标拟计划");
    click("拟定文件计划");
    await screen.findByText(/第一次提案未通过检查/);
    expect(screen.getAllByText("份数调整")).toHaveLength(2);
    expect(screen.getAllByText("分别导出")).toHaveLength(2);
    expect(button(/合计\.md/)).toHaveTextContent("来源调整");
    expect(button(/附注\.md/)).not.toHaveTextContent("来源调整");
    click(/东\.csv/);
    expect(
      screen.getByText(/本组原拟 1 份，按目标调整为 2 份/),
    ).toBeInTheDocument();
    click(/合计\.md/);
    expect(screen.getByText(/已按目标修正直接输入/)).toBeInTheDocument();
    click(/附注\.pdf/);
    expect(screen.getByText(/已按目标中的顺序分别导出/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "摘要.pdf" },
    });
    expect(screen.queryByText("分别导出")).not.toBeInTheDocument();
    expect(screen.queryByText("份数调整")).not.toBeInTheDocument();
    expect(screen.queryByText(/第一次提案/)).not.toBeInTheDocument();
    expect(screen.getByText(/草稿已编辑/)).toBeInTheDocument();
    click("还原初稿");
    expect(screen.getAllByText("分别导出")).toHaveLength(2);
    expect(button(/附注\.pdf/)).toHaveTextContent("分别导出");
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  const pendingSource = {
    ok: false,
    executed: false,
    reason: "source_selection_required",
    model_calls: 3,
    duration_ms: 125,
    dependency_mode: "draft",
    reordered: true,
    target: 3,
    sources: [1, 2],
    items: [
      { file: "苗圃.csv", requires: [] },
      { file: "森林.csv", requires: [] },
      { file: "植物.pptx", requires: null },
    ],
    sentence_groups: [[2], [3], [1]],
  };
  const ambiguous =
    "根据植物资料做课堂演示，逐页投影。整理菊花和兰花明细，各列用逗号分隔。整理松树和柏树明细，各列用逗号分隔。";
  async function showPending(goal = ambiguous) {
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "从目标拟计划" }));
    fireEvent.change(screen.getByLabelText("交付目标"), {
      target: { value: goal },
    });
    fireEvent.click(screen.getByRole("button", { name: "拟定文件计划" }));
  }
  test.each([
    [/使用 森林\.csv/, "植物.pptx 依赖 森林.csv。"],
    [/使用 苗圃\.csv/, "植物.pptx 依赖 苗圃.csv。"],
    [/两份都用/, "植物.pptx 依赖 苗圃.csv 和 森林.csv。"],
  ] as const)(
    "the source question cannot be handed off until the user chooses %s",
    async (button, expected) => {
      api.previewDesktopFileDraft.mockResolvedValueOnce(pendingSource);
      await showPending();
      await screen.findByText("请选择输入文件");
      expect(
        screen.getByText("整理菊花和兰花明细，各列用逗号分隔"),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "编辑为桌面任务" }),
      ).toBeNull();
      expect(screen.queryByRole("button", { name: "复制规划草稿" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: button }));
      expect(screen.queryByText("请选择输入文件")).toBeNull();
      expect(screen.queryByText("模型推断来源")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "编辑为桌面任务" }));
      const message = (
        screen.getByLabelText("待分析的任务") as HTMLTextAreaElement
      ).value;
      expect(message).toContain(expected);
      expect(message).toContain(
        "按文件顺序，分别对应原文第2句，第3句，第1句。",
      );
      expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
      expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
      expect(copyTextToClipboard).not.toHaveBeenCalled();
    },
  );

  const severalSources = {
    ...pendingSource,
    target: 4,
    sources: [3, 1, 2],
    items: [
      ...pendingSource.items.slice(0, 2),
      { file: "水生.csv", requires: [] },
      pendingSource.items[2],
    ],
    sentence_groups: [[2], [3], [4], [1]],
  };
  const severalGoal = ambiguous + "整理荷花和睡莲明细，各列用逗号分隔。";

  test("a long brief keeps the source question and target accessible without editing the text", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce(severalSources);
    await showPending(severalGoal);
    const group = await screen.findByRole("group", { name: "请选择输入文件" });
    expect(group).toHaveFocus();
    expect(group).toHaveAccessibleDescription(/植物\.pptx/);
    const disclosure = screen.getByRole("button", { name: "查看交付目标" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(disclosure).toHaveAttribute(
      "aria-controls",
      screen.getByLabelText("交付目标").id,
    );
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("交付目标")).toHaveValue(severalGoal);
    expect(
      within(group).getAllByRole("checkbox", { checked: false }),
    ).toHaveLength(3);
    const chosen = within(group).getAllByRole("checkbox")[2]!;
    fireEvent.click(chosen);
    fireEvent.click(disclosure);
    expect(chosen).toBeChecked();
    fireEvent.click(
      within(group).getByRole("button", { name: "都不合适，修改目标" }),
    );
    expect(screen.getByLabelText("交付目标")).toHaveFocus();
    expect(screen.getByLabelText("交付目标")).toHaveAttribute("rows", "3");
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
  });

  test("a subset stays attached to the selected sources in document order", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce(severalSources);
    await showPending(severalGoal);
    const box = within(
      await screen.findByRole("group", { name: "请选择输入文件" }),
    );
    const use = box.getByRole("button", { name: "使用所选 0 份" });
    expect(use).toBeDisabled();
    expect(box.getAllByRole("checkbox")).toHaveLength(3);
    expect(box.queryByRole("button", { name: "两份都用" })).toBeNull();
    fireEvent.click(box.getByRole("button", { name: "全选" }));
    expect(box.getAllByRole("checkbox", { checked: true })).toHaveLength(3);
    fireEvent.click(box.getByRole("button", { name: "取消全选" }));
    expect(use).toBeDisabled();
    fireEvent.click(box.getByRole("checkbox", { name: /水生\.csv/ }));
    fireEvent.click(box.getByRole("checkbox", { name: /苗圃\.csv/ }));
    expect(use).toHaveAccessibleName("使用所选 2 份");
    expect(screen.queryByRole("button", { name: "编辑为桌面任务" })).toBeNull();
    fireEvent.click(use);
    expect(screen.getByText(/选定 2 份输入/)).toBeInTheDocument();
    expect(screen.queryByText("模型推断来源")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "编辑为桌面任务" }));
    const value = (screen.getByLabelText("待分析的任务") as HTMLTextAreaElement)
      .value;
    expect(value).toContain("植物.pptx 依赖 苗圃.csv 和 水生.csv。");
    expect(value).toContain(
      "按文件顺序，分别对应原文第2句，第3句，第4句，第1句。",
    );
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test("a chosen source carries over to window assignment and the shortcut opens that file", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce(severalSources);
    const close = vi.fn();
    renderWithProviders(
      <DesktopGoalDraft initial={severalGoal} composer close={close} />,
    );
    const click = (name: string | RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟定文件计划");
    fireEvent.click(await screen.findByRole("checkbox", { name: /水生\.csv/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /苗圃\.csv/ }));
    click("使用所选 2 份");
    click("分配窗口");
    const chosen = () => screen.getByRole("region", { name: "手动选择的来源" });
    expect(chosen()).toHaveTextContent("植物.pptx 使用 苗圃.csv、水生.csv");
    expect(screen.queryByRole("region", { name: "模型推断的来源" })).toBeNull();
    click("修改来源");
    const target = () => screen.getByRole("button", { name: /植物\.pptx/ });
    expect(target()).toHaveFocus();
    expect(target()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("checkbox", { name: /水生\.csv/ })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: /水生\.csv/ }));
    click("上移");
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "花卉.pptx" },
    });
    click("分配窗口");
    expect(chosen()).toHaveTextContent("花卉.pptx 使用 苗圃.csv");
    expect(chosen()).not.toHaveTextContent("水生.csv");
    click("修改来源");
    expect(screen.getByRole("button", { name: /花卉\.pptx/ })).toHaveFocus();
    click("还原初稿");
    expect(target()).toHaveAttribute("aria-pressed", "false");
    click("分配窗口");
    expect(chosen()).toHaveTextContent("植物.pptx 使用 苗圃.csv、水生.csv");
    click("返回文件计划");
    expect(target()).toHaveAttribute("aria-pressed", "false");
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  test("a user's new input cannot be presented as the model's selection", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      model_calls: 3,
      duration_ms: 332,
      steps: [
        ...pendingSource.items.slice(0, 2),
        { file: "植物.pptx", requires: [1] },
      ],
      sentence_groups: pendingSource.sentence_groups,
      inferred_inputs: [3],
      selectedInputs: [3],
    });
    renderWithProviders(
      <DesktopGoalDraft initial={ambiguous} composer close={vi.fn()} />,
    );
    const click = (name: string | RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("拟定文件计划");
    await screen.findByText("模型推断来源");
    click("分配窗口");
    expect(
      screen.getByRole("region", { name: "模型推断的来源" }),
    ).toHaveTextContent("植物.pptx 使用 苗圃.csv");
    expect(screen.queryByRole("region", { name: "手动选择的来源" })).toBeNull();
    click("修改来源");
    expect(screen.getByRole("button", { name: /植物\.pptx/ })).toHaveFocus();
    fireEvent.click(screen.getByRole("checkbox", { name: /苗圃\.csv/ }));
    click("分配窗口");
    expect(
      screen.getByRole("region", { name: "手动选择的来源" }),
    ).toHaveTextContent("植物.pptx 已移除全部输入");
    click("修改来源");
    fireEvent.click(screen.getByRole("checkbox", { name: /森林\.csv/ }));
    click("分配窗口");
    expect(
      screen.getByRole("region", { name: "手动选择的来源" }),
    ).toHaveTextContent("植物.pptx 使用 森林.csv");
    expect(screen.queryByRole("region", { name: "模型推断的来源" })).toBeNull();
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
  });

  test("a fresh request does not reuse a previous subset", async () => {
    api.previewDesktopFileDraft
      .mockResolvedValueOnce(severalSources)
      .mockResolvedValueOnce(severalSources);
    await showPending(severalGoal);
    fireEvent.click(await screen.findByRole("checkbox", { name: /森林\.csv/ }));
    expect(screen.getByRole("button", { name: "使用所选 1 份" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "拟定文件计划" }));
    expect(
      await screen.findByRole("button", { name: "使用所选 0 份" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: /森林\.csv/ }),
    ).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    fireEvent.change(screen.getByLabelText("交付目标"), {
      target: { value: "换一份资料" },
    });
    expect(screen.queryByRole("group", { name: "请选择输入文件" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑为桌面任务" })).toBeNull();
  });

  test("changing the objective invalidates all pending candidates", async () => {
    api.previewDesktopFileDraft
      .mockResolvedValueOnce(pendingSource)
      .mockResolvedValueOnce(pendingSource);
    await showPending();
    await screen.findByText("请选择输入文件");
    fireEvent.click(screen.getByRole("button", { name: "都不合适，修改目标" }));
    const editor = screen.getByLabelText("交付目标");
    expect(editor).toHaveFocus();
    expect(editor).toHaveValue(ambiguous);
    expect(screen.queryByText("请选择输入文件")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "拟定文件计划" }));
    await screen.findByText("请选择输入文件");
    fireEvent.change(editor, { target: { value: "新需求" } });
    expect(screen.queryByText("请选择输入文件")).toBeNull();
    expect(screen.queryByRole("button", { name: /森林\.csv/ })).toBeNull();
  });

  test.each([
    { sources: [] },
    { sources: [1] },
    { sources: [1, 1] },
    { sources: [1, 2, 2] },
    { sources: [1, 2, true] },
    { sources: [1, 2, 3, 4, 5, 6, 7] },
    {
      items: [
        { file: "苗圃.tsv", requires: [] },
        ...pendingSource.items.slice(1),
      ],
    },
    { sources: [2, 3] },
    {
      items: [
        ...pendingSource.items.slice(0, 2),
        { file: "植物.pptx", requires: [2] },
      ],
    },
    { sentence_groups: [[1], [1], [3]] },
    { steps: [] },
  ])("rejects malformed or preselected questions %j", async (bad) => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ...pendingSource,
      ...bad,
    });
    await showPending();
    await screen.findByText(/未获得可用草稿/);
    expect(screen.queryByText("请选择输入文件")).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑为桌面任务" })).toBeNull();
  });

  test("inferred source stays with the actual input until edited by hand", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      duration_ms: 124,
      model_calls: 3,
      steps: [
        { file: "花材.csv", requires: [] },
        { file: "木料.csv", requires: [] },
        { file: "展览.docx", requires: [1] },
      ],
      sentence_groups: [[1], [2], [3]],
      inferred_inputs: [3],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const btn = (name: string | RegExp) => screen.getByRole("button", { name });
    const click = (name: string | RegExp) => fireEvent.click(btn(name));
    click("从目标拟计划");
    const goal =
      "整理玫瑰和郁金香，各列用逗号分隔。整理胡桃和橡木，各列用逗号分隔。根据鲜花材料写展览介绍，保留修订痕迹。";
    fireEvent.change(screen.getByLabelText("交付目标"), {
      target: { value: goal },
    });
    click("拟定文件计划");
    await screen.findByText("模型推断来源");
    click(/花材\.csv/);
    click("下移");
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "花价.csv" },
    });
    expect(btn(/展览\.docx/)).toHaveTextContent("模型推断来源");
    click(/展览\.docx/);
    expect(screen.getByText(/模型根据内容选了输入文件/)).toBeInTheDocument();
    const check = (name: RegExp) => screen.getByRole("checkbox", { name });
    expect(check(/花价\.csv/)).toBeChecked();
    expect(check(/木料\.csv/)).not.toBeChecked();
    fireEvent.click(check(/花价\.csv/));
    fireEvent.click(check(/木料\.csv/));
    expect(screen.queryByText("模型推断来源")).toBeNull();
    click("编辑为桌面任务");
    const text = (screen.getByLabelText("待分析的任务") as HTMLTextAreaElement)
      .value;
    expect(text).toContain("展览.docx 依赖 木料.csv。");
    expect(text).not.toContain("依赖 花价.csv");
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("prose is quoted from the original sentences and follows the files across edits", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      duration_ms: 785,
      model_calls: 3,
      steps: [
        { file: "账册.xlsx", requires: [] },
        { file: "介绍.docx", requires: [] },
        { file: "展览.pdf", requires: [2] },
      ],
      sentence_groups: [[2, 3], [1], [4]],
      adjusted_sentences: [3],
      revised_inputs: [3],
      reordered: true,
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const btn = (name: string | RegExp) => screen.getByRole("button", { name });
    const click = (name: string | RegExp) => fireEvent.click(btn(name));
    click("从目标拟计划");
    click("整段描述示例");
    const field = screen.getByLabelText("交付目标") as HTMLTextAreaElement;
    expect(field.value).toContain("活动预算");
    expect(api.previewDesktopFileDraft).not.toHaveBeenCalled();
    const goal =
      "撰写展品介绍。另列收支明细；单价以 3.5 元为单位。把展品介绍印给观众。";
    fireEvent.change(field, { target: { value: goal } });
    click("拟定文件计划");
    await screen.findByText(/核对对应的原句/);
    expect(btn(/账册\.xlsx/)).toHaveTextContent("原文第 2、3 句");
    click(/账册\.xlsx/);
    expect(screen.getByText(/原文第 2 句 · 另列收支明细/)).toBeInTheDocument();
    expect(screen.getByText(/原文第 3 句 · 单价以 3.5 元/)).toBeInTheDocument();
    expect(screen.getByText("分句调整")).toBeInTheDocument();
    click("下移");
    expect(screen.queryByText("分句调整")).toBeNull();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "展品账册.xlsx" },
    });
    expect(btn(/展品账册\.xlsx/)).toHaveTextContent("原文第 2、3 句");
    await act(async () => {
      click("复制规划草稿");
    });
    expect(copyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining("对应原文第1句，第2、3句，第4句"),
    );
    click("移出草稿");
    expect(screen.getByText(/已移除原文标注/)).toBeInTheDocument();
    expect(btn(/介绍\.docx/)).not.toHaveTextContent(/原文第/);
    click("还原初稿");
    click("编辑为桌面任务");
    const text = (screen.getByLabelText("待分析的任务") as HTMLTextAreaElement)
      .value;
    expect(text).toContain(goal);
    expect(text).toContain("按文件顺序，分别对应原文第2、3句，第1句，第4句。");
    expect(text).toContain("展览.pdf 依赖 介绍.docx。");
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("an incomplete or overlapping sentence map never enters the editable text", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      duration_ms: 710,
      model_calls: 2,
      steps: [
        { file: "明细.xlsx", requires: [] },
        { file: "活动.pdf", requires: [1] },
      ],
      sentence_groups: [
        [1, 2],
        [2, 4],
      ],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const click = (name: string) =>
      fireEvent.click(screen.getByRole("button", { name }));
    click("从目标拟计划");
    click("整段描述示例");
    click("拟定文件计划");
    await screen.findByText(/已移除原文标注/);
    expect(screen.queryByText(/原文第/)).toBeNull();
    click("编辑为桌面任务");
    expect(
      (screen.getByLabelText("待分析的任务") as HTMLTextAreaElement).value,
    ).not.toContain("对应原文");
  });

  test("the original request stays attached to the right file across changes in order", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      item_order: [2, 3, 1],
      revised_inputs: [3],
      duration_ms: 920,
      model_calls: 3,
      reordered: true,
      steps: [
        { file: "甲.xlsx", requires: [] },
        { file: "乙.xlsx", requires: [] },
        { file: "讲义.pdf", requires: [2] },
      ],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const btn = (name: string | RegExp) => screen.getByRole("button", { name });
    const click = (name: string | RegExp) => fireEvent.click(btn(name));
    click("从目标拟计划");
    click("只写需求示例");
    const field = screen.getByLabelText("交付目标") as HTMLTextAreaElement;
    expect(field.value).toContain("每行做一份");
    expect(api.previewDesktopFileDraft).not.toHaveBeenCalled();
    fireEvent.change(field, {
      target: {
        value:
          "每行做一份新文件\n- 按出勤合计印成讲义\n\n- 计算面积合计\n- 计算出勤合计",
      },
    });
    expect(screen.queryByText("只写需求示例")).toBeNull();
    click("拟定文件计划");
    await screen.findByText(/已把需要的输入文件/);
    click(/讲义\.pdf/);
    expect(
      screen.getByText(/原清单第 1 项 · 按出勤合计印成讲义/),
    ).toBeInTheDocument();
    expect(screen.getByText(/已按清单中的内容调整/)).toBeInTheDocument();
    click(/乙\.xlsx/);
    click("上移");
    expect(screen.queryByText("来源调整")).toBeNull();
    expect(
      screen.getByText(/原清单第 3 项 · 计算出勤合计/),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "出勤.xlsx" },
    });
    expect(btn(/出勤\.xlsx/)).toHaveTextContent(/清单第 3 项/);
    click(/讲义\.pdf/);
    expect(screen.getByRole("checkbox", { name: "出勤.xlsx" })).toBeChecked();
    await act(async () => {
      click("复制规划草稿");
    });
    expect(copyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining("原清单第3、2、1项"),
    );
    click("移出草稿");
    expect(screen.getByText(/已移除对应关系/)).toBeInTheDocument();
    expect(btn(/出勤\.xlsx/)).not.toHaveTextContent(/清单第/);
    click("添加文件");
    expect(btn(/出勤\.xlsx/)).not.toHaveTextContent(/清单第/);
    click("还原初稿");
    expect(screen.queryByText(/已移除对应关系/)).toBeNull();
    expect(btn(/讲义\.pdf/)).toHaveTextContent("来源调整");
    click("编辑为桌面任务");
    const task = (screen.getByLabelText("待分析的任务") as HTMLTextAreaElement)
      .value;
    expect(task).toContain("按文件列表的顺序，分别对应原清单第2、3、1项。");
    expect(task).toContain("讲义.pdf 依赖 乙.xlsx。");
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("a purpose example waits for consent and format notes follow the original draft only", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      suggested_formats: ["XLSX", "PPTX", "PDF"],
      format_changes: [{ index: 1, proposed: "CSV", suggested: "XLSX" }],
      duration_ms: 2300,
      model_calls: 2,
      reordered: true,
      steps: [
        { file: "门店.xlsx", requires: [] },
        { file: "例会.pptx", requires: [1] },
        { file: "会后.pdf", requires: [2] },
      ],
    });
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByText("反例误报");
    const btn = (name: string | RegExp) => screen.getByRole("button", { name });
    const click = (name: string | RegExp) => fireEvent.click(btn(name));
    click("从目标拟计划");
    const field = screen.getByRole("textbox", { name: "交付目标" });
    fireEvent.change(field, { target: { value: "我自己的目标" } });
    expect(screen.queryByText("填入用途示例")).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "" } });
    click("填入用途示例");
    expect((field as HTMLTextAreaElement).value).toContain("单元格公式");
    expect(api.previewDesktopFileDraft).not.toHaveBeenCalled();
    click("拟定文件计划");
    await screen.findByText(/已把需要的输入文件/);
    expect(btn(/门店\.xlsx/)).toHaveTextContent("格式调整");
    expect(btn(/例会\.pptx/)).not.toHaveTextContent("格式调整");
    click(/门店\.xlsx/);
    expect(
      screen.getByText(/模型初选 CSV，按用途改为 XLSX/),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "门店收入.xlsx" },
    });
    expect(
      screen.queryByText(/格式调整|已把需要的输入文件|建议格式为|模型初选/),
    ).not.toBeInTheDocument();
    click("还原初稿");
    expect(btn(/门店\.xlsx/)).toHaveTextContent("格式调整");
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
    expect(api.runComputerUseV2Benchmark).not.toHaveBeenCalled();
  });

  test("reordering and removing draft rows preserves the identity of every input", async () => {
    api.previewDesktopFileDraft.mockResolvedValueOnce({
      ok: true,
      executed: false,
      dependency_mode: "draft",
      suggested_formats: ["XLSX", "DOCX"],
      adjusted_dependencies: true,
      adjusted_titles: true,
      duration_ms: 900,
      model_calls: 3,
      reordered: false,
      steps: [
        { file: "底表.xlsx", requires: [] },
        { file: "备注.txt", requires: [] },
        { file: "汇总.docx", requires: [1] },
        { file: "附件.md", requires: [2] },
      ],
    });
    renderWithProviders(<ComputerUseV2Panel currentGoal="做工作簿和报告" />);
    await screen.findByText("反例误报");
    const btn = (name: string | RegExp) => screen.getByRole("button", { name });
    const click = (name: string | RegExp) => fireEvent.click(btn(name));
    click("从目标拟计划");
    expect(screen.queryByText("填入用途示例")).not.toBeInTheDocument();
    click("拟定文件计划");
    await screen.findByText(/建议格式为 XLSX、DOCX/);
    expect(screen.getByText(/已按原文调整直接输入/)).toBeInTheDocument();
    expect(
      screen.getByText(/已按原文中的用途或分组调整文件名/),
    ).toBeInTheDocument();
    click(/底表\.xlsx/);
    expect(btn("上移")).toBeDisabled();
    expect(btn("移出草稿")).toBeDisabled();
    click("下移");
    expect(btn("下移")).toBeDisabled();
    click(/汇总\.docx/);
    expect(screen.getByRole("checkbox", { name: "底表.xlsx" })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "备注.txt" }),
    ).not.toBeChecked();
    expect(btn("上移")).toBeDisabled();
    click("移出草稿");
    expect(screen.getByText(/计划生成 3 份文件/)).toBeInTheDocument();
    click(/附件\.md/);
    expect(screen.getByRole("checkbox", { name: "备注.txt" })).toBeChecked();
    click("添加文件");
    expect(btn("编辑为桌面任务")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "归档.pdf" },
    });
    click("上移");
    fireEvent.click(screen.getByRole("checkbox", { name: "底表.xlsx" }));
    expect(btn("编辑为桌面任务")).toBeEnabled();
    expect(btn("上移")).toBeDisabled();
    click("还原初稿");
    expect(screen.queryByRole("button", { name: /归档\.pdf/ })).toBeNull();
    expect(btn(/汇总\.docx/)).toBeEnabled();
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(1);
    expect(copyTextToClipboard).not.toHaveBeenCalled();
    expect(api.previewDesktopFilePlan).not.toHaveBeenCalled();
  });

  test("stale and failed file drafts cannot replace the current task", async () => {
    let reply!: (data: unknown) => void;
    api.previewDesktopFileDraft
      .mockReturnValueOnce(
        new Promise((resolve) => {
          reply = resolve;
        }),
      )
      .mockRejectedValueOnce(new Error("private model message"));
    renderWithProviders(<ComputerUseV2Panel currentGoal="initial" />);
    await screen.findByText("反例误报");
    fireEvent.click(screen.getByRole("button", { name: "从目标拟计划" }));
    const goal = screen.getByLabelText("交付目标");
    const propose = () => screen.getByRole("button", { name: "拟定文件计划" });
    fireEvent.change(goal, { target: { value: "自".repeat(1201) } });
    expect(propose()).toBeDisabled();
    fireEvent.change(goal, { target: { value: "任务一" } });
    fireEvent.click(propose());
    expect(screen.getByRole("button", { name: "拟定中…" })).toBeDisabled();
    fireEvent.change(goal, { target: { value: "任务二" } });
    await act(async () =>
      reply({ steps: [{ file: "stale.csv", requires: [] }] }),
    );
    expect(screen.queryByText("stale.csv")).toBeNull();
    fireEvent.click(propose());
    await screen.findByText(/未获得可用草稿/);
    expect(screen.queryByText(/private model message/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "返回预览" }));
    expect(screen.getByLabelText("待分析的任务")).toHaveValue("initial");
    expect(api.previewDesktopFileDraft).toHaveBeenCalledTimes(2);
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test("a failed load can be retried without running any live diagnostics", async () => {
    api.fetchComputerUseV2Benchmark.mockRejectedValueOnce(new Error("offline"));
    api.runComputerUseV2Benchmark.mockResolvedValue(report);
    renderWithProviders(<ComputerUseV2Panel />);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "重新自检" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.runComputerUseV2Benchmark).toHaveBeenCalledWith("component");
    expect(await screen.findByText("反例误报")).toBeInTheDocument();
  });
});
