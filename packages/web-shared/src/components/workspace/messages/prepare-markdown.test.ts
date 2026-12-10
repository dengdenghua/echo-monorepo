import { describe, expect, it } from "vitest";
import { createMarkdownPreparer, prepareMarkdown } from "./prepare-markdown";

describe("incremental Markdown display text", () => {
  it("matches full preparation across appends, partial fences, rewrites and old diagnostics", () => {
    const prefix = "\n".repeat(4) + "交接  记录 ，正文\n\n\n".repeat(244);
    const prepare = createMarkdownPreparer();
    const chunks = [
      "标题",
      "\n---\r",
      "\n| 值 |\n|---|\n",
      "|`a|b`|",
      "\n``",
      "`js\n",
      "x  , y\n",
      "```\n",
      "~~~\n",
      "|`a|b`|\n",
      "~~~\n",
      "\n\n",
      "|序号|\n",
      "<TextBlock>结束</TextBlock>",
      "\n这轮任务没有完成。final-answer completeness guard",
    ];
    let source = prefix;
    for (const chunk of chunks) {
      for (const char of chunk) {
        source += char;
        expect(prepare(source)).toBe(prepareMarkdown(source));
      }
    }
    for (const replacement of [
      prefix,
      prefix.replaceAll("交接", "核对"),
      "",
      "\n\n新答复",
    ]) {
      expect(prepare(replacement)).toBe(prepareMarkdown(replacement));
    }
  });
});
