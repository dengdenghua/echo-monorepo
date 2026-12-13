import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import SquarePage from "@/app/workspace/community/page";
import { WorkbenchShellContext } from "@/components/workspace/workbench/workbench-shell-context";
import { squareCopy } from "@/core/i18n/locales/square";
import { installPageAgentBridge } from "@/core/page-agent-bridge";
import { renderWithProviders } from "@/test/harness";

import {
  cleanPostTitle,
  excerpt,
  readCachedFeed,
  readLocalDrafts,
  readSavedPosts,
  relativeTime,
  removeLocalDraft,
  toggleSavedPost,
  writeCachedFeed,
} from "./square-data";
import { SquareInspiration } from "./square-inspiration";
import { SquareMarket } from "./square-market";
import { SquarePostDetail } from "./square-post-detail";
import type { SquareMarketItem, SquarePost } from "./square-types";

const host = vi.hoisted(() => ({
  fetchSquareFeed: vi.fn(),
  fetchSquareComments: vi.fn(),
  fetchSquareUser: vi.fn(),
  fetchSquareMarket: vi.fn(),
  fetchSquareInstalledStatus: vi.fn(),
  fetchSquareCloudPlugins: vi.fn(),
  installSquareSkill: vi.fn(),
  installSquarePlugin: vi.fn(),
}));

vi.mock("./square-host", () => ({
  ...host,
  SquareProgressLine: () => <span data-testid="progress-line" />,
}));

vi.mock("@/components/ai-elements/streamdown-host", () => ({
  LocalizedStreamdown: ({ children }: { children?: ReactNode }) => (
    <div data-testid="square-markdown">{children}</div>
  ),
}));

const zh = squareCopy("zh-CN");

function post(overrides: Partial<SquarePost> = {}): SquarePost {
  return {
    id: "p1",
    kind: "post",
    title: "官方教程 · 新手上手指南",
    content: "5 分钟从零开始",
    cover_url: "",
    images: [],
    tag: "教程",
    topic: "recommend",
    author: "ECHO 官方",
    author_id: "abc123",
    author_initial: "E",
    likes_count: 3,
    comments_count: 0,
    favorites_count: 0,
    views_count: 12,
    app_ref: "",
    app_kind: "",
    price_credits: 0,
    sub_price_credits: 0,
    forked_from: "",
    created_at: Date.now() - 3_600_000,
    ...overrides,
  };
}

function marketItem(
  overrides: Partial<SquareMarketItem> = {},
): SquareMarketItem {
  return {
    id: "skill/pdf",
    slug: "pdf",
    name: "pdf",
    description: "Read and fill PDF forms",
    category: "",
    version: "1",
    downloads: 0,
    platforms: ["mobile", "desktop"],
    author: "echo",
    license: "",
    ...overrides,
  };
}

function renderInspiration(query = "") {
  return renderWithProviders(
    <SquareInspiration
      copy={zh}
      locale="zh-CN"
      query={query}
      reloadKey={0}
      onOpenPost={vi.fn()}
      onOpenAuthor={vi.fn()}
    />,
    { locale: "zh-CN" },
  );
}

beforeEach(() => {
  window.localStorage.clear();
  host.fetchSquareFeed.mockReset();
  host.fetchSquareComments.mockReset();
  host.fetchSquareUser.mockReset();
  host.fetchSquareMarket.mockReset();
  host.fetchSquareInstalledStatus.mockReset().mockResolvedValue({
    skills: [],
    plugins: [],
  });
  host.fetchSquareCloudPlugins.mockReset().mockResolvedValue({
    items: [],
    total: 0,
  });
  host.installSquareSkill.mockReset().mockResolvedValue({
    installed: true,
    name: "pdf",
    path: "/tmp/pdf",
  });
  host.installSquarePlugin.mockReset().mockResolvedValue({
    installed: true,
    plugin_id: "plugin_demo",
    path: "/tmp/plugin",
  });
});

describe("square data", () => {
  it("keeps the last synced feed per topic and sort", () => {
    expect(readCachedFeed("recommend", "latest")).toBeNull();
    writeCachedFeed("recommend", "latest", { posts: [post()], has_more: true });
    expect(readCachedFeed("recommend", "latest")?.posts).toHaveLength(1);
    expect(readCachedFeed("recommend", "hot")).toBeNull();
    writeCachedFeed("life", "latest", { posts: [], has_more: false });
    expect(readCachedFeed("life", "latest")).toBeNull();
  });

  it("strips duplicate price suffixes from titles and Markdown from excerpts", () => {
    expect(cleanPostTitle("番茄专注钟 · 30 积分复刻")).toBe("番茄专注钟");
    expect(cleanPostTitle("房贷计算器 · 免费复刻")).toBe("房贷计算器");
    expect(cleanPostTitle("免费复刻")).toBe("免费复刻");
    expect(
      excerpt("## 快速指南\n- **核心**：点击 [这里](https://example.com) 运行"),
    ).toBe("快速指南 核心：点击 这里 运行");
  });

  it("persists local Square bookmarks", () => {
    expect(readSavedPosts()).toEqual([]);
    const item = post({ id: "fav-1", title: "番茄专注钟" });
    expect(toggleSavedPost(item).map((p) => p.id)).toEqual(["fav-1"]);
    expect(readSavedPosts().map((p) => p.id)).toEqual(["fav-1"]);
    expect(toggleSavedPost(item)).toEqual([]);
  });

  it("reads drafts an older build kept locally and drops malformed ones", () => {
    window.localStorage.setItem(
      "echo.community.published.v1",
      JSON.stringify([
        { id: "p.1", title: "我的灵感", content: "正文", createdAt: 5 },
        { id: "p.2" },
        "junk",
      ]),
    );
    expect(readLocalDrafts().map((draft) => draft.id)).toEqual(["p.1"]);
    expect(removeLocalDraft("p.1")).toEqual([]);
    expect(
      window.localStorage.getItem("echo.community.published.v1"),
    ).toBeNull();
  });

  it("formats relative time in the viewer's language", () => {
    const now = Date.UTC(2026, 9, 15, 12);
    expect(relativeTime(now - 2 * 3_600_000, "en-US", now)).toBe("2 hours ago");
    expect(relativeTime(0, "en-US", now)).toBe("");
  });
});

describe("SquareInspiration", () => {
  it("shows exactly what the Square returns", async () => {
    host.fetchSquareFeed.mockResolvedValue({
      posts: [post()],
      has_more: false,
    });
    renderInspiration();

    expect(
      await screen.findByText("官方教程 · 新手上手指南"),
    ).toBeInTheDocument();
    expect(screen.getByText("ECHO 官方")).toBeInTheDocument();
    expect(host.fetchSquareFeed).toHaveBeenCalledWith(
      { topic: "recommend", sort: "latest", q: "", offset: 0, limit: 20 },
      expect.any(AbortSignal),
    );
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("says it cannot reach the Square, and retries, instead of inventing posts", async () => {
    host.fetchSquareFeed.mockRejectedValueOnce(new Error("502"));
    host.fetchSquareFeed.mockResolvedValueOnce({
      posts: [post()],
      has_more: false,
    });
    const user = userEvent.setup();
    renderInspiration();

    expect(await screen.findByText("暂时连不上广场")).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
    await user.click(screen.getByRole("button", { name: "重试" }));
    expect(
      await screen.findByText("官方教程 · 新手上手指南"),
    ).toBeInTheDocument();
    expect(host.fetchSquareFeed).toHaveBeenCalledTimes(2);
  });

  it("labels the last synced feed as such when offline", async () => {
    writeCachedFeed("recommend", "latest", {
      posts: [post()],
      has_more: false,
    });
    host.fetchSquareFeed.mockRejectedValue(new Error("502"));
    renderInspiration();

    expect(await screen.findByText(zh.staleNotice)).toBeInTheDocument();
    expect(screen.getByText("官方教程 · 新手上手指南")).toBeInTheDocument();
  });

  it("switches sort and topic through the Square, and filters mini-apps and saved bookmarks", async () => {
    const miniAppPost = post({
      id: "m1",
      kind: "mini-app",
      app_kind: "mini-app",
      app_ref: "pomodoro",
      title: "番茄专注钟 · 30 积分复刻",
      topic: "efficiency",
    });
    const tutorialPost = post({
      id: "t1",
      title: "高效笔记流教程",
      topic: "life",
    });
    host.fetchSquareFeed.mockResolvedValue({
      posts: [miniAppPost, tutorialPost],
      has_more: false,
    });
    const user = userEvent.setup();
    renderWithProviders(
      <SquareInspiration
        copy={zh}
        locale="zh-CN"
        query=""
        reloadKey={0}
        savedPosts={[miniAppPost]}
        onOpenPost={vi.fn()}
        onOpenAuthor={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    expect(await screen.findByText("番茄专注钟")).toBeInTheDocument();
    expect(screen.queryByText("番茄专注钟 · 30 积分复刻")).toBeNull();

    await user.click(screen.getByRole("button", { name: "小程序" }));
    expect(screen.getByText("番茄专注钟")).toBeInTheDocument();
    expect(screen.queryByText("高效笔记流教程")).toBeNull();

    await user.click(screen.getByRole("button", { name: /已收藏/ }));
    expect(screen.getByText("番茄专注钟")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "全部类型" }));

    await user.click(screen.getByRole("tab", { name: "热门" }));
    await user.click(screen.getByRole("button", { name: "生活" }));
    await waitFor(() =>
      expect(host.fetchSquareFeed).toHaveBeenLastCalledWith(
        { topic: "life", sort: "hot", q: "", offset: 0, limit: 20 },
        expect.any(AbortSignal),
      ),
    );
    expect(screen.getByText("热门 · 生活")).toBeInTheDocument();
  });

  it("shows local drafts as never published", async () => {
    window.localStorage.setItem(
      "echo.community.published.v1",
      JSON.stringify([{ id: "p.1", title: "我的灵感", createdAt: 5 }]),
    );
    host.fetchSquareFeed.mockResolvedValue({ posts: [], has_more: false });
    renderInspiration();

    expect(await screen.findByText("本机草稿 1")).toBeInTheDocument();
    expect(screen.getByText(zh.drafts.note)).toBeInTheDocument();
  });
});

describe("SquareMarket", () => {
  it("lists desktop-ready skills, localizes categories, shows installed status, and installs directly", async () => {
    host.fetchSquareInstalledStatus.mockResolvedValue({
      skills: ["already-here"],
      plugins: [],
    });
    host.fetchSquareMarket.mockResolvedValue({
      kind: "skill",
      items: [
        marketItem({ category: "Business & Operations" }),
        marketItem({
          id: "skill/already-here",
          slug: "already-here",
          name: "already-here",
          description: "**Markdown** description",
        }),
        marketItem({
          id: "skill/phone",
          name: "phone-only",
          platforms: ["mobile"],
        }),
      ],
    });
    const user = userEvent.setup();
    renderWithProviders(
      <SquareMarket copy={zh} locale="zh-CN" reloadKey={0} />,
      {
        locale: "zh-CN",
      },
    );

    expect(await screen.findByText("pdf")).toBeInTheDocument();
    expect(await screen.findAllByText("商业与运营")).not.toHaveLength(0);
    expect(screen.getByText("Markdown description")).toBeInTheDocument();
    expect(await screen.findByText("已安装")).toBeInTheDocument();
    expect(screen.queryByText("phone-only")).toBeNull();
    expect(screen.queryByRole("button", { name: "排行" })).toBeNull();

    await user.click(screen.getByText("pdf"));
    const installButton = await screen.findByRole("button", {
      name: "一键安装技能",
    });
    await user.click(installButton);
    await waitFor(() =>
      expect(host.installSquareSkill).toHaveBeenCalledWith("pdf"),
    );
    expect(
      await screen.findByRole("button", { name: "在 HUB 中查看技能" }),
    ).toBeInTheDocument();
  });

  it("sorts phone apps on the Square and says how to install them", async () => {
    host.fetchSquareMarket.mockImplementation((kind: string) =>
      Promise.resolve({
        kind,
        items:
          kind === "app"
            ? [
                marketItem({
                  id: "plugin/seed-ledger",
                  name: "极简记账本",
                  category: "Finance",
                  downloads: 61,
                  platforms: ["mobile"],
                }),
              ]
            : [],
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <SquareMarket copy={zh} locale="zh-CN" reloadKey={0} />,
      {
        locale: "zh-CN",
      },
    );

    await user.click(await screen.findByRole("tab", { name: "应用" }));
    expect(await screen.findByText("极简记账本")).toBeInTheDocument();
    expect(screen.getAllByText("财务金融").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "排行" }));
    await waitFor(() =>
      expect(host.fetchSquareMarket).toHaveBeenLastCalledWith(
        "app",
        "downloads",
        expect.any(AbortSignal),
      ),
    );
    await user.click(await screen.findByText("极简记账本"));
    expect(
      await screen.findByText(zh.market.phoneInstallNote),
    ).toBeInTheDocument();
  });

  it("renders colored initial avatars for plugins/apps and hides category scrollbar", async () => {
    host.fetchSquareMarket.mockImplementation((kind: string) =>
      Promise.resolve({
        kind,
        items:
          kind === "plugin"
            ? [
                marketItem({
                  id: "plugin/alpha",
                  slug: "alpha",
                  name: "Alpha Plugin",
                  category: "Tools",
                }),
              ]
            : [],
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(
      <SquareMarket copy={zh} locale="zh-CN" reloadKey={0} />,
      { locale: "zh-CN" },
    );

    await user.click(await screen.findByRole("tab", { name: "插件" }));
    expect(await screen.findByTestId("market-avatar-plugin/alpha")).toHaveTextContent(
      "A",
    );
    expect(screen.getByTestId("square-market-categories")).toHaveClass(
      "no-scrollbar",
    );
  });

  it("shows a load failure with retry", async () => {
    host.fetchSquareMarket.mockRejectedValue(new Error("502"));
    renderWithProviders(
      <SquareMarket copy={zh} locale="zh-CN" reloadKey={0} />,
      {
        locale: "zh-CN",
      },
    );
    expect(await screen.findByText("列表加载失败")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });

  it("renders cached market items immediately and keeps them if refresh fails", async () => {
    window.localStorage.setItem(
      "echo.square.market.v1:skill:latest",
      JSON.stringify({ items: [marketItem({ name: "cached-skill" })] }),
    );
    host.fetchSquareMarket.mockRejectedValue(new Error("504"));
    renderWithProviders(
      <SquareMarket copy={zh} locale="zh-CN" reloadKey={0} />,
      { locale: "zh-CN" },
    );
    expect(screen.getByText("cached-skill")).toBeInTheDocument();
    await waitFor(() => expect(host.fetchSquareMarket).toHaveBeenCalled());
    expect(screen.getByText("cached-skill")).toBeInTheDocument();
    expect(screen.queryByText("列表加载失败")).toBeNull();
  });
});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

describe("SquarePage", () => {
  it("is called 广场, exposes AI Copilot capabilities, and switches between 灵感 and 市场", async () => {
    host.fetchSquareFeed.mockResolvedValue({
      posts: [post()],
      has_more: false,
    });
    host.fetchSquareMarket.mockResolvedValue({ kind: "skill", items: [] });
    installPageAgentBridge();
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <SquarePage />
        <LocationProbe />
      </>,
      { locale: "zh-CN", initialRoute: "/workspace/community" },
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "广场" }),
    ).toBeInTheDocument();
    const tabs = screen.getByRole("tablist", { name: "广场" });
    expect(within(tabs).getByRole("tab", { name: "灵感" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    const capabilityIds = window.__echoPageAgent
      ?.snapshot()
      .capabilities.map((cap) => cap.id);
    expect(capabilityIds).toEqual(
      expect.arrayContaining([
        "square.switchView",
        "square.search",
        "square.filterInspiration",
        "square.openPost",
        "square.toggleBookmark",
        "square.refresh",
      ]),
    );

    await user.click(within(tabs).getByRole("tab", { name: "市场" }));
    expect(screen.getByTestId("location")).toHaveTextContent("?view=market");
    expect(await screen.findByText(zh.market.empty)).toBeInTheDocument();
  });

  it("opens a post with Markdown body, AI replicate CTA, and comments", async () => {
    const openAssistant = vi.fn();
    const miniApp = post({
      id: "m1",
      kind: "mini-app",
      app_kind: "mini-app",
      app_ref: "pomodoro",
      title: "番茄专注钟 · 30 积分复刻",
      content: "**25分钟工作** + 5分钟休息",
    });
    const tutorial = post({ comments_count: 1 });
    host.fetchSquareFeed.mockResolvedValue({
      posts: [tutorial, miniApp],
      has_more: false,
    });
    host.fetchSquareComments.mockResolvedValue({
      comments: [
        {
          id: "c1",
          author: "小满",
          author_id: "u1",
          content: "收藏了",
          parent_id: "",
          created_at: Date.now(),
        },
      ],
      has_more: false,
    });
    const user = userEvent.setup();
    renderWithProviders(
      <WorkbenchShellContext.Provider
        value={{ openWebDialog: vi.fn(), openAssistant, assistantOpen: false }}
      >
        <SquarePage />
      </WorkbenchShellContext.Provider>,
      {
        locale: "zh-CN",
        initialRoute: "/workspace/community",
      },
    );

    await user.click(await screen.findByText("官方教程 · 新手上手指南"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("帖子详情")).toBeInTheDocument();
    expect(
      await within(dialog).findByTestId("square-markdown"),
    ).toBeInTheDocument();
    expect(await within(dialog).findByText("收藏了")).toBeInTheDocument();
    expect(within(dialog).getByText(zh.detail.accountNote)).toBeInTheDocument();
    expect(host.fetchSquareComments).toHaveBeenCalledWith(
      "p1",
      expect.any(AbortSignal),
    );

    await user.click(
      within(dialog).getByRole("button", { name: "交给 AI 助手拆解实战" }),
    );
    expect(openAssistant).toHaveBeenCalledTimes(1);
    expect(openAssistant.mock.calls[0]?.[0]).toContain("官方教程 · 新手上手指南");
  });

  it("passes mini-app fork prompt to Workbench AI Copilot", async () => {
    const openAssistant = vi.fn();
    const miniApp = post({
      id: "m1",
      kind: "mini-app",
      app_kind: "mini-app",
      app_ref: "pomodoro",
      title: "番茄专注钟 · 30 积分复刻",
      content: "专注计时小工具",
    });
    const user = userEvent.setup();
    renderWithProviders(
      <SquarePostDetail
        post={miniApp}
        copy={zh}
        locale="zh-CN"
        onClose={vi.fn()}
        onOpenAuthor={vi.fn()}
        onAskAssistant={openAssistant}
      />,
      { locale: "zh-CN" },
    );

    await user.click(
      screen.getByRole("button", { name: "让 AI 复刻为桌面应用" }),
    );
    expect(openAssistant).toHaveBeenCalledTimes(1);
    expect(openAssistant.mock.calls[0]?.[0]).toContain("番茄专注钟");
  });

  it("surfaces matching Market skills when searching Inspiration", async () => {
    host.fetchSquareFeed.mockResolvedValue({
      posts: [],
      has_more: false,
    });
    host.fetchSquareMarket.mockImplementation((kind: string) =>
      Promise.resolve({
        kind,
        items:
          kind === "skill"
            ? [
                marketItem({
                  id: "skill/pomodoro",
                  slug: "pomodoro",
                  name: "番茄钟效率技能",
                  description: "专注计时",
                }),
              ]
            : [],
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<SquarePage />, {
      locale: "zh-CN",
      initialRoute: "/workspace/community",
    });

    const input = await screen.findByRole("searchbox");
    await act(async () => {
      await user.type(input, "番茄{enter}");
    });
    expect(
      await screen.findByText("市场同步匹配（1）"),
    ).toBeInTheDocument();
    expect(screen.getByText("番茄钟效率技能")).toBeInTheDocument();
  });
});
