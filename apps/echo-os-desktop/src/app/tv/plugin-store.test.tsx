import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CapabilityInfo,
  CapabilityInstallPlan,
} from "@/core/agents/agent-world-api";
import type { HubPluginInfo } from "@/core/plugins/types";
import type { CinemaSourcePlugin } from "@/core/tv/cinema";
import { renderWithProviders } from "@/test/harness";
import { TVPluginStore } from "./plugin-store";
import {
  buildTVCompanionConfigUrl,
  isTVRelevantCapability,
  isTVRelevantLocalPlugin,
  tvCategoryForCapability,
} from "./tv-store-curation";

const api = vi.hoisted(() => ({
  listPlugins: vi.fn(async (): Promise<HubPluginInfo[]> => []),
  changeLifecycle: vi.fn(async () => {}),
  getPluginConfig: vi.fn(async () => ({ retry: 2 })),
  updatePluginConfig: vi.fn(async () => ({ ok: true })),
  listCapabilities: vi.fn(async () => ({
    capabilities: [] as CapabilityInfo[],
    total: 0,
  })),
  getCapabilityInstallPlan: vi.fn(
    async (): Promise<CapabilityInstallPlan> => ({
      schema: "echo.capability_install_plan.v1",
      capability_id: "",
      kind: "connector",
      version: "1.0.0",
      host_api: null,
      permissions: [],
      auth_modes: [],
      dependencies: [],
      runtime_dependencies: [],
      changes: [],
      permission_review_required: false,
      can_install: true,
      blockers: [],
      plan_id: "plan-default",
    }),
  ),
  installCapability: vi.fn(async () => ({
    installed: true,
    enabled: true,
    permissions: [] as string[],
  })),
  uninstallCapability: vi.fn(async () => {}),
  setCapabilityEnabled: vi.fn(async () => {}),
  loadCapabilityIcon: vi.fn(async () => ""),
  fetchCinemaPlugins: vi.fn(async (): Promise<CinemaSourcePlugin[]> => []),
  toggleCinemaPlugin: vi.fn(async () => ({ ok: true, plugins: [] as CinemaSourcePlugin[] })),
  importCinemaPlugin: vi.fn(async () => ({
    ok: true,
    plugin: {
      id: "community-iptv",
      name: "家庭 IPTV",
    } as CinemaSourcePlugin,
    share_code: "echo-cinema://v1/test",
    plugins: [] as CinemaSourcePlugin[],
  })),
}));

vi.mock(import("@/core/plugins/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  hubListPlugins: api.listPlugins,
  hubChangeLifecycle: api.changeLifecycle,
  hubGetPluginConfig: api.getPluginConfig,
  hubUpdatePluginConfig: api.updatePluginConfig,
}));

vi.mock(import("@/core/agents/agent-world-api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listCapabilities: api.listCapabilities,
  getCapabilityInstallPlan: api.getCapabilityInstallPlan,
  installCapability: api.installCapability,
  uninstallCapability: api.uninstallCapability,
  setCapabilityEnabled: api.setCapabilityEnabled,
  loadCapabilityIcon: api.loadCapabilityIcon,
}));

vi.mock(import("@/core/tv/cinema"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCinemaPlugins: api.fetchCinemaPlugins,
  toggleCinemaPlugin: api.toggleCinemaPlugin,
  importCinemaPlugin: api.importCinemaPlugin,
}));

function buildFixtureCinemaPlugins(): CinemaSourcePlugin[] {
  return [
    {
      id: "iqiyi",
      name: "爱奇艺",
      category: "streaming",
      source_kind: "channel",
      summary: "正版大屏剧场 · 4K/杜比自账号直看",
      zero_config: true,
      default_enabled: true,
      supports_quick_connect: false,
      preset_url: "",
      preset_base_path: "/",
      default_ports: [],
      preset_urls: [],
      enabled: false,
      connected_count: 0,
    },
    {
      id: "jellyfin",
      name: "Jellyfin 家庭影院",
      category: "server",
      source_kind: "jellyfin",
      summary: "连接家中 NAS 的 Jellyfin 媒体库",
      zero_config: false,
      default_enabled: false,
      supports_quick_connect: true,
      preset_url: "",
      preset_base_path: "/",
      default_ports: [8096],
      preset_urls: [],
      enabled: true,
      connected_count: 1,
    },
  ];
}

function buildFixtureCapabilities(): CapabilityInfo[] {
  return [
    {
      id: "opencode-zen",
      name: "OpenCode",
      name_zh: "OpenCode",
      description: "Codex coding agent",
      description_zh: "AI 编程搭档",
      type: "plugin",
      auth_mode: "token",
      source: "codex_plugin",
      is_codex_marketplace: true,
      author: "WorkBuddy",
      mcp_servers: [],
      skill_count: 1,
      examples_zh: ["用 OpenCode 排查构建报错"],
      installed: false,
      enabled: false,
      featured: true,
      version: "1.0.0",
    },
    {
      id: "browser",
      name: "Browser",
      name_zh: "大屏浏览器",
      description: "Control the in-app browser",
      description_zh: "语音搜索与大屏网页浏览",
      type: "plugin",
      auth_mode: "none",
      source: "codex_plugin",
      author: "Echo",
      mcp_servers: [],
      skill_count: 2,
      installed: false,
      enabled: false,
      featured: true,
      version: "1.0.0",
    },
    {
      id: "weather-pulse",
      name: "Living Room Weather",
      name_zh: "客厅天气与早报",
      description: "Weather and morning briefing for home TV",
      description_zh: "语音播报今日天气、空气质量与家庭早报",
      type: "skill-only",
      auth_mode: "none",
      source: "connector",
      author: "Echo",
      mcp_servers: [],
      skill_count: 1,
      installed: false,
      enabled: false,
      featured: true,
      version: "1.0.0",
    },
    {
      id: "feishu",
      name: "Feishu",
      name_zh: "飞书",
      description: "Feishu docs and messages",
      description_zh: "飞书文档与消息联动",
      category: "productivity",
      type: "mcp",
      auth_mode: "oauth",
      oauth_supported: true,
      source: "connector",
      author: "WorkBuddy",
      mcp_servers: [{ name: "feishu", url: "https://example.test/feishu" }],
      skill_count: 3,
      installed: false,
      enabled: false,
      version: "1.2.0",
    },
    {
      id: "figma",
      name: "Figma",
      name_zh: "Figma",
      description: "Read Figma designs",
      description_zh: "读取设计稿与标注",
      category: "creative",
      type: "mcp",
      auth_mode: "none",
      source: "connector",
      author: "WorkBuddy",
      mcp_servers: [],
      skill_count: 1,
      installed: true,
      enabled: true,
      version: "2.0.0",
    },
  ];
}

function buildFixtureLocalPlugins(): HubPluginInfo[] {
  return [
    {
      id: "clip_studio",
      name: "clip_studio",
      version: "0.7.0",
      description: "视频剪辑插件",
      author: "Echo",
      capabilities: [],
      dir: "/plugins",
      dependencies: [],
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      id: "github",
      name: "github",
      version: "0.1.0",
      description: "GitHub 仓库与 PR 管理",
      author: "Echo",
      capabilities: [],
      dir: "/plugins",
      dependencies: [],
      loaded: true,
      installed: true,
      enabled: true,
      optional: true,
      state: "active",
    },
  ];
}

describe("tv-store-curation", () => {
  it("hides desktop office/coding plugins while keeping living-room skills", () => {
    const caps = buildFixtureCapabilities();
    const byId = Object.fromEntries(caps.map((c) => [c.id, c]));

    expect(isTVRelevantCapability(byId["opencode-zen"]!)).toBe(false);
    expect(isTVRelevantCapability(byId["feishu"]!)).toBe(false);
    expect(isTVRelevantCapability(byId["figma"]!)).toBe(false);
    expect(isTVRelevantCapability(byId["browser"]!)).toBe(true);
    expect(isTVRelevantCapability(byId["weather-pulse"]!)).toBe(true);
    expect(tvCategoryForCapability(byId["weather-pulse"]!)).toBe("smarthome");
    expect(
      tvCategoryForCapability({
        ...byId["weather-pulse"]!,
        id: "emby-media",
        name: "Emby",
        name_zh: "Emby 家庭影视库",
        description: "Connect family Emby media server",
        description_zh: "连接家庭 Emby 影视媒体库",
      }),
    ).toBe("nas");

    const locals = buildFixtureLocalPlugins();
    expect(isTVRelevantLocalPlugin(locals[0]!)).toBe(false);
    expect(isTVRelevantLocalPlugin(locals[1]!)).toBe(false);
  });
});

describe("TV companion QR targets", () => {
  const target = { kind: "cinema", id: "NAS / media" } as const;
  const lan = { lan_http_url: "http://192.168.0.41:18000" };
  it("preserves the TV UI port and mount prefix when replacing loopback", () => {
    expect(buildTVCompanionConfigUrl(target, lan, "http://localhost:13000/ui/#/tv")).toBe(
      "http://192.168.0.41:13000/ui/#/tv-companion?kind=cinema&target=NAS+%2F+media",
    );
  });
  it("requires a configured web gateway for the native renderer", () => {
    const page = "echo-app://app/index.html#/tv";
    expect(buildTVCompanionConfigUrl(target, lan, page)).toBeNull();
    expect(buildTVCompanionConfigUrl(
      { kind: "cinema", id: "offline-import" },
      { ...lan, remote_url: "https://tv.example.test/ui/?private=value#old" },
      page,
    )).toBe("https://tv.example.test/ui/#/tv-companion?kind=cinema&target=offline-import");
  });
  it("never encodes private renderer schemes, credentials or loopback hosts", () => {
    for (const url of ["http://localhost:13000", "http://127.1", "http://[::1]",
      "https://user:password@tv.example.test", "echo-app://app", "file:///index.html"]) {
      expect(buildTVCompanionConfigUrl(target, { remote_url: url, lan_http_url: url }, url)).toBeNull();
    }
  });
});

describe("TVPluginStore", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.documentElement.dataset.echoBrand = "ECHO OS";
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete document.documentElement.dataset.echoBrand;
  });

  it("curates living-room cinema/NAS & TV skills, hides desktop clutter by default, and offers QR phone config", async () => {
    let caps = buildFixtureCapabilities();
    let locals = buildFixtureLocalPlugins();
    let cinema = buildFixtureCinemaPlugins();
    const onOpenWorkbenchHub = vi.fn();
    const onOpenLibrary = vi.fn();
    const builtinApps = [
      {
        id: "tv-library",
        title: "影视库",
        subtitle: "浏览与播放自己的视频",
        icon: "play" as const,
        onOpen: onOpenLibrary,
      },
    ];

    api.listPlugins.mockImplementation(async () => locals);
    api.fetchCinemaPlugins.mockImplementation(async () => cinema);
    api.toggleCinemaPlugin.mockImplementation(async (id: string, body: { enabled: boolean }) => {
      cinema = cinema.map((p) => (p.id === id ? { ...p, enabled: body.enabled } : p));
      return { ok: true, plugins: cinema };
    });
    api.listCapabilities.mockImplementation(async () => ({
      capabilities: caps,
      total: caps.length,
    }));
    api.getCapabilityInstallPlan.mockImplementation(async (id: string) => ({
      schema: "echo.capability_install_plan.v1",
      capability_id: id,
      kind: "connector",
      version: "1.0.0",
      host_api: null,
      permissions: id === "browser" ? ["network.remote"] : [],
      auth_modes: [],
      dependencies: [],
      runtime_dependencies: [],
      changes: [],
      permission_review_required: id === "browser",
      can_install: true,
      blockers: [],
      plan_id: `plan-${id}`,
    }));
    api.installCapability.mockImplementation(async (id: string) => {
      caps = caps.map((c) =>
        c.id === id ? { ...c, installed: true, enabled: true } : c,
      );
      return {
        installed: true,
        enabled: true,
        permissions: id === "browser" ? ["network.remote"] : [],
      };
    });
    api.setCapabilityEnabled.mockImplementation(
      async (id: string, enabled: boolean) => {
        caps = caps.map((c) => (c.id === id ? { ...c, enabled } : c));
      },
    );
    api.uninstallCapability.mockImplementation(async (id: string) => {
      caps = caps.map((c) =>
        c.id === id ? { ...c, installed: false, enabled: false } : c,
      );
    });
    api.changeLifecycle.mockImplementation(async (id: string, act: string) => {
      locals = locals.map((p) => {
        if (p.id !== id) return p;
        if (act === "install" || act === "enable") {
          return { ...p, installed: true, enabled: true, loaded: true };
        }
        if (act === "disable") return { ...p, enabled: false };
        return { ...p, installed: false, enabled: false, loaded: false };
      });
    });

    renderWithProviders(
      <TVPluginStore
        builtinApps={builtinApps}
        onOpenWorkbenchHub={onOpenWorkbenchHub}
      />,
      { locale: "zh-CN" },
    );

    // Living-room hero & shelves appear; desktop-only OpenCode/Feishu/Figma are filtered out of Featured
    const iqiyiCard = await screen.findByTestId("tv-store-cinema-iqiyi");
    expect(iqiyiCard).toBeInTheDocument();
    const iqiyiBrandImg = iqiyiCard.querySelector(
      '[data-brand-icon="iqiyi"] img',
    );
    expect(iqiyiBrandImg).toHaveAttribute("src", "/brands/cinema/iqiyi.png");

    const jellyfinCard = screen.getByTestId("tv-store-cinema-jellyfin");
    const jellyfinBrandImg = jellyfinCard.querySelector(
      '[data-brand-icon="jellyfin"] img',
    );
    expect(jellyfinBrandImg).toHaveAttribute(
      "src",
      "/brands/cinema/jellyfin.png",
    );

    expect(screen.getByTestId("tv-store-cap-weather-pulse")).toBeInTheDocument();
    expect(screen.queryByTestId("tv-store-cap-opencode-zen")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tv-store-cap-feishu")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tv-store-cap-figma")).not.toBeInTheDocument();
    expect(screen.getByText(/已为大屏自动过滤/)).toBeInTheDocument();

    // 6 Bento Metro tiles preserve liquid-glass EchoAppIcon artwork & accessible labels
    const metro = screen.getByLabelText("快捷分类入口");
    const categories = within(metro).getAllByRole("button");
    expect(categories).toHaveLength(6);
    for (const category of categories) {
      expect(category.querySelector('svg[data-art="liquid-glass"]')).toHaveAttribute(
        "aria-hidden",
        "true",
      );
      expect(category).toHaveAccessibleName();
    }
    expect(within(metro).getByRole("button", { name: /影音流媒体/ })).toBeInTheDocument();
    expect(within(metro).getByRole("button", { name: /NAS 与云盘/ })).toBeInTheDocument();
    const smartHomeTile = within(metro).getByRole("button", { name: /智能家居/ });
    expect(smartHomeTile).toBeInTheDocument();
    expect(smartHomeTile).not.toHaveTextContent("0 项");
    expect(within(metro).getByRole("button", { name: /客厅 AI 技能/ })).toBeInTheDocument();

    // Opening a NAS cinema plugin shows QR companion handoff & 1-click toggle
    fireEvent.click(screen.getByTestId("tv-store-cinema-jellyfin"));
    const jfDialog = await screen.findByRole("dialog", { name: "Jellyfin 家庭影院" });
    expect(within(jfDialog).getByTestId("tv-store-qr-config")).toBeInTheDocument();
    fireEvent.click(within(jfDialog).getByRole("button", { name: "停用 Jellyfin 家庭影院" }));
    await waitFor(() =>
      expect(api.toggleCinemaPlugin).toHaveBeenCalledWith("jellyfin", { enabled: false }),
    );
    fireEvent.click(within(jfDialog).getByRole("button", { name: "关闭" }));

    // Installing a TV-curated capability still runs permission review -> install -> enable
    fireEvent.click(screen.getByTestId("tv-store-cap-browser"));
    const detail = await screen.findByRole("dialog", { name: "大屏浏览器" });
    fireEvent.click(within(detail).getByRole("button", { name: "一键安装 大屏浏览器" }));
    const permDialog = await screen.findByRole("dialog", { name: "确认插件权限 · 大屏浏览器" });
    fireEvent.click(within(permDialog).getByRole("button", { name: "确认" }));
    await waitFor(() =>
      expect(api.installCapability).toHaveBeenCalledWith("browser", "plan-browser"),
    );
    fireEvent.click(within(detail).getByRole("button", { name: "关闭" }));

    // Search uses living-room hot terms AND exposes hidden desktop matches on demand
    fireEvent.click(screen.getByRole("tab", { name: "搜索" }));
    fireEvent.click(
      within(screen.getByLabelText("热门搜索")).getByRole("button", { name: "爱奇艺" }),
    );
    expect(screen.getByTestId("tv-store-cinema-iqiyi")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("搜索应用与插件"), {
      target: { value: "飞书" },
    });
    expect(screen.queryByTestId("tv-store-cap-feishu")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "展开桌面能力" }));
    expect(await screen.findByTestId("tv-store-cap-feishu")).toBeInTheDocument();

    // Installed management tab keeps previously-installed desktop items manageable + shows QR
    fireEvent.click(screen.getByRole("tab", { name: /^管理/ }));
    fireEvent.click(screen.getByTestId("tv-store-local-github"));
    const ghDialog = await screen.findByRole("dialog", { name: "GitHub" });
    expect(within(ghDialog).getByTestId("tv-store-qr-config")).toBeInTheDocument();
    fireEvent.click(within(ghDialog).getByRole("button", { name: "关闭" }));
  });

  it("shows empty installed state CTA when nothing is enabled", async () => {
    api.listCapabilities.mockResolvedValue({ capabilities: [], total: 0 });
    api.listPlugins.mockResolvedValue([]);
    api.fetchCinemaPlugins.mockResolvedValue([
      {
        ...buildFixtureCinemaPlugins()[0]!,
        enabled: false,
      },
    ]);

    renderWithProviders(<TVPluginStore />, { locale: "zh-CN" });

    fireEvent.click(await screen.findByRole("tab", { name: "管理" }));
    expect(screen.getByText("还没有已启用的扩展")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "去精选市场看看" }));
    expect(screen.getByRole("tab", { name: "精选" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("opens the TV offline package import dialog and imports a .echo-plugin.json file", async () => {
    api.listCapabilities.mockResolvedValue({ capabilities: [], total: 0 });
    api.listPlugins.mockResolvedValue([]);
    api.fetchCinemaPlugins.mockResolvedValue(buildFixtureCinemaPlugins());
    api.importCinemaPlugin.mockResolvedValue({
      ok: true,
      plugin: {
        ...buildFixtureCinemaPlugins()[0]!,
        id: "community-iptv",
        name: "家庭 IPTV",
      },
      share_code: "echo-cinema://v1/test",
      plugins: buildFixtureCinemaPlugins(),
    });

    renderWithProviders(<TVPluginStore />, { locale: "zh-CN" });

    fireEvent.click(await screen.findByRole("button", { name: "导入离线包" }));
    const dialog = await screen.findByRole("dialog", { name: "导入离线安装包" });
    expect(within(dialog).getByTestId("tv-import-qr-panel")).toBeInTheDocument();

    const fileInput = within(dialog).getByLabelText("选择本地离线包文件");
    const file = new File(
      [
        JSON.stringify({
          schema: "echo.cinema.plugin/v1",
          name: "家庭 IPTV",
          source_kind: "iptv",
          preset_url: "http://192.168.1.10/live.m3u",
        }),
      ],
      "home-iptv.echo-plugin.json",
      { type: "application/json" },
    );
    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(
      await within(dialog).findByTestId("tv-offline-import-preview"),
    ).toHaveTextContent("家庭 IPTV");
    fireEvent.click(within(dialog).getByRole("button", { name: "确认导入并安装" }));

    await waitFor(() =>
      expect(api.importCinemaPlugin).toHaveBeenCalledWith(
        expect.objectContaining({
          auto_connect: true,
          manifest: expect.objectContaining({ name: "家庭 IPTV" }),
        }),
      ),
    );
  });
});
