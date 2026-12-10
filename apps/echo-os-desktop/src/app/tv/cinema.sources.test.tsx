import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeCinemaPluginShareCode, type CinemaCatalog } from "@/core/tv/cinema";
import { renderWithProviders } from "@/test/harness";
import { TVCinemaSourcesHub } from "./cinema-sources-hub";
import { TVCinemaView } from "./cinema-view";
import { TVLibrarySettings } from "./library-settings";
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

describe("Echo TV Cinema · Sources & Community", () => {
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
