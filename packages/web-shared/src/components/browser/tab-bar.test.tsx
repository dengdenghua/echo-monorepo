import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  desktopDockTabsStorageKey,
  resetDesktopDockTabsCache,
  type DesktopDockTab,
} from "@/core/workspace/desktop-tabs";
import { renderWithProviders } from "@/test/harness";

import { BROWSER_HOME_URL, BrowserStoreProvider } from "./browser-store";
import { TabBar } from "./tab-bar";

const pageTabs = Array.from({ length: 6 }, (_, index) => ({
  id: `page-${index + 1}`,
  url: `https://example.com/page-${index + 1}`,
  title: `项目页面 ${index + 1}`,
  isLoading: false,
  device: "desktop",
}));

function seedCrowdedSession() {
  window.localStorage.setItem(
    "echo:browser-state:anonymous",
    JSON.stringify({
      tabs: [
        {
          id: "home",
          url: BROWSER_HOME_URL,
          title: "AI 浏览器桌面",
          isLoading: false,
          device: "desktop",
        },
        {
          id: "new-home",
          url: BROWSER_HOME_URL,
          title: "AI 浏览器桌面",
          isLoading: false,
          device: "desktop",
        },
        ...pageTabs,
      ],
      closedTabs: [],
      activeId: "page-6",
      copilotOpen: false,
      copilotWidth: 380,
      homeSeeded: true,
    }),
  );
}

describe("browser multi-tab bar", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetDesktopDockTabsCache();
    seedCrowdedSession();
  });

  it("keeps home, tab search and new-tab controls outside the scroll strip", () => {
    renderWithProviders(
      <BrowserStoreProvider>
        <TabBar />
      </BrowserStoreProvider>,
    );

    const scrollStrip = screen.getByTestId("browser-scrollable-tabs");
    const home = screen.getByTestId("browser-home-tab");
    const tabSearch = screen.getByTestId("browser-all-tabs-trigger");
    const newTab = screen.getByTestId("browser-new-tab");

    expect(scrollStrip).not.toContainElement(home);
    expect(scrollStrip).not.toContainElement(tabSearch);
    expect(scrollStrip).not.toContainElement(newTab);
    expect(screen.getAllByTestId("browser-home-tab")).toHaveLength(1);
    expect(within(scrollStrip).getAllByTestId("browser-page-tab")).toHaveLength(
      7,
    );
  });

  it("searches all open tabs and activates a result", () => {
    renderWithProviders(
      <BrowserStoreProvider>
        <TabBar />
      </BrowserStoreProvider>,
    );

    fireEvent.click(screen.getByTestId("browser-all-tabs-trigger"));
    const search = screen.getByPlaceholderText(/Search tabs|搜索标签页/);
    fireEvent.change(search, { target: { value: "项目页面 2" } });

    const result = within(screen.getByRole("dialog")).getByText("项目页面 2");
    fireEvent.click(result);

    expect(screen.queryByPlaceholderText(/Search tabs|搜索标签页/)).toBeNull();
    expect(screen.getByRole("button", { name: "项目页面 2" })).toHaveAttribute(
      "data-active",
      "true",
    );
  });

  it("provides reload, duplicate, pin to left dock, close other, and close right actions in tab context menu", () => {
    const onReloadTab = vi.fn();
    renderWithProviders(
      <BrowserStoreProvider>
        <TabBar onReloadTab={onReloadTab} />
      </BrowserStoreProvider>,
      { locale: "zh-CN" },
    );

    const targetTab = screen.getByRole("button", { name: "项目页面 2" });
    fireEvent.contextMenu(targetTab);

    const menu = screen.getByRole("menu", { name: "标签页操作" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "重新加载" }));
    expect(onReloadTab).toHaveBeenCalledWith("page-2");

    fireEvent.contextMenu(targetTab);
    fireEvent.click(
      within(screen.getByRole("menu", { name: "标签页操作" })).getByRole(
        "menuitem",
        { name: "固定到左侧加载区" },
      ),
    );
    const storedTabs = JSON.parse(
      window.localStorage.getItem(desktopDockTabsStorageKey()) || "[]",
    ) as DesktopDockTab[];
    const docked = storedTabs.find(
      (item) => item.id === "web:https://example.com/page-2",
    );
    expect(docked?.pinned).toBe(true);

    const countBeforeDuplicate =
      screen.getAllByTestId("browser-page-tab").length;
    fireEvent.contextMenu(targetTab);
    fireEvent.click(
      within(screen.getByRole("menu", { name: "标签页操作" })).getByRole(
        "menuitem",
        { name: "复制标签页" },
      ),
    );
    expect(screen.getAllByTestId("browser-page-tab")).toHaveLength(
      countBeforeDuplicate + 1,
    );

    fireEvent.contextMenu(screen.getAllByRole("button", { name: "项目页面 2" })[0]!);
    fireEvent.click(
      within(screen.getByRole("menu", { name: "标签页操作" })).getByRole(
        "menuitem",
        { name: "关闭右侧标签页" },
      ),
    );
    expect(screen.queryByRole("button", { name: "项目页面 6" })).toBeNull();
  });
});
