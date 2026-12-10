import { fireEvent, waitFor, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { normalizeSettingsSection, SettingsDialog } from "./settings-dialog";

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: null,
    logout: vi.fn(),
    authStatus: null,
    isLoading: false,
  }),
  useOptionalAuth: () => ({
    user: null,
    authStatus: null,
  }),
}));

describe("SettingsDialog", () => {
  beforeEach(() => {
    window.localStorage.removeItem("echo_settings_dialog_size");
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  it("maps legacy section ids to the new categories", () => {
    expect(normalizeSettingsSection("mcp")).toBe("tools");
    expect(normalizeSettingsSection("personalSpace")).toBe("privacy");
    expect(normalizeSettingsSection("session")).toBe("privacy");
    expect(normalizeSettingsSection("conversation")).toBe("conversation");
    expect(normalizeSettingsSection("automation")).toBe("computerControl");
    expect(normalizeSettingsSection("browserAutomation")).toBe("computerControl");
    expect(normalizeSettingsSection("desktopAutomation")).toBe("computerControl");
    expect(normalizeSettingsSection("automationSecurity")).toBe("computerControl");
    expect(normalizeSettingsSection("sandbox")).toBe("computerControl");
    expect(normalizeSettingsSection("modelSharing")).toBe("hotspot");
    expect(normalizeSettingsSection("sharing")).toBe("hotspot");
    expect(normalizeSettingsSection("hotspot")).toBe("hotspot");
    expect(normalizeSettingsSection("unknown")).toBe("appearance");
  });

  it("keeps browser autofill out of the settings search field", () => {
    // A bare text input is indistinguishable from a login field to the
    // browser's password manager: it auto-fills the saved account and fires an
    // input event, which React turns into a section filter — so opening
    // Settings looked like it had searched for the signed-in account.
    renderWithProviders(
      <SettingsDialog open defaultSection="model" onOpenChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    const search = screen.getByLabelText("搜索设置");
    expect(search).toHaveAttribute("type", "search");
    expect(search).toHaveAttribute("autocomplete", "off");
    expect(search).toHaveAttribute("name", "echo-settings-search");
    expect(search).toHaveValue("");
  });

  it("merges browser, desktop automation, and safety into one Computer Control destination", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SettingsDialog
        open
        defaultSection="computerControl"
        onOpenChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByRole("button", { name: "电脑操控与安全" }),
    ).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: "浏览器自动化" })).toBeNull();
    expect(screen.queryByRole("button", { name: "桌面自动化" })).toBeNull();
    expect(screen.queryByRole("button", { name: "执行与安全" })).toBeNull();

    expect(
      screen.getByRole("tab", { name: /浏览器自动化/ }),
    ).toBeInTheDocument();
    const desktopTab = screen.getByRole("tab", { name: /桌面自动化/ });
    expect(desktopTab).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /执行与安全/ })).toBeInTheDocument();

    await user.click(desktopTab);
    expect(desktopTab).toHaveAttribute("aria-selected", "true");

    const destinations = screen
      .getAllByRole("button")
      .map((button) => button.textContent?.trim())
      .filter(Boolean);
    expect(destinations.indexOf("通用")).toBeLessThan(
      destinations.indexOf("对话"),
    );
    expect(destinations.indexOf("对话")).toBeLessThan(
      destinations.indexOf("电脑操控与安全"),
    );
  });

  it("names merged categories after the personal-space features they contain", () => {
    renderWithProviders(
      <SettingsDialog open defaultSection="privacy" onOpenChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByRole("button", { name: "个人空间与安全" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("button", { name: "记忆与个人规则" }),
    ).toBeInTheDocument();
  });

  it("returns the content viewport to the top when switching sections", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SettingsDialog
        open
        defaultSection="appearance"
        onOpenChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    expect(screen.getByRole("button", { name: "通用" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: "对话" })).toBeInTheDocument();

    const viewport = document.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    expect(viewport).not.toBeNull();
    if (!viewport) return;
    viewport.scrollTop = 160;

    await user.click(screen.getByRole("button", { name: "工具与集成" }));

    await waitFor(() => expect(viewport.scrollTop).toBe(0));
    expect(screen.getByRole("button", { name: "工具与集成" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("button", { name: "通用" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("uses a soft overflow edge without narrow-screen paging buttons", () => {
    renderWithProviders(
      <SettingsDialog
        open
        defaultSection="appearance"
        onOpenChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    const scroller = screen.getByTestId("settings-section-scroll");
    Object.defineProperties(scroller, {
      clientWidth: { configurable: true, value: 320 },
      scrollWidth: { configurable: true, value: 900 },
      scrollLeft: { configurable: true, writable: true, value: 0 },
    });
    fireEvent.scroll(scroller);
    expect(
      screen.queryByRole("button", { name: "查看前面的设置" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "查看更多设置" }),
    ).not.toBeInTheDocument();

    Object.defineProperty(scroller, "scrollLeft", {
      configurable: true,
      writable: true,
      value: 580,
    });
    fireEvent.scroll(scroller);
    expect(
      screen.queryByRole("button", { name: "查看前面的设置" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "查看更多设置" }),
    ).not.toBeInTheDocument();
  });

  it("resizes one axis at a time from the keyboard handle", () => {
    renderWithProviders(
      <SettingsDialog
        open
        defaultSection="appearance"
        onOpenChange={vi.fn()}
      />,
      { locale: "zh-CN" },
    );

    const dialog = screen.getByRole("dialog", { name: "设置" });
    const handle = screen.getByRole("separator", { name: "拖动调整大小" });

    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(dialog).toHaveStyle({ width: "776px", height: "560px" });

    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(dialog).toHaveStyle({ width: "776px", height: "576px" });
    expect(window.localStorage.getItem("echo_settings_dialog_size")).toBe(
      JSON.stringify({ w: 776, h: 576 }),
    );
  });

  it("explains observability before opening its dedicated workspace", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderWithProviders(
      <SettingsDialog
        open
        defaultSection="observability"
        onOpenChange={onOpenChange}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByRole("heading", { name: "运行可观测性" }),
    ).toBeInTheDocument();
    expect(screen.getByText("实时活动")).toBeInTheDocument();
    expect(screen.getByText("操作与文件轨迹")).toBeInTheDocument();
    expect(screen.getByText("运行健康")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "打开可观测性工作台" }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("exposes 热点 right after 模型 and opens standalone sharing settings", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SettingsDialog open defaultSection="models" onOpenChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    const destinations = screen
      .getAllByRole("button")
      .map((button) => button.textContent?.trim())
      .filter(Boolean);
    expect(destinations.indexOf("热点")).toBe(destinations.indexOf("模型") + 1);

    await user.click(screen.getByRole("button", { name: "热点" }));
    expect(
      await screen.findByRole("heading", { name: "热点" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /个人共享/ }),
    ).toBeInTheDocument();
  });

  it("matches 通用 when searching for 壁纸", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SettingsDialog open defaultSection="models" onOpenChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    await user.type(screen.getByLabelText("搜索设置"), "壁纸");
    expect(screen.getByRole("button", { name: "通用" })).toBeVisible();
  });

  it("folds advanced settings by default and expands on click", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SettingsDialog open defaultSection="appearance" onOpenChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    const toggle = screen.getByTestId("settings-advanced-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "运行诊断" })).toBeNull();
    expect(screen.queryByRole("button", { name: "个人空间与安全" })).toBeNull();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", { name: "运行诊断" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "个人空间与安全" }),
    ).toBeInTheDocument();
  });

  it("reveals collapsed advanced sections directly when searching", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SettingsDialog open defaultSection="appearance" onOpenChange={vi.fn()} />,
      { locale: "zh-CN" },
    );

    expect(screen.queryByRole("button", { name: "运行诊断" })).toBeNull();
    await user.type(screen.getByLabelText("搜索设置"), "诊断");
    expect(screen.getByRole("button", { name: "运行诊断" })).toBeVisible();
  });
});
