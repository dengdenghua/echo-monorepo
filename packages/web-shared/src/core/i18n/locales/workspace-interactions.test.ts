import { describe, expect, it } from "vitest";
import { modelVerificationCopy } from "./model-verification";
import { briefingCopy } from "./proactive-briefing";
import { streamdownLabels } from "./streamdown";
import { workspaceInteractionsCopy } from "./workspace-interactions";

describe("workspace interactions", () => {
  it.each([
    ["zh-CN", "下载并验证", "高风险", "晨间简报", "复制代码"],
    ["en-US", "Download & verify", "High risk", "Morning Pulse", undefined],
    ["ja-JP", "ダウンロードして検証", "高リスク", "朝のブリーフィング", "コードをコピー"],
    ["ko-KR", "다운로드 후 검증", "높은 위험", "아침 브리핑", "코드 복사"],
  ] as const)("uses local labels and preserves dynamic values in %s", (locale, action, risk, morning, code) => {
    const workspace = workspaceInteractionsCopy(locale);
    expect(workspace.highRisk).toBe(risk);
    expect(workspace.alwaysAllowed("check_file")).toContain("check_file");
    expect(workspace.pastedLines(29)).toContain("29");
    expect(modelVerificationCopy(locale).download).toBe(action);
    expect(streamdownLabels[locale]?.copyCode).toBe(code);
    const pulse = briefingCopy(locale);
    expect(pulse.morning).toBe(morning);
    expect(pulse.followUpPrompt("May", "Draft 2")).toMatch(/May.*Draft 2/);
    expect(pulse.duties(11, 7)).toMatch(/11.*7/);
    expect(pulse.patrolCount(0)).not.toContain("0");
    expect(pulse.patrolCount(3)).toContain("3");
  });
});
