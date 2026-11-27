import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forwardRef, useImperativeHandle } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BROWSER_OPEN_URL_REQUEST_KEY } from "@/components/browser/browser-store";
import type { WebviewTabHandle } from "@/components/browser/webview-tab";
import { renderWithProviders } from "@/test/harness";

import WorkspaceWebAppPage from "./page";

const webviewSpies = vi.hoisted(() => ({
  goBack: vi.fn(),
  goForward: vi.fn(),
  reload: vi.fn(),
  loadURL: vi.fn(),
}));

vi.mock("@/components/browser/webview-tab", () => ({
  WebviewTab: forwardRef<WebviewTabHandle, { tab: { url: string } }>(
    function MockWebviewTab({ tab }, ref) {
      useImperativeHandle(ref, () => ({
        reload: webviewSpies.reload,
        goBack: webviewSpies.goBack,
        goForward: webviewSpies.goForward,
        loadURL: webviewSpies.loadURL,
        canGoBack: () => true,
        canGoForward: () => true,
        executeJS: async () => undefined,
        getWebContentsId: () => null,
        extractText: async () => ({ url: tab.url, title: "", text: "" }),
        capturePage: async () => ({ dataUrl: "", width: 0, height: 0 }),
        runAction: async () => ({}),
      }));
      return <div data-testid="mock-webview">{tab.url}</div>;
    },
  ),
}));

function LocationEcho() {
  const location = useLocation();
  return (
    <div data-testid="router-location">
      {location.pathname}
      {location.search}
    </div>
  );
}

describe("WorkspaceWebAppPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    webviewSpies.goBack.mockReset();
    webviewSpies.goForward.mockReset();
    webviewSpies.reload.mockReset();
    webviewSpies.loadURL.mockReset();
  });

  it("supports back, forward, reload, editable URL navigation, opening in AI browser, and quoting to chat", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route
          path="/workspace/web-app"
          element={
            <>
              <WorkspaceWebAppPage />
              <LocationEcho />
            </>
          }
        />
        <Route path="/browser" element={<LocationEcho />} />
        <Route
          path="/workspace/realtime/echo-assistant"
          element={<LocationEcho />}
        />
      </Routes>,
      {
        initialRoute:
          "/workspace/web-app?url=https%3A%2F%2Fexample.com%2F&title=%E7%A4%BA%E4%BE%8B%E7%BD%91%E9%A1%B5",
        locale: "zh-CN",
      },
    );

    await user.click(screen.getByRole("button", { name: "后退" }));
    await user.click(screen.getByRole("button", { name: "前进" }));
    await user.click(screen.getByRole("button", { name: "刷新网页" }));
    expect(webviewSpies.goBack).toHaveBeenCalledOnce();
    expect(webviewSpies.goForward).toHaveBeenCalledOnce();
    expect(webviewSpies.reload).toHaveBeenCalledOnce();

    const addressInput = screen.getByTestId("web-app-address-input");
    await user.clear(addressInput);
    await user.type(addressInput, "example.org{enter}");
    expect(webviewSpies.loadURL).toHaveBeenCalledWith("https://example.org/");
    expect(screen.getByTestId("mock-webview")).toHaveTextContent(
      "https://example.org/",
    );

    await user.click(screen.getByTestId("web-app-quote-in-chat"));
    const chatLocation = screen.getByTestId("router-location").textContent ?? "";
    expect(chatLocation).toContain("/workspace/realtime/echo-assistant");
    expect(decodeURIComponent(chatLocation)).toContain("https://example.org/");
  });

  it("hands off current page to /browser when clicking open in AI browser", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/workspace/web-app" element={<WorkspaceWebAppPage />} />
        <Route path="/browser" element={<LocationEcho />} />
      </Routes>,
      {
        initialRoute:
          "/workspace/web-app?url=https%3A%2F%2Fexample.com%2F&title=%E7%A4%BA%E4%BE%8B%E7%BD%91%E9%A1%B5",
        locale: "zh-CN",
      },
    );

    await user.click(screen.getByTestId("web-app-open-in-browser"));
    expect(screen.getByTestId("router-location")).toHaveTextContent("/browser");
    const queued = JSON.parse(
      window.localStorage.getItem(BROWSER_OPEN_URL_REQUEST_KEY) || "{}",
    ) as { url?: string; title?: string };
    expect(queued.url).toBe("https://example.com/");
    expect(queued.title).toBe("示例网页");
  });
});
