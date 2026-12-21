import { describe, expect, it } from "vitest";

import type { Message } from "@/core/api/types";

import {
  extractContentFromMessage,
  extractTextFromMessage,
  stripInternalToolProtocol,
} from "./visible-content";

describe("visible-content XML tool call stripping", () => {
  it("strips real leaked <tool_calls:id> markup closed by </tool_call>", () => {
    const leaked =
      "我先接着查：...不重做。<tool_calls:6124c78e>用车 Shell...<tool_calls:6124c78e>mcp__echo__exec_command</tool_call>";

    expect(stripInternalToolProtocol(leaked)).toBe("我先接着查：...不重做。");
    expect(
      extractContentFromMessage({
        type: "ai",
        content: leaked,
      } as Message),
    ).toBe("我先接着查：...不重做。");
  });

  it("strips unclosed and attribute-bearing <tool_calls:id> variants cleanly", () => {
    expect(
      stripInternalToolProtocol(
        '正在检查进度。<tool_calls:9a1b2c3d name="exec">{"cmd":"ls"}',
      ),
    ).toBe("正在检查进度。");
    expect(
      stripInternalToolProtocol(
        "第一步完成。<tool_calls:9a1b2c3d>echo hi</tool_calls:9a1b2c3d>继续汇总。",
      ),
    ).toBe("第一步完成。继续汇总。");
  });

  it("strips legacy <tool_call> blocks", () => {
    const legacy =
      "准备写入。<tool_call>\n<function=write_file>\n<path>a.ts</path>\n</function>\n</tool_call>";

    expect(stripInternalToolProtocol(legacy)).toBe("准备写入。");
    expect(
      extractTextFromMessage({
        type: "ai",
        content: legacy,
      } as Message),
    ).toBe("准备写入。");
  });

  it("preserves <tool_call> and <tool_calls:id> examples inside fenced code blocks", () => {
    const markdownWithFence = [
      "示例协议如下：",
      "```xml",
      "<tool_call>legacy</tool_call>",
      "<tool_calls:6124c78e>mcp__echo__exec_command</tool_call>",
      "```",
    ].join("\n");

    const result = extractContentFromMessage({
      type: "ai",
      content: markdownWithFence,
    } as Message);

    expect(result).toContain("<tool_call>legacy</tool_call>");
    expect(result).toContain(
      "<tool_calls:6124c78e>mcp__echo__exec_command</tool_call>",
    );
  });

  it("strips fullwidth/ASCII DSML calls and bare invoke blocks outside code fences", () => {
    const leaked =
      '正在核实：\n\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="exec_shell">\n' +
      '<｜｜DSML｜｜ parameter name="argv">["ls"]</｜｜DSML｜｜ parameter>\n' +
      "</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>\n\n" +
      '<｜｜DSML｜｜ invoke name="exec_shell">\n' +
      '<｜｜DSML｜｜ parameter name="argv">["pwd"]</｜｜DSML｜｜ parameter>\n' +
      "</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>";
    expect(stripInternalToolProtocol(leaked)).toBe("正在核实：");

    const withFence = [
      "协议样例：",
      "```xml",
      '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="demo"/></｜｜DSML｜｜ calls>',
      "```",
    ].join("\n");
    const kept = stripInternalToolProtocol(withFence);
    expect(kept).toContain('<｜｜DSML｜｜ invoke name="demo"/>');
  });
});
