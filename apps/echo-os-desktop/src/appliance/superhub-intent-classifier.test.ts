import { describe, expect, it } from "vitest";
import {
  buildSuperHubBatchIntent,
  classifySuperHubItemIntents,
} from "./superhub-intent-classifier";
import type { CrossDeviceClipboardItem } from "./super-device-clipboard";

const base: CrossDeviceClipboardItem = {
  id: "i-1",
  text: "",
  kind: "text",
  sourceDevice: "Find X8",
  sourcePlatform: "android",
  updatedAt: 1700000000,
};

describe("superhub-intent-classifier", () => {
  it("classifies invoices, images, urls, logs, archives, and plain text into contextual chips", () => {
    expect(
      classifySuperHubItemIntents({
        ...base,
        kind: "file",
        fileName: "12月差旅发票.pdf",
        text: "12月差旅发票.pdf",
      }).map((c) => c.label),
    ).toEqual(["提取金额/条款", "归档财务区"]);

    expect(
      classifySuperHubItemIntents({
        ...base,
        kind: "image",
        fileName: "whiteboard.png",
        blobUrl: "/blobs/1",
      }).map((c) => c.label),
    ).toEqual(["识别图内信息", "归档到相册"]);

    expect(
      classifySuperHubItemIntents({
        ...base,
        kind: "url",
        text: "https://example.com/spec",
      }).map((c) => c.label),
    ).toEqual(["抓重点总结", "收藏到资料库"]);

    expect(
      classifySuperHubItemIntents({
        ...base,
        kind: "file",
        fileName: "backup.tar.gz",
      })[0]?.label,
    ).toBe("安全解包检视");

    expect(
      classifySuperHubItemIntents({
        ...base,
        text: "Traceback (most recent call last): TypeError: x",
      })[0]?.label,
    ).toBe("诊断报错/代码");

    expect(
      classifySuperHubItemIntents({
        ...base,
        kind: "otp",
        otpCode: "884120",
        text: "884120",
      })[0]?.label,
    ).toBe("自动验证待办");

    expect(
      classifySuperHubItemIntents({
        ...base,
        text: "明天上午十点开项目周会并同步进展",
      }).map((c) => c.label),
    ).toEqual(["转成待办", "整理成纪要"]);
  });

  it("builds batch compare and NAS archive prompts", () => {
    const items: CrossDeviceClipboardItem[] = [
      { ...base, id: "a", text: "报价单A.xlsx", kind: "file", fileName: "报价单A.xlsx" },
      { ...base, id: "b", text: "报价单B.xlsx", kind: "file", fileName: "报价单B.xlsx" },
    ];
    const cmp = buildSuperHubBatchIntent(items, "compare");
    expect(cmp.title).toContain("对比 (2 项)");
    expect(cmp.prompt).toContain("报价单A.xlsx");

    const arc = buildSuperHubBatchIntent(items, "archive_nas");
    expect(arc.title).toContain("归档 NAS (2 项)");
    expect(arc.prompt).toContain("/srv/echo-data");
  });
});
