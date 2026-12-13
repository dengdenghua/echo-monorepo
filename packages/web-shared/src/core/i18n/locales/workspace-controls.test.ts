import { describe, expect, it } from "vitest";
import { workspacePlaybookCopy } from "./workspace-playbook";

describe("playbook prompts", () => {
  it.each([
    ["zh-CN", "每周一 09:00", "当前工作成果", "a.pdf、b.pdf"],
    ["en-US", "Weekly Mon 09:00", "latest outputs", "a.pdf, b.pdf"],
    ["ja-JP", "毎週月曜日 09:00", "直近の成果物", "a.pdf、b.pdf"],
    ["ko-KR", "매주 월요일 09:00", "최근 작업 결과", "a.pdf, b.pdf"],
  ])("preserves the title and deliverables in %s", (locale, cadence, empty, list) => {
    const copy = workspacePlaybookCopy(locale);
    const files = ["a.pdf", "b.pdf"];
    expect(copy.weeklyMonday).toBe(cadence);
    expect(copy.automationPrompt([])).toContain(empty);
    expect(copy.automationPrompt(files)).toContain(list);
    expect(copy.skillPrompt("weekly-report", files)).toContain(list);
    expect(copy.skillPrompt("weekly-report", files)).toContain("weekly-report");
  });
});
