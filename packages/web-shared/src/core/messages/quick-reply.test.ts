import { describe, expect, it } from "vitest";

import {
  acceptQuickReply,
  dispatchQuickReply,
  isReportConfirmation,
  isDesktopRecoveryGrant,
  QUICK_REPLY_EVENT,
  quickReplyTextForThread,
  type QuickReplyDetail,
} from "./quick-reply";

describe("quickReplyTextForThread", () => {
  it("accepts a quick reply scoped to the current task", () => {
    expect(
      quickReplyTextForThread(
        { text: "  update hero  ", threadId: "t1" },
        "t1",
      ),
    ).toBe("update hero");
  });

  it("rejects a quick reply from a stale task", () => {
    expect(
      quickReplyTextForThread({ text: "update hero", threadId: "old" }, "new"),
    ).toBeNull();
  });

  it("keeps legacy unscoped quick replies working", () => {
    expect(quickReplyTextForThread({ text: "continue" }, "t1")).toBe(
      "continue",
    );
  });
});

describe("acceptQuickReply", () => {
  it("does not treat an invalid thread, menu or event as a global reply", () => {
    expect(acceptQuickReply(new Event(QUICK_REPLY_EVENT), "t", undefined)).toBeNull();
    for (const detail of [
      { text: "hello", threadId: 3 },
      { text: "hello", researchMenu: [] },
      { text: "hello", researchAnswer: false },
      Object.assign([], { text: "hello" }),
    ]) {
      const event = new CustomEvent(QUICK_REPLY_EVENT, { cancelable: true, detail });
      expect(acceptQuickReply(event, "t", undefined)).toBeNull();
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it("can only accept a bound choice once, against the current answer in this thread", () => {
    const key = "A." + "a".repeat(64);
    const receipt = {
      answer: "m", thread: "t", key, office: false, expires: Date.now() + 60000,
    };
    const latest = {
      id: "m", type: "ai" as const, content: "two sections",
      additional_kwargs: { research_menu: receipt },
    };
    const detail = { threadId: "t", researchAnswer: "m", researchMenu: key, text: "继续调研，选表 A「城市」" };
    const event = new CustomEvent(QUICK_REPLY_EVENT, { cancelable: true, detail });
    expect(acceptQuickReply(event, "other", latest)).toBeNull();
    expect(acceptQuickReply(event, "t", undefined)).toBeNull();
    expect(acceptQuickReply(event, "t", { ...latest, id: "other" })).toBeNull();
    expect(acceptQuickReply(event, "t", {
      ...latest, additional_kwargs: { research_menu: { ...receipt, expires: Date.now() - 1 } },
    })).toBeNull();
    expect(acceptQuickReply(event, "t", {
      ...latest, additional_kwargs: { research_menu: { ...receipt, original: 12 } },
    })).toBeNull();
    expect(acceptQuickReply(event, "t", latest)?.text).toBe(detail.text);
    expect(event.defaultPrevented).toBe(true);
    expect(acceptQuickReply(event, "t", latest)).toBeNull();
  });

  it("recognizes every boundary character stripped on the server", () => {
    for (const space of [" ", "\u001c", "\u001d", "\u001e", "\u001f", "\u0085", "\u3000", "\n"]) {
      const text = space + "确认生成文件 #0123456789abcdef" + space;
      expect(isReportConfirmation(text)).toBe(true);
      expect(dispatchQuickReply({ threadId: "t", text })).toBe(false);
    }
    expect(isReportConfirmation("先不要确认生成文件")).toBe(false);
  });
});

describe("desktop permissions", () => {
  it("does not let suggestions grant refocus or repeated imports", () => {
    const ask = "重新导入暂停时的来源表并再次暂停";
    const en = "Reimport the paused source tables and pause again";
    for (const text of [
      ask, "切回原窗口，" + ask, en, "Refocus the original window, " + en,
      "只补回缺失的 6 份来源表并再次暂停",
      "切回原窗口，只补回缺失的 1 份来源表并再次暂停",
      "Reimport only the missing source tables (2) and pause again",
      "Refocus the original window, reımport only the miſſing source tables (4) and pause again",
      "切回原窗口, " + ask + "。", "请恢复上次的跨应用任务，并且切回原来的窗口",
      "继续并切回原窗口", "切回之前的窗口，并继续",
      "Please resume the desktop task and switch back to the previous window",
      "continue and refocus the original window", "Reımport the pauſed source tables and pause again",
    ]) {
      const value = "\u001c" + text + " !\u0085";
      expect(isDesktopRecoveryGrant(value)).toBe(true);
      const detail = { text: value, threadId: "active" };
      const event = new CustomEvent(QUICK_REPLY_EVENT, { cancelable: true, detail });
      expect(acceptQuickReply(event, "active", undefined)).toBeNull();
      expect(event.defaultPrevented).toBe(false);
      expect(dispatchQuickReply(detail)).toBe(false);
    }
    for (const text of ["继续", "Continue", "哪些文件需要重新导入？", "Explain how to refocus a window"]) {
      expect(isDesktopRecoveryGrant(text)).toBe(false);
    }
  });
});

describe("dispatchQuickReply", () => {
  it("returns true only when the active task acknowledges the request", () => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<QuickReplyDetail>).detail;
      if (quickReplyTextForThread(detail, "t1")) event.preventDefault();
    };
    window.addEventListener(QUICK_REPLY_EVENT, listener);
    try {
      expect(dispatchQuickReply({ text: "edit", threadId: "t1" })).toBe(true);
      expect(dispatchQuickReply({ text: "edit", threadId: "t2" })).toBe(false);
    } finally {
      window.removeEventListener(QUICK_REPLY_EVENT, listener);
    }
  });
});
