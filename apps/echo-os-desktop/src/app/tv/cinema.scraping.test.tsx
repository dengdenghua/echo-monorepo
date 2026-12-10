import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  aggregateCinemaItems,
  buildCinemaPlayback,
  type CinemaCatalog,
} from "@/core/tv/cinema";
import { renderWithProviders } from "@/test/harness";
import { TVCinemaSourcesHub } from "./cinema-sources-hub";
import { TVCinemaView } from "./cinema-view";
import { TVPlayer } from "./player";
import { defaultCinemaTvRequest, makeCatalog } from "./cinema.test-helpers";

const mocks = vi.hoisted(() => ({
  tvRequest: vi.fn(),
  listNASSources: vi.fn(async () => []),
  listNASDirectory: vi.fn(async (_path: string) => [] as Array<{ name: string; path: string }>),
}));

vi.mock("@/core/tv/api", () => ({
  tvRequest: mocks.tvRequest,
}));

vi.mock("@/core/storage/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/storage/api")>()),
  listNASSources: mocks.listNASSources,
  listNASDirectory: mocks.listNASDirectory,
}));

beforeEach(() => {
  mocks.tvRequest.mockReset();
  mocks.tvRequest.mockImplementation(defaultCinemaTvRequest);
  mocks.listNASSources.mockReset();
  mocks.listNASSources.mockResolvedValue([]);
  mocks.listNASDirectory.mockReset();
  mocks.listNASDirectory.mockResolvedValue([]);
});

describe("Echo TV Cinema · Scraping & Aggregation", () => {
  it("shows live auto-scrape progress, triggers toolbar scrape, and opens visual poster re-match without TMDB key", async () => {
    mocks.tvRequest.mockImplementation(async (path: string, method = "GET") => {
      if (path === "/api/appliance/cinema/scrape" && method === "POST") {
        return {
          ok: true,
          scraped: 2,
          skipped: 0,
          failed: 0,
          scraper: {
            enabled: true,
            auto_scrape: true,
            language: "zh-CN",
            image_base: "https://image.tmdb.org/t/p",
            has_tmdb_api_key: false,
            tmdb_api_key_masked: "",
          },
        };
      }
      if (path.startsWith("/api/appliance/cinema/scrape/search")) {
        return {
          candidates: [
            {
              provider: "cinemeta+bangumi",
              title: "流浪地球",
              original_title: "The Wandering Earth",
              year: 2019,
              rating: 7.9,
              overview: "人类开启流浪地球计划。",
              genres: ["科幻"],
              directors: ["郭帆"],
              cast: [],
              poster_path: "https://images.metahub.space/poster/medium/tt7605074/img",
              backdrop_path: "https://images.metahub.space/background/medium/tt7605074/img",
              poster_url: "/api/appliance/cinema/art-proxy?url=test",
              backdrop_url: "/api/appliance/cinema/art-proxy?url=testbg",
            },
          ],
        };
      }
      if (path === "/api/appliance/cinema/scrape/apply" && method === "POST") {
        return { ok: true, item_id: "movie-dune" };
      }
      return {};
    });

    const baseCatalog: CinemaCatalog = {
      ...makeCatalog(),
      scrape_status: {
        running: true,
        total: 4,
        processed: 2,
        scraped: 2,
        failed: 0,
        current_title: "沙丘2",
      },
    };
    const onCatalogRefresh = vi.fn();
    renderWithProviders(
      <TVCinemaView
        catalog={baseCatalog}
        loading={false}
        error={null}
        query=""
        onQueryChange={vi.fn()}
        filter="all"
        onFilterChange={vi.fn()}
        onPlay={vi.fn()}
        onOpenSettings={vi.fn()}
        onAskEcho={vi.fn()}
        onCatalogRefresh={onCatalogRefresh}
      />,
    );

    // Live auto-scrape status bar visible while background scrape runs
    expect(screen.getByText(/正在后台自动刮削海报 \(2\/4\) · 当前：《沙丘2》/)).toBeInTheDocument();

    // Toolbar scrape button triggers full scrape
    fireEvent.click(screen.getByRole("button", { name: "自动刮削海报" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/scrape",
        "POST",
        { force: false },
      );
    });

    // Visual poster re-match works cleanly even with tmdbConfigured=false
    fireEvent.click(screen.getByRole("button", { name: "详情与选集" }));
    fireEvent.click(screen.getByRole("button", { name: "重新匹配海报" }));
    const matchPanel = await screen.findByRole("region", { name: "重新匹配海报与元数据" });
    const candBtn = await within(matchPanel).findByRole("button", { name: /流浪地球/ });
    fireEvent.click(candBtn);
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/scrape/apply",
        "POST",
        expect.objectContaining({
          item_id: "movie-dune",
          poster_path: "https://images.metahub.space/poster/medium/tt7605074/img",
        }),
      );
    });
  });

  it("provides TMDB personal API key quick-apply links, guide, key tester, and detail shortcut", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    mocks.tvRequest.mockImplementation(async (path: string, method = "GET") => {
      if (path === "/api/appliance/cinema/plugins") {
        return {
          plugins: [
            {
              id: "tmdb_scraper",
              name: "TMDB 高清电影与中文刮削",
              category: "scraper",
              source_kind: "plugin",
              summary: "可选增强 · 个人免费注册 TMDB 即可申请 Key",
              zero_config: false,
              default_enabled: false,
              supports_quick_connect: false,
              preset_url: "",
              preset_base_path: "/",
              default_ports: [],
              preset_urls: [],
              enabled: false,
              connected_count: 0,
            },
          ],
        };
      }
      if (path === "/api/appliance/cinema/discover") {
        return { servers: [], folders: [], scanned_at: "" };
      }
      if (path === "/api/appliance/cinema/sources") {
        return { sources: [] };
      }
      if (path === "/api/appliance/cinema/scraper" && method === "GET") {
        return {
          scraper: {
            enabled: true,
            auto_scrape: true,
            language: "zh-CN",
            image_base: "https://image.tmdb.org/t/p",
            has_tmdb_api_key: false,
            tmdb_api_key_masked: "",
          },
          ffmpeg_available: false,
        };
      }
      if (path === "/api/appliance/cinema/scraper/test-tmdb" && method === "POST") {
        return {
          ok: true,
          auth_mode: "bearer",
          message: "TMDB v4 读访问令牌 (Bearer) 验证通过，可用作高清中文海报刮削源",
        };
      }
      if (path.startsWith("/api/appliance/cinema/scrape/search")) {
        return { candidates: [] };
      }
      return {};
    });

    try {
      const { unmount } = renderWithProviders(<TVCinemaSourcesHub />);
      const tmdbCard = (await screen.findByText("TMDB 高清电影与中文刮削")).closest(
        ".tv-plugin-card",
      ) as HTMLElement;

      fireEvent.click(within(tmdbCard).getByRole("button", { name: "申请个人 Key" }));
      expect(openSpy).toHaveBeenCalledWith(
        "https://www.themoviedb.org/settings/api",
        "_blank",
        "noopener,noreferrer",
      );

      fireEvent.click(within(tmdbCard).getByRole("button", { name: "填写 Key" }));
      const guide = screen.getByRole("region", { name: "TMDB 个人 Key 申请与配置指南" });
      expect(guide).toHaveTextContent("Developer");

      fireEvent.click(within(guide).getByRole("button", { name: "注册免费 TMDB 账号" }));
      expect(openSpy).toHaveBeenCalledWith(
        "https://www.themoviedb.org/signup",
        "_blank",
        "noopener,noreferrer",
      );

      fireEvent.change(within(guide).getByLabelText("TMDB API Key"), {
        target: { value: "eyJhbGciOiJIUzI1NiJ9.payload.sig" },
      });
      fireEvent.click(within(guide).getByRole("button", { name: "测试 Key 有效性" }));

      await waitFor(() => {
        expect(mocks.tvRequest).toHaveBeenCalledWith(
          "/api/appliance/cinema/scraper/test-tmdb",
          "POST",
          { tmdb_api_key: "eyJhbGciOiJIUzI1NiJ9.payload.sig" },
        );
      });
      expect(await within(guide).findByText(/v4 读访问令牌.*验证通过/)).toBeInTheDocument();
      unmount();

      // Detail modal shortcut opens Sources Hub directly with TMDB quick-apply expanded
      const baseCatalog = makeCatalog();
      renderWithProviders(
        <TVCinemaView
          catalog={{
            ...baseCatalog,
            stats: { ...baseCatalog.stats, tmdb_configured: false },
          }}
          loading={false}
          error={null}
          query=""
          onQueryChange={vi.fn()}
          filter="all"
          onFilterChange={vi.fn()}
          onPlay={vi.fn()}
          onOpenSettings={vi.fn()}
          onAskEcho={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "详情与选集" }));
      fireEvent.click(screen.getByRole("button", { name: "重新匹配海报" }));
      fireEvent.click(await screen.findByRole("button", { name: /免费申请 \/ 配置 TMDB Key/ }));

      expect(await screen.findByRole("dialog", { name: "影视来源插件中心" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "TMDB 个人 Key 申请与配置指南" })).toBeInTheDocument();
    } finally {
      openSpy.mockRestore();
    }
  });

  it("supports cross-source aggregation, Hero carousel, sort/genre filters, favorite/watched state, hub tabs, clipboard paste, and player drawer/aspect/sub-size", async () => {
    mocks.tvRequest.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
      if (path === "/api/appliance/cinema/item-state" && method === "POST") {
        const b = (body ?? {}) as { item_id: string; favorite?: boolean; watched?: boolean };
        return {
          ok: true,
          item_id: b.item_id,
          is_favorite: b.favorite ?? false,
          completed: b.watched ?? false,
        };
      }
      if (path === "/api/appliance/cinema/plugins") {
        return { plugins: [] };
      }
      if (path === "/api/appliance/cinema/discover") {
        return { servers: [], folders: [], scanned_at: "" };
      }
      if (path === "/api/appliance/cinema/sources") {
        return { sources: [] };
      }
      if (path === "/api/appliance/cinema/scraper") {
        return {
          scraper: {
            enabled: true,
            auto_scrape: true,
            language: "zh-CN",
            image_base: "https://image.tmdb.org/t/p",
            has_tmdb_api_key: false,
            tmdb_api_key_masked: "",
          },
          ffmpeg_available: false,
        };
      }
      return {};
    });

    const base = makeCatalog();
    const dupA = {
      ...base.items[0]!,
      id: "plugin:open_cinema:sintel",
      imdb_id: "tt1727587",
      source_id: "open_cinema",
      source_kind: "plugin" as const,
      source_name: "开源影院",
      title: "辛特尔 · 寻龙记",
      original_title: "Sintel",
      year: 2010,
      rating: 8.4,
      genres: ["奇幻", "动画"],
      directors: ["Colin Levy"],
      cast: [{ name: "Halina Reijn", role: "Sintel" }],
      stream_url: "/api/appliance/cinema/open-stream/sintel",
    };
    const dupB = {
      ...dupA,
      id: "stremio:demo:movie:tt1727587",
      remote_item_id: "movie:tt1727587",
      source_id: "src_stremio",
      source_kind: "stremio" as const,
      source_name: "Stremio 官方插件",
      stream_url: null,
    };
    const liveItem = {
      ...base.items[0]!,
      id: "iptv:cctv1",
      source_id: "src_iptv",
      source_kind: "iptv" as const,
      source_name: "示例直播",
      is_live: true,
      title: "CCTV-1 综合 4K",
      genres: [],
    };
    const multiCatalog: CinemaCatalog = {
      ...base,
      items: [dupA, dupB, ...base.items, liveItem],
    };

    // Unit check: cross-source aggregation collapses Sintel into 1 entry with 2 versions
    const aggregated = aggregateCinemaItems([dupA, dupB, liveItem]);
    expect(aggregated.length).toBe(2);
    expect(aggregated[0]!.versions.length).toBe(2);

    const onQueryChange = vi.fn();
    const onFilterChange = vi.fn();
    renderWithProviders(
      <TVCinemaView
        catalog={multiCatalog}
        loading={false}
        error={null}
        query=""
        onQueryChange={onQueryChange}
        filter="all"
        onFilterChange={onFilterChange}
        onPlay={vi.fn()}
        onOpenSettings={vi.fn()}
        onAskEcho={vi.fn()}
      />,
    );

    // Left Liquid-Glass Sidebar navigation holds search, filters, genres & tools
    const sidebar = screen.getByRole("complementary", { name: "影视库导航" });
    expect(within(sidebar).getByRole("textbox", { name: "搜索影视库" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("group", { name: "影视库筛选" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("group", { name: "类型筛选" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: "添加插件来源" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: "自动刮削海报" })).toBeInTheDocument();

    // Collapsing & reopening sidebar cleanly toggles stage layout
    fireEvent.click(within(sidebar).getByRole("button", { name: "收起侧边栏" }));
    expect(screen.queryByRole("complementary", { name: "影视库导航" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "展开侧边栏" }));
    expect(screen.getByRole("complementary", { name: "影视库导航" })).toBeInTheDocument();

    // Poster wall renders ABOVE live IPTV rail and holds sort pills cleanly
    const liveSection = screen.getByLabelText("电视直播与 IPTV 频道");
    const posterSection = screen
      .getByRole("heading", { name: "全部影片海报墙" })
      .closest("section") as HTMLElement;
    expect(
      posterSection.compareDocumentPosition(liveSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("多源 2")).toBeInTheDocument();

    // Hero carousel rotates to next recommendation
    const nextHeroBtn = screen.getByRole("button", { name: "下一部推荐" });
    fireEvent.click(nextHeroBtn);
    expect(screen.getByLabelText("影院推荐焦聚")).toBeInTheDocument();

    // Sort pill inside Poster Wall header changes sort state cleanly
    const highScoreBtn = within(posterSection).getByRole("button", { name: "高分" });
    fireEvent.click(highScoreBtn);
    expect(highScoreBtn).toHaveAttribute("aria-pressed", "true");

    // Open aggregated Sintel modal -> verify version switcher, cast chip & favorite/watched persistence
    fireEvent.click(screen.getByRole("button", { name: /辛特尔 · 寻龙记/ }));
    const dialog = screen.getByRole("dialog", { name: "辛特尔 · 寻龙记" });
    const verGroup = within(dialog).getByRole("group", { name: "切换片源版本" });
    expect(within(verGroup).getByRole("button", { name: /开源影院/ })).toBeInTheDocument();
    expect(within(verGroup).getByRole("button", { name: /Stremio/ })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("主演阵容")).toHaveTextContent("Halina Reijn");

    fireEvent.click(within(dialog).getByRole("button", { name: "收藏" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/item-state",
        "POST",
        { item_id: "plugin:open_cinema:sintel", favorite: true },
      );
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "标记已看" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/item-state",
        "POST",
        { item_id: "plugin:open_cinema:sintel", watched: true },
      );
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭详情" }));

    // Hub Tabs + Clipboard Paste
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { readText: vi.fn().mockResolvedValue("Bearer eyJpYXQiOjF9.abc.def") },
    });
    try {
      const { unmount: unmountHub } = renderWithProviders(<TVCinemaSourcesHub />);
      fireEvent.click(screen.getByRole("tab", { name: "刮削与 TMDB" }));
      fireEvent.click(screen.getByRole("button", { name: "配置 TMDB 高清刮削 Key（可选）" }));
      fireEvent.click(screen.getByRole("button", { name: "从剪贴板粘贴" }));
      await waitFor(() => {
        expect((screen.getByLabelText("TMDB API Key") as HTMLInputElement).value).toBe(
          "eyJpYXQiOjF9.abc.def",
        );
      });
      unmountHub();
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: origClipboard,
      });
    }

    // TVPlayer aspect ratio, subtitle size & in-player episode drawer
    const seriesPlayback = buildCinemaPlayback(base.items[1]!)!;
    expect(seriesPlayback.episodes?.length).toBeGreaterThan(1);
    const onSelectMedia = vi.fn();
    renderWithProviders(
      <TVPlayer
        media={{
          ...seriesPlayback,
          subtitles: [
            { id: "sub1", lang: "zh", label: "中文", format: "vtt", url: "/s.vtt" },
          ],
        }}
        actor="user1"
        onClose={vi.fn()}
        onSelectMedia={onSelectMedia}
        onAgent={vi.fn()}
        covered={false}
      />,
    );

    const aspectBtn = screen.getByRole("button", { name: "画面比例" });
    expect(aspectBtn).toHaveTextContent("适应");
    fireEvent.click(aspectBtn);
    expect(aspectBtn).toHaveTextContent("铺满");

    const subSizeBtn = screen.getByRole("button", { name: "字幕字号" });
    expect(subSizeBtn).toHaveTextContent("字号 中");
    fireEvent.click(subSizeBtn);
    expect(subSizeBtn).toHaveTextContent("字号 大");

    fireEvent.click(screen.getByRole("button", { name: "选集" }));
    const drawer = screen.getByRole("region", { name: "播放选集列表" });
    fireEvent.click(within(drawer).getByRole("button", { name: /S02E01/ }));
    expect(onSelectMedia).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ep-s2e1" }),
    );
  });
});
