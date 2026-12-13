import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { untypedApi } from "@/core/api/request";
import { renderWithProviders } from "@/test/harness";

import {
  FlagshipBenchmarkPanel,
  type FlagshipBenchmarkSnapshot,
} from "./flagship-benchmark-panel";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const IDLE_SNAPSHOT: FlagshipBenchmarkSnapshot = {
  has_run: false,
  schema: "echo.flagship_benchmark.v1",
  suite: "echo-flagship-4pillar.v1",
  overall_passed: false,
  overall_score: 0,
  grade: "N/A",
  passed_pillars: 0,
  total_pillars: 4,
  passed_checks: 0,
  total_checks: 0,
  total_duration_ms: 0,
  ran_at: null,
  pillars: [],
  catalog: [
    {
      id: "swe_coding",
      title: "多文件 SWE 编程与重构",
      subtitle: "跨文件补丁重构与 pytest 回归",
    },
    {
      id: "computer_use",
      title: "桌面与浏览器自动化 (Computer Use V2)",
      subtitle: "3 层路由与 2x 缩放定位",
    },
    {
      id: "multi_agent",
      title: "多智能体编排与记忆治理",
      subtitle: "动态组队与故障恢复不变量",
    },
    {
      id: "harness_governance",
      title: "安全护栏与零误杀门控",
      subtitle: "硬安全拦截与 0 误杀门控",
    },
  ],
  markdown: "",
};

const COMPLETED_SNAPSHOT: FlagshipBenchmarkSnapshot = {
  has_run: true,
  schema: "echo.flagship_benchmark.v1",
  suite: "echo-flagship-4pillar.v1",
  overall_passed: true,
  overall_score: 100.0,
  grade: "S+",
  passed_pillars: 4,
  total_pillars: 4,
  passed_checks: 52,
  total_checks: 52,
  total_duration_ms: 2150.4,
  ran_at: 1_760_000_000,
  markdown: "# Echo AI Flagship 4-Pillar Benchmark Scorecard\n- **Score**: 100.0 / 100 (S+)",
  pillars: [
    {
      id: "swe_coding",
      title: "多文件 SWE 编程与重构",
      subtitle: "跨文件补丁重构与 pytest 回归",
      passed: true,
      passed_checks: 4,
      total_checks: 4,
      score: 100,
      grade: "S+",
      duration_ms: 1450,
      highlights: ["4/4 真实多文件仓库 + pytest 子进程验证通过"],
    },
    {
      id: "computer_use",
      title: "桌面与浏览器自动化 (Computer Use V2)",
      subtitle: "3 层路由与 2x 缩放定位",
      passed: true,
      passed_checks: 6,
      total_checks: 6,
      score: 100,
      grade: "S+",
      duration_ms: 210,
      highlights: ["V1 28.3% → V2 100.0% (+71.7%) · 6/6 Codex 对标场景通过"],
    },
    {
      id: "multi_agent",
      title: "多智能体编排与记忆治理",
      subtitle: "动态组队与故障恢复不变量",
      passed: true,
      passed_checks: 35,
      total_checks: 35,
      score: 100,
      grade: "S+",
      duration_ms: 380,
      highlights: ["35/35 协作/上下文/故障恢复/去重核心不变量全部通过"],
    },
    {
      id: "harness_governance",
      title: "安全护栏与零误杀门控",
      subtitle: "硬安全拦截与 0 误杀门控",
      passed: true,
      passed_checks: 7,
      total_checks: 7,
      score: 100,
      grade: "S+",
      duration_ms: 110,
      highlights: ["4 策略档位 + 3 上下文审计项 · 硬拦截 100.0% / 误杀率 0.0%"],
    },
  ],
};

describe("FlagshipBenchmarkPanel", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders catalog in idle state, executes benchmark on click, and copies markdown report", async () => {
    const getSpy = vi
      .spyOn(untypedApi, "get")
      .mockResolvedValue(IDLE_SNAPSHOT);
    const postSpy = vi
      .spyOn(untypedApi, "post")
      .mockResolvedValue(COMPLETED_SNAPSHOT);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    renderWithProviders(<FlagshipBenchmarkPanel />, { locale: "zh-CN" });

    expect(
      await screen.findByText("多文件 SWE 编程与重构"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("btn-copy-flagship-markdown")).toBeNull();
    expect(getSpy).toHaveBeenCalledWith(
      "/api/observability/flagship-benchmark",
      expect.any(Object),
    );

    fireEvent.click(screen.getByTestId("btn-run-flagship-benchmark"));

    await waitFor(() => {
      expect(screen.getByTestId("flagship-benchmark-grade")).toHaveTextContent(
        "4/4 维度 · 52/52 项通过 · 100 分 (S+)",
      );
    });
    expect(postSpy).toHaveBeenCalledWith(
      "/api/observability/flagship-benchmark/run",
      expect.any(Object),
    );
    expect(screen.getByTestId("flagship-pillar-swe_coding")).toBeInTheDocument();
    expect(
      screen.getByTestId("flagship-pillar-computer_use"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("flagship-pillar-multi_agent"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("flagship-pillar-harness_governance"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("btn-copy-flagship-markdown"));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(COMPLETED_SNAPSHOT.markdown);
    });
  });
});
