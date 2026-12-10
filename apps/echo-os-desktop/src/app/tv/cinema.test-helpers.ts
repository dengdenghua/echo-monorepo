import type { CinemaCatalog } from "@/core/tv/cinema";

export async function defaultCinemaTvRequest(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<unknown> {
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
            {
              label: "本机示范 Stremio 插件",
              url: "/api/appliance/cinema/demo-stremio/manifest.json",
            },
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
}

export function makeCatalog(): CinemaCatalog {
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
