import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildUnifiedCinemaCatalog,
  parseClientMediaName,
  type CinemaCatalog,
} from "@/core/tv/cinema";
import { renderWithProviders } from "@/test/harness";
import { TVCinemaView } from "./cinema-view";
import { TVLibrarySettings } from "./library-settings";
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

describe("Echo TV Cinema", () => {
  it("parses plain filenames verbatim and groups structured episodes/movies", () => {
    const plain = parseClientMediaName("旅行记录.mp4");
    expect(plain.structured).toBe(false);
    expect(plain.title).toBe("旅行记录.mp4");

    const dune = parseClientMediaName(
      "Movies/Dune.Part.Two.2024.2160p.WEB-DL.DoVi.HDR.HEVC.Atmos.mkv",
    );
    expect(dune.structured).toBe(true);
    expect(dune.title).toBe("Dune Part Two");
    expect(dune.year).toBe(2024);
    expect(dune.badges).toEqual(
      expect.arrayContaining(["4K", "Dolby Vision", "HDR", "HEVC", "Atmos"]),
    );

    const catalog = buildUnifiedCinemaCatalog(
      {
        items: [
          {
            asset_id: "a1",
            name: "Severance.S01E01.1080p.mkv",
            path: "Series/Severance.S01E01.1080p.mkv",
            extension: ".mkv",
            size_bytes: 100,
            mtime: 1,
          },
          {
            asset_id: "a2",
            name: "Severance.S02E01.1080p.mkv",
            path: "Series/Severance.S02E01.1080p.mkv",
            extension: ".mkv",
            size_bytes: 100,
            mtime: 2,
          },
          {
            asset_id: "a3",
            name: "影片 100.mp4",
            path: "影片 100.mp4",
            extension: ".mp4",
            size_bytes: 100,
            mtime: 3,
          },
        ],
        partial: false,
      },
      [
        {
          id: "a2",
          title: "Severance S02E01",
          position: 420,
          duration: 3000,
          updatedAt: 200,
        },
      ],
      null,
    );

    const titles = catalog.items.map((it) => it.title);
    expect(titles).toContain("影片 100.mp4");
    const series = catalog.items.find((it) => it.media_type === "series");
    expect(series?.title).toBe("Severance");
    expect(series?.episode_count).toBe(2);
    expect(series?.active_episode?.code).toBe("S02E01");
    expect(catalog.continue_watching[0]?.id).toBe(series?.id);
  });

  it("renders Poster Wall hero, detail season/episode picker, and Echo prompt", () => {
    const base = makeCatalog();
    base.continue_watching = [base.items[0]!];
    const onPlay = vi.fn();
    const onAskEcho = vi.fn();

    renderWithProviders(
      <TVCinemaView
        catalog={base}
        loading={false}
        error={null}
        query=""
        onQueryChange={vi.fn()}
        filter="all"
        onFilterChange={vi.fn()}
        onPlay={onPlay}
        onOpenSettings={vi.fn()}
        onAskEcho={onAskEcho}
      />,
    );

    expect(screen.getByLabelText("影院推荐焦聚")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Emby \/ Jellyfin/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /WebDAV \/ 网盘/i })).toBeInTheDocument();

    // Open series detail modal
    fireEvent.click(screen.getByRole("button", { name: /人生切割术/ }));
    const dialog = screen.getByRole("dialog", { name: "人生切割术" });
    expect(within(dialog).getByRole("button", { name: "第 2 季" })).toBeInTheDocument();

    // Switch season to Season 2 and start Episode 1
    fireEvent.click(within(dialog).getByRole("button", { name: "第 2 季" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Hello, Ms\. Cobel/i }));
    expect(onPlay).toHaveBeenCalledWith(
      expect.objectContaining({ id: "series-severance" }),
      expect.objectContaining({ code: "S02E01" }),
    );

    // Re-open detail modal and trigger spoiler-free Echo Agent prompt
    fireEvent.click(screen.getByRole("button", { name: /人生切割术/ }));
    const dialogAgain = screen.getByRole("dialog", { name: "人生切割术" });
    fireEvent.click(within(dialogAgain).getByRole("button", { name: /问问 Echo/i }));
    expect(onAskEcho).toHaveBeenCalledWith(expect.stringContaining("人生切割术"));
  });

  it("supports subtitles cycling, transcode fallback, next episode auto-play, and contextual Echo in TVPlayer", () => {
    const onSelectMedia = vi.fn();
    const onAgent = vi.fn();
    const nextEp = {
      id: "ep2",
      title: "人生切割术 · S01E02",
      url: "https://example.com/ep2.mp4",
    };

    const { container } = renderWithProviders(
      <TVPlayer
        media={{
          id: "ep1",
          title: "人生切割术 · S01E01",
          url: "https://example.com/ep1.mkv",
          fallbackStreamUrl: "https://example.com/transcode?path=ep1.mkv",
          subtitles: [
            { id: "s1", lang: "zh-Hans", label: "简体中文", format: "vtt", url: "/sub/zh.vtt" },
            { id: "s2", lang: "en", label: "English", format: "vtt", url: "/sub/en.vtt" },
          ],
          nextEpisode: nextEp,
          agentPrompt: "介绍第一集设定但不要剧透",
        }}
        actor="local:admin"
        onClose={vi.fn()}
        onSelectMedia={onSelectMedia}
        onAgent={onAgent}
        covered={false}
      />,
    );

    const video = container.querySelector("video")!;
    expect(container.querySelectorAll("track").length).toBe(2);

    // Cycle subtitles
    const subBtn = screen.getByRole("button", { name: "切换字幕" });
    expect(subBtn).toHaveTextContent("简体中文");
    fireEvent.click(subBtn);
    expect(subBtn).toHaveTextContent("English");
    fireEvent.click(subBtn);
    expect(subBtn).toHaveTextContent("字幕关");

    // Next episode button
    fireEvent.click(screen.getByRole("button", { name: "下一集" }));
    expect(onSelectMedia).toHaveBeenCalledWith(nextEp);

    // Contextual Echo Agent
    fireEvent.click(screen.getByRole("button", { name: "Echo Agent" }));
    expect(onAgent).toHaveBeenCalledWith("介绍第一集设定但不要剧透");

    // Ended countdown overlay
    fireEvent.ended(video);
    expect(screen.getByText(/秒后自动连播/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消连播" }));
    expect(screen.queryByText(/秒后自动连播/)).not.toBeInTheDocument();

    // Error -> Compatible transcode fallback
    fireEvent.error(video);
    const transcodeBtn = screen.getByRole("button", { name: /兼容转码/i });
    fireEvent.click(transcodeBtn);
    expect(video.src).toContain("/transcode");
  });

  it("opens zero-typing plugin hub from TVCinemaView and supports auto-discovery, presets, Quick Connect, and optional TMDB in TVLibrarySettings", async () => {
    const base = makeCatalog();
    renderWithProviders(
      <TVCinemaView
        catalog={base}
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

    fireEvent.click(screen.getByRole("button", { name: "添加插件来源" }));
    expect(screen.getByRole("dialog", { name: "影视来源插件中心" })).toBeInTheDocument();
    expect(await screen.findByText("客厅 Jellyfin")).toBeInTheDocument();

    // No raw inputs cluttered by default
    expect(screen.queryByLabelText("服务器地址")).toBeNull();

    // One-click zero-config open cinema plugin
    fireEvent.click(screen.getByRole("button", { name: "一键启用" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/plugins/open_cinema/toggle",
        "POST",
        { enabled: true },
      );
    });

    // Preset cloud source (Aliyun Pan) connects cleanly without typing URL
    const aliyunCard = screen.getByText("阿里云盘（Alist WebDAV）").closest(".tv-plugin-card") as HTMLElement;
    fireEvent.click(within(aliyunCard).getByRole("button", { name: "选择接入" }));
    const aliyunPanel = screen.getByRole("region", { name: "快捷接入 阿里云盘（Alist WebDAV）" });
    expect(within(aliyunPanel).getByText(/挂载目录：\/dav\/阿里云盘/)).toBeInTheDocument();
    expect(screen.queryByLabelText("服务器地址")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "一键连接并启用" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/plugins/aliyun_pan/toggle",
        "POST",
        expect.objectContaining({
          enabled: true,
          url: "http://127.0.0.1:5244",
          base_path: "/dav/阿里云盘",
        }),
      );
    });

    // Category filter tabs for Streaming + Open Protocols stay zero-input
    const hubDialog = screen.getByRole("dialog", { name: "影视来源插件中心" });
    expect(hubDialog.querySelectorAll("input, textarea, select").length).toBe(0);
    fireEvent.click(within(hubDialog).getByRole("button", { name: "正版流媒体" }));
    expect(within(hubDialog).getByText("爱奇艺")).toBeInTheDocument();
    fireEvent.click(within(hubDialog).getByRole("button", { name: "开放协议源" }));
    const iptvCard = within(hubDialog).getByText("IPTV / M3U8 直播与点播源").closest(".tv-plugin-card") as HTMLElement;
    fireEvent.click(within(iptvCard).getByRole("button", { name: "选择接入" }));
    expect(within(hubDialog).getByRole("button", { name: "本机示范直播列表" })).toBeInTheDocument();
    expect(hubDialog.querySelectorAll("input, textarea, select").length).toBe(0);
    fireEvent.click(within(hubDialog).getByRole("button", { name: "全部插件" }));

    // Quick Connect 6-digit code code flow on discovered Jellyfin
    fireEvent.click(screen.getByRole("button", { name: /6 位码配对/ }));
    expect(await screen.findByLabelText("电视配对码")).toHaveTextContent("849201");
    fireEvent.click(screen.getByRole("button", { name: "关闭插件来源中心" }));

    // TVLibrarySettings embeds CinemaSourcesHub with optional advanced & TMDB sections
    renderWithProviders(<TVLibrarySettings />);
    expect(await screen.findByText("局域网与本机发现")).toBeInTheDocument();
    expect(await screen.findByText("客厅 Emby")).toBeInTheDocument();

    // Expand advanced manual form only when explicitly requested
    const jfCard = screen.getByText("Jellyfin 媒体库").closest(".tv-plugin-card") as HTMLElement;
    fireEvent.click(within(jfCard).getByRole("button", { name: "选择接入" }));
    fireEvent.click(screen.getByRole("button", { name: "手动填写地址与账号（高级）" }));
    fireEvent.change(screen.getByLabelText("来源名称"), {
      target: { value: "客厅 Alist" },
    });
    fireEvent.change(screen.getByLabelText("服务器地址"), {
      target: { value: "http://192.168.1.99:5244" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存并启用来源" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/sources",
        "POST",
        expect.objectContaining({
          name: "客厅 Alist",
          url: "http://192.168.1.99:5244",
        }),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "配置 TMDB 高清刮削 Key（可选）" }));
    fireEvent.change(screen.getByLabelText("TMDB API Key"), {
      target: { value: "tmdb-demo-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存 TMDB 设置" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/scraper",
        "POST",
        expect.objectContaining({ tmdb_api_key: "tmdb-demo-key" }),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "立即刮削全库海报" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/scrape",
        "POST",
        { force: false },
      );
    });
  });

  it("supports official streaming channels, cross-platform search theater, watchlist, IPTV live mode, and Stremio streams", async () => {
    const channels = [
      {
        id: "iqiyi",
        name: "爱奇艺",
        summary: "正版 4K 剧场",
        home_url: "https://www.iqiyi.com/",
        search_url_template: "https://so.iqiyi.com/so/q_{query}",
        accent: "#00be06",
        badge: "正版 4K",
        art_url: "/api/appliance/cinema/channel-art/iqiyi",
        native_app_hints: ["iqiyi"],
        quick_links: [{ label: "电影", url: "https://www.iqiyi.com/dianying/" }],
      },
      {
        id: "tencent_video",
        name: "腾讯视频",
        summary: "杜比视界同步追剧",
        home_url: "https://v.qq.com/",
        search_url_template: "https://v.qq.com/x/search/?q={query}",
        accent: "#ff6a00",
        badge: "杜比视界",
        art_url: "/api/appliance/cinema/channel-art/tencent_video",
        native_app_hints: ["qqlive"],
        quick_links: [{ label: "电视剧", url: "https://v.qq.com/channel/tv" }],
      },
    ];

    mocks.tvRequest.mockImplementation(async (path: string, method = "GET") => {
      if (path === "/api/appliance/cinema/watchlist" && method === "POST") {
        return {
          ok: true,
          item: {
            id: "wl_new",
            title: "庆余年",
            channel_id: "iqiyi",
            channel_name: "爱奇艺",
            url: "https://so.iqiyi.com/so/q_%E5%BA%86%E4%BD%99%E5%B9%B4",
          },
          watchlist: [],
        };
      }
      if (path.startsWith("/api/appliance/cinema/stremio/streams/")) {
        return {
          streams: [
            {
              name: "ECHO 4K 流",
              title: "开源直连",
              url: "https://media.example.test/stremio-movie.mp4",
              is_hls: false,
            },
          ],
        };
      }
      return {};
    });

    const catalogWithStreaming: CinemaCatalog = {
      ...makeCatalog(),
      items: [
        {
          id: "stremio:s1:movie:echo:sintel",
          remote_item_id: "movie:echo:sintel",
          source_id: "s1",
          source_kind: "stremio",
          source_name: "Stremio 示例",
          media_type: "movie",
          structured: true,
          title: "Stremio 开放测试片",
          genres: ["科幻"],
          directors: [],
          cast: [],
          badges: ["Stremio 插件"],
          stream_url: null,
          subtitles: [],
          duration_seconds: 0,
          resume_seconds: 0,
          episode_count: 1,
          episodes: [],
        },
        {
          id: "iptv:i1:1",
          source_id: "i1",
          source_kind: "iptv",
          source_name: "IPTV 订阅",
          media_type: "movie",
          is_live: true,
          structured: true,
          title: "央视综合 4K 直播",
          genres: ["直播"],
          directors: [],
          cast: [],
          badges: ["直播", "4K"],
          stream_url: "/api/appliance/cinema/proxy/iptv/i1?url=https%3A%2F%2Flive.test%2F1.m3u8",
          subtitles: [],
          duration_seconds: 0,
          resume_seconds: 0,
          episode_count: 1,
          episodes: [],
        },
      ],
      channels,
      watchlist: [
        {
          id: "wl_1",
          title: "繁花",
          channel_id: "tencent_video",
          channel_name: "腾讯视频",
          url: "https://v.qq.com/x/search/?q=%E7%B9%81%E8%8A%B1",
          note: "杜比视界",
        },
      ],
    };

    const onPlay = vi.fn();
    const onRefresh = vi.fn();
    const { rerender } = renderWithProviders(
      <TVCinemaView
        catalog={catalogWithStreaming}
        loading={false}
        error={null}
        query=""
        onQueryChange={vi.fn()}
        filter="all"
        onFilterChange={vi.fn()}
        onPlay={onPlay}
        onOpenSettings={vi.fn()}
        onAskEcho={vi.fn()}
        onCatalogRefresh={onRefresh}
      />,
    );

    // Official channel rail + Watchlist visible
    expect(screen.getByText("正版流媒体频道")).toBeInTheDocument();
    expect(screen.getByText("正版平台追剧单")).toBeInTheDocument();
    expect(screen.getByText("繁花")).toBeInTheDocument();

    // Open streaming theater from channel card and bookmark
    fireEvent.click(screen.getByRole("button", { name: /爱奇艺/ }));
    const theater = await screen.findByRole("dialog", { name: "爱奇艺 大屏剧场" });
    expect(within(theater).getByRole("button", { name: /在新标签页打开 爱奇艺/ })).toBeInTheDocument();
    fireEvent.click(within(theater).getByRole("button", { name: /收藏到追剧单/ }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/watchlist",
        "POST",
        expect.objectContaining({ channel_id: "iqiyi" }),
      );
    });
    fireEvent.click(within(theater).getByRole("button", { name: /返回影视库/ }));

    // Delete watchlist item
    fireEvent.click(screen.getByRole("button", { name: "移除追剧 繁花" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/watchlist/wl_1",
        "DELETE",
      );
    });

    // Cross-platform search bar appears when searching
    rerender(
      <TVCinemaView
        catalog={catalogWithStreaming}
        loading={false}
        error={null}
        query="庆余年"
        onQueryChange={vi.fn()}
        filter="all"
        onFilterChange={vi.fn()}
        onPlay={onPlay}
        onOpenSettings={vi.fn()}
        onAskEcho={vi.fn()}
      />,
    );
    expect(screen.getByText("全网正版平台直达搜片（庆余年）")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /在腾讯视频搜「庆余年」/ })).toBeInTheDocument();

    // Stremio detail loads streams lazily & plays selected stream
    rerender(
      <TVCinemaView
        catalog={catalogWithStreaming}
        loading={false}
        error={null}
        query=""
        onQueryChange={vi.fn()}
        filter="all"
        onFilterChange={vi.fn()}
        onPlay={onPlay}
        onOpenSettings={vi.fn()}
        onAskEcho={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Stremio 开放测试片/ }));
    const stremioBtn = await screen.findByRole("button", { name: /ECHO 4K 流/ });
    fireEvent.click(stremioBtn);
    expect(onPlay).toHaveBeenCalledWith(
      expect.objectContaining({ stream_url: "https://media.example.test/stremio-movie.mp4" }),
      null,
    );

    // IPTV Live mode hides progress scrubber & shows 直播 LIVE pill in TVPlayer
    renderWithProviders(
      <TVPlayer
        media={{
          id: "iptv:i1:1",
          title: "央视综合 4K 直播",
          url: "http://localhost/live.mp4",
          isLive: true,
        }}
        actor="user1"
        onClose={vi.fn()}
        onAgent={vi.fn()}
        covered={false}
      />,
    );
    expect(screen.getByText("直播 LIVE")).toBeInTheDocument();
    expect(screen.queryByLabelText("播放进度")).toBeNull();
  });
});
