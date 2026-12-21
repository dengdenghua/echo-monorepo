import { createHash, webcrypto } from "node:crypto";
import { fireEvent, screen, render } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  activeResearchReceipt,
  checkedResearchMenu,
  researchReceipt,
  type ResearchReceipt,
} from "@/core/messages/research-choices";
import {
  QUICK_REPLY_EVENT,
  acceptQuickReply,
  dispatchQuickReply,
} from "@/core/messages/quick-reply";
import { registerHeadingEditor } from "@/core/messages/heading-editor";
import { conversationToAgentThreadState } from "@/core/threads/realtime-adapter";
import {
  makeConv,
  makeTurn,
  userMsg,
  agentMsg,
  cmd,
} from "@/core/threads/realtime-adapter.test-helpers";
import { ResearchChoiceCard } from "./research-choice-card";

const marker = (kind: string, names: string[]) =>
  kind +
  "." +
  createHash("sha256")
    .update(JSON.stringify([kind, ...names]))
    .digest("hex");
const labels = ["First group", "Second group"];
const prefix =
  "第 1 个来源（A）有多张相关表。请在 30 分钟内回复下列一项，只限定该站的章节。";
const content =
  prefix +
  "\n• 继续调研，选表 A「First group」\n• 继续调研，选表 A「Second group」";
const now = () => new Date(Date.now() - 10000).toISOString();
function turn() {
  const aggregatedOutput =
    '{"ok": false, "status": "needs_user_takeover", "research_menu": "A.0a5514547bcb18b201b4b491b2a6ce32186ee76cde00e14487d4b4a6fa9a68e8", "duration_ms": 15, "reason": "ambiguous_table_target", "error": "a';
  return makeTurn([
    userMsg("task"),
    cmd("browser_research", "c1", {
      status: "failed",
      aggregatedOutput,
      createdAt: now(),
    }),
    { ...agentMsg(content), messageKind: "answer" },
  ]);
}
function getReceipt(): ResearchReceipt {
  const message = conversationToAgentThreadState(
    makeConv([turn()]),
  ).messages.at(-1);
  expect(message?.content).toBe(content);
  const receipt = message?.additional_kwargs?.research_menu;
  if (!activeResearchReceipt(receipt, "th-test", "a1"))
    throw new Error("expected receipt");
  return receipt;
}
function card(
  receipt: unknown,
  text = content,
  thread = "th-test",
  answer = "a1",
) {
  return (
    <ResearchChoiceCard
      thread={thread}
      answer={answer}
      content={text}
      receipt={receipt}
    >
      <p>Plain answer</p>
    </ResearchChoiceCard>
  );
}
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => vi.unstubAllGlobals());
describe("read-only heading correction", () => {
  // Produced by the runtime using the three complete strings, not just
  // the displayed column names or an assistant suggestion.
  const example = {
    original:
      "https://lookup.test/directory/ 在本站跨目录找到一张同时包含“T°C”和“η Pa·s”两列的数据表，取前 2 行，保留全部列。",
    key: "71bf85683043cbd20c85e37177e7f66ce585a8362a1cfd6557f0d9dc407beeab",
    text: "没有找到两列都与原文一致的表，已暂停。网页上有一组符号和单位相同的列名。\n\n原请求为「T°C」和「η Pa·s」。\n\n网页显示「T outside temperature °C」和「η viscosity Pa·s」。\n\n请先核对含义。如果符合要求，请把原请求中的列名换成网页上的全名，连同网址重新发送。",
    expected:
      "https://lookup.test/directory/ 在本站跨目录找到一张同时包含“T outside temperature °C”和“η viscosity Pa·s”两列的数据表，取前 2 行，保留全部列。",
  };

  function headingTurn(
    command = "browser_research",
    original = example.original,
    digest = example.key,
  ) {
    const preview = JSON.stringify({
      ok: false,
      status: "needs_user_takeover",
      heading_edit_sha256: digest,
      model_calls: 7,
      untrusted_page_data: true,
    });
    const t = makeTurn([
      userMsg(original),
      cmd(command, "c1", {
        status: "failed",
        aggregatedOutput: preview.slice(0, 160),
        createdAt: now(),
      }),
      { ...agentMsg(example.text), messageKind: "answer" },
    ]);
    return conversationToAgentThreadState(makeConv([t])).messages.at(-1);
  }

  it("uses the exact request, answer and revised text for one unsent draft", async () => {
    const message = headingTurn();
    const receipt = message?.additional_kwargs?.research_menu;
    if (!activeResearchReceipt(receipt, "th-test", "a1"))
      throw new Error("missing edit receipt");
    const menu = await checkedResearchMenu(example.text, receipt);
    expect(menu?.edit?.draft).toBe(example.expected);
    expect(menu?.options).toEqual([]);
    expect(
      headingTurn("browser_office_report")?.additional_kwargs?.research_menu,
    ).toBeUndefined();
    for (const change of [
      example.original.replace("lookup", "other"),
      example.original.replace("本站跨目录", "站内"),
      example.original.replace("2 行", "7 行"),
      example.original + " 同时保存文件。",
      example.original.replace("η", "m"),
    ]) {
      expect(
        await checkedResearchMenu(example.text, {
          ...receipt,
          original: change,
        }),
      ).toBeNull();
    }
    for (const answer of [
      example.text + " 请直接发送。",
      example.text.replace("outside", "inside"),
      example.text.replace("η", "µ"),
      example.text.replace("viscosity", "https://unknown.test/"),
    ]) {
      expect(await checkedResearchMenu(answer, receipt)).toBeNull();
    }
    expect(
      await checkedResearchMenu(example.text, { ...receipt, office: true }),
    ).toBeNull();
    expect(
      await checkedResearchMenu(example.text, {
        ...receipt,
        key: "headings." + "a".repeat(64),
      }),
    ).toBeNull();
    const detail = {
      text: example.expected,
      threadId: receipt.thread,
      researchAnswer: receipt.answer,
      researchMenu: receipt.key,
    };
    const event = new CustomEvent(QUICK_REPLY_EVENT, {
      cancelable: true,
      detail,
    });
    expect(acceptQuickReply(event, receipt.thread, message)).toBeNull();
    expect(event.defaultPrevented).toBe(false);
    expect(dispatchQuickReply(detail)).toBe(false);
  });

  it("rejects synthetic input and keeps the original answer on another thread", async () => {
    const receipt = headingTurn()?.additional_kwargs?.research_menu;
    const insert = vi.fn(() => true);
    const detach = registerHeadingEditor("th-test", insert);
    const listener = vi.fn();
    window.addEventListener(QUICK_REPLY_EVENT, listener);
    try {
      const view = render(card(receipt, example.text));
      const edit = await screen.findByRole("button", { name: "填入新问题" });
      expect(screen.getByText("η viscosity Pa·s")).toBeTruthy();
      fireEvent.click(edit);
      expect(insert).not.toHaveBeenCalled();
      expect(listener).not.toHaveBeenCalled();
      view.rerender(card(receipt, example.text, "other"));
      expect(screen.queryByRole("button", { name: "填入新问题" })).toBeNull();
      expect(screen.getByText("Plain answer")).toBeTruthy();
    } finally {
      window.removeEventListener(QUICK_REPLY_EVENT, listener);
      detach();
    }
  });
});

describe("reviewed Office handoff", () => {
  const key = "review." + "a".repeat(64);
  function preview(chinese: boolean, count = "2 records") {
    const body = chinese
      ? "已核对 2 条记录，尚未生成文件。\n\nCedar & Fern\n\n确认后用 WPS 写入新文件夹「demo」。\n\n表格 → 文字与 PDF\n\n核对数据和来源后，请在 30 分钟内回复「确认生成文件」。"
      : `Checked ${count}. No files created yet.\n\nCedar & Fern\n\nAfter confirmation, use WPS in a new folder “demo”.\n\nSpreadsheet → Document and PDF\n\nReview the data and sources. Reply “create the files” in this chat within 30 minutes.`;
    const code = createHash("sha256")
      .update(key + "\n" + body)
      .digest("hex")
      .slice(0, 16);
    const text =
      body + (chinese ? " 核对码 " : " Review ID ") + "`" + code + "`";
    const aggregatedOutput = JSON.stringify({
      ok: false,
      status: "needs_user_takeover",
      research_menu: key,
      reason: "report_review_pause",
    });
    function receiptFor(command: string) {
      const t = makeTurn([
        userMsg("review"),
        cmd(command, "c1", {
          status: "failed",
          aggregatedOutput,
          createdAt: now(),
        }),
        { ...agentMsg(text), messageKind: "answer" },
      ]);
      const receipt = researchReceipt(t, t.items, "a1");
      const message = conversationToAgentThreadState(makeConv([t])).messages.at(
        -1,
      );
      expect(message?.content).toBe(text);
      expect(message?.additional_kwargs?.research_menu ?? null).toEqual(
        receipt,
      );
      return receipt;
    }
    const receipt = receiptFor("browser_office_report");
    if (!receipt) throw new Error("missing preview receipt");
    return { receipt, text, code, receiptFor };
  }

  it("checks singular review counts and keeps signed older previews readable", async () => {
    for (const label of ["1 record", "1 records"]) {
      const { text, receipt, code } = preview(false, label);
      expect((await checkedResearchMenu(text, receipt))?.options).toEqual([
        { title: "Create the files", reply: "Create the files #" + code },
      ]);
      expect(
        await checkedResearchMenu(text.replace(label, "2 records"), receipt),
      ).toBeNull();
    }
    for (const label of ["0 records", "2 record", "record"]) {
      const { text, receipt } = preview(false, label);
      expect(await checkedResearchMenu(text, receipt)).toBeNull();
    }
  });

  it.each([true, false])(
    "checks every displayed byte and the current Office receipt (zh=%s)",
    async (zh) => {
      const { receipt, text, code, receiptFor } = preview(zh);
      expect(receiptFor("browser_research")).toBeNull();
      const label = zh ? "确认生成文件" : "Create the files";
      expect((await checkedResearchMenu(text, receipt))?.options).toEqual([
        { title: label, reply: label + " #" + code },
      ]);
      for (const changed of [
        text + " ",
        text.replace("Cedar", "Other"),
        text.replace("demo", "different"),
        text.replace("WPS", "Office"),
        text.replace(code, "bad"),
      ]) {
        expect(await checkedResearchMenu(changed, receipt)).toBeNull();
      }
      expect(
        await checkedResearchMenu(text, {
          ...receipt,
          key: "review." + "b".repeat(64),
        }),
      ).toBeNull();
      expect(
        await checkedResearchMenu(text, { ...receipt, office: false }),
      ).toBeNull();
      expect(
        activeResearchReceipt(
          { ...receipt, office: false },
          receipt.thread,
          receipt.answer,
        ),
      ).toBe(false);
      expect(
        activeResearchReceipt(
          { ...receipt, expires: Date.now() - 1 },
          receipt.thread,
          receipt.answer,
        ),
      ).toBe(false);
    },
  );
  it.each([
    [true, false],
    [false, false],
    [true, true],
    [false, true],
  ])(
    "binds approval to a fresh preview (zh=%s, repeated request=%s)",
    async (zh, repeated) => {
      const { receipt, code: oldCode } = preview(zh);
      const update = zh
        ? "已核对 2 条记录，尚未生成文件。\n\n来源表已更新，原确认已失效。与上一版相比，有 1 行内容或顺序变化。\n\nRed\n\n请核对新版，在 30 分钟内点击确认按钮，或回复「确认生成文件 #核对码」。"
        : "Checked 2 records. No files created yet.\n\nThe source changed. Your previous approval has expired. The selected rows and their order are unchanged.\n\nRed\n\nReview the update, then click the button or reply “create the files #Review ID” within 30 minutes.";
      const body = repeated
        ? update.replace(
            update.split("\n\n")[1]!,
            zh
              ? "已按原任务重新核对，上一版核对码已失效。请以本次预览为准。"
              : "Checked the original request again. The previous review ID has expired. Review these results.",
          )
        : update;
      const footer = zh ? " 核对码 " : " Review ID ";
      const sign = (s: string) =>
        createHash("sha256")
          .update(key + "\n" + s)
          .digest("hex")
          .slice(0, 16);
      const code = sign(body);
      const approved = (s: string, c = sign(s)) => s + footer + "`" + c + "`";
      const text = approved(body);
      const label = zh ? "确认新版并生成文件" : "Approve updated files";
      const command = zh ? "确认生成文件" : "Create the files";
      expect((await checkedResearchMenu(text, receipt))?.options).toEqual([
        { title: label, reply: command + " #" + code },
      ]);
      expect(
        await checkedResearchMenu(approved(body, oldCode), receipt),
      ).toBeNull();
      expect(
        await checkedResearchMenu(text.replace("Red", "Blue"), receipt),
      ).toBeNull();
      const hidden = body
        .split("\n\n")
        .filter((_, i) => i !== 1)
        .join("\n\n");
      expect(await checkedResearchMenu(approved(hidden), receipt)).toBeNull();
      render(card(receipt, text));
      expect(await screen.findByRole("button", { name: label })).toBeTruthy();
    },
  );

  it("preserves the preview and refuses synthetic clicks, inactive branches and edits", async () => {
    const { receipt, text } = preview(true);
    const submit = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener(QUICK_REPLY_EVENT, submit);
    try {
      const ui = render(card(receipt, text));
      const button = await screen.findByRole("button", {
        name: "确认生成文件",
      });
      expect(screen.getByText("Plain answer")).toBeTruthy();
      fireEvent.click(button);
      expect(submit).not.toHaveBeenCalled();
      ui.rerender(card(receipt, text.replace("Cedar", "Wrong")));
      expect(screen.queryByRole("button")).toBeNull();
      ui.rerender(card(receipt, text, "other"));
      expect(screen.queryByRole("button")).toBeNull();
      ui.rerender(card(receipt, text, receipt.thread, "older-answer"));
      expect(screen.queryByRole("button")).toBeNull();
    } finally {
      window.removeEventListener(QUICK_REPLY_EVENT, submit);
    }
  });
});

describe("source-bound replies", () => {
  it("keeps the exact apostrophe and signed section in English and Chinese", async () => {
    const names = ["Women’s shoe sizes", "Men's shoe sizes"];
    const key = marker("table", names);
    const receipt = { ...getReceipt(), key };
    const cn =
      "本页有多张相关表，尚未选定范围。要限定在某个章节，请在 30 分钟内回复下列一项。" +
      names.map((s) => "\n• 继续调研，选表「" + s + "」").join("");
    const en =
      "Several tables may be relevant. To limit this request to a section, send one of these replies within 30 minutes." +
      names.map((s) => '\n• Continue research in section "' + s + '"').join("");
    expect((await checkedResearchMenu(en, receipt))?.options[0]?.reply).toBe(
      'Continue research in section "Women’s shoe sizes"',
    );
    expect((await checkedResearchMenu(cn, receipt))?.options[1]?.reply).toBe(
      "继续调研，选表「Men's shoe sizes」",
    );
    for (const line of [cn, en]) {
      expect(
        await checkedResearchMenu(line.replace("’", "'"), receipt),
      ).toBeNull();
    }
    const submit = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener(QUICK_REPLY_EVENT, submit);
    try {
      render(card(receipt, en));
      fireEvent.click(await screen.findByText(names[0]!));
      expect(submit).toHaveBeenCalledTimes(1);
      expect((submit.mock.calls[0]?.[0] as CustomEvent).detail.text).toBe(
        'Continue research in section "Women’s shoe sizes"',
      );
    } finally {
      window.removeEventListener(QUICK_REPLY_EVENT, submit);
    }
  });

  it("does not expand the syntax to arbitrary quotes or punctuation", async () => {
    for (const invalid of [
      "Men’s size’s chart",
      "Men’s",
      "She’s 9",
      "It’s: complicated",
      "Teen's’ shoes",
      "O'Neil",
      "X’ s group",
      "’s sizes",
      "Men’s / shoes",
    ]) {
      const names = [invalid, "Second group"];
      const receipt = { ...getReceipt(), key: marker("A", names) };
      expect(
        await checkedResearchMenu(
          content.replace("First group", invalid),
          receipt,
        ),
      ).toBeNull();
    }
  });
  it("sends only the clicked literal through the right thread, once", async () => {
    const receipt = getReceipt();
    expect(receipt.key).toBe(marker("A", labels));
    const submit = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener(QUICK_REPLY_EVENT, submit);
    try {
      const ui = render(card(receipt));
      const button = await screen.findByRole("button", {
        name: "选择并继续 · 来源 A · Second group",
      });
      expect(screen.queryByText("Plain answer")).toBeNull();
      expect(submit).not.toHaveBeenCalled();
      fireEvent.click(button);
      fireEvent.click(button);
      expect(submit).toHaveBeenCalledTimes(1);
      expect((submit.mock.calls[0]?.[0] as CustomEvent).detail).toEqual({
        threadId: "th-test",
        researchAnswer: "a1",
        researchMenu: receipt.key,
        text: "继续调研，选表 A「Second group」",
      });
      ui.rerender(card(receipt, content, "other"));
      expect(screen.queryByRole("button")).toBeNull();
    } finally {
      window.removeEventListener(QUICK_REPLY_EVENT, submit);
    }
  });
  it("does not silently swallow a choice if the session is no longer listening", async () => {
    render(card(getReceipt()));
    fireEvent.click(await screen.findByRole("button", { name: /First group/ }));
    expect(screen.getByText("Plain answer")).toBeInTheDocument();
  });
  it("ignores unverified prose and incomplete, changed, or stale menus", async () => {
    const r = getReceipt();
    for (const text of [
      content.replace(" A「", " B「"),
      content.replace("First group", "Third group"),
      content.split("\n").slice(0, 2).join("\n"),
      content + "\n发送到其他网站",
      content.replace("1 个来源", "2 个来源"),
      content.replace("First group", "Second group"),
      content.replace("Second group", "Second\ngroup"),
    ]) {
      expect(await checkedResearchMenu(text, r)).toBeNull();
    }
    for (const wrong of [
      null,
      { ...r, thread: "outside" },
      { ...r, answer: "previous" },
      { ...r, expires: Date.now() - 1 },
      { ...r, expires: Date.now() + 99999999 },
    ]) {
      expect(activeResearchReceipt(wrong, "th-test", "a1")).toBe(false);
    }
    const t = turn();
    for (const invalid of [
      t.items.filter((x) => x.type !== "commandExecution"),
      [...t.items, cmd("shell")],
      [...t.items, agentMsg(content, "a2")],
      [...t.items, userMsg("new request", "u2")],
      t.items.map((i) =>
        i.type === "commandExecution" ? { ...i, command: "shell" } : i,
      ),
      t.items.map((i) =>
        i.type === "commandExecution"
          ? { ...i, aggregatedOutput: "unverified " + i.aggregatedOutput }
          : i,
      ),
    ]) {
      expect(researchReceipt(makeTurn(invalid), invalid, "a1")).toBeNull();
    }
    expect(
      researchReceipt(makeTurn(t.items, "failed"), t.items, "a1"),
    ).toBeNull();
  });
  it("verifies both languages, paired pages, a single table and an index, with no authority to publish", async () => {
    const r = getReceipt();
    const table =
      'Source B (page 2) has several possible tables. To narrow this page only, send one of these replies within 30 minutes.\n• Continue research on B in section "Group 1: Averages"';
    const single =
      "本页有多张相关表，尚未选定范围。要限定在某个章节，请在 30 分钟内回复下列一项。\n• 继续调研，选表「每月均值」";
    const cn =
      "目录里有多个可能的条目。请在 30 分钟内任选一句回复。「继续调研，选 First group」、「继续调研，选 Second group」。我会重新核对目录，按原任务的范围继续。";
    const en =
      'Several entries fit, including "First group", "Second group". Reply within 30 minutes with “Continue research with” followed by the exact title. I’ll recheck the index and continue the original task.';
    for (const [text, key, reply] of [
      [
        table,
        marker("B", ["Group 1: Averages"]),
        'Continue research on B in section "Group 1: Averages"',
      ],
      [single, marker("table", ["每月均值"]), "继续调研，选表「每月均值」"],
      [cn, marker("reading", labels), "继续调研，选 First group"],
      [en, marker("reading", labels), 'Continue research with "First group"'],
    ] as const) {
      const menu = await checkedResearchMenu(text, { ...r, key });
      expect(menu?.options[0]?.reply).toBe(reply);
    }
  });
});
