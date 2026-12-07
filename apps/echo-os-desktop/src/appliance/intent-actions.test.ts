import { beforeEach, describe, expect, it } from "vitest";
import {
  extractIntentUrl,
  inferFileIntentActions,
  inferIntentPlanPreview,
  inferUrlIntentActions,
  resolveDesktopMoment,
  resolveInstantDesktopAction,
} from "./intent-actions";
import {
  formatPinnedIntentLabel,
  readIntentHistory,
  readPinnedIntents,
  recordIntentHistory,
  removePinnedIntent,
  togglePinnedIntent,
} from "./intent-history";

describe("inferFileIntentActions", () => {
  it("returns empty array when no files are attached", () => {
    expect(inferFileIntentActions([])).toEqual([]);
  });

  it("infers visual actions for image files including uppercase extensions and MIME types", () => {
    const actions = inferFileIntentActions([
      { name: "IMG_1024.PNG", type: "" },
      { name: "pasted", type: "image/webp" },
    ]);
    expect(actions.map((a) => a.label)).toEqual([
      "识别关键信息",
      "提取文字并整理",
      "归档到家庭相册",
    ]);
  });

  it("infers document, data, media, code, and generic actions accurately", () => {
    expect(
      inferFileIntentActions([{ name: "Q4_Report.pdf", type: "application/pdf" }]).map(
        (a) => a.label,
      ),
    ).toEqual(["提炼要点与待办", "存入知识库索引", "翻译并润色"]);

    expect(
      inferFileIntentActions([{ name: "sales.csv", type: "text/csv" }]).map(
        (a) => a.label,
      ),
    ).toEqual(["分析趋势与异常", "生成可视化报告"]);

    expect(
      inferFileIntentActions([{ name: "vacation.mkv", type: "" }]).map(
        (a) => a.label,
      ),
    ).toEqual(["总结音视频要点", "投送到客厅大屏"]);

    expect(
      inferFileIntentActions([{ name: "crash.log", type: "" }]).map(
        (a) => a.label,
      ),
    ).toEqual(["排查问题与根因", "解释架构与逻辑"]);

    expect(
      inferFileIntentActions([{ name: "backup.bin", type: "" }]).map(
        (a) => a.label,
      ),
    ).toEqual(["分析内容并总结", "按类型归档整理"]);
  });
});

describe("resolveInstantDesktopAction", () => {
  it("maps explicit short OS commands to zero-latency instant actions", () => {
    expect(resolveInstantDesktopAction("深色模式")?.kind).toBe("theme-dark");
    expect(resolveInstantDesktopAction("切换到雪白主题")?.kind).toBe("theme-light");
    expect(resolveInstantDesktopAction("进入娱乐模式")?.kind).toBe("open-tv");
    expect(resolveInstantDesktopAction("看电影")?.kind).toBe("open-tv");
    expect(resolveInstantDesktopAction("打开系统设置")?.kind).toBe("open-settings");
    expect(resolveInstantDesktopAction("打开文件管理器")?.kind).toBe("open-finder");
    expect(resolveInstantDesktopAction("打开家庭相册")?.kind).toBe("open-photos");
    expect(resolveInstantDesktopAction("打开 echo hub")?.kind).toBe("open-hub");
    expect(resolveInstantDesktopAction("打开 AI 浏览器")?.kind).toBe("open-browser");
    expect(resolveInstantDesktopAction("显示应用库")?.kind).toBe("open-launchpad");
    expect(resolveInstantDesktopAction("展开任务视图")?.kind).toBe("open-workspace-mode");
    expect(resolveInstantDesktopAction("打开任务视图")?.kind).toBe("open-workspace-mode");
  });

  it("leaves open-ended or multi-clause Agent tasks alone", () => {
    expect(resolveInstantDesktopAction("")).toBeNull();
    expect(
      resolveInstantDesktopAction("帮我总结最近一周的照片并按地点分组"),
    ).toBeNull();
    expect(
      resolveInstantDesktopAction("打开系统设置后帮我顺便检查一下硬盘寿命并写报告"),
    ).toBeNull();
    expect(
      resolveInstantDesktopAction("打开 https://example.com 比价"),
    ).toBeNull();
    expect(
      resolveInstantDesktopAction("搜索今日热点新闻并写一份总结报告"),
    ).toBeNull();
  });

  it("resolves parameterized browser search, photo search, standalone URLs, and settings subsections", () => {
    expect(resolveInstantDesktopAction("搜索 React 19 编译器")).toMatchObject({
      kind: "search-browser",
      payload: "React 19 编译器",
    });
    expect(resolveInstantDesktopAction("找照片 海边日落")).toMatchObject({
      kind: "search-photos",
      payload: "海边日落",
    });
    expect(resolveInstantDesktopAction("打开 https://react.dev")).toMatchObject({
      kind: "open-url",
      payload: "https://react.dev",
    });
    expect(resolveInstantDesktopAction("换壁纸")).toMatchObject({
      kind: "open-settings",
      settingsSection: "wallpaper",
    });
    expect(resolveInstantDesktopAction("配置模型")).toMatchObject({
      kind: "open-settings",
      settingsSection: "models",
    });
    expect(resolveInstantDesktopAction("外观设置")).toMatchObject({
      kind: "open-settings",
      settingsSection: "appearance",
    });
    expect(resolveInstantDesktopAction("Agent 设置")).toMatchObject({
      kind: "open-settings",
      settingsSection: "agent",
    });
  });
});

describe("extractIntentUrl, inferUrlIntentActions, resolveDesktopMoment & inferIntentPlanPreview", () => {
  it("extracts URLs cleanly and generates zero-typing URL actions", () => {
    const url = extractIntentUrl("帮我看看 https://example.com/docs。");
    expect(url).toBe("https://example.com/docs");
    expect(inferUrlIntentActions(url!).map((a) => a.label)).toEqual([
      "读取并提炼网页要点",
      "提取页面核心数据与链接",
    ]);
  });

  it("computes real time-of-day desktop moment summary", () => {
    expect(resolveDesktopMoment(9, 0).eyebrow).toContain("早安");
    expect(resolveDesktopMoment(20, 2)).toEqual({
      eyebrow: "晚间时刻 · 收尾或轻松探索",
      hint: expect.stringContaining("2 项后台任务持续运行中"),
    });
  });

  it("infers lightweight step previews only for multi-source or multi-step Agent tasks", () => {
    expect(inferIntentPlanPreview("进入娱乐模式", [])).toBeNull();
    expect(inferIntentPlanPreview("总结最近的照片", [])).toBeNull();

    const urlCompare = inferIntentPlanPreview("打开 https://example.com 比价", []);
    expect(urlCompare?.map((s) => s.capability)).toEqual([
      "Sentinel 沙箱网页",
      "多源对照",
    ]);

    const mixedFiles = inferIntentPlanPreview("", [
      { name: "metrics.csv", type: "text/csv" },
      { name: "receipt.png", type: "image/png" },
    ]);
    expect(mixedFiles?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("actor-scoped intent history and pinned workflows", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("records deduped history and toggles pinned workflow chips per actor", () => {
    recordIntentHistory("alice", "整理本周周报");
    recordIntentHistory("alice", "分析销售 csv");
    recordIntentHistory("alice", "整理本周周报");
    expect(readIntentHistory("alice")).toEqual(["整理本周周报", "分析销售 csv"]);
    expect(readIntentHistory("bob")).toEqual([]);

    const pinned = togglePinnedIntent(
      "alice",
      "整理本周所有完成任务并生成一份给管理层的汇报",
    );
    expect(pinned.pinned).toBe(true);
    expect(pinned.items[0]!.label.length).toBeLessThanOrEqual(14);
    expect(readPinnedIntents("alice")).toHaveLength(1);

    const toggledOff = togglePinnedIntent(
      "alice",
      "整理本周所有完成任务并生成一份给管理层的汇报",
    );
    expect(toggledOff.pinned).toBe(false);
    expect(readPinnedIntents("alice")).toHaveLength(0);

    const reAdded = togglePinnedIntent("alice", "每天早晨汇报存储健康").items;
    expect(removePinnedIntent("alice", reAdded[0]!.id)).toEqual([]);

    expect(formatPinnedIntentLabel("打开 https://example.com 比价")).toBe(
      "example.com · 比价",
    );
    expect(
      formatPinnedIntentLabel("https://www.github.com/trending/typescript"),
    ).toBe("github.com");

    expect(resolveInstantDesktopAction("打开电脑自动化控制台")).toEqual(
      expect.objectContaining({
        kind: "open-computer-console",
        label: "打开电脑自动化控制台",
      }),
    );

    expect(resolveInstantDesktopAction("打开自动化向导")).toEqual(
      expect.objectContaining({
        kind: "open-automation-setup",
        icon: "gear",
      }),
    );
    expect(resolveInstantDesktopAction("配置电脑自动化")).toEqual(
      expect.objectContaining({
        kind: "open-automation-setup",
      }),
    );
    expect(resolveInstantDesktopAction("查看最近结果")).toEqual(
      expect.objectContaining({
        kind: "open-latest-result",
        icon: "checklist",
      }),
    );

    const targetSteps = inferIntentPlanPreview(
      "帮我提交这个表单",
      [],
      "Chrome · 报销单",
    );
    expect(targetSteps?.map((step) => step.id)).toEqual([
      "bind-target",
      "step-preview-exec",
    ]);
    expect(targetSteps?.[0]?.title).toContain("Chrome · 报销单");

    expect(resolveInstantDesktopAction("/coding")).toEqual(
      expect.objectContaining({ kind: "layout-coding" }),
    );
    expect(resolveInstantDesktopAction("/research")).toEqual(
      expect.objectContaining({ kind: "layout-research" }),
    );
    expect(resolveInstantDesktopAction("/focus")).toEqual(
      expect.objectContaining({ kind: "layout-focus" }),
    );
    expect(resolveInstantDesktopAction("/browser")).toEqual(
      expect.objectContaining({ kind: "open-browser" }),
    );
    expect(resolveInstantDesktopAction("/files")).toEqual(
      expect.objectContaining({ kind: "open-finder" }),
    );
  });
});
