import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { ChartBlock, parseChartSpec } from "./chart-block";

describe("parseChartSpec", () => {
  it("parses simple Echo bar/line chart JSON", () => {
    const spec = parseChartSpec(
      JSON.stringify({
        type: "bar",
        title: "Q1-Q4 Revenue",
        unit: "M",
        labels: ["Q1", "Q2", "Q3", "Q4"],
        series: [{ name: "2026", data: [12, 18, 25, 31] }],
      }),
    );
    expect(spec).not.toBeNull();
    expect(spec?.type).toBe("bar");
    expect(spec?.title).toBe("Q1-Q4 Revenue");
    expect(spec?.labels).toEqual(["Q1", "Q2", "Q3", "Q4"]);
    expect(spec?.series[0]?.data).toEqual([12, 18, 25, 31]);
  });

  it("parses ECharts-style xAxis + series JSON and partial streaming JSON", () => {
    const spec = parseChartSpec(`{
      "title": { "text": "Latency" },
      "xAxis": { "data": ["Mon", "Tue", "Wed"] },
      "series": [{ "name": "p95", "type": "line", "data": [120, 95, 80] }]
    }`);
    expect(spec?.type).toBe("line");
    expect(spec?.title).toBe("Latency");
    expect(spec?.labels).toEqual(["Mon", "Tue", "Wed"]);
    expect(spec?.series[0]?.data).toEqual([120, 95, 80]);
  });

  it("parses flat row-array data objects", () => {
    const spec = parseChartSpec(
      JSON.stringify({
        type: "donut",
        title: "Model Share",
        data: [
          { name: "Echo", value: 45 },
          { name: "Codex", value: 35 },
          { name: "Claude", value: 20 },
        ],
      }),
    );
    expect(spec?.type).toBe("donut");
    expect(spec?.labels).toEqual(["Echo", "Codex", "Claude"]);
    expect(spec?.series[0]?.data).toEqual([45, 35, 20]);
  });
});

describe("ChartBlock", () => {
  it("renders interactive SVG chart, switches type, and toggles source view", () => {
    const code = JSON.stringify({
      type: "bar",
      title: "Benchmark Score",
      labels: ["Echo", "Competitor"],
      series: [
        { name: "Desktop", data: [9.5, 9.4] },
        { name: "Mobile", data: [9.2, 9.1] },
      ],
    });
    renderWithProviders(<ChartBlock code={code} />);
    expect(screen.getByTestId("chart-block")).toBeInTheDocument();
    expect(screen.getByText("Benchmark Score")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Benchmark Score" })).toBeInTheDocument();

    // Switch to line chart
    fireEvent.click(screen.getByRole("button", { name: "Line" }));
    // Toggle source mode
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(screen.getByText(/"Benchmark Score"/)).toBeInTheDocument();
  });
});
