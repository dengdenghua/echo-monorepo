import { describe, expect, it } from "vitest";

import { liveCompanionCopy } from "./live-companion";
import { tvHandoffCopy } from "./tv-handoff";
import { workspaceFilesCopy } from "./workspace-files";

describe("workspace and handoff language", () => {
  it.each([
    ["zh-CN", "共享文件", "带画面提问", "大屏已接收"],
    ["en-US", "Shared files", "Ask frame", "TV received"],
    ["ja-JP", "共有ファイル", "画面で質問", "受信しました"],
    ["ko-KR", "공유 파일", "화면으로 질문", "받았습니다"],
  ])("keeps controls, prompts and TV confirmations in %s", (locale, files, ask, received) => {
    expect(workspaceFilesCopy(locale).files).toBe(files);
    const live = liveCompanionCopy(locale);
    expect(live.askFrame).toBe(ask);
    expect(live.liveHint).toContain(ask);
    const tv = tvHandoffCopy(locale);
    expect(tv.received("Review 01")).toContain("Review 01");
    expect(tv.received("Review 01")).toContain(received);
    expect(tvHandoffCopy(locale.slice(0, 2))).toBe(tv);
  });
});
