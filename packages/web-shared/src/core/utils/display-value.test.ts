import { describe, expect, it } from "vitest";

import {
  capabilityAuthorLabel,
  displayValue,
  sanitizeCapabilityDescription,
  skillDescription,
} from "./display-value";

describe("display-value helpers", () => {
  it("formats metadata values safely", () => {
    expect(displayValue(null)).toBe("未读取");
    expect(displayValue(true)).toBe("是");
    expect(displayValue("healthy")).toBe("指标正常");
    expect(displayValue(["a", "b"])).toBe("a、b");
  });

  it("handles YAML block markers in skill descriptions", () => {
    expect(skillDescription("|")).toBe("暂无用途说明，可查看来源与版本。");
    expect(skillDescription("|\n  生成周报")).toBe("生成周报");
  });

  it("sanitizes external brand words in capability descriptions", () => {
    expect(
      sanitizeCapabilityDescription("通过 Codex 插件与 WorkBuddy MCP 连接 CodeBuddy"),
    ).toBe("通过 Echo 插件与 Echo MCP 连接 Echo");
    expect(
      sanitizeCapabilityDescription("Octopus 与 八爪鱼 官方插件"),
    ).toBe("Echo 与 Echo 官方插件");
    expect(
      sanitizeCapabilityDescription("codex_plugin_id stays intact"),
    ).toBe("codex_plugin_id stays intact");
    expect(sanitizeCapabilityDescription(null)).toBe("");
  });

  it("maps internal vendor author names to Echo 云端", () => {
    expect(capabilityAuthorLabel("WorkBuddy")).toBe("Echo 云端");
    expect(capabilityAuthorLabel("CodeBuddy")).toBe("Echo 云端");
    expect(capabilityAuthorLabel("Codex")).toBe("Echo 云端");
    expect(capabilityAuthorLabel("codex")).toBe("Echo 云端");
    expect(capabilityAuthorLabel("Tencent")).toBe("Tencent");
    expect(capabilityAuthorLabel("")).toBe("");
  });
});
