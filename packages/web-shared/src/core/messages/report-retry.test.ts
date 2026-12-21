import { describe, expect, it } from "vitest";
import type { Message } from "@/core/api/types";
import {
  REPORT_RECOVERY_ZH,
  REPORT_REVIEW_ZH,
  reportRestartDraft,
} from "./report-retry";

const original =
  "https://example.test/ 查询表格。用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「research_notes」文件夹。" +
  "生成 Markdown 核对清单，并用 VS Code 预览核对。" +
  REPORT_REVIEW_ZH +
  REPORT_RECOVERY_ZH;
const approval = "确认生成文件 #0123456789abcdef";
const user = { actor: "me", participant: "p1" };
const ai: Message = { type: "ai", id: "answer", content: "已中断" };
function human(content: string, meta?: Record<string, unknown>): Message {
  return { type: "human", content, additional_kwargs: meta };
}

describe("reportRestartDraft", () => {
  it("recovers only the original request across the same user's choices", () => {
    const history = [
      human(original, { sender_actor_id: " me ", sender_participant_id: "" }),
      ai,
      human("继续调研，选表 A「城市」", { sender_participant_id: "p1" }),
      human("继续调研，选表 B「景点」", { sender_participant_id: "actor-me" }),
      ai,
      human("确认生成文件"),
      human("继续。"),
      human(approval),
      ai,
    ];
    expect(reportRestartDraft(history, approval, user)).toBe(original);
    expect(reportRestartDraft(history, "确认生成文件", user)).toBeNull();
    expect(reportRestartDraft(history, "继续", user)).toBeNull();
    expect(reportRestartDraft(history, approval, {})).toBeNull();
  });

  it("supports the English host wording and a plain personal thread", () => {
    const request =
      "https://example.test/ Read a table and make a WPS report. " +
      "Show the verified results first and wait for me to say “create the files” before writing. " +
      "Keep verified files encrypted in this workspace for 30 minutes and ask again after restart.";
    const grant = "create the files.";
    expect(
      reportRestartDraft(
        [
          human(request),
          ai,
          human('Continue research in section "Bass tunings"'),
          ai,
          human(grant),
          ai,
        ],
        grant,
        {},
      ),
    ).toBe(request);
  });

  it.each([
    { sender_actor_id: "other", sender_participant_id: "p1" },
    { sender_actor_id: "me", sender_participant_id: "p2" },
    { sender_actor_id: 3 },
    { sender_display_name: "Other person" },
    { delivery_state: "failed" },
    { files: ["file.csv"] },
    { attachments: [{ name: "sample" }] },
  ])("stops at an unverified human turn %j", (meta) => {
    for (const i of [0, 1, 2]) {
      const history = [original, "继续", approval].map((text, index) =>
        human(text, i === index ? meta : undefined),
      );
      expect(reportRestartDraft([...history, ai], approval, user)).toBeNull();
    }
  });

  it.each([
    original.replace("https:", "http:"),
    original.replace("//", "//name@"),
    original.replace("//", "//\\"),
    original.replace("WPS", "PDF"),
    original.replace("example.test/", "WPS.test/").replace("用 WPS", "用 PDF"),
    original.replace("查询", "\u202e查询"),
    original.replace("查询", "<uploaded_files>"),
    original.replace(REPORT_REVIEW_ZH, ""),
    original.replace(REPORT_RECOVERY_ZH, ""),
    original + "取消确认",
    "继续并切回原窗口",
    "打开一份新文档",
  ])("does not look past a different or unsupported request", (other) => {
    expect(
      reportRestartDraft(
        [human(original), ai, human(other), ai, human(approval), ai],
        approval,
        user,
      ),
    ).toBeNull();
  });

  it("limits lookback, rejects mixed content and never uses assistant text", () => {
    for (const history of [
      [{ ...ai, content: original }],
      [human(original), ...Array<Message>(6).fill(human("继续"))],
      [
        human(original),
        { ...human(""), content: [{ type: "text", text: "继续" }] },
      ],
      [],
    ]) {
      expect(
        reportRestartDraft([...history, human(approval), ai], approval, user),
      ).toBeNull();
    }
  });
});
