import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  CompactedSummaryCard,
  isCompactedSummaryMessage,
  parseCompactedSummary,
} from "./compacted-summary-card";

const SAMPLE_COMPACTED = [
  "<sticky-facts>",
  "- [constraint] 必须保持向后兼容",
  "- [ban] 不要删除现有测试用例",
  "</sticky-facts>",
  "",
  "<summary>",
  "### Goal & Constraints",
  "- Optimize context compaction.",
  "</summary>",
].join("\n");

describe("CompactedSummaryCard", () => {
  it("parses sticky facts and summary body cleanly", () => {
    const parsed = parseCompactedSummary(SAMPLE_COMPACTED);
    expect(parsed).toEqual({
      stickyFacts: [
        "[constraint] 必须保持向后兼容",
        "[ban] 不要删除现有测试用例",
      ],
      summaryBody: "### Goal & Constraints\n- Optimize context compaction.",
    });
  });

  it("detects summary turns by tag or summary turn id prefix", () => {
    expect(isCompactedSummaryMessage({ id: "msg-1" }, SAMPLE_COMPACTED)).toBe(true);
    expect(isCompactedSummaryMessage({ id: "trn_summary_abc123" }, "plain summary")).toBe(true);
    expect(isCompactedSummaryMessage({ id: "msg-2" }, "normal response")).toBe(false);
  });

  it.each([
    ["en-US", "2 constraints"],
    ["ja-JP", "制約 2 件"],
    ["ko-KR", "제약 조건 2개"],
  ])("localizes constraint counts in %s", (locale, count) => {
    render(<CompactedSummaryCard rawText={SAMPLE_COMPACTED} locale={locale} />);
    expect(screen.getByRole("button", { expanded: false }).textContent).toContain(count);
  });

  it("renders collapsed by default without leaking XML tags and reveals details on click", () => {
    render(<CompactedSummaryCard rawText={SAMPLE_COMPACTED} locale="zh-CN" />);

    const toggle = screen.getByRole("button", { expanded: false });
    expect(toggle.textContent).toContain("已压缩历史上下文");
    expect(toggle.textContent).toContain("2 条约束");
    expect(screen.queryByText(/<sticky-facts>/)).toBeNull();
    expect(screen.queryByText(/Optimize context compaction\./)).toBeNull();

    fireEvent.click(toggle);

    expect(screen.getByRole("button", { expanded: true })).toBeTruthy();
    expect(screen.getByText(/必须保持向后兼容/)).toBeTruthy();
    expect(screen.getByText(/Optimize context compaction\./)).toBeTruthy();
    expect(screen.queryByText(/<\/summary>/)).toBeNull();
  });
});
