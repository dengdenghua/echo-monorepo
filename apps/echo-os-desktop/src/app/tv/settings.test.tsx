import type * as pluginsApi from "@/core/plugins/api";
import type * as agentWorldApi from "@/core/agents/agent-world-api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as customWallpaper from "@/appliance/custom-wallpaper";
import * as artwork from "@/appliance/desktop-wallpaper";
import { currentActorId } from "@/core/auth/api";
import type {
  CapabilityInfo,
  CapabilityInstallPlan,
} from "@/core/agents/agent-world-api";
import type { HubPluginInfo } from "@/core/plugins/types";
import { renderWithProviders } from "@/test/harness";
import { TVModelSettings } from "./model-settings";
import { parseTVPluginConfig, TVPluginSettings } from "./plugin-settings";
import { TVConfirm } from "./settings-shared";
import { detectHostPlatformLabel, TVSettings } from "./settings";
import {
  buildTVPictureFilter,
  buildTVPictureTint,
  DEFAULT_TV_PICTURE,
  readTVPreferences,
  saveTVPreferences,
  TV_WALLPAPERS,
} from "@/core/tv/preferences";
const api = vi.hoisted(() => ({
  request: vi.fn(),
  updateProfile: vi.fn(async () => ({})),
  listPlugins: vi.fn(async (): Promise<HubPluginInfo[]> => []),
  changeLifecycle: vi.fn(async () => {}),
  getPluginConfig: vi.fn(async () => ({})),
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
}));
vi.mock("@/core/tv/api", () => ({ tvRequest: api.request }));
vi.mock("@/core/plugins/api", async (importOriginal) => ({
  ...(await importOriginal<typeof pluginsApi>()),
  hubListPlugins: api.listPlugins,
  hubChangeLifecycle: api.changeLifecycle,
  hubGetPluginConfig: api.getPluginConfig,
  hubUpdatePluginConfig: api.updatePluginConfig,
}));
vi.mock("@/core/agents/agent-world-api", async (importOriginal) => ({
  ...(await importOriginal<typeof agentWorldApi>()),
  listCapabilities: api.listCapabilities,
  getCapabilityInstallPlan: api.getCapabilityInstallPlan,
  installCapability: api.installCapability,
  uninstallCapability: api.uninstallCapability,
  setCapabilityEnabled: api.setCapabilityEnabled,
  loadCapabilityIcon: api.loadCapabilityIcon,
}));
vi.mock("@/core/coder/api", () => ({
  getCoderModelProfile: async () => ({
    execution_available: true,
    effective_model: "fixture",
    reasoning_effort: "medium",
  }),
  updateCoderModelProfile: api.updateProfile,
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.echoBrand;
});

vi.mock("@/core/models/api", () => ({ loadModels: async () => [] }));
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  delete document.documentElement.dataset.echoBrand;
  api.request.mockReset();
  api.listPlugins.mockReset();
  api.listPlugins.mockResolvedValue([]);
  api.changeLifecycle.mockReset();
  api.changeLifecycle.mockResolvedValue();
  api.listCapabilities.mockReset();
  api.listCapabilities.mockResolvedValue({ capabilities: [], total: 0 });
  api.getCapabilityInstallPlan.mockReset();
  api.getCapabilityInstallPlan.mockResolvedValue({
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
  });
  api.installCapability.mockReset();
  api.installCapability.mockResolvedValue({
    installed: true,
    enabled: true,
    permissions: [],
  });
  api.uninstallCapability.mockReset();
  api.uninstallCapability.mockResolvedValue();
  api.setCapabilityEnabled.mockReset();
  api.setCapabilityEnabled.mockResolvedValue();
  api.loadCapabilityIcon.mockReset();
  api.loadCapabilityIcon.mockResolvedValue("");
  api.request.mockImplementation(async (url: string) =>
    url === "/api/engines"
      ? { engines: [] }
      : url === "/api/config/custom-models"
        ? {
            models: [
              {
                id: "saved",
                display_name: "已存连接",
                name: "saved",
                base_url: "https://example.test/v1",
                models: ["fixture"],
                provider: "openai",
                has_api_key: true,
              },
            ],
          }
        : { ok: true },
  );
});
it("tests a saved connection without replacing its stored secret with blank", async () => {
  renderWithProviders(<TVModelSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "编辑 已存连接" }));
  expect(screen.getByLabelText("API 密钥")).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "测试连接并保存" }));
  await vi.waitFor(() =>
    expect(api.request).toHaveBeenCalledWith(
      "/api/config/custom-models/saved",
      "PUT",
      expect.objectContaining({ models: ["fixture"] }),
    ),
  );
  const mutation = api.request.mock.calls.find((c) => c[1] === "PUT")!;
  expect(mutation[2]).not.toHaveProperty("api_key");
  expect(
    api.request.mock.calls.findIndex((c) => c[0].endsWith("/test")),
  ).toBeLessThan(api.request.mock.calls.indexOf(mutation));
});
it("never saves a connection after its real connection test fails", async () => {
  const original = api.request.getMockImplementation()!;
  api.request.mockImplementation(async (...args: unknown[]) =>
    args[0] === "/api/config/custom-models/test"
      ? { ok: false, error: "连接失败" }
      : original(...args),
  );
  renderWithProviders(<TVModelSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "编辑 已存连接" }));
  fireEvent.click(screen.getByRole("button", { name: "测试连接并保存" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("连接失败");
  expect(api.request.mock.calls.some((c) => c[1] === "PUT")).toBe(false);
});
it("preserves plugin scalar types and supports structured settings with validation", () => {
  expect(
    parseTVPluginConfig(
      { retry: 3, list: [], enabled: true, text: "x" },
      { retry: "4", list: '["a"]', enabled: false, text: "你好" },
    ),
  ).toEqual({ retry: 4, list: ["a"], enabled: false, text: "你好" });
  expect(() => parseTVPluginConfig({ retry: 3 }, { retry: "" })).toThrow(
    "有效数字",
  );
  expect(() =>
    parseTVPluginConfig({ retry: 3 }, { retry: "Infinity" }),
  ).toThrow("有效数字");
  expect(() => parseTVPluginConfig({ list: [] }, { list: "[" })).toThrow(
    "JSON",
  );
});
it("requires explicit confirmation for data-affecting actions and disables both choices while saving", () => {
  const cancel = vi.fn(),
    confirm = vi.fn();
  const view = renderWithProviders(
    <TVConfirm title="卸载" busy={false} onCancel={cancel} onConfirm={confirm}>
      保留数据
    </TVConfirm>,
  );
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  view.rerender(
    <TVConfirm title="卸载" busy onCancel={cancel} onConfirm={confirm}>
      保留数据
    </TVConfirm>,
  );
  expect(screen.getByRole("button", { name: "确认" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "取消" })).toBeDisabled();
});
it("supports one-click saved-connection testing and reasoning effort selection in TV settings", async () => {
  renderWithProviders(<TVModelSettings />);
  const testButton = await screen.findByRole("button", { name: "测试连接" });
  fireEvent.click(testButton);
  await vi.waitFor(() =>
    expect(api.request).toHaveBeenCalledWith(
      "/api/config/custom-models/test",
      "POST",
      expect.objectContaining({ id: "saved", model: "fixture" }),
    ),
  );
  await vi.waitFor(() =>
    expect(screen.getByRole("button", { name: "深度思考" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "深度思考" }));
  await vi.waitFor(() =>
    expect(api.updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ reasoning_effort: "high" }),
    ),
  );
});
it("exposes TV general companion, default shell mode, language, and platform detection", () => {
  expect(detectHostPlatformLabel("win32")).toBe("Windows");
  expect(detectHostPlatformLabel("darwin")).toBe("macOS");
  expect(detectHostPlatformLabel("linux")).toBe("Linux");
  renderWithProviders(<TVSettings onClose={vi.fn()} direct initialSection="general" />);
  expect(screen.getByRole("button", { name: /跟随办公模式（/ })).toBeInTheDocument();
  expect(screen.queryByRole("slider", { name: "调整亮度" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /自定义微调/ }));
  expect(screen.getByRole("slider", { name: "调整亮度" })).toBeInTheDocument();

  const modeBtn = screen.getByRole("button", { name: /默认启动：/ });
  fireEvent.click(modeBtn);
  expect(screen.getByRole("button", { name: "默认启动：娱乐模式" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: "交互与氛围" }));
  expect(screen.getByRole("button", { name: "桌面小怪兽：显示" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "重置小怪兽位置" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("tab", { name: "成员与守护" }));
  expect(screen.getByRole("button", { name: "English" })).toBeInTheDocument();
});

it("defaults missing, unreadable and desktop-only TV selections to stars without changing saved photos", () => {
  const key = `echo.tv.preferences.v1:${currentActorId() || "local"}`;
  expect(TV_WALLPAPERS.map(({ id }) => id)).not.toContain("landscape");
  expect(readTVPreferences().wallpaper).toBe("universe");
  localStorage.setItem(key, "{");
  expect(readTVPreferences().wallpaper).toBe("universe");
  localStorage.setItem(key, JSON.stringify({ wallpaper: "landscape", customWallpaperUrl: "data:image/png;base64,YQ==" }));
  expect(readTVPreferences()).toMatchObject({
    wallpaper: "universe",
    customWallpaperUrl: "data:image/png;base64,YQ==",
  });
  expect(TV_WALLPAPERS.map(({ id }) => id)).not.toContain("origin");
  const saved = JSON.stringify({ wallpaper: "origin", customWallpaperUrl: "data:image/png;base64,YQ==" });
  localStorage.setItem(key, saved);
  expect(readTVPreferences()).toMatchObject({
    wallpaper: "universe",
    customWallpaperUrl: "data:image/png;base64,YQ==",
  });
  expect(localStorage.getItem(key)).toBe(saved);
  saveTVPreferences({ ...readTVPreferences(), wallpaper: "orbit" });
  expect(readTVPreferences().wallpaper).toBe("orbit");
});

it("moves into the selected TV wallpaper and preserves focus columns without applying a preview", () => {
  renderWithProviders(<TVSettings onClose={vi.fn()} direct initialSection="general" />);
  const tab = screen.getByRole("tab", { name: "显示与壁纸" });
  const shared = screen.getByRole("button", { name: /跟随办公模式（/ });
  const grid = screen.getByRole("group", { name: "选择壁纸" });
  const cards = within(grid).getAllByRole("button");
  expect(within(grid).queryByRole("button", { name: "原声" })).toBeNull();
  expect(within(grid).getByRole("button", { name: "地球夜弧" })).toBeVisible();
  const down = (target: HTMLElement) => fireEvent.keyDown(target, { key: "ArrowDown" });
  down(tab);
  const space = within(grid).getByRole("button", { name: "深空 · 星弧" });
  expect(space).toHaveFocus();
  expect(space).toHaveAttribute("aria-pressed", "true");
  expect(shared).toHaveAttribute("aria-pressed", "false");
  fireEvent.keyDown(space, { key: "ArrowUp" });
  const upload = screen.getByRole("button", { name: "上传本地壁纸" });
  expect(upload).toHaveFocus();
  fireEvent.keyDown(upload, { key: "ArrowLeft" });
  expect(shared).toHaveFocus();
  fireEvent.click(shared);
  expect(readTVPreferences().wallpaper).toBe("shared");
  tab.focus();
  down(tab);
  expect(shared).toHaveFocus();
  down(shared);
  expect(cards[0]).toHaveFocus();
  fireEvent.keyDown(cards[0]!, { key: "ArrowRight" });
  expect(cards[1]).toHaveFocus();
  down(cards[1]!);
  expect(cards[5]).toHaveFocus();
  expect(shared).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(cards[5]!);
  expect(cards[5]).toHaveAttribute("aria-pressed", "true");
  expect(shared).toHaveAttribute("aria-pressed", "false");
  tab.focus();
  down(tab);
  expect(cards[5]).toHaveFocus();
  grid.style.setProperty("--tv-wallpaper-columns", "3");
  down(cards[5]!);
  expect(cards[8]).toHaveFocus();
  expect(cards[5]).toHaveAttribute("aria-pressed", "true");
  down(cards[8]!);
  expect(cards[10]).toHaveFocus();
  down(cards[10]!);
  expect(screen.getByRole("button", { name: /自定义微调/ })).toHaveFocus();
});

it("only warms the screen-sized artwork after a stable pause and cancels it on tab change", () => {
  saveTVPreferences({ ...readTVPreferences(), wallpaper: "shared" });
  const preload = vi.spyOn(artwork, "preloadWallpaperImage");
  vi.stubGlobal("devicePixelRatio", 4);
  renderWithProviders(<TVSettings onClose={vi.fn()} direct initialSection="general" />);
  const nature = screen.getByRole("button", { name: "自然 · 暮湾" });
  const space = screen.getByRole("button", { name: "深空 · 星弧" });
  vi.useFakeTimers();
  fireEvent.mouseEnter(nature);
  vi.advanceTimersByTime(150);
  fireEvent.mouseLeave(nature);
  fireEvent.focus(space);
  vi.advanceTimersByTime(200);
  expect(preload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(30);
  expect(preload).toHaveBeenCalledExactlyOnceWith("/echo/wallpaper-universe-5120.webp");
  fireEvent.focus(nature);
  fireEvent.click(screen.getByRole("tab", { name: "交互与氛围" }));
  vi.advanceTimersByTime(300);
  expect(preload).toHaveBeenCalledOnce();
});

const desktopPhoto = { label: "办公照片", url: "data:image/png;base64,QUFB" };
const tvPhoto = { label: "客厅照片", url: "data:image/png;base64,QkJC" };

function uploadTVPhoto() {
  const input = document.querySelector<HTMLInputElement>('.tv-wallpaper-header input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["photo"], "photo.png", { type: "image/png" })] },
  });
}

it("keeps custom TV photos separate from the desktop wallpaper", async () => {
  customWallpaper.saveCustomOsWallpaper(desktopPhoto);
  vi.spyOn(customWallpaper, "compressWallpaperFile").mockResolvedValue({ ok: true, wallpaper: tvPhoto });
  renderWithProviders(<TVSettings onClose={vi.fn()} direct initialSection="general" />);
  const grid = screen.getByRole("group", { name: "选择壁纸" });
  expect(within(grid).queryByRole("button", { name: desktopPhoto.label })).toBeNull();
  uploadTVPhoto();
  const card = await within(grid).findByRole("button", { name: tvPhoto.label });
  expect(card).toHaveAttribute("aria-pressed", "true");
  expect(readTVPreferences()).toMatchObject({
    wallpaper: "custom",
    customWallpaperUrl: tvPhoto.url,
    customWallpaperLabel: tvPhoto.label,
  });
  expect(customWallpaper.readCustomOsWallpaper()).toMatchObject(desktopPhoto);
});

it("retains a legacy custom selection without continuing to share desktop writes", () => {
  customWallpaper.saveCustomOsWallpaper(desktopPhoto);
  saveTVPreferences({ ...readTVPreferences(), wallpaper: "custom" });
  renderWithProviders(<TVSettings onClose={vi.fn()} direct initialSection="general" />);
  const legacy = screen.getByRole("button", { name: desktopPhoto.label });
  expect(legacy).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "自然 · 暮湾" }));
  expect(readTVPreferences().customWallpaperUrl).toBe(desktopPhoto.url);
  expect(legacy).toHaveAttribute("aria-pressed", "false");
});

it("reports decode and storage failures without changing either wallpaper", async () => {
  customWallpaper.saveCustomOsWallpaper(desktopPhoto);
  vi.spyOn(customWallpaper, "compressWallpaperFile")
    .mockResolvedValueOnce({ ok: false, error: "图片解码失败" })
    .mockResolvedValueOnce({ ok: true, wallpaper: tvPhoto });
  renderWithProviders(<TVSettings onClose={vi.fn()} direct initialSection="general" />);
  uploadTVPhoto();
  expect(await screen.findByRole("alert")).toHaveTextContent("图片解码失败");
  vi.spyOn(window.localStorage, "setItem").mockImplementationOnce(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  uploadTVPhoto();
  expect(await screen.findByRole("alert")).toHaveTextContent("壁纸未保存");
  expect(screen.getByRole("button", { name: "上传本地壁纸" })).toBeEnabled();
  expect(readTVPreferences().wallpaper).toBe("universe");
  expect(customWallpaper.readCustomOsWallpaper()).toMatchObject(desktopPhoto);
});

it("aligns TV plugins with AI optional store plugins without duplicates or retired clutter", async () => {
  const basePlugin = {
    version: "0.7.0",
    description: "",
    author: "Echo",
    capabilities: [],
    dir: "/plugins",
    dependencies: [],
  };
  api.listPlugins.mockResolvedValue([
    {
      ...basePlugin,
      id: "computer_control",
      name: "computer_control",
      display_name: "电脑控制",
      loaded: true,
      installed: true,
      enabled: true,
      optional: false,
      state: "active",
    },
    {
      ...basePlugin,
      id: "knowledge_storage",
      name: "knowledge_storage",
      display_name: "知识库",
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      ...basePlugin,
      id: "mx2025_viewer",
      name: "mx2025_viewer",
      display_name: "MX技术小筑",
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      ...basePlugin,
      id: "paper_trading_replica",
      name: "paper_trading_replica",
      display_name: "模拟炒股 · 复刻版",
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      ...basePlugin,
      id: "whale_eye",
      name: "whale_eye",
      display_name: "鲸鱼之眼",
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      ...basePlugin,
      id: "project_wiki",
      name: "project_wiki",
      display_name: "项目百科",
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      ...basePlugin,
      id: "clip_studio",
      name: "clip_studio",
      display_name: "AI 剪辑工坊",
      loaded: false,
      installed: false,
      enabled: false,
      optional: true,
      state: "uninstalled",
    },
    {
      ...basePlugin,
      id: "github",
      name: "github",
      loaded: true,
      installed: true,
      enabled: true,
      optional: true,
      state: "active",
    },
  ]);

  document.documentElement.dataset.echoBrand = "ECHO OS";
  renderWithProviders(<TVPluginSettings />);

  expect(
    await screen.findByRole("heading", { level: 4, name: /AI Clip Studio/ }),
  ).toBeInTheDocument();
  expect(screen.getByText(/Included with ECHO OS/)).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { level: 4, name: /GitHub/ }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/电脑控制|computer_control/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Knowledge Base|知识库/)).not.toBeInTheDocument();
  expect(screen.queryByText(/MX技术小筑|mx2025_viewer/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Paper Trading|模拟炒股/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Whale Eye|鲸鱼之眼/)).not.toBeInTheDocument();
  expect(screen.queryByText(/项目百科|project_wiki/)).not.toBeInTheDocument();
  expect(screen.getAllByTestId(/^tv-optional-plugin-/)).toHaveLength(2);

  fireEvent.click(screen.getByRole("button", { name: "Install AI Clip Studio" }));
  await vi.waitFor(() =>
    expect(api.changeLifecycle).toHaveBeenCalledWith("clip_studio", "install"),
  );
  await vi.waitFor(() =>
    expect(screen.getByRole("button", { name: "Disable GitHub" })).toBeEnabled(),
  );

  fireEvent.click(screen.getByRole("button", { name: "Disable GitHub" }));
  await vi.waitFor(() =>
    expect(api.changeLifecycle).toHaveBeenCalledWith("github", "disable"),
  );
  await vi.waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Uninstall (keep data)" }),
    ).toBeEnabled(),
  );

  fireEvent.click(screen.getByRole("button", { name: "Uninstall (keep data)" }));
  fireEvent.click(screen.getByRole("button", { name: "确认" }));
  await vi.waitFor(() =>
    expect(api.changeLifecycle).toHaveBeenCalledWith("github", "uninstall"),
  );
});

it("aligns TV plugins with Echo AI unified capability catalog across featured, all, and installed views", async () => {
  document.documentElement.dataset.echoBrand = "ECHO OS";
  let caps: CapabilityInfo[] = [
    {
      id: "opencode-zen",
      name: "OpenCode",
      name_zh: "OpenCode",
      description: "Codex coding agent",
      description_zh: "AI 编程搭档",
      type: "plugin",
      auth_mode: "none",
      source: "codex_plugin",
      is_codex_marketplace: true,
      author: "OpenAI",
      mcp_servers: [],
      skill_count: 1,
      installed: false,
      enabled: false,
      featured: true,
      version: "1.0.0",
    },
    {
      id: "browser",
      name: "Browser",
      name_zh: "Browser",
      description: "Browse websites",
      description_zh: "安全浏览与抓取网页",
      type: "plugin",
      auth_mode: "none",
      source: "codex_plugin",
      author: "ECHO",
      mcp_servers: [],
      skill_count: 2,
      installed: false,
      enabled: false,
      featured: true,
      version: "1.0.0",
    },
    {
      id: "feishu",
      name: "Feishu",
      name_zh: "飞书",
      description: "Feishu suite",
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
      description: "Design collaboration",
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

  api.listPlugins.mockResolvedValue([
    {
      id: "clip_studio",
      name: "clip_studio",
      version: "0.7.0",
      description: "",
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
  ]);

  api.listCapabilities.mockImplementation(
    async (params?: { search?: string; offset?: number }) => {
      const q = (params?.search ?? "").trim().toLowerCase();
      const filtered = q
        ? caps.filter((c) =>
            `${c.id} ${c.name} ${c.name_zh} ${c.description_zh}`
              .toLowerCase()
              .includes(q),
          )
        : caps;
      const offset = params?.offset ?? 0;
      const slice = offset === 0 ? filtered : [];
      return {
        capabilities: slice,
        total: q ? filtered.length : 80,
      };
    },
  );
  api.getCapabilityInstallPlan.mockImplementation(
    async (id: string): Promise<CapabilityInstallPlan> => ({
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
    }),
  );
  api.installCapability.mockImplementation(async (id: string) => {
    caps = caps.map((c) =>
      c.id === id
        ? {
            ...c,
            installed: true,
            enabled: c.is_codex_marketplace === true,
          }
        : c,
    );
    return {
      installed: true,
      enabled: id === "opencode-zen",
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

  renderWithProviders(<TVPluginSettings />, { locale: "zh-CN" });

  expect(await screen.findByTestId("tv-capability-opencode-zen")).toBeInTheDocument();
  expect(screen.getByTestId("tv-capability-browser")).toBeInTheDocument();
  expect(screen.getByTestId("tv-capability-feishu")).toBeInTheDocument();
  expect(screen.queryByTestId("tv-capability-figma")).not.toBeInTheDocument();
  expect(screen.getByText(/随 ECHO OS 提供/)).toBeInTheDocument();

  const opencodeCard = screen.getByTestId("tv-capability-opencode-zen");
  fireEvent.click(within(opencodeCard).getByRole("button", { name: "安装 OpenCode" }));
  await waitFor(() =>
    expect(api.installCapability).toHaveBeenCalledWith("opencode-zen"),
  );
  await waitFor(() =>
    expect(
      within(screen.getByTestId("tv-capability-opencode-zen")).getByText("已启用"),
    ).toBeInTheDocument(),
  );

  const browserCard = screen.getByTestId("tv-capability-browser");
  fireEvent.click(within(browserCard).getByRole("button", { name: "安装 Browser" }));
  const permDialog = await screen.findByRole("dialog", {
    name: "确认插件权限 · Browser",
  });
  expect(within(permDialog).getByText("访问外部网络服务")).toBeInTheDocument();
  fireEvent.click(within(permDialog).getByRole("button", { name: "确认" }));
  await waitFor(() =>
    expect(api.installCapability).toHaveBeenCalledWith("browser", "plan-browser"),
  );
  await waitFor(() =>
    expect(api.setCapabilityEnabled).toHaveBeenCalledWith("browser", true, [
      "network.remote",
    ]),
  );

  fireEvent.click(screen.getByRole("tab", { name: /^全部/ }));
  expect(await screen.findByTestId("tv-capability-feishu")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 4, name: "效率" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /加载更多/ })).toBeInTheDocument();

  const figmaCard = screen.getByTestId("tv-capability-figma");
  fireEvent.click(within(figmaCard).getByRole("button", { name: "停用 Figma" }));
  await waitFor(() =>
    expect(api.setCapabilityEnabled).toHaveBeenCalledWith("figma", false),
  );
  await waitFor(() =>
    expect(
      within(screen.getByTestId("tv-capability-figma")).getByRole("button", {
        name: "卸载（保留数据）",
      }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    within(screen.getByTestId("tv-capability-figma")).getByRole("button", {
      name: "卸载（保留数据）",
    }),
  );
  const uninstallDialog = await screen.findByRole("dialog", { name: "卸载插件" });
  fireEvent.click(within(uninstallDialog).getByRole("button", { name: "确认" }));
  await waitFor(() =>
    expect(api.uninstallCapability).toHaveBeenCalledWith("figma"),
  );

  fireEvent.change(screen.getByLabelText("搜索插件"), {
    target: { value: "飞书" },
  });
  await waitFor(() =>
    expect(api.listCapabilities).toHaveBeenCalledWith(
      expect.objectContaining({ search: "飞书", source: "echo" }),
    ),
  );

  fireEvent.click(screen.getByRole("tab", { name: /^已安装/ }));
  await waitFor(() =>
    expect(api.listCapabilities).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: "" }),
    ),
  );
  expect(await screen.findByTestId("tv-capability-browser")).toBeInTheDocument();
  expect(screen.getByTestId("tv-optional-plugin-clip_studio")).toBeInTheDocument();
  expect(screen.queryByTestId("tv-capability-figma")).not.toBeInTheDocument();
});

it("renders tv-alert-row spacing on device control error", async () => {
  renderWithProviders(
    <TVSettings onClose={vi.fn()} direct initialSection="device" />,
  );
  const msg = await screen.findByText("设备控制暂不可用");
  const alertRow = msg.closest('[role="alert"]');
  expect(alertRow).toHaveClass("tv-alert-row");
  expect(within(alertRow as HTMLElement).getByRole("button", { name: "重试" })).toBeInTheDocument();
});

it("closes translucent TV settings on clicking left backdrop and supports live picture grading", () => {
  expect(buildTVPictureFilter(DEFAULT_TV_PICTURE)).toBe("none");
  expect(buildTVPictureTint(DEFAULT_TV_PICTURE)).toBe("transparent");

  const onClose = vi.fn();
  const view = renderWithProviders(
    <TVSettings onClose={onClose} direct initialSection="general" />,
  );
  const backdrop = view.container.querySelector(".tv-settings-backdrop") as HTMLElement;
  expect(backdrop).toBeInTheDocument();

  const dialog = screen.getByRole("dialog", { name: "娱乐模式设置" });
  fireEvent.mouseDown(dialog);
  expect(onClose).not.toHaveBeenCalled();

  const vividBtn = within(dialog).getByRole("button", { name: "鲜艳" });
  fireEvent.click(vividBtn);
  expect(vividBtn).toHaveAttribute("aria-pressed", "true");
  expect(readTVPreferences().picture).toEqual({
    preset: "vivid",
    brightness: 106,
    contrast: 114,
    saturation: 126,
    warmth: -4,
  });
  expect(buildTVPictureFilter(readTVPreferences().picture)).toContain("saturate(1.26)");
  expect(buildTVPictureTint(readTVPreferences().picture)).toContain("rgba(110, 185, 255");

  fireEvent.click(within(dialog).getByRole("button", { name: /自定义微调/ }));
  fireEvent.change(within(dialog).getByLabelText("调整亮度"), {
    target: { value: "115" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "增加对比度" }));
  fireEvent.change(within(dialog).getByLabelText("调整色温"), {
    target: { value: "18" },
  });
  expect(readTVPreferences().picture).toEqual({
    preset: "custom",
    brightness: 115,
    contrast: 119,
    saturation: 126,
    warmth: 18,
  });
  expect(buildTVPictureFilter(readTVPreferences().picture)).toContain("sepia(");
  expect(buildTVPictureTint(readTVPreferences().picture)).toContain("rgba(255, 168, 88");

  const resetBtn = within(dialog).getByRole("button", { name: "重置画质" });
  expect(resetBtn).toBeEnabled();
  fireEvent.click(resetBtn);
  expect(readTVPreferences().picture).toEqual(DEFAULT_TV_PICTURE);
  expect(resetBtn).toBeDisabled();

  fireEvent.mouseDown(backdrop);
  expect(onClose).toHaveBeenCalledOnce();
});

it("exposes Google TV two-tier quick settings in overview and preserves focus when jumping to picture grading", async () => {
  const onScreensaver = vi.fn();
  const onRemote = vi.fn();
  renderWithProviders(
    <TVSettings
      onClose={vi.fn()}
      onEnterScreensaver={onScreensaver}
      onOpenRemotePair={onRemote}
    />,
  );

  const quickPicture = screen.getByTestId("tv-quick-picture");
  const quickSettings = screen.getByTestId("tv-quick-settings");
  expect(quickPicture).toBeInTheDocument();
  expect(quickSettings).toBeInTheDocument();

  fireEvent.click(within(quickPicture).getByRole("button", { name: "电影" }));
  expect(readTVPreferences().picture?.preset).toBe("cinema");
  expect(screen.getByTestId("tv-quick-settings")).toBeInTheDocument();

  const ambienceBtn = within(quickSettings).getByRole("button", {
    name: "切换客厅氛围",
  });
  fireEvent.click(ambienceBtn);
  expect(readTVPreferences().ambience).toBe("cinema");
  fireEvent.click(ambienceBtn);
  expect(readTVPreferences().ambience).toBe("night");
  fireEvent.click(ambienceBtn);
  expect(readTVPreferences().ambience).toBe("normal");

  fireEvent.click(
    within(quickSettings).getByRole("button", { name: /大号文字/ }),
  );
  expect(readTVPreferences().largeText).toBe(true);

  fireEvent.click(
    within(quickPicture).getByRole("button", { name: "画质精调" }),
  );
  expect(screen.queryByTestId("tv-quick-settings")).not.toBeInTheDocument();

  const grading = screen.getByTestId("tv-picture-grading");
  expect(grading).toBeInTheDocument();
  expect(within(grading).getByRole("slider", { name: "调整亮度" })).toBeInTheDocument();
  expect(grading.contains(document.activeElement)).toBe(true);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  expect(grading.contains(document.activeElement)).toBe(true);
});
