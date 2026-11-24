import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  aggregateCinemaItems,
  buildCinemaPlayback,
  buildUnifiedCinemaCatalog,
  encodeCinemaPluginShareCode,
  parseClientMediaName,
  type CinemaCatalog,
} from "@/core/tv/cinema";
import { renderWithProviders } from "@/test/harness";
import { TVCinemaSourcesHub } from "./cinema-sources-hub";
import { TVCinemaView } from "./cinema-view";
import { TVLibrarySettings } from "./library-settings";
import { TVPlayer } from "./player";

const mocks = vi.hoisted(() => ({
  tvRequest: vi.fn(async (path: string, method = "GET", body?: unknown) => {
    if (path === "/api/storage/status") {
      return { installed: false, enabled: false, up: false };
    }
    if (path === "/api/appliance/cinema/sources" && method === "GET") {
      return {
        sources: [
          {
            id: "src_1",
            name: "客厅 Emby",
            kind: "emby",
            url: "http://192.168.1.20:8096",
            username: "echo",
            base_path: "/",
            enabled: true,
            has_password: true,
            has_api_key: false,
            user_id: "u1",
          },
        ],
      };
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
        ffmpeg_available: true,
      };
    }
    if (path === "/api/appliance/cinema/sources/test") {
      return { ok: true, server_name: "Test Emby", version: "4.8" };
    }
    if (path === "/api/appliance/cinema/sources" && method === "POST") {
      return {
        ok: true,
        source: {
          id: "src_new",
          name: (body as { name?: string })?.name ?? "新来源",
          kind: (body as { kind?: string })?.kind ?? "webdav",
          url: (body as { url?: string })?.url ?? "http://nas.local:5244",
          username: "",
          base_path: "/",
          enabled: true,
          has_password: false,
          has_api_key: false,
          user_id: "",
        },
      };
    }
    if (path === "/api/appliance/cinema/scraper" && method === "POST") {
      return {
        ok: true,
        scraper: {
          enabled: true,
          language: "zh-CN",
          image_base: "https://image.tmdb.org/t/p",
          has_tmdb_api_key: true,
          tmdb_api_key_masked: "tmdb****5678",
        },
        ffmpeg_available: true,
      };
    }
    if (path === "/api/appliance/cinema/scrape") {
      return {
        ok: true,
        scraped: 3,
        skipped: 0,
        failed: 0,
        scraper: {
          enabled: true,
          language: "zh-CN",
          image_base: "https://image.tmdb.org/t/p",
          has_tmdb_api_key: true,
          tmdb_api_key_masked: "tmdb****5678",
        },
      };
    }
    if (path === "/api/appliance/cinema/discover") {
      return {
        servers: [
          {
            id: "disc-jf",
            plugin_id: "jellyfin",
            kind: "jellyfin",
            name: "客厅 Jellyfin",
            url: "http://192.168.1.33:8096",
            base_path: "/",
            supports_quick_connect: true,
            requires_auth: true,
            mounts: [],
            via: "udp-7359",
          },
        ],
        folders: [{ label: "NAS · Movies", path: "/nas/Movies", video_count: 12 }],
        scanned_at: "2026-11-24T04:00:00Z",
      };
    }
    if (path === "/api/appliance/cinema/plugins" && method === "GET") {
      return {
        plugins: [
          {
            id: "open_cinema",
            name: "Blender 开源 4K 示范影院",
            category: "instant",
            source_kind: "plugin",
            summary: "零配置内置 6 部开源 4K 示范影院片源。",
            zero_config: true,
            default_enabled: false,
            supports_quick_connect: false,
            preset_url: "",
            preset_base_path: "/",
            default_ports: [],
            preset_urls: [],
            enabled: false,
            connected_count: 0,
          },
          {
            id: "aliyun_pan",
            name: "阿里云盘（Alist WebDAV）",
            category: "cloud",
            source_kind: "webdav",
            summary: "预填 /dav/阿里云盘，免手动输入路径。",
            zero_config: false,
            default_enabled: false,
            supports_quick_connect: false,
            preset_url: "http://127.0.0.1:5244",
            preset_base_path: "/dav/阿里云盘",
            default_ports: [5244],
            preset_urls: [{ label: "Alist 阿里云盘默认", url: "http://127.0.0.1:5244" }],
            enabled: false,
            connected_count: 0,
          },
          {
            id: "jellyfin",
            name: "Jellyfin 媒体库",
            category: "server",
            source_kind: "jellyfin",
            summary: "支持 6 位配对码免输密码。",
            zero_config: false,
            default_enabled: false,
            supports_quick_connect: true,
            preset_url: "http://127.0.0.1:8096",
            preset_base_path: "/",
            default_ports: [8096],
            preset_urls: [{ label: "本机默认 :8096", url: "http://127.0.0.1:8096" }],
            enabled: false,
            connected_count: 0,
          },
          {
            id: "iqiyi",
            name: "爱奇艺",
            category: "streaming",
            source_kind: "channel",
            summary: "正版 4K 剧场 + 扫码持久登录",
            zero_config: true,
            default_enabled: true,
            supports_quick_connect: false,
            preset_url: "",
            preset_base_path: "/",
            default_ports: [],
            preset_urls: [],
            enabled: true,
            connected_count: 0,
          },
          {
            id: "iptv_m3u",
            name: "IPTV / M3U8 直播与点播源",
            category: "open",
            source_kind: "iptv",
            summary: "支持 M3U/M3U8 公开直播台与点播流。",
            zero_config: false,
            default_enabled: false,
            supports_quick_connect: false,
            preset_url: "/api/appliance/cinema/demo-iptv.m3u",
            preset_base_path: "/",
            default_ports: [],
            preset_urls: [
              { label: "本机示范直播列表", url: "/api/appliance/cinema/demo-iptv.m3u" },
            ],
            enabled: false,
            connected_count: 0,
          },
          {
            id: "stremio_addon",
            name: "Stremio 开放插件协议 (manifest.json)",
            category: "open",
            source_kind: "stremio",
            summary: "标准 Stremio Addon 协议扩展。",
            zero_config: false,
            default_enabled: false,
            supports_quick_connect: false,
            preset_url: "/api/appliance/cinema/demo-stremio/manifest.json",
            preset_base_path: "/",
            default_ports: [],
            preset_urls: [
              { label: "本机示范 Stremio 插件", url: "/api/appliance/cinema/demo-stremio/manifest.json" },
            ],
            enabled: false,
            connected_count: 0,
          },
          {
            id: "tvmaze_scraper",
            name: "TVMaze 免 Key 剧集刮削",
            category: "scraper",
            source_kind: "plugin",
            summary: "免 Key 自动补全剧集海报与评分。",
            zero_config: true,
            default_enabled: true,
            supports_quick_connect: false,
            preset_url: "",
            preset_base_path: "/",
            default_ports: [],
            preset_urls: [],
            enabled: true,
            connected_count: 0,
          },
        ],
      };
    }
    if (path.startsWith("/api/appliance/cinema/plugins/") && path.endsWith("/toggle")) {
      return { ok: true, plugins: [] };
    }
    if (path === "/api/appliance/cinema/quick-connect/initiate") {
      return { ok: true, secret: "qc-sec", code: "849201", authenticated: false };
    }
    if (path === "/api/appliance/cinema/quick-connect/poll") {
      return { authenticated: false, source: null };
    }
    return {};
  }),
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

function makeCatalog(): CinemaCatalog {
  return {
    items: [
      {
        id: "movie-dune",
        path: "Movies/Dune.2024.4K.HDR.mkv",
        source_id: "local",
        source_kind: "local",
        source_name: "本地 NAS",
        media_type: "movie",
        structured: true,
        title: "沙丘2",
        original_title: "Dune: Part Two",
        overview: "保罗·厄崔迪与弗雷曼人共同踏上沙漠征程。",
        year: 2024,
        rating: 8.6,
        runtime_minutes: 166,
        genres: ["科幻", "冒险"],
        directors: ["Denis Villeneuve"],
        cast: [{ name: "Timothee Chalamet", role: "Paul Atreides" }],
        badges: ["4K", "Dolby Vision", "Atmos"],
        poster_url: "/api/appliance/cinema/local-art?path=poster.jpg",
        backdrop_url: "/api/appliance/cinema/local-art?path=fanart.jpg",
        stream_url: "/api/appliance/files/download?path=Movies/Dune.2024.4K.HDR.mkv",
        subtitles: [],
        duration_seconds: 9960,
        resume_seconds: 1250,
        episode_count: 1,
        episodes: [],
      },
      {
        id: "series-severance",
        source_id: "emby-1",
        source_kind: "emby",
        source_name: "客厅 Emby",
        media_type: "series",
        structured: true,
        title: "人生切割术",
        original_title: "Severance",
        overview: "工作记忆与生活记忆被外科手术彻底隔绝的诡谲职场。",
        year: 2022,
        rating: 8.7,
        runtime_minutes: 52,
        genres: ["悬疑", "科幻"],
        directors: ["Ben Stiller"],
        cast: [{ name: "Adam Scott", role: "Mark S." }],
        badges: ["4K", "HEVC"],
        stream_url: "/api/appliance/cinema/proxy/stream/emby-1?item_id=ep1",
        subtitles: [],
        duration_seconds: 3100,
        resume_seconds: 0,
        episode_count: 2,
        episodes: [
          {
            id: "ep-s1e1",
            source_id: "emby-1",
            season: 1,
            episode: 1,
            code: "S01E01",
            title: "关于地狱的好消息",
            badges: ["4K"],
            duration_seconds: 3100,
            resume_seconds: 0,
            stream_url: "/api/appliance/cinema/proxy/stream/emby-1?item_id=ep1",
            subtitles: [],
          },
          {
            id: "ep-s2e1",
            source_id: "emby-1",
            season: 2,
            episode: 1,
            code: "S02E01",
            title: "Hello, Ms. Cobel",
            badges: ["4K"],
            duration_seconds: 3000,
            resume_seconds: 0,
            stream_url: "/api/appliance/cinema/proxy/stream/emby-1?item_id=ep2",
            subtitles: [],
          },
        ],
      },
      {
        id: "webdav-oppenheimer",
        source_id: "wd-1",
        source_kind: "webdav",
        source_name: "Alist 网盘",
        media_type: "movie",
        structured: true,
        title: "奥本海默",
        year: 2023,
        rating: 8.4,
        genres: ["历史"],
        directors: ["Christopher Nolan"],
        cast: [],
        badges: ["4K"],
        stream_url: "/api/appliance/cinema/proxy/stream/wd-1?path=Opp.mkv",
        subtitles: [],
        duration_seconds: 0,
        resume_seconds: 0,
        episode_count: 1,
        episodes: [],
      },
      {
        id: "clip-plain",
        source_id: "local",
        source_kind: "local",
        source_name: "本地 NAS",
        media_type: "movie",
        structured: false,
        title: "旅行记录.mp4",
        genres: [],
        directors: [],
        cast: [],
        badges: [],
        stream_url: "/api/appliance/files/download?path=旅行记录.mp4",
        subtitles: [],
        duration_seconds: 0,
        resume_seconds: 0,
        episode_count: 1,
        episodes: [],
      },
    ],
    continue_watching: [],
    stats: {
      total_items: 4,
      movies: 3,
      series: 1,
      local_items: 2,
      remote_items: 2,
      sources_connected: 2,
      tmdb_configured: true,
      ffmpeg_available: true,
    },
    sources: [],
    scraper: {
      enabled: true,
      language: "zh-CN",
      image_base: "https://image.tmdb.org/t/p",
      has_tmdb_api_key: true,
      tmdb_api_key_masked: "tmdb****1234",
    },
  };
}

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

  it("supports overseas streaming region switch and 1-click NAS/cloud sidebar shortcuts", async () => {
    mocks.tvRequest.mockImplementation(async (path: string) => {
      if (path === "/api/appliance/cinema/plugins") return { plugins: [] };
      if (path === "/api/appliance/cinema/discover") {
        return { servers: [], folders: [], scanned_at: "" };
      }
      if (path === "/api/appliance/cinema/sources") return { sources: [] };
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
    // Keep only local & open-cinema items so sidebar shows 1-click NAS / 云盘 connect buttons
    const catalogNoNasCloud: CinemaCatalog = {
      ...base,
      items: [base.items[0]!],
      continue_watching: [],
      channels: [
        {
          id: "iqiyi",
          name: "爱奇艺",
          region: "cn",
          summary: "正版 4K 剧场",
          home_url: "https://www.iqiyi.com/",
          search_url_template: "https://so.iqiyi.com/so/q_{query}",
          accent: "#00be06",
          badge: "正版 4K",
          art_url: "/api/appliance/cinema/channel-art/iqiyi",
          native_app_hints: ["iqiyi"],
          quick_links: [],
        },
        {
          id: "netflix",
          name: "Netflix",
          region: "global",
          summary: "海外 4K HDR",
          home_url: "https://www.netflix.com/",
          search_url_template: "https://www.netflix.com/search?q={query}",
          accent: "#e50914",
          badge: "海外 4K",
          art_url: "/api/appliance/cinema/channel-art/netflix",
          native_app_hints: ["netflix"],
          quick_links: [],
        },
        {
          id: "disney_plus",
          name: "Disney+",
          region: "global",
          summary: "IMAX 增强",
          home_url: "https://www.disneyplus.com/",
          search_url_template: "https://www.disneyplus.com/search?q={query}",
          accent: "#113ccf",
          badge: "IMAX 增强",
          art_url: "/api/appliance/cinema/channel-art/disney_plus",
          native_app_hints: ["disney"],
          quick_links: [],
        },
      ],
    };

    renderWithProviders(
      <TVCinemaView
        catalog={catalogNoNasCloud}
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

    const sidebar = screen.getByRole("complementary", { name: "影视库导航" });
    expect(within(sidebar).getByRole("button", { name: "NAS / 媒体库" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: "云盘 / WebDAV" })).toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: "海外流媒体" })).toBeInTheDocument();

    // Default shows CN channel (爱奇艺), switching to 海外平台 reveals Netflix / Disney+
    const channelSection = screen.getByRole("region", { name: "正版流媒体频道" });
    expect(within(channelSection).getByText("爱奇艺")).toBeInTheDocument();
    expect(within(channelSection).queryByText("Netflix")).not.toBeInTheDocument();

    fireEvent.click(within(channelSection).getByRole("button", { name: "海外平台" }));
    expect(within(channelSection).getByText("Netflix")).toBeInTheDocument();
    expect(within(channelSection).getByText("Disney+")).toBeInTheDocument();

    // Clicking sidebar NAS / 媒体库 jumps straight into Hub filtered to NAS / 媒体库 category
    fireEvent.click(within(sidebar).getByRole("button", { name: "NAS / 媒体库" }));
    const nasDialog = await screen.findByRole("dialog", { name: "影视来源插件中心" });
    expect(await within(nasDialog).findByText(/飞牛 \/ 群晖 \/ 极空间/)).toBeInTheDocument();
    fireEvent.click(within(nasDialog).getByRole("button", { name: "关闭插件来源中心" }));

    // Clicking sidebar 云盘 / WebDAV opens Hub directly on 网盘 / 海外云盘 with overseas cloud presets
    fireEvent.click(within(sidebar).getByRole("button", { name: "云盘 / WebDAV" }));
    const cloudDialog = await screen.findByRole("dialog", { name: "影视来源插件中心" });
    expect(await within(cloudDialog).findByText("PikPak 海外云盘（Alist WebDAV）")).toBeInTheDocument();
    expect(within(cloudDialog).getByText("Google Drive 海外云盘（Alist WebDAV）")).toBeInTheDocument();
    expect(within(cloudDialog).getByText("阿里云盘（Alist WebDAV）")).toBeInTheDocument();
  });

  it("supports visual community cards, starring, sharing, custom maker studio live preview, and share-code import", async () => {
    mocks.tvRequest.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
      if (path === "/api/appliance/cinema/plugins" && method === "GET") {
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
      if (path === "/api/appliance/cinema/plugins/custom" && method === "POST") {
        const b = (body ?? {}) as { name?: string; source_kind?: string };
        return {
          ok: true,
          plugin: {
            id: "custom_abc123",
            name: b.name ?? "我的剧场",
            category: "streaming",
            source_kind: b.source_kind ?? "channel",
            summary: "测试自制插件",
            author: "阿明",
            version: "1.0.0",
            accent: "#e50914",
            is_custom: true,
            community_origin: "custom",
            zero_config: true,
            default_enabled: true,
            supports_quick_connect: false,
            preset_url: "",
            preset_base_path: "/",
            default_ports: [],
            preset_urls: [],
            enabled: true,
            connected_count: 0,
          },
          share_code: "echo-cinema://v1/eyJuYW1lIjoi5oiR55qE5Ymn5Zy6Iiwic291cmNlX2tpbmQiOiJjaGFubmVsIiwiaG9tZV91cmwiOiJodHRwczovL2RvY3MuZXhhbXBsZS50ZXN0LyJ9",
          plugins: [],
          channels: [],
        };
      }
      if (path === "/api/appliance/cinema/plugins/import" && method === "POST") {
        return {
          ok: true,
          plugin: {
            id: "custom_imported",
            name: "分享片单插件",
            category: "streaming",
            source_kind: "channel",
            summary: "好友分享",
            author: "社区好友",
            is_custom: true,
            community_origin: "community",
            zero_config: true,
            default_enabled: true,
            supports_quick_connect: false,
            preset_url: "",
            preset_base_path: "/",
            default_ports: [],
            preset_urls: [],
            enabled: true,
            connected_count: 0,
          },
          share_code: "echo-cinema://v1/mock",
          plugins: [],
          channels: [],
        };
      }
      if (path.endsWith("/star") && method === "POST") {
        return { ok: true, plugin_id: "open_cinema", starred: true, star_count: 1 };
      }
      return {};
    });

    renderWithProviders(<TVCinemaSourcesHub />);
    expect(await screen.findByText("发现、创作并分享你的影院片源插件")).toBeInTheDocument();

    // Star a plugin card on the store
    const starBtn = screen.getByRole("button", { name: "收藏插件 爱奇艺" });
    fireEvent.click(starBtn);
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/plugins/iqiyi/star",
        "POST",
      );
    });

    // Open inline Share Drawer with echo-cinema://v1/ share code
    fireEvent.click(screen.getByRole("button", { name: "分享插件 爱奇艺" }));
    const sharePanel = screen.getByRole("region", { name: "分享插件 爱奇艺" });
    expect(sharePanel).toHaveTextContent("echo-cinema://v1/");
    expect(sharePanel).toHaveTextContent("已剔除密码与密钥");
    fireEvent.click(within(sharePanel).getByRole("button", { name: "关闭分享面板" }));

    // Switch to Maker Studio -> verify live preview updates & publish custom plugin
    fireEvent.click(screen.getByRole("tab", { name: "创作工坊" }));
    const studioRegion = screen.getByRole("region", { name: "插件创作工坊" });
    fireEvent.change(within(studioRegion).getByLabelText("插件名称"), {
      target: { value: "4K 纪录片剧场" },
    });
    fireEvent.change(within(studioRegion).getByLabelText("作者署名"), {
      target: { value: "阿明" },
    });
    fireEvent.change(within(studioRegion).getByLabelText("官网主页 URL"), {
      target: { value: "https://docs.example.test/" },
    });

    const livePreview = within(studioRegion).getByLabelText("插件实时预览");
    expect(livePreview).toHaveTextContent("4K 纪录片剧场");
    expect(livePreview).toHaveTextContent("@阿明");

    fireEvent.click(within(studioRegion).getByRole("button", { name: "发布并安装到影院" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/plugins/custom",
        "POST",
        expect.objectContaining({
          name: "4K 纪录片剧场",
          author: "阿明",
          home_url: "https://docs.example.test/",
          source_kind: "channel",
        }),
      );
    });

    // Switch to Share & Import Exchange -> paste valid share code & verify live safety preview + import
    fireEvent.click(screen.getByRole("tab", { name: "导入与分享" }));
    const importRegion = screen.getByRole("region", { name: "导入与分享社区插件" });
    const sampleCode = encodeCinemaPluginShareCode({
      name: "分享片单插件",
      source_kind: "channel",
      author: "社区好友",
      home_url: "https://docs.example.test/",
    });
    fireEvent.change(within(importRegion).getByLabelText("粘贴分享码或插件 JSON"), {
      target: { value: sampleCode },
    });
    const safePreview = await within(importRegion).findByRole("region", { name: "导入插件安全预览" });
    expect(safePreview).toHaveTextContent("分享片单插件");
    expect(safePreview).toHaveTextContent("社区好友");

    fireEvent.click(within(safePreview).getByRole("button", { name: "确认导入并安装" }));
    await waitFor(() => {
      expect(mocks.tvRequest).toHaveBeenCalledWith(
        "/api/appliance/cinema/plugins/import",
        "POST",
        { code: sampleCode, auto_connect: true },
      );
    });
  });

  it("groups plugins into horizontal shelves by default and expands to a category grid when clicking 展开全部", async () => {
    mocks.tvRequest.mockImplementation(async (path: string) => {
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

    const { container } = renderWithProviders(<TVCinemaSourcesHub />);
    const streamingShelf = await screen.findByRole("region", { name: "国内 & 海外正版流媒体" });
    const cloudShelf = screen.getByRole("region", { name: "网盘 & 海外云盘" });
    const serverShelf = screen.getByRole("region", { name: "NAS & 媒体服务器" });
    expect(streamingShelf).toBeInTheDocument();
    expect(cloudShelf).toBeInTheDocument();
    expect(serverShelf).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "社区创作 & 即点即看" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "海报刮削 & 元数据" })).toBeInTheDocument();

    expect(container.querySelector(".tv-plugin-shelves")).not.toBeNull();
    expect(container.querySelector(".tv-plugin-grid")).toBeNull();
    expect(container.querySelector(".tv-hub-bento")).toBeNull();
    expect(container.querySelector(".tv-plugin-shelves .tv-plugin-summary")).toBeNull();
    expect(container.querySelector(".tv-plugin-shelves .tv-plugin-tags")).toBeNull();
    expect(
      within(cloudShelf).getByRole("button", { name: "网盘 & 海外云盘 向右滚动" }),
    ).toBeInTheDocument();

    fireEvent.click(within(cloudShelf).getByRole("button", { name: /展开全部/ }));

    expect(screen.getByRole("button", { name: "网盘 / 海外云盘" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(container.querySelector(".tv-plugin-shelves")).toBeNull();
    const grid = container.querySelector(".tv-plugin-grid");
    expect(grid).not.toBeNull();
    expect(within(grid as HTMLElement).getByText("阿里云盘（Alist WebDAV）")).toBeInTheDocument();
    expect(within(grid as HTMLElement).getByText("PikPak 海外云盘（Alist WebDAV）")).toBeInTheDocument();
    expect(within(grid as HTMLElement).queryByText("爱奇艺")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "全部插件" }));
    expect(await screen.findByRole("region", { name: "国内 & 海外正版流媒体" })).toBeInTheDocument();
  });

  it("never dual-highlights 全部影片 and 海外流媒体 and toggles TMDB step walkthrough", async () => {
    const base = makeCatalog();
    renderWithProviders(
      <TVCinemaView
        catalog={{
          ...base,
          channels: [
            {
              id: "iqiyi",
              name: "爱奇艺",
              region: "cn",
              badge: "国内",
              summary: "爱奇艺频道",
              home_url: "https://www.iqiyi.com",
              search_url_template: "https://so.iqiyi.com/so/q_{query}",
              accent: "#16a34a",
            },
            {
              id: "netflix",
              name: "Netflix",
              region: "global",
              badge: "海外",
              summary: "Netflix 频道",
              home_url: "https://www.netflix.com",
              search_url_template: "https://www.netflix.com/search?q={query}",
              accent: "#e11d48",
            },
          ],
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

    const allBtn = screen.getByRole("button", { name: /全部影片/ });
    const globalBtn = screen.getByRole("button", { name: /海外流媒体/ });
    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(globalBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(globalBtn);
    expect(globalBtn).toHaveAttribute("aria-pressed", "true");
    expect(allBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(allBtn);
    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(globalBtn).toHaveAttribute("aria-pressed", "false");

    const { container } = renderWithProviders(
      <TVCinemaSourcesHub initialTab="scraper" initialFocusTmdb />,
    );
    expect(container.querySelector(".tv-tmdb-steps")).toBeNull();
    const toggleBtn = await screen.findByRole("button", { name: "查看申请步骤" });
    fireEvent.click(toggleBtn);
    expect(container.querySelector(".tv-tmdb-steps")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "收起申请步骤" }));
    expect(container.querySelector(".tv-tmdb-steps")).toBeNull();
  });

  it("navigates Windows drive and subfolder paths cleanly via 上级目录 in TVLibrarySettings", async () => {
    mocks.listNASDirectory.mockClear();
    mocks.listNASDirectory.mockResolvedValue([
      { name: "Sub", path: "C:\\Media\\Movies\\Sub", type: "dir" },
    ] as unknown as Array<{ name: string; path: string }>);
    const prevImpl = mocks.tvRequest.getMockImplementation();
    mocks.tvRequest.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
      if (path === "/api/storage/status") {
        return { installed: true, enabled: true, up: true, version: "1.0.0" };
      }
      return prevImpl ? prevImpl(path, method, body) : {};
    });
    try {
      renderWithProviders(<TVLibrarySettings />);

      const pathInput = await screen.findByLabelText("目录路径");
      fireEvent.change(pathInput, { target: { value: "C:\\Media\\Movies" } });
      fireEvent.click(screen.getByRole("button", { name: "浏览目录" }));
      const upBtn = await screen.findByRole("button", { name: "上级目录" });

      fireEvent.click(upBtn);
      await waitFor(() => expect(mocks.listNASDirectory).toHaveBeenCalledWith("C:\\Media"));

      fireEvent.change(pathInput, { target: { value: "C:\\Media" } });
      fireEvent.click(upBtn);
      await waitFor(() => expect(mocks.listNASDirectory).toHaveBeenCalledWith("C:/"));

      fireEvent.change(pathInput, { target: { value: "C:/" } });
      fireEvent.click(upBtn);
      await waitFor(() => expect(mocks.listNASDirectory).toHaveBeenCalledWith("/"));
    } finally {
      if (prevImpl) mocks.tvRequest.mockImplementation(prevImpl);
    }
  });
});
